from datetime import date
from pathlib import Path
import sys
import uuid

from fastapi import HTTPException
from fastapi.testclient import TestClient
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database import SessionLocal, init_db_with_retry
from app.main import app
from app.models import User, UserDailyUsage
from app.services.auth_service import create_access_token
from app.services.rate_limit_service import (
    SlidingWindowLimiter,
    auth_rate_limiter,
    consume_daily_quota,
    enforce_pdf_size_limit,
)


@pytest.fixture
def db_session():
    init_db_with_retry(max_attempts=1)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _seed_user(db) -> User:
    user = User(
        id=str(uuid.uuid4()),
        email=f"rl-{uuid.uuid4().hex[:8]}@example.com",
        display_name="Quota Tester",
        auth_provider="local",
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def test_sliding_window_limiter_blocks_after_limit_and_returns_retry_after():
    now = {"t": 100.0}
    limiter = SlidingWindowLimiter(clock=lambda: now["t"])

    assert limiter.check_and_hit("ip1", limit=2, window_seconds=60) is None
    assert limiter.check_and_hit("ip1", limit=2, window_seconds=60) is None
    retry = limiter.check_and_hit("ip1", limit=2, window_seconds=60)
    assert retry is not None and 1 <= retry <= 60

    # Other key unaffected
    assert limiter.check_and_hit("ip2", limit=2, window_seconds=60) is None

    # After window passes, allowed again
    now["t"] += 61.0
    assert limiter.check_and_hit("ip1", limit=2, window_seconds=60) is None


def test_enforce_pdf_size_limit_returns_413():
    enforce_pdf_size_limit(1024 * 1024, max_mb=2)  # 1MB <= 2MB ok
    with pytest.raises(HTTPException) as exc:
        enforce_pdf_size_limit(3 * 1024 * 1024, max_mb=2)
    assert exc.value.status_code == 413


def test_consume_daily_quota_tracks_per_user_per_day_and_returns_429(db_session):
    user = _seed_user(db_session)
    d1 = date(2026, 12, 16)
    d2 = date(2026, 12, 17)

    assert consume_daily_quota(db_session, user.id, "ai_extract", limit=2, usage_date=d1) == 1
    assert consume_daily_quota(db_session, user.id, "ai_extract", limit=2, usage_date=d1) == 2

    with pytest.raises(HTTPException) as exc:
        consume_daily_quota(db_session, user.id, "ai_extract", limit=2, usage_date=d1)
    assert exc.value.status_code == 429

    # Next day resets cleanly
    assert consume_daily_quota(db_session, user.id, "ai_extract", limit=2, usage_date=d2) == 1

    # Different metric unaffected
    assert consume_daily_quota(db_session, user.id, "ocr", limit=2, usage_date=d1) == 1
    assert db_session.query(UserDailyUsage).filter(UserDailyUsage.user_id == user.id).count() == 3


def test_auth_login_endpoint_enforces_ip_rate_limit(db_session, monkeypatch):
    from app import main as main_module

    auth_rate_limiter.reset()
    monkeypatch.setattr(main_module.settings, "auth_rate_limit_per_minute", 2)

    client = TestClient(app)
    headers = {"X-Forwarded-For": f"203.0.113.{uuid.uuid4().int % 200 + 1}"}
    payload = {"email": "nobody@example.com", "password": "wrongpassword"}

    assert client.post("/api/v1/auth/login", json=payload, headers=headers).status_code == 401
    assert client.post("/api/v1/auth/login", json=payload, headers=headers).status_code == 401
    r3 = client.post("/api/v1/auth/login", json=payload, headers=headers)
    assert r3.status_code == 429
    assert "Retry-After" in r3.headers


def test_upload_endpoint_enforces_pdf_size_and_daily_quota(db_session, monkeypatch):
    from app import main as main_module

    user = _seed_user(db_session)
    token = create_access_token(user.id, user.email)
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})

    # Size limit 1MB -> 1.1MB rejected with 413
    monkeypatch.setattr(main_module.settings, "max_pdf_upload_mb", 1)
    big_pdf = b"%PDF-1.4\n" + (b"0" * (1024 * 1024 + 50))
    r_big = client.post(
        "/api/v1/documents/upload",
        files={"file": ("big.pdf", big_pdf, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert r_big.status_code == 413

    # Daily upload limit = 1 -> 1st new upload succeeds, duplicate restore succeeds without consuming quota, 2nd new upload -> 429
    monkeypatch.setattr(main_module.settings, "max_pdf_upload_mb", 25)
    monkeypatch.setattr(main_module.settings, "daily_upload_limit", 1)

    pdf1 = f"%PDF-1.4\n%{uuid.uuid4().hex}\n".encode()
    pdf2 = f"%PDF-1.4\n%{uuid.uuid4().hex}\n".encode()

    r1 = client.post(
        "/api/v1/documents/upload",
        files={"file": ("one.pdf", pdf1, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert r1.status_code == 200, r1.text

    # Re-uploading identical hash restores without consuming daily quota
    r1_dup = client.post(
        "/api/v1/documents/upload",
        files={"file": ("one.pdf", pdf1, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert r1_dup.status_code == 200 and r1_dup.json()["is_restored"] is True

    # Brand new 2nd PDF hits 429
    r2 = client.post(
        "/api/v1/documents/upload",
        files={"file": ("two.pdf", pdf2, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    assert r2.status_code == 429


def test_ai_extraction_quota_skips_heuristic_and_personal_key_but_limits_server_key(db_session, monkeypatch):
    from app import main as main_module

    user = _seed_user(db_session)
    token = create_access_token(user.id, user.email)
    client = TestClient(app, headers={"Authorization": f"Bearer {token}"})

    monkeypatch.setattr(main_module.settings, "daily_ai_extract_limit", 1)
    monkeypatch.setattr(main_module.settings, "gemini_api_key", "fake-server-key")

    async def fake_extract(payload, cfg):
        from app.schemas import ExtractionResponse, FlashcardDraftItemOut

        return ExtractionResponse(
            batch_id=str(uuid.uuid4()),
            ai_model="gemini-test",
            prompt_version="test",
            flagged_count=1,
            status="completed",
            drafts=[
                FlashcardDraftItemOut(
                    annotation_id="a1",
                    term="resilient",
                    definition="kiên cường",
                    page_number=1,
                    source_type="highlight",
                )
            ],
        )

    import app.routers.flashcards as flashcards_router

    monkeypatch.setattr(flashcards_router, "extract_flagged_items", fake_extract)

    base_req = {
        "document_title": "Test",
        "items": [{"id": "a1", "page_number": 1, "item_type": "highlight", "selected_text": "resilient"}],
    }

    # Heuristic mode does NOT consume server AI quota
    r_heur = client.post("/api/v1/extractions/flagged", json={**base_req, "provider": "heuristic"})
    assert r_heur.status_code == 200

    # Personal API key does NOT consume server AI quota
    r_personal = client.post(
        "/api/v1/extractions/flagged",
        json={**base_req, "provider": "gemini", "api_key": "user-own-key"},
    )
    assert r_personal.status_code == 200

    # Server key consumes quota: 1st succeeds, 2nd returns 429
    r_srv1 = client.post("/api/v1/extractions/flagged", json={**base_req, "provider": "gemini"})
    assert r_srv1.status_code == 200
    r_srv2 = client.post("/api/v1/extractions/flagged", json={**base_req, "provider": "gemini"})
    assert r_srv2.status_code == 429
