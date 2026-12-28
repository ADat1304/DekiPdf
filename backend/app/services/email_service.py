"""Email from the owner's Gmail through docs/mail-apps-script.gs (Render's free plan blocks the SMTP ports)."""
import logging

import httpx

from app.config import get_settings
from app.services.auth_service import PASSWORD_RESET_TTL_MINUTES

logger = logging.getLogger(__name__)


def is_email_configured() -> bool:
    s = get_settings()
    return bool(s.mail_script_url.strip() and s.mail_script_secret.strip())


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
            s.mail_script_url.strip(),
            json={
                "secret": s.mail_script_secret.strip(),
                "to": to,
                "subject": "Đặt lại mật khẩu DekiPdf",
                "text": f"{intro}\n\nMở liên kết sau để đặt mật khẩu mới:\n{link}\n\n{outro}",
                "html": (
                    f"<p>{intro}</p>"
                    f'<p><a href="{link}">Đặt mật khẩu mới</a></p>'
                    f"<p>{outro}</p>"
                ),
            },
            timeout=30,
            follow_redirects=True,  # Google hands the script's answer over through a redirect
        )
    except httpx.HTTPError as exc:
        logger.error("Mail script request failed: %s", exc)
        return
    # Google answers 200 with an HTML page when the script crashes or is not public
    if res.text.strip() != "ok":
        logger.error("Mail script returned %s: %s", res.status_code, res.text[:200])
