"""Rescanning must not drop studied cards, and the app must not destroy the user's own Drive files."""
import io
import json
import uuid

import httpx
from openpyxl import Workbook
import pytest

from app.database import SessionLocal
from app.models import CardStudyProgress, PdfDocument, User
from app.routers import documents as documents_module
from app.services import storage_service
from app.services.auth_service import encrypt_secret
from app.services.storage_service import PdfStorageService
from test_ink_replace import _client


def _pdf() -> bytes:
    return b"%PDF-1.4\n" + uuid.uuid4().bytes


def _upload(client) -> dict:
    return client.post(
        "/api/v1/documents/upload",
        files={"file": ("a.pdf", _pdf(), "application/pdf")},
        data={"total_pages": "2", "has_text_layer": "true", "auto_ocr": "false"},
    ).json()["document"]


# --- Rescan ---


class ScannedDoc:
    def __init__(self):
        self.client = _client()
        self.doc = _upload(self.client)
        ann = self.client.post(
            f"/api/v1/documents/{self.doc['id']}/annotations",
            json={"page_number": 1, "item_type": "highlight", "selected_text": "apple",
                  "user_input": "quả táo", "anchor_json": {}, "is_flagged": True},
        ).json()
        self.item = {"id": ann["id"], "page_number": 1, "item_type": "highlight",
                     "selected_text": "apple", "user_input": "quả táo"}
        assert self.scan()["added_count"] == 1
        self.card_id = self.card_ids()[0]

    def scan(self, preserve_edited=True) -> dict:
        res = self.client.post(
            "/api/v1/extractions/flagged",
            json={"document_id": self.doc["id"], "document_title": "a", "provider": "heuristic",
                  "preserve_edited": preserve_edited, "items": [self.item]},
        )
        assert res.status_code == 200, res.text
        return res.json()

    def card_ids(self) -> list[str]:
        return [d["id"] for d in self.client.get(f"/api/v1/documents/{self.doc['id']}").json()["drafts"]]


@pytest.mark.parametrize("preserve_edited", [True, False])
def test_rescan_keeps_card_saved_in_a_deck(preserve_edited):
    s = ScannedDoc()
    folder = s.client.post("/api/v1/vocab/folders", json={"name": "F"}).json()
    s.client.post(
        f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "deck", "document_id": s.doc["id"]}
    ).raise_for_status()

    result = s.scan(preserve_edited)

    assert s.card_ids() == [s.card_id]
    assert (result["added_count"], result["skipped_edited_count"]) == (0, 1)


def test_rescan_keeps_card_with_study_progress():
    s = ScannedDoc()
    with SessionLocal() as db:
        db.add(CardStudyProgress(card_id=s.card_id, repetitions=2))
        db.commit()
    s.scan()
    assert s.card_ids() == [s.card_id]


def test_rescan_still_replaces_untouched_draft():
    s = ScannedDoc()
    assert s.scan()["added_count"] == 1
    assert len(s.card_ids()) == 1 and s.card_ids() != [s.card_id]


# --- Google Drive ---


class FakeDrive:
    """Google Drive over HTTP: records every request that changes a file."""

    def __init__(self, monkeypatch):
        self.files: dict[str, tuple[bytes, str, str]] = {}
        self.writes: list[tuple[str, str, object]] = []
        monkeypatch.setattr(PdfStorageService, "is_gdrive_enabled", True)
        monkeypatch.setattr(PdfStorageService, "_get_drive_access_token", lambda self: "tok")
        monkeypatch.setattr(PdfStorageService, "download_drive_file", lambda _self, fid: self.files[fid])
        for method in ("post", "patch", "delete"):
            monkeypatch.setattr(storage_service.httpx, method, self._handler(method))

    def _handler(self, method):
        def handle(url, **kwargs):
            file_id = url.rsplit("/", 1)[-1]
            self.writes.append((method, file_id, kwargs.get("json")))
            new_id = f"app-{len(self.writes)}" if method == "post" else file_id
            return httpx.Response(200, json={"id": new_id}, request=httpx.Request(method, url))

        return handle

    def touched(self, file_id) -> list:
        return [(m, body) for m, fid, body in self.writes if fid == file_id]


@pytest.fixture
def drive(monkeypatch):
    return FakeDrive(monkeypatch)


