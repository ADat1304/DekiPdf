"""PDFs go to R2 when it is configured. A tiny in-process S3 server stands in for it, so boto3 runs for real."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

import pytest

from app.config import Settings
from app.database import SessionLocal
from app.deps import settings
from app.migrate_to_r2 import migrate
from app.models import PdfDocument, User
from app.routers import documents as documents_module
from app.services.auth_service import encrypt_secret
from app.services.storage_service import PdfStorageService
from test_data_safety import _pdf, _upload
from test_ink_replace import _client


@pytest.fixture
def r2(monkeypatch):
    objects: dict[str, bytes] = {}

    class Handler(BaseHTTPRequestHandler):
        def _reply(self, status, body=b""):
            self.send_response(status)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_PUT(self):
            objects[self.path] = self.rfile.read(int(self.headers["Content-Length"]))
            self._reply(200)

        def do_GET(self):
            if self.path in objects:
                self._reply(200, objects[self.path])
            else:
                self._reply(404, b"<Error><Code>NoSuchKey</Code><Message>gone</Message></Error>")

        def do_DELETE(self):
            objects.pop(self.path, None)
            self._reply(204)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setattr(settings, "storage_mode", "r2")
    # The dashboard shows the endpoint with the bucket name at the end, so that form must work too
    monkeypatch.setattr(settings, "r2_endpoint_url", f"http://127.0.0.1:{server.server_port}/pdfs")
    monkeypatch.setattr(settings, "r2_bucket", "pdfs")
    monkeypatch.setattr(settings, "r2_access_key_id", "key")
    monkeypatch.setattr(settings, "r2_secret_access_key", "secret")
    yield objects
    server.shutdown()
    server.server_close()


def _file(client, doc):
    return client.get(f"/api/v1/documents/{doc['id']}/file")


def _post_pdf(client, content):
    return client.post(
        "/api/v1/documents/upload",
        files={"file": ("a.pdf", content, "application/pdf")},
        data={"has_text_layer": "true", "auto_ocr": "false"},
    )


def test_pdf_is_stored_read_and_deleted_in_r2(r2):
    client = _client()
    content = _pdf()
    doc = _post_pdf(client, content).json()["document"]

    assert doc["storage_type"] == "r2"
    assert list(r2.values()) == [content]
    assert list(r2)[0].startswith("/pdfs/") and not list(r2)[0].startswith("/pdfs/pdfs")
    assert _file(client, doc).content == content

    client.delete(f"/api/v1/documents/{doc['id']}").raise_for_status()
    assert r2 == {}


def test_missing_r2_object_is_404(r2):
    client = _client()
    doc = _upload(client)
    r2.clear()
    assert _file(client, doc).status_code == 404


def test_ocr_of_the_same_pdf_by_two_users_keeps_separate_files(r2, monkeypatch):
    monkeypatch.setattr(documents_module, "is_ocr_available", lambda: True)
    monkeypatch.setattr(documents_module, "run_ocr_on_pdf_bytes", lambda raw: (raw + b"ocr", True))
    content = _pdf()
    clients = [_client(), _client()]
    docs = [_post_pdf(c, content).json()["document"] for c in clients]
    for c, d in zip(clients, docs):
        c.post(f"/api/v1/documents/{d['id']}/ocr").raise_for_status()
    assert len(r2) == 2  # the two files from before the OCR are gone

    clients[0].delete(f"/api/v1/documents/{docs[0]['id']}").raise_for_status()
    assert _file(clients[1], docs[1]).content == content + b"ocr"


def test_upload_over_the_user_storage_limit_is_refused(r2, monkeypatch):
    monkeypatch.setattr(settings, "max_user_storage_mb", 1)
    client = _client()
    big = _pdf() + b"0" * (700 * 1024)
    assert _post_pdf(client, big).status_code == 200
    assert _post_pdf(client, big + b"1").status_code == 413
    assert len(r2) == 1
    assert _post_pdf(_client(), big).status_code == 200  # the limit is per user


def test_drive_import_copies_the_pdf_to_r2(r2, monkeypatch):
    client = _client()
    _connect_drive(client)
    content = _pdf()
    monkeypatch.setattr(PdfStorageService, "download_drive_file", lambda self, i: (content, "b.pdf", "application/pdf"))
    res = client.post("/api/v1/gdrive/import-pdfs", json={"file_ids": ["d1"], "auto_ocr": False})
    doc = res.json()["documents"][0]
    assert doc["storage_type"] == "r2"
    assert _file(client, doc).content == content


def test_r2_without_keys_fails_instead_of_using_the_temporary_disk(r2, monkeypatch):
    monkeypatch.setattr(settings, "r2_secret_access_key", "")
    assert _post_pdf(_client(), _pdf()).status_code == 502


def test_auto_mode_prefers_r2():
    r2_keys = dict(r2_endpoint_url="https://x", r2_bucket="b", r2_access_key_id="k", r2_secret_access_key="s")
    assert Settings(_env_file=None, storage_mode="auto", **r2_keys).resolved_storage_mode == "r2"
    assert Settings(_env_file=None, storage_mode="gdrive", **r2_keys).resolved_storage_mode == "gdrive"


def _connect_drive(client):
    with SessionLocal() as db:
        db.get(User, client.get("/api/v1/auth/me").json()["id"]).gdrive_refresh_token_enc = encrypt_secret("rt")
        db.commit()


def test_migrate_moves_drive_pdfs_and_reports_the_ones_it_cannot_read(r2, monkeypatch):
    client = _client()
    good, lost = _upload(client), _upload(client)
    content = _pdf()
    with SessionLocal() as db:
        for doc, ref in ((good, "drive-good"), (lost, "drive-lost")):
            row = db.get(PdfDocument, doc["id"])
            row.storage_type, row.storage_ref, row.owns_drive_file = "gdrive", ref, False
        db.commit()
    r2.clear()

    def download(self, file_id):
        if file_id != "drive-good":
            raise FileNotFoundError("not on Drive")
        return content, "a.pdf", "application/pdf"

    monkeypatch.setattr(PdfStorageService, "download_drive_file", download)
    with SessionLocal() as db:
        mine = db.query(PdfDocument).filter(PdfDocument.id.in_([good["id"], lost["id"]]))
        moved, failed = migrate(db, mine)

    assert (moved, failed) == (1, 1)
    assert _file(client, good).content == content
    with SessionLocal() as db:
        assert db.get(PdfDocument, good["id"]).storage_type == "r2"
        assert db.get(PdfDocument, lost["id"]).storage_ref == "drive-lost"
