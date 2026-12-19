from collections.abc import Generator
from pathlib import Path
import time

from sqlalchemy import create_engine, inspect, text
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from app.config import get_settings

Base = declarative_base()


def _create_db_engine():
    settings = get_settings()
    url = settings.resolved_database_url
    connect_args = {}
    if url.startswith("sqlite"):
        db_path = url.replace("sqlite:///", "", 1)
        if db_path != ":memory:":
            Path(db_path).parent.mkdir(parents=True, exist_ok=True)
        connect_args = {"check_same_thread": False}
    return create_engine(
        url,
        connect_args=connect_args,
        pool_pre_ping=True,
        pool_recycle=1800,
    )


engine = _create_db_engine()
SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)


def get_db() -> Generator[Session, None, None]:
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


BASELINE_REVISION = "0001_baseline"


def _alembic_config():
    from alembic.config import Config

    cfg = Config()
    cfg.set_main_option("script_location", str(Path(__file__).resolve().parent / "migrations"))
    return cfg


def _run_migrations() -> None:
    """Bring the schema to Alembic head.

    - empty DB: create_all, stamp head
    - DB from before Alembic: legacy ALTERs (reach baseline), stamp baseline, upgrade
    - versioned DB: upgrade
    """
    from alembic import command

    from app import models  # noqa: F401

    cfg = _alembic_config()
    tables = set(inspect(engine).get_table_names())
    if not tables:
        Base.metadata.create_all(bind=engine)
        command.stamp(cfg, "head")
        return
    if "alembic_version" not in tables:
        # create_all here only fills baseline tables; a later revision that creates a table
        # would clash for a DB still unversioned by then (every DB gets stamped on first boot).
        Base.metadata.create_all(bind=engine)
        _legacy_upgrade()
        command.stamp(cfg, BASELINE_REVISION)
    command.upgrade(cfg, "head")


def init_db_with_retry(max_attempts: int = 12, delay_seconds: float = 2.0) -> None:
    """Migrate schema (retrying briefly while MySQL container finishes booting) and seed presets."""
    for attempt in range(1, max_attempts + 1):
        try:
            inspect(engine).get_table_names()  # connectivity probe
            break
        except Exception:
            if attempt == max_attempts:
                raise
            time.sleep(delay_seconds)

    _run_migrations()
    _seed_presets()


