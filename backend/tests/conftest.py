"""Isolate tests from the developer's real MySQL and Google Drive.

Runs before any test module imports `app`, so Settings/engine pick these up.
Env vars override values in backend/.env (pydantic-settings precedence).
"""
import os
import tempfile
from pathlib import Path

_tmp = Path(tempfile.mkdtemp(prefix="dekipdf_test_"))

os.environ["DATABASE_URL"] = f"sqlite:///{(_tmp / 'test.db').as_posix()}"
os.environ["APP_ENV"] = "test"
os.environ["STORAGE_MODE"] = "local"
os.environ["LOCAL_STORAGE_DIR"] = str(_tmp / "storage")
for _key in ("GOOGLE_REFRESH_TOKEN", "GOOGLE_DRIVE_FOLDER_ID", "GEMINI_API_KEY", "OPENAI_API_KEY"):
    os.environ[_key] = ""

import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    from app.services.rate_limit_service import auth_rate_limiter

    auth_rate_limiter.reset()
    yield
