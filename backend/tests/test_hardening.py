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
    monkeypatch.setattr(main_module.settings, "max_upload_mb", 1)
    res = client.post(
        "/api/v1/documents/upload",
        headers=_headers(),
        files={"file": ("big.pdf", b"%PDF-1.4\n" + b"0" * (1024 * 1024 + 1), "application/pdf")},
    )
    assert res.status_code == 413


def test_login_rate_limited():
    codes = [
        client.post("/api/v1/auth/login", json={"email": "nobody@x.io", "password": "wrong-pass"}).status_code
        for _ in range(11)
    ]
    assert codes[:10] == [401] * 10
    assert codes[10] == 429
