from functools import lru_cache
from pathlib import Path
from urllib.parse import quote_plus
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    """Application settings loaded from environment or .env file."""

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

    google_client_id: str = ""
    google_client_secret: str = ""
    google_refresh_token: str = ""
    google_drive_folder_id: str = ""
    google_oauth_redirect_uri: str = ""
    google_picker_api_key: str = ""
    google_app_id: str = ""

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    # Authentication & Multi-User
    auth_secret_key: str = "dekipdf-dev-secret-change-in-production-2026"
    auth_token_expire_hours: int = 168
    google_auth_client_id: str = ""
    default_owner_email: str = "owner@dekipdf.local"
    default_owner_password: str = "dekipdf123"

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
        cid = self.google_client_id.strip() or self.google_auth_client_id.strip()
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
    def resolved_storage_mode(self) -> str:
        mode = self.storage_mode.lower().strip()
        if mode == "gdrive":
            return "gdrive"
        if mode == "local":
            return "local"
        return "gdrive" if self.has_gdrive_credentials else "local"


@lru_cache
def get_settings() -> Settings:
    return Settings()
