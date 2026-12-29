from sqlalchemy import create_engine, inspect, text

import app.database as database
from app import models  # noqa: F401


def _use_engine(monkeypatch, tmp_path, name):
    eng = create_engine(f"sqlite:///{(tmp_path / name).as_posix()}")
    monkeypatch.setattr(database, "engine", eng)
    monkeypatch.setattr(database.SessionLocal, "kw", {**database.SessionLocal.kw, "bind": eng})
    return eng


def _version(eng):
    with eng.connect() as c:
        return c.execute(text("select version_num from alembic_version")).scalar()


def test_fresh_db_is_created_and_stamped(monkeypatch, tmp_path):
    eng = _use_engine(monkeypatch, tmp_path, "fresh.db")
    database.init_db_with_retry(max_attempts=1)
    database.init_db_with_retry(max_attempts=1)  # second boot is a no-op
    assert "users" in inspect(eng).get_table_names()
    assert "notification_logs" in inspect(eng).get_table_names()
    assert _version(eng) == "0007_explain_prompt"


def test_pre_alembic_db_gets_legacy_columns_and_stamped(monkeypatch, tmp_path):
    eng = _use_engine(monkeypatch, tmp_path, "legacy.db")
    database.Base.metadata.create_all(eng)
    with eng.begin() as c:
        c.execute(text("ALTER TABLE vocab_files DROP COLUMN srs_stage"))

    database.init_db_with_retry(max_attempts=1)

    assert "srs_stage" in {col["name"] for col in inspect(eng).get_columns("vocab_files")}
    assert "timezone" in {c["name"] for c in inspect(eng).get_columns("users")}
    assert _version(eng) == "0007_explain_prompt"


def test_baseline_db_upgrades_to_notifications(monkeypatch, tmp_path):
    from alembic import command

    eng = _use_engine(monkeypatch, tmp_path, "baseline.db")
    database.Base.metadata.create_all(eng)
    with eng.begin() as c:
        c.execute(text("DROP TABLE notification_logs"))
        for table in ("board_ink_strokes", "board_items", "boards"):
            c.execute(text(f"DROP TABLE {table}"))
        c.execute(text("ALTER TABLE pdf_documents DROP COLUMN owns_drive_file"))
        for col in ("notify_enabled", "notify_morning_time", "notify_evening_time", "timezone", "explain_prompt"):
            c.execute(text(f"ALTER TABLE users DROP COLUMN {col}"))
    command.stamp(database._alembic_config(), database.BASELINE_REVISION)

    database.init_db_with_retry(max_attempts=1)

    assert {"boards", "board_items", "board_ink_strokes"} <= set(inspect(eng).get_table_names())
    assert "notification_logs" in inspect(eng).get_table_names()
    assert "owns_drive_file" in {c["name"] for c in inspect(eng).get_columns("pdf_documents")}
    assert {"notify_enabled", "explain_prompt"} <= {c["name"] for c in inspect(eng).get_columns("users")}
    assert _version(eng) == "0007_explain_prompt"
