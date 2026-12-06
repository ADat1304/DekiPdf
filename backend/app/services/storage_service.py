import json
from pathlib import Path
from typing import Literal
import uuid

import httpx

from app.config import Settings

GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"


class PdfStorageService:
    """Stores PDF files in Google Drive (with local cache) or local disk fallback."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.base_dir = Path(settings.local_storage_dir)
        self.local_pdf_dir = self.base_dir / "pdfs"
        self.cache_dir = self.base_dir / "cache"
        self.local_pdf_dir.mkdir(parents=True, exist_ok=True)
        self.cache_dir.mkdir(parents=True, exist_ok=True)

    def _get_drive_access_token(self) -> str:
        if not self.settings.has_gdrive_credentials:
            raise RuntimeError(
                "Thiếu thông số Google Drive (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / GOOGLE_REFRESH_TOKEN)."
            )
        resp = httpx.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": self.settings.google_client_id.strip(),
                "client_secret": self.settings.google_client_secret.strip(),
                "refresh_token": self.settings.google_refresh_token.strip(),
                "grant_type": "refresh_token",
            },
            timeout=20.0,
        )
        resp.raise_for_status()
        token = resp.json().get("access_token")
        if not token:
            raise RuntimeError("Không lấy được access_token từ Google OAuth2.")
        return str(token)

    def save_pdf(
        self,
        *,
        file_hash: str,
        file_name: str,
        content: bytes,
    ) -> tuple[Literal["local", "gdrive"], str]:
        """Store PDF binary and return (storage_type, storage_ref)."""
        mode = self.settings.resolved_storage_mode
        if mode == "gdrive":
            token = self._get_drive_access_token()
            metadata: dict[str, object] = {"name": f"{file_hash[:12]}_{file_name}"}
            folder_id = self.settings.google_drive_folder_id.strip()
            if folder_id:
                metadata["parents"] = [folder_id]

            boundary = f"dekipdf_{uuid.uuid4().hex}"
            meta_bytes = json.dumps(metadata, ensure_ascii=False).encode("utf-8")
            body = (
                f"--{boundary}\r\n"
                "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            ).encode("utf-8") + meta_bytes + (
                f"\r\n--{boundary}\r\n"
                "Content-Type: application/pdf\r\n\r\n"
            ).encode("utf-8") + content + f"\r\n--{boundary}--\r\n".encode("utf-8")

            resp = httpx.post(
                GOOGLE_DRIVE_UPLOAD_URL,
                params={"uploadType": "multipart", "fields": "id"},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                content=body,
                timeout=60.0,
            )
            resp.raise_for_status()
            drive_file_id = str(resp.json()["id"])

            # Write local cache for instant reopening
            (self.cache_dir / f"{file_hash}.pdf").write_bytes(content)
            return ("gdrive", drive_file_id)

        local_file = self.local_pdf_dir / f"{file_hash}.pdf"
        local_file.write_bytes(content)
        return ("local", str(local_file))

    def load_pdf(
        self,
        *,
        file_hash: str,
        storage_type: str,
        storage_ref: str,
    ) -> bytes:
        """Load PDF bytes from local cache/disk or download from Google Drive."""
        if storage_type == "gdrive":
            cache_file = self.cache_dir / f"{file_hash}.pdf"
            if cache_file.exists():
                return cache_file.read_bytes()

            token = self._get_drive_access_token()
            resp = httpx.get(
                f"{GOOGLE_DRIVE_FILES_URL}/{storage_ref}",
                params={"alt": "media"},
                headers={"Authorization": f"Bearer {token}"},
                timeout=60.0,
            )
            resp.raise_for_status()
            data = resp.content
            cache_file.write_bytes(data)
            return data

        path = Path(storage_ref)
        if not path.exists():
            fallback = self.local_pdf_dir / f"{file_hash}.pdf"
            if fallback.exists():
                return fallback.read_bytes()
            raise FileNotFoundError(f"Không tìm thấy file PDF tại {storage_ref}")
        return path.read_bytes()

    def delete_pdf(
        self,
        *,
        file_hash: str,
        storage_type: str,
        storage_ref: str,
    ) -> None:
        """Remove PDF binary from Google Drive / cache / local disk."""
        cache_file = self.cache_dir / f"{file_hash}.pdf"
        if cache_file.exists():
            cache_file.unlink(missing_ok=True)

        if storage_type == "gdrive":
            if self.settings.has_gdrive_credentials:
                try:
                    token = self._get_drive_access_token()
                    httpx.delete(
                        f"{GOOGLE_DRIVE_FILES_URL}/{storage_ref}",
                        headers={"Authorization": f"Bearer {token}"},
                        timeout=20.0,
                    )
                except Exception:
                    pass
            return

        path = Path(storage_ref)
        if path.exists():
            path.unlink(missing_ok=True)
