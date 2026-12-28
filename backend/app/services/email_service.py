"""Transactional email through Brevo's HTTPS API (Render's free plan blocks the SMTP ports)."""
import logging

import httpx

from app.config import get_settings
from app.services.auth_service import PASSWORD_RESET_TTL_MINUTES

logger = logging.getLogger(__name__)

BREVO_URL = "https://api.brevo.com/v3/smtp/email"


def is_email_configured() -> bool:
    s = get_settings()
    return bool(s.brevo_api_key.strip() and s.mail_from.strip())


def send_password_reset(to: str, token: str) -> None:
    s = get_settings()
    # after "#" so the token never reaches a server log or a Referer header
    link = f"{s.frontend_base_url.rstrip('/')}/reset-password#token={token}"
    intro = "Bạn (hoặc ai đó) vừa yêu cầu đặt lại mật khẩu DekiPdf cho địa chỉ email này."
    outro = (
        f"Liên kết có hiệu lực trong {PASSWORD_RESET_TTL_MINUTES} phút và chỉ dùng được một lần. "
        "Nếu không phải bạn yêu cầu, hãy bỏ qua email này; mật khẩu của bạn không thay đổi."
    )
    try:
        res = httpx.post(
            BREVO_URL,
            headers={"api-key": s.brevo_api_key.strip()},
            json={
                "sender": {"name": "DekiPdf", "email": s.mail_from.strip()},
                "to": [{"email": to}],
                "subject": "Đặt lại mật khẩu DekiPdf",
                "textContent": f"{intro}\n\nMở liên kết sau để đặt mật khẩu mới:\n{link}\n\n{outro}",
                "htmlContent": (
                    f"<p>{intro}</p>"
                    f'<p><a href="{link}">Đặt mật khẩu mới</a></p>'
                    f"<p>{outro}</p>"
                ),
            },
            timeout=10,
        )
    except httpx.HTTPError as exc:
        logger.error("Brevo request failed: %s", exc)
        return
    if not res.is_success:
        logger.error("Brevo returned %s: %s", res.status_code, res.text[:200])
