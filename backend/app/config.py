from functools import lru_cache
from pathlib import Path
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

    database_url: str = f"sqlite:///{(BACKEND_DIR / 'storage' / 'dekipdf_local.db').as_posix()}"

    storage_mode: str = "auto"
    local_storage_dir: str = str(BACKEND_DIR / "storage")

    google_client_id: str = ""
    google_client_secret: str = ""
    google_refresh_token: str = ""
    google_drive_folder_id: str = ""

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    model_config = SettingsConfigDict(
        env_file=BACKEND_DIR / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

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
