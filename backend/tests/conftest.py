"""Isolate tests from the developer's real MySQL, Google Drive, R2 and OneSignal.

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
for _key in (
    "GOOGLE_REFRESH_TOKEN", "GOOGLE_DRIVE_FOLDER_ID", "GEMINI_API_KEY", "OPENAI_API_KEY",
    "ONESIGNAL_APP_ID", "ONESIGNAL_REST_API_KEY", "MAIL_SCRIPT_URL", "MAIL_SCRIPT_SECRET",
    "R2_ENDPOINT_URL", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY",
):
    os.environ[_key] = ""

import pytest  # noqa: E402


@pytest.fixture(autouse=True)
def _reset_rate_limits():
    from app.services.rate_limit_service import auth_rate_limiter

    auth_rate_limiter.reset()
    yield
