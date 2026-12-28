from pathlib import Path
import sys

import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.config import Settings, validate_production_settings


def test_development_env_allows_default_secret_and_localhost_cors():
    s = Settings(_env_file=None, app_env="development")
    warnings = validate_production_settings(s)
    assert warnings == []


def test_production_env_rejects_default_or_short_auth_secret():
    s_default = Settings(
        _env_file=None,
        app_env="production",
        cors_origins="https://dekipdf.example.com",
    )
    with pytest.raises(RuntimeError, match="AUTH_SECRET_KEY"):
        validate_production_settings(s_default)

    s_short = Settings(
        _env_file=None,
        app_env="production",
        auth_secret_key="too-short-secret",
        cors_origins="https://dekipdf.example.com",
    )
    with pytest.raises(RuntimeError, match="AUTH_SECRET_KEY"):
        validate_production_settings(s_short)


def test_production_env_rejects_empty_or_localhost_only_cors():
    strong_secret = "prod-secret-key-with-more-than-32-characters-2026!"

    s_empty = Settings(
        _env_file=None,
        app_env="production",
        auth_secret_key=strong_secret,
        cors_origins="",
    )
    with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
        validate_production_settings(s_empty)

    s_local = Settings(
        _env_file=None,
        app_env="production",
        auth_secret_key=strong_secret,
        cors_origins="http://localhost:5173,http://127.0.0.1:5173",
    )
    with pytest.raises(RuntimeError, match="CORS_ORIGINS"):
        validate_production_settings(s_local)


def test_production_env_accepts_valid_config_and_warns_on_default_owner_password():
    strong_secret = "prod-secret-key-with-more-than-32-characters-2026!"

    s_warn = Settings(
        _env_file=None,
        app_env="production",
        auth_secret_key=strong_secret,
        cors_origins="https://dekipdf.example.com",
        default_owner_password="dekipdf123",
    )
    warnings = validate_production_settings(s_warn)
    assert any("DEFAULT_OWNER_PASSWORD" in w for w in warnings)

    s_clean = Settings(
        _env_file=None,
        app_env="production",
        auth_secret_key=strong_secret,
        cors_origins="https://dekipdf.example.com",
        default_owner_password="strong-custom-owner-password!",
        storage_mode="r2",
    )
    assert validate_production_settings(s_clean) == []
