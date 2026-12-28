from functools import lru_cache
import logging
from pathlib import Path
from typing import Literal
import uuid

from app.config import Settings

logger = logging.getLogger("dekipdf")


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
    """Stores PDF files in Cloudflare R2 or on local disk."""

    def __init__(self, settings: Settings):
        self.settings = settings
        self.local_pdf_dir = Path(settings.local_storage_dir) / "pdfs"
        # Copies the removed Google Drive storage left behind, still readable
        self.cache_dir = Path(settings.local_storage_dir) / "cache"
        self.local_pdf_dir.mkdir(parents=True, exist_ok=True)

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
        content: bytes,
    ) -> tuple[Literal["local", "r2"], str]:
        """Store PDF binary and return (storage_type, storage_ref)."""
        if self.settings.resolved_storage_mode == "r2":
            # A fresh key per save: two users with the same PDF must never share, or delete, one object
            key = f"{uuid.uuid4().hex}.pdf"
            self._r2().put_object(
                Bucket=self.settings.r2_bucket.strip(), Key=key, Body=content, ContentType="application/pdf"
            )
            return ("r2", key)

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
        """Load PDF bytes from R2 or local disk."""
        if storage_type == "r2":
            client = self._r2()
            try:
                obj = client.get_object(Bucket=self.settings.r2_bucket.strip(), Key=storage_ref)
            except client.exceptions.NoSuchKey as exc:
                raise FileNotFoundError("Không tìm thấy file PDF trên R2.") from exc
            return obj["Body"].read()

        path = Path(storage_ref)
        if not path.exists():
            for folder in (self.local_pdf_dir, self.cache_dir):
                fallback = folder / f"{file_hash}.pdf"
                if fallback.exists():
                    return fallback.read_bytes()
            raise FileNotFoundError(f"Không tìm thấy file PDF tại {storage_ref}")
        return path.read_bytes()

    def delete_pdf(
        self,
        *,
        storage_type: str,
        storage_ref: str,
    ) -> None:
        """Remove PDF binary from R2 or local disk."""
        if storage_type == "r2":
            try:
                self._r2().delete_object(Bucket=self.settings.r2_bucket.strip(), Key=storage_ref)
            except Exception:
                logger.warning("Could not delete %s from R2", storage_ref, exc_info=True)
            return

        path = Path(storage_ref)
        if path.exists():
            path.unlink(missing_ok=True)

