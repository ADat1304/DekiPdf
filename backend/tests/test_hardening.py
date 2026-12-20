from fastapi.testclient import TestClient

import app.main as main_module
from app.database import init_db_with_retry
from app.main import app

init_db_with_retry()
client = TestClient(app)


def _headers() -> dict[str, str]:
    body = {"email": "hardening@dekipdf.local", "password": "hardpass123", "display_name": "H"}
    res = client.post("/api/v1/auth/register", json=body)
    if res.status_code != 200:
        res = client.post("/api/v1/auth/login", json=body)
    return {"Authorization": f"Bearer {res.json()['access_token']}"}


def test_upload_rejects_non_pdf():
    res = client.post(
        "/api/v1/documents/upload",
        headers=_headers(),
        files={"file": ("fake.pdf", b"MZ\x90\x00 not a pdf", "application/pdf")},
    )
    assert res.status_code == 400


def test_upload_rejects_oversized(monkeypatch):
    monkeypatch.setattr(main_module.settings, "max_pdf_upload_mb", 1)
    res = client.post(
        "/api/v1/documents/upload",
        headers=_headers(),
        files={"file": ("big.pdf", b"%PDF-1.4\n" + b"0" * (1024 * 1024 + 1), "application/pdf")},
    )
    assert res.status_code == 413



def test_spoofed_forwarded_for_does_not_bypass_auth_limit(monkeypatch):
    monkeypatch.setattr(main_module.settings, "auth_rate_limit_per_minute", 2)
    codes = [
        client.post(
            "/api/v1/auth/login",
            json={"email": "nobody@x.io", "password": "wrong-pass"},
            headers={"X-Forwarded-For": f"198.51.100.{i}"},
        ).status_code
        for i in range(3)
    ]
    assert codes == [401, 401, 429]


def test_note_title_and_content_can_be_edited(monkeypatch, tmp_path):
    monkeypatch.setattr(main_module.settings, "storage_mode", "local")
    monkeypatch.setattr(main_module.settings, "local_storage_dir", str(tmp_path))
    headers = _headers()
    up = client.post(
        "/api/v1/documents/upload",
        headers=headers,
        files={"file": ("note-edit.pdf", b"%PDF-1.4\n%note-edit\n", "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert up.status_code == 200, up.text
    doc_id = up.json()["document"]["id"]
    ann = client.post(
        f"/api/v1/documents/{doc_id}/annotations",
        headers=headers,
        json={
            "page_number": 1,
            "item_type": "note",
            "selected_text": "hihi",
            "user_input": "Cúc cu",
            "anchor_json": {"rects": [], "notePosition": {"x": 0.3, "y": 0.8}},
            "color": "violet",
            "is_flagged": True,
        },
    )
    assert ann.status_code == 200, ann.text

    res = client.patch(
        f"/api/v1/annotations/{ann.json()['id']}",
        headers=headers,
        json={"selected_text": "Tiêu đề mới", "user_input": "Nội dung mới"},
    )

    assert res.status_code == 200, res.text
    assert res.json()["selected_text"] == "Tiêu đề mới"
    assert res.json()["user_input"] == "Nội dung mới"
    assert res.json()["is_flagged"] is True  # untouched fields stay as they were
