"""Google Drive is gone, but documents once stored there keep their marks and must stay usable."""
from pathlib import Path

import pytest

from app.config import Settings, validate_production_settings
from app.database import SessionLocal
from app.deps import settings
from app.models import PdfDocument
from test_data_safety import _pdf
from test_ink_replace import _client


def _post(client, content) -> dict:
    res = client.post(
        "/api/v1/documents/upload",
        files={"file": ("a.pdf", content, "application/pdf")},
        data={"total_pages": "2", "has_text_layer": "true"},
    )
    assert res.status_code == 200, res.text
    return res.json()


def _drive_doc(client, content) -> dict:
    doc = _post(client, content)["document"]
    with SessionLocal() as db:
        row = db.get(PdfDocument, doc["id"])
        row.storage_type, row.storage_ref = "gdrive", "old-drive-id"
        db.commit()
    return doc


def test_old_drive_pdf_opens_from_the_copy_on_disk():
    client, content = _client(), _pdf()
    doc = _drive_doc(client, content)
    (Path(settings.local_storage_dir) / "cache" / f"{doc['file_hash']}.pdf").write_bytes(content)
    assert client.get(f"/api/v1/documents/{doc['id']}/file").content == content


def test_old_drive_pdf_without_a_copy_comes_back_by_uploading_it_again():
    client, content = _client(), _pdf()
    doc = _drive_doc(client, content)
    res = client.get(f"/api/v1/documents/{doc['id']}/file")
    assert res.status_code == 404 and "tải lên lại" in res.json()["detail"]

    again = _post(client, content)
    assert again["is_restored"] and again["document"]["id"] == doc["id"]
    assert client.get(f"/api/v1/documents/{doc['id']}/file").content == content


@pytest.mark.parametrize("mode", ["auto", "gdrive"])
def test_leftover_drive_settings_mean_local(mode, monkeypatch):
    for key in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"):
        monkeypatch.setenv(key, "x")
    assert Settings(_env_file=None, storage_mode=mode).resolved_storage_mode == "local"


def test_production_warns_when_pdfs_go_to_local_disk():
    warnings = validate_production_settings(
        Settings(
            _env_file=None,
            app_env="production",
            auth_secret_key="k" * 40,
            cors_origins="https://app.example.com",
            storage_mode="auto",
        )
    )
    assert any("STORAGE_MODE" in w for w in warnings)
