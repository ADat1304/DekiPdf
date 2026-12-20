from datetime import date, datetime, timezone
import uuid

import pytest

from app.database import SessionLocal, init_db_with_retry
from app.models import DailyStudyPlan, NotificationLog, User
from app.services import notification_service
from tests.test_dashboard import _seed_user_and_deck

DAY = date(2026, 12, 21)


def _utc(hour: int, minute: int = 5, day: int = 21) -> datetime:
    return datetime(2026, 12, day, hour, minute, tzinfo=timezone.utc)


@pytest.fixture
def db():
    init_db_with_retry(max_attempts=1)
    session = SessionLocal()
    # other tests share this DB: only users created here may be opted in
    session.query(User).update({User.notify_enabled: False})
    session.commit()
    try:
        yield session
    finally:
        session.close()


@pytest.fixture
def sent(monkeypatch):
    class Calls(list):
        result = {"ok": True}

    calls = Calls()
    result = calls.result = {"ok": True}

    def fake_send(user_id, title, body, url):
        calls.append({"user_id": user_id, "title": title, "body": body, "url": url})
        return result["ok"]

    monkeypatch.setattr(notification_service, "send_push", fake_send)
    return calls


def _user(db, tz="Asia/Ho_Chi_Minh", with_deck=True, review_date=DAY, enabled=True) -> str:
    if with_deck:
        user_id, vf, _ = _seed_user_and_deck(db)
        vf.next_review_date = review_date
    else:
        user_id = str(uuid.uuid4())
        db.add(User(id=user_id, email=f"n-{user_id[:8]}@example.com", display_name="N", auth_provider="local"))
    db.flush()
    user = db.get(User, user_id)
    user.notify_enabled = enabled
    user.timezone = tz
    db.commit()
    return user_id


def _logs(db, user_id, kind=None):
    q = db.query(NotificationLog).filter(NotificationLog.user_id == user_id)
    if kind:
        q = q.filter(NotificationLog.kind == kind)
    return q.all()


def test_before_morning_time_sends_nothing(db, sent):
    _user(db)
    assert notification_service.run_due_reminders(db, _utc(0, 30)) == 0
    assert sent == []


def test_morning_sent_once(db, sent):
    uid = _user(db)
    assert notification_service.run_due_reminders(db, _utc(1)) == 1
    assert sent[0]["user_id"] == uid
    assert sent[0]["title"] == "Đến giờ ôn bài rồi!"
    assert sent[0]["body"] == "Hôm nay bạn có 1 bộ thẻ cần ôn"
    assert sent[0]["url"].endswith("/dashboard")
    assert notification_service.run_due_reminders(db, _utc(1, 10)) == 0
    logs = _logs(db, uid, "morning")
    assert len(logs) == 1 and logs[0].status == "sent"


def test_timezone_local_date(db, sent):
    uid = _user(db, tz="America/New_York")
    assert notification_service.run_due_reminders(db, _utc(13)) == 1
    assert _logs(db, uid, "morning")[0].local_date == DAY


def test_no_due_decks_skipped(db, sent):
    uid = _user(db, with_deck=False)
    assert notification_service.run_due_reminders(db, _utc(1)) == 0
    assert sent == []
    assert _logs(db, uid, "morning")[0].status == "skipped"


def test_evening_not_sent_when_checked_in(db, sent):
    uid = _user(db)
    from app.services.dashboard_service import get_or_sync_daily_plan

    plan = get_or_sync_daily_plan(db, uid, DAY)
    plan.checked_in_at = datetime(2026, 12, 21, 3, 0)
    db.commit()
    notification_service.run_due_reminders(db, _utc(14))
    assert sent == []
    assert _logs(db, uid, "evening")[0].status == "skipped"


def test_evening_sent_when_not_checked_in(db, sent):
    uid = _user(db)
    assert notification_service.run_due_reminders(db, _utc(14)) == 1
    assert sent[0]["title"] == "Bạn chưa ôn bài hôm nay"
    assert sent[0]["body"] == "Còn 1 bộ thẻ đang chờ bạn"
    assert _logs(db, uid, "evening")[0].status == "sent"


def test_past_skip_window_not_sent(db, sent):
    uid = _user(db)
    assert notification_service.run_due_reminders(db, _utc(8, 0)) == 0
    assert _logs(db, uid, "morning") == []


