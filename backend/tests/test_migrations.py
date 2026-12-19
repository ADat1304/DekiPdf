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
    assert _version(eng) == database.BASELINE_REVISION


def test_pre_alembic_db_gets_legacy_columns_and_stamped(monkeypatch, tmp_path):
    eng = _use_engine(monkeypatch, tmp_path, "legacy.db")
    database.Base.metadata.create_all(eng)
    with eng.begin() as c:
        c.execute(text("ALTER TABLE vocab_files DROP COLUMN srs_stage"))

    database.init_db_with_retry(max_attempts=1)

    assert "srs_stage" in {col["name"] for col in inspect(eng).get_columns("vocab_files")}
    assert _version(eng) == database.BASELINE_REVISION
