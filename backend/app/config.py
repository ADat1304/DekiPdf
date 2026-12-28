from functools import lru_cache
from pathlib import Path
from urllib.parse import quote_plus, urlparse
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent
DEV_AUTH_SECRET_DEFAULT = "dekipdf-dev-secret-change-in-production-2026"
DEV_OWNER_PASSWORD_DEFAULT = "dekipdf123"
_LOCAL_CORS_HOSTS = {"localhost", "127.0.0.1", "::1"}


class Settings(BaseSettings):
    """Application settings loaded from environment or .env file."""

    app_env: str = "development"

    ai_provider: str = "auto"
    openai_api_key: str = ""
    openai_base_url: str = "https://api.openai.com/v1"
    openai_model: str = "gpt-4o-mini"

    gemini_api_key: str = ""
    gemini_model: str = "gemini-3.5-flash-lite"

    database_url: str = ""
    db_host: str = ""
    db_port: int = 3306
    db_user: str = ""
    db_password: str = ""
    db_name: str = ""

    storage_mode: str = "auto"
    local_storage_dir: str = str(BACKEND_DIR / "storage")

    # Cloudflare R2 (S3-compatible) for PDF files
    r2_endpoint_url: str = ""
    r2_bucket: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""

    google_client_id: str = ""
    google_client_secret: str = ""
    google_refresh_token: str = ""
    google_drive_folder_id: str = ""
    google_oauth_redirect_uri: str = ""
    google_picker_api_key: str = ""
    google_app_id: str = ""

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Authentication & Multi-User
    auth_secret_key: str = DEV_AUTH_SECRET_DEFAULT
    auth_token_expire_hours: int = 168
    default_owner_email: str = "owner@dekipdf.local"
    default_owner_password: str = DEV_OWNER_PASSWORD_DEFAULT

    # Rate Limiting & Daily Quotas (0 = unlimited)
    max_pdf_upload_mb: int = 25
    max_user_storage_mb: int = 200  # PDFs in R2, per user

    # Password-reset email; empty = the feature answers 503
    mail_script_url: str = ""
    mail_script_secret: str = ""

    onesignal_app_id: str = ""
    onesignal_rest_api_key: str = ""
    frontend_base_url: str = "http://localhost:5173"
    auth_rate_limit_per_minute: int = 15
    daily_upload_limit: int = 20
    daily_ocr_limit: int = 10
    daily_ai_extract_limit: int = 30
    daily_translate_limit: int = 120

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def resolved_database_url(self) -> str:
        if self.database_url.strip():
            return self.database_url.strip()
        if self.db_host.strip() and self.db_name.strip():
            user = quote_plus(self.db_user.strip())
            password = quote_plus(self.db_password)
            return f"mysql+pymysql://{user}:{password}@{self.db_host.strip()}:{self.db_port}/{self.db_name.strip()}?charset=utf8mb4"
        return f"sqlite:///{(BACKEND_DIR / 'storage' / 'dekipdf_local.db').as_posix()}"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def resolved_google_app_id(self) -> str:
        if self.google_app_id.strip():
            return self.google_app_id.strip()
        cid = self.google_client_id.strip()
        if "-" in cid:
            prefix = cid.split("-", 1)[0]
            if prefix.isdigit():
                return prefix
        return ""

    @property
    def has_gdrive_oauth_client(self) -> bool:
        return bool(self.google_client_id.strip() and self.google_client_secret.strip())

    @property
    def has_gdrive_credentials(self) -> bool:
        return bool(
            self.google_client_id.strip()
            and self.google_client_secret.strip()
            and self.google_refresh_token.strip()
        )

    @property
    def has_r2_credentials(self) -> bool:
        return all(
            v.strip()
            for v in (self.r2_endpoint_url, self.r2_bucket, self.r2_access_key_id, self.r2_secret_access_key)
        )

    @property
    def resolved_storage_mode(self) -> str:
        mode = self.storage_mode.lower().strip()
        if mode in ("r2", "gdrive", "local"):
            return mode
        if self.has_r2_credentials:
            return "r2"
        return "gdrive" if self.has_gdrive_credentials else "local"


@lru_cache
def get_settings() -> Settings:
    return Settings()


def validate_production_settings(settings: Settings) -> list[str]:
    """Fail fast on insecure defaults when APP_ENV=production; return non-fatal warnings."""
    if settings.app_env.strip().lower() != "production":
        return []

    errors: list[str] = []
    warnings: list[str] = []

    secret = settings.auth_secret_key.strip()
    if not secret or secret == DEV_AUTH_SECRET_DEFAULT or len(secret) < 32:
        errors.append(
            "AUTH_SECRET_KEY must be set to a non-default random string of at least 32 characters in production."
        )

    origins = settings.cors_origin_list
    non_local_origins = [
        origin for origin in origins if (urlparse(origin).hostname or "").lower() not in _LOCAL_CORS_HOSTS
    ]
    if not origins or not non_local_origins:
        errors.append(
            "CORS_ORIGINS must include at least one non-localhost production frontend origin when APP_ENV=production."
        )

    if errors:
        raise RuntimeError("Invalid production configuration: " + " | ".join(errors))

    if settings.default_owner_password == DEV_OWNER_PASSWORD_DEFAULT:
        warnings.append(
            "DEFAULT_OWNER_PASSWORD is still set to the development default; override it in production."
        )

    return warnings
