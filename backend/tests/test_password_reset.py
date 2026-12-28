import re
import uuid

from fastapi.testclient import TestClient
import httpx
import pytest

from app.config import get_settings
from app.database import SessionLocal, init_db_with_retry
from app.main import app
from app.models import User
from app.services import email_service
from app.services.auth_service import create_oauth_state, create_password_reset_token

init_db_with_retry()
client = TestClient(app)
FORGOT = "/api/v1/auth/forgot-password"
RESET = "/api/v1/auth/reset-password"


@pytest.fixture
def outbox(monkeypatch):
    """Turn email on and collect what would go to the mail script."""
    settings = get_settings()
    monkeypatch.setattr(settings, "mail_script_url", "https://script.example/exec")
    monkeypatch.setattr(settings, "mail_script_secret", "test-secret")
    monkeypatch.setattr(settings, "frontend_base_url", "https://front.example/")
    sent: list[dict] = []

    def fake_post(url, *, json, timeout, follow_redirects):
        assert url == "https://script.example/exec"
        assert json["secret"] == "test-secret"
        assert follow_redirects
        sent.append(json)
        return httpx.Response(200, text="ok")

    monkeypatch.setattr(email_service.httpx, "post", fake_post)
    return sent


def _register(password: str = "oldpass1") -> tuple[str, dict[str, str]]:
    email = f"reset_{uuid.uuid4().hex[:10]}@example.com"
    res = client.post("/api/v1/auth/register", json={"email": email, "password": password, "display_name": "R"})
    assert res.status_code == 200
    return email, {"Authorization": f"Bearer {res.json()['access_token']}"}


def _token_from(mail: dict) -> str:
    match = re.search(r"https://front\.example/reset-password#token=([\w.-]+)", mail["text"])
    assert match, mail["text"]
    assert match.group(0) in mail["html"]
    return match.group(1)


def _login(email: str, password: str) -> int:
    return client.post("/api/v1/auth/login", json={"email": email, "password": password}).status_code


def test_reset_changes_password_once_and_ends_old_sessions(outbox):
    email, old_session = _register()
    assert client.post(FORGOT, json={"email": f"  {email.upper()} "}).status_code == 204
    assert [m["to"] for m in outbox] == [email]
    token = _token_from(outbox[0])

    assert client.post(RESET, json={"token": token, "password": "short"}).status_code == 422
    done = client.post(RESET, json={"token": token, "password": "newpass1"})
    assert done.status_code == 200, done.text
    new_session = {"Authorization": f"Bearer {done.json()['access_token']}"}

    assert _login(email, "oldpass1") == 401
    assert _login(email, "newpass1") == 200
    assert client.get("/api/v1/auth/me", headers=old_session).status_code == 401
    assert client.get("/api/v1/auth/me", headers=new_session).status_code == 200
    # the link works once
    assert client.post(RESET, json={"token": token, "password": "another1"}).status_code == 400
    assert _login(email, "newpass1") == 200


def test_unknown_and_unreachable_addresses_get_the_same_reply_and_no_mail(outbox):
    assert client.post(FORGOT, json={"email": "nobody@example.com"}).status_code == 204
    # demo@/owner@dekipdf.local cannot receive mail: do not spend the daily quota on bounces
    assert client.post(FORGOT, json={"email": "owner@dekipdf.local"}).status_code == 204
    assert outbox == []


def test_account_made_with_google_can_set_its_first_password(outbox):
    email = f"google_{uuid.uuid4().hex[:10]}@example.com"
    with SessionLocal() as db:
        db.add(User(email=email, display_name="G", google_sub=uuid.uuid4().hex, auth_provider="google"))
        db.commit()
    client.post(FORGOT, json={"email": email})
    token = _token_from(outbox[0])
    assert client.post(RESET, json={"token": token, "password": "firstpass"}).status_code == 200
    assert _login(email, "firstpass") == 200


def test_signed_tokens_only_work_for_their_own_purpose(outbox):
    email, session = _register()
    with SessionLocal() as db:
        user = db.query(User).filter_by(email=email).one()
        reset = create_password_reset_token(user.id, user.password_hash)
        expired = create_password_reset_token(user.id, user.password_hash, ttl_minutes=-1)
        drive_state = create_oauth_state(user.id, "http://localhost:5173")

    for token in (reset, drive_state):
        assert client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {token}"}).status_code == 401
    access = session["Authorization"].split(" ")[1]
    for token in (expired, drive_state, access, "not-a-real-token"):
        assert client.post(RESET, json={"token": token, "password": "newpass1"}).status_code == 400
    assert _login(email, "oldpass1") == 200


def test_requests_are_limited_per_email(outbox):
    email, _ = _register()
    assert [client.post(FORGOT, json={"email": email}).status_code for _ in range(4)] == [204, 204, 204, 429]
    assert len(outbox) == 3


def test_says_so_when_email_is_not_configured(monkeypatch):
    monkeypatch.setattr(get_settings(), "mail_script_url", "")
    assert client.post(FORGOT, json={"email": "nobody@example.com"}).status_code == 503


def test_provider_failure_does_not_reach_the_visitor(outbox, monkeypatch):
    email, _ = _register()

    def down(*args, **kwargs):
        raise httpx.ConnectError("down")

    monkeypatch.setattr(email_service.httpx, "post", down)
    assert client.post(FORGOT, json={"email": email}).status_code == 204


def test_google_error_page_is_logged_although_it_is_a_200(outbox, monkeypatch, caplog):
    page = httpx.Response(200, text="<html>Sorry, unable to open the file</html>")
    monkeypatch.setattr(email_service.httpx, "post", lambda *args, **kwargs: page)
    email_service.send_password_reset("a@example.com", "token")
    assert "Mail script returned 200" in caplog.text