@pytest.fixture
def client():
    client = _client()
    user_id = client.get("/api/v1/auth/me").json()["id"]
    with SessionLocal() as db:
        db.get(User, user_id).gdrive_refresh_token_enc = encrypt_secret("rt")
        db.commit()
    return client


def _import(client, drive, content, name, mime) -> str:
    file_id = f"user-{uuid.uuid4().hex}"
    drive.files[file_id] = (content, name, mime)
    res = client.post("/api/v1/gdrive/import-pdfs", json={"file_ids": [file_id], "auto_ocr": False})
    assert res.status_code == 200, res.text
    return file_id


def _import_pdf(client, drive) -> tuple[str, dict]:
    file_id = _import(client, drive, _pdf(), "luan van.pdf", "application/pdf")
    with SessionLocal() as db:
        doc = db.query(PdfDocument).filter_by(storage_ref=file_id).one()
        return file_id, {"id": doc.id, "file_hash": doc.file_hash, "total_pages": doc.total_pages}


def test_deleting_imported_pdf_leaves_the_original_on_drive(client, drive):
    file_id, doc = _import_pdf(client, drive)
    client.delete(f"/api/v1/documents/{doc['id']}").raise_for_status()
    assert drive.touched(file_id) == []


def test_deleting_uploaded_pdf_moves_the_app_copy_to_trash(client, drive):
    doc = _upload(client)
    client.delete(f"/api/v1/documents/{doc['id']}").raise_for_status()
    assert drive.touched(doc["storage_ref"]) == [("patch", {"trashed": True})]


def _replace_pages(client, doc) -> dict:
    res = client.post(
        f"/api/v1/documents/{doc['id']}/pages",
        files={"file": ("x.pdf", _pdf(), "application/pdf")},
        data={"base_hash": doc["file_hash"], "page_map": json.dumps([1, None])},
    )
    assert res.status_code == 200, res.text
    return res.json()


def _run_ocr(client, doc) -> dict:
    res = client.post(f"/api/v1/documents/{doc['id']}/ocr")
    assert res.status_code == 200, res.text
    return res.json()["document"]


@pytest.mark.parametrize("change", [_replace_pages, _run_ocr])
def test_changing_imported_pdf_leaves_the_original_then_owns_the_new_copy(client, drive, monkeypatch, change):
    monkeypatch.setattr(documents_module, "is_ocr_available", lambda: True)
    monkeypatch.setattr(documents_module, "run_ocr_on_pdf_bytes", lambda _content: (_pdf(), True))
    monkeypatch.setattr(PdfStorageService, "load_pdf", lambda self, **_kw: _pdf())
    file_id, doc = _import_pdf(client, drive)

    changed = change(client, doc)
    assert drive.touched(file_id) == []

    client.delete(f"/api/v1/documents/{doc['id']}").raise_for_status()
    assert drive.touched(file_id) == []
    assert drive.touched(changed["storage_ref"]) == [("patch", {"trashed": True})]


def _xlsx() -> bytes:
    wb = Workbook()
    wb.active.append(["Term", "Definition"])
    wb.active.append(["apple", "quả táo"])
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()


@pytest.mark.parametrize(
    ("name", "mime", "content"),
    [
        ("tu vung.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", _xlsx()),
        ("tu vung.json", "application/json", json.dumps({"cards": [{"term": "a", "definition": "b"}]}).encode()),
    ],
)
def test_imported_deck_never_writes_to_the_original_file(client, drive, name, mime, content):
    file_id = _import(client, drive, content, name, mime)
    deck = client.get("/api/v1/vocab/folders").json()[0]["files"][0]
    client.post(f"/api/v1/vocab/files/{deck['id']}/cards", json={"term": "x", "definition": "y"}).raise_for_status()
    client.delete(f"/api/v1/vocab/files/{deck['id']}").raise_for_status()
    assert drive.touched(file_id) == []


def test_deck_file_written_by_the_app_stays_linked_and_goes_to_trash(client, drive):
    content = json.dumps({"vocab_file_id": "old", "cards": [{"term": "a", "definition": "b"}]}).encode()
    file_id = _import(client, drive, content, "deck.json", "application/json")
    folder = client.get("/api/v1/vocab/folders").json()[0]
    assert folder["files"][0]["drive_file_id"] == file_id
    client.delete(f"/api/v1/vocab/folders/{folder['id']}").raise_for_status()
    assert drive.touched(file_id) == [("patch", {"trashed": True})]