def test_push_failure_logged_failed(db, sent):
    uid = _user(db)
    sent.result["ok"] = False
    assert notification_service.run_due_reminders(db, _utc(1)) == 0
    assert _logs(db, uid, "morning")[0].status == "failed"
    notification_service.run_due_reminders(db, _utc(1, 10))
    assert len(sent) == 1


def test_disabled_user_never_sent(db, sent):
    _user(db, enabled=False)
    assert notification_service.run_due_reminders(db, _utc(1)) == 0
    assert sent == []


def test_one_user_error_does_not_block_others(db, sent, monkeypatch):
    bad = _user(db)
    good = _user(db)
    real = notification_service.get_or_sync_daily_plan

    def flaky(session, user_id, study_date):
        if user_id == bad:
            raise RuntimeError("boom")
        return real(session, user_id, study_date)

    monkeypatch.setattr(notification_service, "get_or_sync_daily_plan", flaky)
    notification_service.run_due_reminders(db, _utc(1))
    assert [c["user_id"] for c in sent] == [good]


def test_send_push_without_config_returns_false(monkeypatch):
    import httpx

    def no_http(*a, **k):
        raise AssertionError("HTTP must not be called")

    monkeypatch.setattr(httpx, "post", no_http)
    monkeypatch.setattr(httpx.Client, "post", no_http)
    assert notification_service.send_push("u1", "t", "b", "http://x/dashboard") is False


def test_loop_not_started_in_test_env():
    from app.config import get_settings

    assert notification_service.should_start_reminder_loop(get_settings()) is False


def test_loop_survives_tick_error(monkeypatch):
    import asyncio

    calls = {"run": 0, "sleep": 0}

    def boom(db, now):
        calls["run"] += 1
        raise RuntimeError("db down")

    async def fake_sleep(_):
        calls["sleep"] += 1
        if calls["sleep"] >= 2:
            raise asyncio.CancelledError

    monkeypatch.setattr(notification_service, "run_due_reminders", boom)
    monkeypatch.setattr(notification_service.asyncio, "sleep", fake_sleep)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(notification_service.reminder_loop(0))
    assert calls["run"] == 2


def _client_and_headers():
    from fastapi.testclient import TestClient

    from app.main import app
    from tests.test_api import _auth_headers_for

    return TestClient(app), _auth_headers_for(f"notif-{uuid.uuid4().hex[:8]}@example.com")


SETTINGS_URL = "/api/v1/notifications/settings"


def test_get_settings_defaults():
    client, headers = _client_and_headers()
    body = client.get(SETTINGS_URL, headers=headers).json()
    assert body["enabled"] is False
    assert body["morning_time"] == "08:00"
    assert body["evening_time"] == "21:00"
    assert body["timezone"] == "Asia/Ho_Chi_Minh"
    assert body["push_configured"] is False


def test_put_settings_roundtrip():
    client, headers = _client_and_headers()
    payload = {"enabled": True, "morning_time": "07:15", "evening_time": "22:30", "timezone": "Europe/Paris"}
    res = client.put(SETTINGS_URL, headers=headers, json=payload)
    assert res.status_code == 200
    body = client.get(SETTINGS_URL, headers=headers).json()
    assert {k: body[k] for k in payload} == payload


def test_put_invalid_time_422():
    client, headers = _client_and_headers()
    payload = {"enabled": True, "morning_time": "25:00", "evening_time": "21:00", "timezone": "Asia/Ho_Chi_Minh"}
    assert client.put(SETTINGS_URL, headers=headers, json=payload).status_code == 422


def test_put_invalid_timezone_422():
    client, headers = _client_and_headers()
    payload = {"enabled": True, "morning_time": "08:00", "evening_time": "21:00", "timezone": "Mars/Base"}
    assert client.put(SETTINGS_URL, headers=headers, json=payload).status_code == 422
    assert client.get(SETTINGS_URL, headers=headers).json()["enabled"] is False


def test_test_push_503_when_unconfigured():
    client, headers = _client_and_headers()
    res = client.post("/api/v1/notifications/test", headers=headers)
    assert res.status_code == 503
    assert res.json()["detail"] == "Chưa cấu hình OneSignal"


def test_settings_requires_auth():
    client, _ = _client_and_headers()
    assert client.get(SETTINGS_URL).status_code == 401
