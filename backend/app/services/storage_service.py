from dataclasses import dataclass
from functools import lru_cache
import json
import logging
from pathlib import Path
from typing import Literal
import uuid

import httpx

from app.config import Settings

logger = logging.getLogger("dekipdf")

GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
GOOGLE_DRIVE_UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files"
GOOGLE_DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"
GOOGLE_DRIVE_ABOUT_URL = "https://www.googleapis.com/drive/v3/about"
GOOGLE_DRIVE_OAUTH_SCOPE = (
    "https://www.googleapis.com/auth/drive.file "
    "https://www.googleapis.com/auth/drive.readonly"
)


@dataclass(frozen=True)
class DriveCredentials:
    refresh_token: str
    root_folder_id: str = ""


@lru_cache
def _r2_client(endpoint_url: str, access_key_id: str, secret_access_key: str):
    # Imported here so installs without R2 do not pay its memory
    from boto3.session import Session
    from botocore.config import Config

    return Session().client(
        "s3",
        endpoint_url=endpoint_url,
        aws_access_key_id=access_key_id,
        aws_secret_access_key=secret_access_key,
        region_name="auto",
        config=Config(
            connect_timeout=10,
            read_timeout=60,
            s3={"addressing_style": "path"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


class PdfStorageService:
    """Stores PDF files in Cloudflare R2, Google Drive (with local cache) or on local disk."""

    def __init__(self, settings: Settings, drive_creds: DriveCredentials | None = None):
        self.settings = settings
        self.drive_creds = drive_creds
        self.base_dir = Path(settings.local_storage_dir)
        self.local_pdf_dir = self.base_dir / "pdfs"
        self.cache_dir = self.base_dir / "cache"
        self.vocab_dir = self.base_dir / "vocab_files"
        self.local_pdf_dir.mkdir(parents=True, exist_ok=True)
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self.vocab_dir.mkdir(parents=True, exist_ok=True)

    @property
    def is_gdrive_enabled(self) -> bool:
        if self.drive_creds and self.drive_creds.refresh_token.strip():
            return self.settings.has_gdrive_oauth_client
        # In R2 mode the server Drive still holds older PDFs and the deck JSON copies
        return self.settings.resolved_storage_mode != "local" and self.settings.has_gdrive_credentials

    @property
    def _effective_refresh_token(self) -> str:
        if self.drive_creds and self.drive_creds.refresh_token.strip():
            return self.drive_creds.refresh_token.strip()
        return self.settings.google_refresh_token.strip()

    @property
    def _effective_root_folder_id(self) -> str:
        if self.drive_creds and self.drive_creds.refresh_token.strip():
            return self.drive_creds.root_folder_id.strip()
        return self.settings.google_drive_folder_id.strip()

    def _get_drive_access_token(self) -> str:
        refresh_token = self._effective_refresh_token
        if not (self.settings.has_gdrive_oauth_client and refresh_token):
            raise RuntimeError(
                "Thiếu thông số Google Drive (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / Refresh Token)."
            )
        resp = httpx.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": self.settings.google_client_id.strip(),
                "client_secret": self.settings.google_client_secret.strip(),
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
            timeout=20.0,
        )
        if resp.is_error:
            try:
                err_data = resp.json()
                err_code = err_data.get("error", "")
                err_desc = err_data.get("error_description", "")
            except Exception:
                err_code = str(resp.status_code)
                err_desc = resp.text[:200]
            if err_code == "unauthorized_client":
                raise RuntimeError(
                    "Google OAuth báo 'unauthorized_client': Refresh Token không khớp với Client ID / Client Secret "
                    "(trên OAuth Playground nhớ tick 'Use your own OAuth credentials' và nhập Client ID/Secret TRƯỚC khi bấm Authorize APIs)."
                )
            raise RuntimeError(f"Google OAuth lỗi ({err_code}): {err_desc}")
        token = resp.json().get("access_token")
        if not token:
            raise RuntimeError("Không lấy được access_token từ Google OAuth2.")
        return str(token)

    def _r2(self):
        if not self.settings.has_r2_credentials:
            raise RuntimeError(
                "Thiếu cấu hình R2 (R2_ENDPOINT_URL / R2_BUCKET / R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY)."
            )
        # The Cloudflare dashboard shows the endpoint with the bucket name appended
        endpoint = self.settings.r2_endpoint_url.strip().rstrip("/").removesuffix(f"/{self.settings.r2_bucket.strip()}")
        return _r2_client(
            endpoint, self.settings.r2_access_key_id.strip(), self.settings.r2_secret_access_key.strip()
        )

    def save_pdf(
        self,
        *,
        file_hash: str,
        file_name: str,
        content: bytes,
    ) -> tuple[Literal["local", "gdrive", "r2"], str]:
        """Store PDF binary and return (storage_type, storage_ref)."""
        if self.settings.resolved_storage_mode == "r2":
            # A fresh key per save: two users with the same PDF must never share, or delete, one object
            key = f"{uuid.uuid4().hex}.pdf"
            self._r2().put_object(
                Bucket=self.settings.r2_bucket.strip(), Key=key, Body=content, ContentType="application/pdf"
            )
            return ("r2", key)

        if self.is_gdrive_enabled:
            token = self._get_drive_access_token()
            metadata: dict[str, object] = {"name": f"{file_hash[:12]}_{file_name}"}
            folder_id = self._effective_root_folder_id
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
        """Load PDF bytes from R2, local cache/disk or Google Drive."""
        if storage_type == "r2":
            client = self._r2()
            try:
                obj = client.get_object(Bucket=self.settings.r2_bucket.strip(), Key=storage_ref)
            except client.exceptions.NoSuchKey as exc:
                raise FileNotFoundError("Không tìm thấy file PDF trên R2.") from exc
            return obj["Body"].read()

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

    def _trash_drive_file(self, file_id: str | None) -> None:
        """Move a Drive file or folder to the trash, where the user can still get it back."""
        if not (file_id and self.is_gdrive_enabled):
            return
        try:
            httpx.patch(
                f"{GOOGLE_DRIVE_FILES_URL}/{file_id}",
                headers={"Authorization": f"Bearer {self._get_drive_access_token()}"},
                json={"trashed": True},
                timeout=20.0,
            )
        except Exception:
            pass

    def delete_pdf(
        self,
        *,
        file_hash: str,
        storage_type: str,
        storage_ref: str,
        owns_drive_file: bool,
    ) -> None:
        """Remove PDF binary from cache / local disk, and trash its Drive file if the app made it."""
        if storage_type == "r2":
            try:
                self._r2().delete_object(Bucket=self.settings.r2_bucket.strip(), Key=storage_ref)
            except Exception:
                logger.warning("Could not delete %s from R2", storage_ref, exc_info=True)
            return

        cache_file = self.cache_dir / f"{file_hash}.pdf"
        if cache_file.exists():
            cache_file.unlink(missing_ok=True)

        if storage_type == "gdrive":
            if owns_drive_file:
                self._trash_drive_file(storage_ref)
            return

        path = Path(storage_ref)
        if path.exists():
            path.unlink(missing_ok=True)

    # --- Google Drive Folder & Vocab JSON Sync ---

    def create_drive_folder(self, name: str, parent_folder_id: str | None = None) -> str | None:
        """Create a subfolder in Google Drive when gdrive mode is active. Returns drive_folder_id or None."""
        if not self.is_gdrive_enabled:
            return None

        token = self._get_drive_access_token()
        metadata: dict[str, object] = {
            "name": name,
            "mimeType": "application/vnd.google-apps.folder",
        }
        parent = (parent_folder_id or self._effective_root_folder_id).strip()
        if parent:
            metadata["parents"] = [parent]

        resp = httpx.post(
            GOOGLE_DRIVE_FILES_URL,
            params={"fields": "id"},
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            json=metadata,
            timeout=20.0,
        )
        resp.raise_for_status()
        return str(resp.json()["id"])

    def sync_vocab_file_json(
        self,
        *,
        vocab_file_id: str,
        file_name: str,
        payload: dict[str, object],
        parent_drive_folder_id: str | None = None,
        existing_drive_file_id: str | None = None,
    ) -> tuple[str | None, str | None]:
        """Save vocab list JSON locally and sync to Google Drive if configured.

        Returns (drive_file_id, warning_message).
        """
        raw_bytes = json.dumps(payload, ensure_ascii=False, indent=2).encode("utf-8")
        (self.vocab_dir / f"{vocab_file_id}.json").write_bytes(raw_bytes)

        if not self.is_gdrive_enabled:
            return (existing_drive_file_id, None)

        try:
            token = self._get_drive_access_token()
            safe_name = f"{file_name.strip() or 'vocab'}.json"

            if existing_drive_file_id:
                resp = httpx.patch(
                    f"{GOOGLE_DRIVE_UPLOAD_URL}/{existing_drive_file_id}",
                    params={"uploadType": "media", "fields": "id"},
                    headers={
                        "Authorization": f"Bearer {token}",
                        "Content-Type": "application/json; charset=UTF-8",
                    },
                    content=raw_bytes,
                    timeout=30.0,
                )
                if resp.status_code == 200:
                    return (str(resp.json().get("id", existing_drive_file_id)), None)
                # If file was deleted on Drive (404), fall through to recreate it
                if resp.status_code != 404:
                    resp.raise_for_status()

            metadata: dict[str, object] = {"name": safe_name}
            parent = (parent_drive_folder_id or self._effective_root_folder_id).strip()
            if parent:
                metadata["parents"] = [parent]

            boundary = f"dekipdf_vocab_{uuid.uuid4().hex}"
            meta_bytes = json.dumps(metadata, ensure_ascii=False).encode("utf-8")
            body = (
                f"--{boundary}\r\n"
                "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            ).encode("utf-8") + meta_bytes + (
                f"\r\n--{boundary}\r\n"
                "Content-Type: application/json; charset=UTF-8\r\n\r\n"
            ).encode("utf-8") + raw_bytes + f"\r\n--{boundary}--\r\n".encode("utf-8")

            resp = httpx.post(
                GOOGLE_DRIVE_UPLOAD_URL,
                params={"uploadType": "multipart", "fields": "id"},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                content=body,
                timeout=30.0,
            )
            resp.raise_for_status()
            return (str(resp.json()["id"]), None)
        except Exception as exc:
            return (existing_drive_file_id, f"Đã lưu vào MySQL nhưng chưa đồng bộ được Google Drive: {exc}")

    def delete_vocab_file_storage(self, vocab_file_id: str, drive_file_id: str | None) -> None:
        local_json = self.vocab_dir / f"{vocab_file_id}.json"
        if local_json.exists():
            local_json.unlink(missing_ok=True)
        self._trash_drive_file(drive_file_id)

    def delete_drive_folder(self, drive_folder_id: str | None) -> None:
        self._trash_drive_file(drive_folder_id)

    # --- Per-User Google Drive OAuth2 Helpers ---

    def exchange_oauth_code(self, code: str, redirect_uri: str) -> tuple[str, str | None]:
        """Exchange Google OAuth authorization code for (access_token, refresh_token)."""
        resp = httpx.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": self.settings.google_client_id.strip(),
                "client_secret": self.settings.google_client_secret.strip(),
                "redirect_uri": redirect_uri,
                "grant_type": "authorization_code",
            },
            timeout=20.0,
        )
        if resp.is_error:
            raise RuntimeError(f"Đổi mã OAuth Google thất bại ({resp.status_code}): {resp.text[:200]}")
        data = resp.json()
        access_token = str(data.get("access_token") or "").strip()
        refresh_token = str(data.get("refresh_token") or "").strip() or None
        if not access_token:
            raise RuntimeError("Google không trả về access_token.")
        return (access_token, refresh_token)

    def ensure_user_root_folder(self, access_token: str, folder_name: str = "DekiPdf") -> str:
        """Find or create the app-owned root folder on the user's Google Drive."""
        q = (
            f"name='{folder_name}' and "
            "mimeType='application/vnd.google-apps.folder' and trashed=false"
        )
        list_resp = httpx.get(
            GOOGLE_DRIVE_FILES_URL,
            params={"q": q, "fields": "files(id,name)", "pageSize": 1},
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=20.0,
        )
        if list_resp.status_code == 200:
            files = list_resp.json().get("files") or []
            if files and files[0].get("id"):
                return str(files[0]["id"])

        create_resp = httpx.post(
            GOOGLE_DRIVE_FILES_URL,
            params={"fields": "id"},
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": "application/json",
            },
            json={
                "name": folder_name,
                "mimeType": "application/vnd.google-apps.folder",
            },
            timeout=20.0,
        )
        create_resp.raise_for_status()
        return str(create_resp.json()["id"])

    def fetch_drive_user_email(self, access_token: str) -> str | None:
        """Read connected Google Drive account email using drive.file token."""
        try:
            resp = httpx.get(
                GOOGLE_DRIVE_ABOUT_URL,
                params={"fields": "user(emailAddress)"},
                headers={"Authorization": f"Bearer {access_token}"},
                timeout=15.0,
            )
            if resp.status_code == 200:
                email = (resp.json().get("user") or {}).get("emailAddress")
                return str(email).strip() if email else None
        except Exception:
            return None
        return None

    def revoke_oauth_token(self, token: str) -> None:
        try:
            httpx.post(GOOGLE_REVOKE_URL, params={"token": token}, timeout=10.0)
        except Exception:
            pass

    def get_fresh_access_token(self) -> str:
        """Return a fresh Google Drive OAuth2 access token for the active credentials."""
        return self._get_drive_access_token()

    def download_drive_file(self, drive_file_id: str) -> tuple[bytes, str, str]:
        """Download a file's (bytes, file_name, mime_type) from Google Drive using active OAuth token."""
        token = self._get_drive_access_token()
        meta_resp = httpx.get(
            f"{GOOGLE_DRIVE_FILES_URL}/{drive_file_id}",
            params={"fields": "id,name,mimeType"},
            headers={"Authorization": f"Bearer {token}"},
            timeout=20.0,
        )
        if meta_resp.status_code == 404:
            raise FileNotFoundError("Không tìm thấy file trên Google Drive (hoặc chưa được cấp quyền qua Picker).")
        meta_resp.raise_for_status()
        meta = meta_resp.json()
        file_name = str(meta.get("name") or f"{drive_file_id}.pdf").strip()
        mime_type = str(meta.get("mimeType") or "application/pdf").strip()

        dl_resp = httpx.get(
            f"{GOOGLE_DRIVE_FILES_URL}/{drive_file_id}",
            params={"alt": "media"},
            headers={"Authorization": f"Bearer {token}"},
            timeout=60.0,
        )
        dl_resp.raise_for_status()
        return dl_resp.content, file_name, mime_type

    def list_drive_folder_pdfs(self, folder_id: str) -> list[dict[str, str]]:
        """List accessible PDF files directly inside a Google Drive folder."""
        token = self._get_drive_access_token()
        q = (
            f"'{folder_id}' in parents and "
            "mimeType='application/pdf' and trashed=false"
        )
        resp = httpx.get(
            GOOGLE_DRIVE_FILES_URL,
            params={
                "q": q,
                "fields": "files(id,name,mimeType)",
                "orderBy": "modifiedTime desc",
                "pageSize": 50,
                "includeItemsFromAllDrives": "true",
                "supportsAllDrives": "true",
            },
            headers={"Authorization": f"Bearer {token}"},
            timeout=20.0,
        )
        resp.raise_for_status()
        raw_files = resp.json().get("files") or []
        return [
            {
                "id": str(item["id"]),
                "name": str(item.get("name") or "document.pdf"),
                "mimeType": str(item.get("mimeType") or "application/pdf"),
            }
            for item in raw_files
            if item.get("id")
        ]

    def save_or_update_drive_pdf(self, *, file_name: str, content: bytes) -> tuple[str, str]:
        """Upload or update an annotated PDF inside the user's root Drive folder."""
        token = self._get_drive_access_token()
        folder_id = self._effective_root_folder_id
        safe_name = file_name.replace("'", "\\'")
        q = f"name='{safe_name}' and mimeType='application/pdf' and trashed=false"
        if folder_id:
            q = f"'{folder_id}' in parents and {q}"

        existing_id: str | None = None
        list_resp = httpx.get(
            GOOGLE_DRIVE_FILES_URL,
            params={"q": q, "fields": "files(id)", "pageSize": 1},
            headers={"Authorization": f"Bearer {token}"},
            timeout=20.0,
        )
        if list_resp.status_code == 200:
            files = list_resp.json().get("files") or []
            if files and files[0].get("id"):
                existing_id = str(files[0]["id"])

        if existing_id:
            upd = httpx.patch(
                f"{GOOGLE_DRIVE_UPLOAD_URL}/{existing_id}",
                params={"uploadType": "media", "fields": "id"},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": "application/pdf",
                },
                content=content,
                timeout=60.0,
            )
            upd.raise_for_status()
            drive_id = str(upd.json().get("id") or existing_id)
        else:
            metadata: dict[str, object] = {"name": file_name}
            if folder_id:
                metadata["parents"] = [folder_id]
            boundary = f"dekipdf_ann_{uuid.uuid4().hex}"
            meta_bytes = json.dumps(metadata, ensure_ascii=False).encode("utf-8")
            body = (
                f"--{boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"
            ).encode("utf-8") + meta_bytes + (
                f"\r\n--{boundary}\r\nContent-Type: application/pdf\r\n\r\n"
            ).encode("utf-8") + content + f"\r\n--{boundary}--\r\n".encode("utf-8")
            create_resp = httpx.post(
                GOOGLE_DRIVE_UPLOAD_URL,
                params={"uploadType": "multipart", "fields": "id"},
                headers={
                    "Authorization": f"Bearer {token}",
                    "Content-Type": f"multipart/related; boundary={boundary}",
                },
                content=body,
                timeout=60.0,
            )
            create_resp.raise_for_status()
            drive_id = str(create_resp.json()["id"])

        return drive_id, f"https://drive.google.com/file/d/{drive_id}/view"

    def list_drive_folder_items(self, folder_id: str) -> list[dict[str, str]]:
        """List PDFs, JSON/XLSX flashcard files, and subfolders inside a Google Drive folder."""
        token = self._get_drive_access_token()
        q = (
            f"'{folder_id}' in parents and trashed=false and ("
            "mimeType='application/pdf' or "
            "mimeType='application/json' or "
            "mimeType='text/plain' or "
            "mimeType='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' or "
            "mimeType='application/vnd.google-apps.folder'"
            ")"
        )
        resp = httpx.get(
            GOOGLE_DRIVE_FILES_URL,
            params={
                "q": q,
                "fields": "files(id,name,mimeType)",
                "orderBy": "modifiedTime desc",
                "pageSize": 100,
                "includeItemsFromAllDrives": "true",
                "supportsAllDrives": "true",
            },
            headers={"Authorization": f"Bearer {token}"},
            timeout=20.0,
        )
        resp.raise_for_status()
        raw_files = resp.json().get("files") or []
        return [
            {
                "id": str(item["id"]),
                "name": str(item.get("name") or ""),
                "mimeType": str(item.get("mimeType") or ""),
            }
            for item in raw_files
            if item.get("id")
        ]
