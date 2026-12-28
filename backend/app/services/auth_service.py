import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import secrets
from typing import Any

from cryptography.fernet import Fernet, InvalidToken

from app.config import get_settings


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(data + padding)


def hash_password(password: str) -> str:
    """Hash a password using Python stdlib scrypt with a random 16-byte salt."""
    salt = secrets.token_bytes(16)
    derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=32)
    return f"scrypt${_b64url_encode(salt)}${_b64url_encode(derived)}"


def verify_password(password: str, stored_hash: str | None) -> bool:
    """Verify a plaintext password against a stored scrypt hash."""
    if not stored_hash or not stored_hash.startswith("scrypt$"):
        return False
    parts = stored_hash.split("$")
    if len(parts) != 3:
        return False
    try:
        salt = _b64url_decode(parts[1])
        expected = _b64url_decode(parts[2])
        derived = hashlib.scrypt(password.encode("utf-8"), salt=salt, n=2**14, r=8, p=1, dklen=len(expected))
        return hmac.compare_digest(derived, expected)
    except Exception:
        return False


def password_fingerprint(password_hash: str | None) -> str:
    """Changes with the password; keyed, so a token never reveals anything about the stored hash."""
    key = get_settings().auth_secret_key.encode("utf-8")
    return hmac.new(key, (password_hash or "").encode("utf-8"), hashlib.sha256).hexdigest()[:32]


def create_access_token(
    user_id: str,
    email: str,
    *,
    password_hash: str | None = None,
    secret_key: str | None = None,
    expires_hours: int | None = None,
) -> str:
    """Create a standard HS256 JWT access token."""
    settings = get_settings()
    key = (secret_key or settings.auth_secret_key).encode("utf-8")
    ttl_hours = expires_hours if expires_hours is not None else settings.auth_token_expire_hours
    now = datetime.now(timezone.utc)
    exp = now + timedelta(hours=ttl_hours)

    header = {"alg": "HS256", "typ": "JWT"}
    payload = {
        "sub": user_id,
        "email": email,
        "pwd": password_fingerprint(password_hash),
        "iat": int(now.timestamp()),
        "exp": int(exp.timestamp()),
    }

    header_b64 = _b64url_encode(json.dumps(header, separators=(",", ":")).encode("utf-8"))
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    sig = hmac.new(key, signing_input, hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def _decode_token(token: str, *, purpose: str | None, secret_key: str | None = None) -> dict[str, Any]:
    """Verify an HS256 token issued for `purpose` (None = login session). Raises ValueError otherwise."""
    settings = get_settings()
    key = (secret_key or settings.auth_secret_key).encode("utf-8")

    parts = token.strip().split(".")
    if len(parts) != 3:
        raise ValueError("Token không hợp lệ.")
    header_b64, payload_b64, sig_b64 = parts
    signing_input = f"{header_b64}.{payload_b64}".encode("ascii")
    expected_sig = hmac.new(key, signing_input, hashlib.sha256).digest()
    try:
        actual_sig = _b64url_decode(sig_b64)
    except Exception as exc:
        raise ValueError("Chữ ký token không hợp lệ.") from exc

    if not hmac.compare_digest(expected_sig, actual_sig):
        raise ValueError("Chữ ký token không hợp lệ.")

    try:
        payload = json.loads(_b64url_decode(payload_b64).decode("utf-8"))
    except Exception as exc:
        raise ValueError("Payload token không hợp lệ.") from exc

    exp = payload.get("exp")
    if not isinstance(exp, (int, float)) or datetime.now(timezone.utc).timestamp() >= exp:
        raise ValueError("Phiên đăng nhập đã hết hạn.")

    if not payload.get("sub"):
        raise ValueError("Token thiếu thông tin người dùng.")
    if payload.get("purpose") != purpose:
        raise ValueError("Token không hợp lệ.")
    return payload


def decode_access_token(token: str, *, secret_key: str | None = None) -> dict[str, Any]:
    """Decode and verify an HS256 JWT access token. Raises ValueError on invalid/expired token."""
    return _decode_token(token, purpose=None, secret_key=secret_key)


def _get_fernet(secret_key: str | None = None) -> Fernet:
    settings = get_settings()
    raw = (secret_key or settings.auth_secret_key).encode("utf-8")
    return Fernet(base64.urlsafe_b64encode(hashlib.sha256(raw).digest()))


def encrypt_secret(plaintext: str, *, secret_key: str | None = None) -> str:
    return _get_fernet(secret_key).encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_secret(ciphertext: str, *, secret_key: str | None = None) -> str:
    try:
        return _get_fernet(secret_key).decrypt(ciphertext.encode("ascii")).decode("utf-8")
    except InvalidToken as exc:
        raise ValueError("Không thể giải mã token đã lưu.") from exc


def _create_purpose_token(
    purpose: str,
    user_id: str,
    claims: dict[str, str],
    *,
    ttl_minutes: int,
    secret_key: str | None = None,
) -> str:
    settings = get_settings()
    key = (secret_key or settings.auth_secret_key).encode("utf-8")
    now = datetime.now(timezone.utc)
    header_b64 = _b64url_encode(json.dumps({"alg": "HS256", "typ": "JWT"}, separators=(",", ":")).encode("utf-8"))
    payload = {
        "purpose": purpose,
        "sub": user_id,
        **claims,
        "exp": int((now + timedelta(minutes=ttl_minutes)).timestamp()),
    }
    payload_b64 = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    sig = hmac.new(key, f"{header_b64}.{payload_b64}".encode("ascii"), hashlib.sha256).digest()
    return f"{header_b64}.{payload_b64}.{_b64url_encode(sig)}"


def create_oauth_state(
    user_id: str,
    return_origin: str,
    *,
    secret_key: str | None = None,
    ttl_minutes: int = 10,
) -> str:
    return _create_purpose_token(
        "gdrive_oauth", user_id, {"origin": return_origin}, ttl_minutes=ttl_minutes, secret_key=secret_key
    )


def decode_oauth_state(state: str, *, secret_key: str | None = None) -> dict[str, Any]:
    return _decode_token(state, purpose="gdrive_oauth", secret_key=secret_key)


PASSWORD_RESET_TTL_MINUTES = 30


def create_password_reset_token(
    user_id: str, password_hash: str | None, *, ttl_minutes: int = PASSWORD_RESET_TTL_MINUTES
) -> str:
    """Single use without a table: it carries the current password's fingerprint, which the reset changes."""
    return _create_purpose_token(
        "password_reset", user_id, {"pwd": password_fingerprint(password_hash)}, ttl_minutes=ttl_minutes
    )


def decode_password_reset_token(token: str) -> dict[str, Any]:
    return _decode_token(token, purpose="password_reset")
