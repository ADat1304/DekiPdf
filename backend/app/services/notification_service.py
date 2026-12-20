"""Daily study reminders delivered as OneSignal web push."""
import asyncio
from datetime import datetime, time, timedelta, timezone
import logging
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.database import SessionLocal
from app.models import NotificationLog, User
from app.services.dashboard_service import get_or_sync_daily_plan

logger = logging.getLogger(__name__)

ONESIGNAL_URL = "https://api.onesignal.com/notifications"
SKIP_WINDOW = timedelta(hours=2)
COPY = {
    "morning": ("Đến giờ ôn bài rồi!", "Hôm nay bạn có {n} bộ thẻ cần ôn"),
    "evening": ("Bạn chưa ôn bài hôm nay", "Còn {n} bộ thẻ đang chờ bạn"),
}


def is_push_configured() -> bool:
    s = get_settings()
    return bool(s.onesignal_app_id.strip() and s.onesignal_rest_api_key.strip())


def send_push(user_id: str, title: str, body: str, url: str) -> bool:
    if not is_push_configured():
        return False
    s = get_settings()
    try:
        res = httpx.post(
            ONESIGNAL_URL,
            headers={"Authorization": f"Key {s.onesignal_rest_api_key.strip()}"},
            json={
                "app_id": s.onesignal_app_id.strip(),
                "target_channel": "push",
                "include_aliases": {"external_id": [user_id]},
                "headings": {"en": title},
                "contents": {"en": body},
                "web_url": url,
            },
            timeout=10,
        )
    except httpx.HTTPError as exc:
        logger.warning("OneSignal request failed: %s", exc)
        return False
    if not res.is_success:
        logger.warning("OneSignal returned %s: %s", res.status_code, res.text[:200])
    return res.is_success


def _process_user(db: Session, user: User, now_utc: datetime) -> int:
    tz = ZoneInfo(user.timezone)
    local = now_utc.astimezone(tz)
    today = local.date()
    sent = 0
    for kind, hhmm in (("morning", user.notify_morning_time), ("evening", user.notify_evening_time)):
        hour, minute = (int(p) for p in hhmm.split(":"))
        target = datetime.combine(today, time(hour, minute), tzinfo=tz)
        if not (target <= local < target + SKIP_WINDOW):
            continue
        exists = (
            db.query(NotificationLog.id)
            .filter_by(user_id=user.id, kind=kind, local_date=today)
            .first()
        )
        if exists:
            continue
        # claim the slot before sending so a concurrent run can never double-send
        log = NotificationLog(user_id=user.id, kind=kind, local_date=today, status="skipped")
        db.add(log)
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
            continue

        plan = get_or_sync_daily_plan(db, user.id, today)
        n = len(plan.deck_ids_json or [])
        if n == 0 or (kind == "evening" and plan.checked_in_at):
            db.commit()
            continue
        title, body = COPY[kind]
        url = f"{get_settings().frontend_base_url.rstrip('/')}/dashboard"
        ok = send_push(user.id, title, body.format(n=n), url)
        log.status = "sent" if ok else "failed"
        db.commit()
        sent += int(ok)
    return sent


def run_due_reminders(db: Session, now_utc: datetime) -> int:
    users = db.query(User).filter(User.notify_enabled.is_(True), User.is_active.is_(True)).all()
    sent = 0
    for user in users:
        try:
            sent += _process_user(db, user, now_utc)
        except Exception:
            db.rollback()
            logger.exception("Reminder failed for user %s", user.id)
    return sent


def should_start_reminder_loop(settings: Settings) -> bool:
    return is_push_configured() and settings.app_env != "test"


def _tick() -> None:
    db = SessionLocal()
    try:
        run_due_reminders(db, datetime.now(timezone.utc))
    finally:
        db.close()


async def reminder_loop(interval_seconds: int = 300) -> None:
    while True:
        try:
            await asyncio.to_thread(_tick)
        except Exception:
            logger.exception("Reminder tick failed")
        await asyncio.sleep(interval_seconds)