def _legacy_upgrade() -> None:
    """Pre-Alembic additive migrations. Delete once every deployed DB has an alembic_version row."""
    inspector = inspect(engine)
    table_names = set(inspector.get_table_names())
    if "vocab_files" in table_names:
        vf_cols = {c["name"] for c in inspector.get_columns("vocab_files")}
        vf_additions = [
            ("last_opened_at", "DATETIME NULL"),
            ("srs_stage", "INTEGER NOT NULL DEFAULT 0"),
            ("next_review_date", "DATE NULL"),
            ("last_completed_date", "DATE NULL"),
        ]
        for col_name, col_ddl in vf_additions:
            if col_name not in vf_cols:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE vocab_files ADD COLUMN {col_name} {col_ddl}"))

    if "users" in table_names:
        u_cols = {c["name"] for c in inspector.get_columns("users")}
        user_additions = [
            ("gdrive_refresh_token_enc", "TEXT NULL"),
            ("gdrive_root_folder_id", "VARCHAR(128) NULL"),
            ("gdrive_email", "VARCHAR(255) NULL"),
        ]
        for col_name, col_ddl in user_additions:
            if col_name not in u_cols:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE users ADD COLUMN {col_name} {col_ddl}"))

    # Multi-user user_id additive migration & backfill
    user_scoped_tables = ["pdf_documents", "vocab_folders", "export_presets", "study_sessions"]
    for tbl in user_scoped_tables:
        if tbl in table_names:
            cols = {c["name"] for c in inspector.get_columns(tbl)}
            if "user_id" not in cols:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE {tbl} ADD COLUMN user_id VARCHAR(36) NULL"))

    # Ensure a default owner exists if any legacy records lack user_id
    from app.models import User, utcnow
    from app.services.auth_service import hash_password

    settings = get_settings()
    with SessionLocal() as db:
        needs_backfill = False
        for tbl in ("pdf_documents", "vocab_folders", "study_sessions"):
            if tbl in table_names:
                cnt = db.execute(text(f"SELECT COUNT(*) FROM {tbl} WHERE user_id IS NULL")).scalar() or 0
                if cnt > 0:
                    needs_backfill = True
                    break

        if needs_backfill:
            owner_email = settings.default_owner_email.strip().lower()
            default_user = db.query(User).filter(User.email == owner_email).first()
            if not default_user:
                default_user = User(
                    email=owner_email,
                    password_hash=hash_password(settings.default_owner_password),
                    display_name="Owner",
                    auth_provider="local",
                    is_active=True,
                    created_at=utcnow(),
                )
                db.add(default_user)
                db.commit()
                db.refresh(default_user)

            for tbl in ("pdf_documents", "vocab_folders", "study_sessions"):
                if tbl in table_names:
                    db.execute(
                        text(f"UPDATE {tbl} SET user_id = :uid WHERE user_id IS NULL"),
                        {"uid": default_user.id},
                    )
            db.commit()

    # On MySQL, replace legacy single-column unique index on pdf_documents.file_hash with composite (user_id, file_hash)
    if engine.dialect.name == "mysql" and "pdf_documents" in table_names:
        inspector = inspect(engine)
        indexes = inspector.get_indexes("pdf_documents")
        unique_constraints = inspector.get_unique_constraints("pdf_documents")
        has_composite = any(
            idx.get("name") == "uq_pdf_user_file_hash" for idx in indexes
        ) or any(
            uc.get("name") == "uq_pdf_user_file_hash" for uc in unique_constraints
        )
        with engine.begin() as conn:
            for idx in indexes:
                if idx.get("unique") and idx.get("column_names") == ["file_hash"]:
                    idx_name = idx["name"]
                    if idx_name:
                        conn.execute(text(f"ALTER TABLE pdf_documents DROP INDEX `{idx_name}`"))
            if not has_composite:
                conn.execute(
                    text("ALTER TABLE pdf_documents ADD UNIQUE INDEX uq_pdf_user_file_hash (user_id, file_hash)")
                )

            # Ensure FK constraints on user_id for existing MySQL tables
            fk_specs = [
                ("pdf_documents", "fk_pdf_documents_user_id"),
                ("vocab_folders", "fk_vocab_folders_user_id"),
                ("export_presets", "fk_export_presets_user_id"),
                ("study_sessions", "fk_study_sessions_user_id"),
            ]
            for tbl, fk_name in fk_specs:
                if tbl in table_names:
                    fks = inspector.get_foreign_keys(tbl)
                    has_user_fk = any(
                        fk.get("referred_table") == "users" and "user_id" in (fk.get("constrained_columns") or [])
                        for fk in fks
                    )
                    if not has_user_fk:
                        conn.execute(
                            text(
                                f"ALTER TABLE {tbl} ADD CONSTRAINT {fk_name} "
                                f"FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"
                            )
                        )



def _seed_presets() -> None:
    from app.models import ExportPreset

    with SessionLocal() as db:
        existing_count = db.query(ExportPreset).count()
        if existing_count == 0:
            defaults = [
                ExportPreset(
                    id="preset-quizlet-tab",
                    name="Quizlet (Tab / Xuống dòng)",
                    export_format="txt",
                    term_def_delimiter="\t",
                    card_delimiter="\n",
                    include_header=False,
                    escape_strategy="replace",
                    is_default=True,
                ),
                ExportPreset(
                    id="preset-xlsx-standard",
                    name="Excel Chuẩn (.xlsx)",
                    export_format="xlsx",
                    term_def_delimiter="\t",
                    card_delimiter="\n",
                    include_header=True,
                    escape_strategy="quote",
                    is_default=False,
                ),
                ExportPreset(
                    id="preset-anki-semicolon",
                    name="Anki / Text (Chấm phẩy ;)",
                    export_format="txt",
                    term_def_delimiter=";",
                    card_delimiter="\n",
                    include_header=False,
                    escape_strategy="quote",
                    is_default=False,
                ),
                ExportPreset(
                    id="preset-csv-standard",
                    name="CSV Phẩy (Excel UTF-8)",
                    export_format="csv",
                    term_def_delimiter=",",
                    card_delimiter="\n",
                    include_header=True,
                    escape_strategy="quote",
                    is_default=False,
                ),
            ]
            db.add_all(defaults)
            db.commit()
