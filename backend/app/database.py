from collections.abc import Generator
from pathlib import Path
import time

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, declarative_base, sessionmaker

from app.config import get_settings

Base = declarative_base()


def _create_db_engine():
    settings = get_settings()
    url = settings.database_url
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


def init_db_with_retry(max_attempts: int = 12, delay_seconds: float = 2.0) -> None:
    """Create tables (retrying briefly while MySQL container finishes booting) and seed presets."""
    from app import models  # noqa: F401
    from app.models import ExportPreset

    last_exc: Exception | None = None
    for attempt in range(1, max_attempts + 1):
        try:
            Base.metadata.create_all(bind=engine)
            break
        except Exception as exc:
            last_exc = exc
            if attempt == max_attempts:
                raise
            time.sleep(delay_seconds)

    if last_exc and attempt == max_attempts:
        raise last_exc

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
