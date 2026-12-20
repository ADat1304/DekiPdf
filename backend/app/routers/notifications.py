from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.deps import get_current_user
from app.models import User
from app.schemas import NotificationSettingsIn, NotificationSettingsOut
from app.services.notification_service import is_push_configured, send_push

router = APIRouter()


def _settings_out(user: User) -> NotificationSettingsOut:
    return NotificationSettingsOut(
        enabled=user.notify_enabled,
        morning_time=user.notify_morning_time,
        evening_time=user.notify_evening_time,
        timezone=user.timezone,
        push_configured=is_push_configured(),
    )


@router.get("/api/v1/notifications/settings", response_model=NotificationSettingsOut)
def get_notification_settings(current_user: User = Depends(get_current_user)) -> NotificationSettingsOut:
    return _settings_out(current_user)


@router.put("/api/v1/notifications/settings", response_model=NotificationSettingsOut)
def update_notification_settings(
    payload: NotificationSettingsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> NotificationSettingsOut:
    current_user.notify_enabled = payload.enabled
    current_user.notify_morning_time = payload.morning_time
    current_user.notify_evening_time = payload.evening_time
    current_user.timezone = payload.timezone
    db.commit()
    db.refresh(current_user)
    return _settings_out(current_user)


@router.post("/api/v1/notifications/test")
def send_test_notification(current_user: User = Depends(get_current_user)) -> dict[str, bool]:
    if not is_push_configured():
        raise HTTPException(status_code=503, detail="Chưa cấu hình OneSignal")
    url = f"{get_settings().frontend_base_url.rstrip('/')}/settings"
    return {"sent": send_push(current_user.id, "DekiPdf", "Thông báo thử đã hoạt động!", url)}
