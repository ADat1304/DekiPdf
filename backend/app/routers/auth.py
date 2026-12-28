
from fastapi import BackgroundTasks, Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    User,
    utcnow,
)
from app.schemas import (
    AuthLoginIn,
    AuthRegisterIn,
    AuthTokenOut,
    ForgotPasswordIn,
    ResetPasswordIn,
    UserOut,
)
from app.services.auth_service import (
    create_access_token,
    create_password_reset_token,
    decode_password_reset_token,
    hash_password,
    password_fingerprint,
    verify_password,
)
from app.services.email_service import is_email_configured, send_password_reset
from app.services.rate_limit_service import (
    auth_rate_limiter,
    enforce_ip_rate_limit,
)
from fastapi import APIRouter
from app.deps import (
    settings,
    get_current_user,
)

router = APIRouter()


# --- Authentication Endpoints ---


@router.post("/api/v1/auth/register", response_model=AuthTokenOut)
def register_user(
    payload: AuthRegisterIn,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthTokenOut:
    enforce_ip_rate_limit(
        request,
        bucket="auth",
        limit=settings.auth_rate_limit_per_minute,
        window_seconds=60,
        detail="Bạn thử đăng ký quá nhiều lần. Vui lòng đợi một lát rồi thử lại.",
    )
    email = payload.email.strip().lower()
    if "@" not in email or "." not in email.split("@")[-1]:
        raise HTTPException(status_code=422, detail="Địa chỉ email không hợp lệ.")
    existing = db.query(User).filter(User.email == email).first()
    if existing:
        raise HTTPException(status_code=409, detail="Email này đã được đăng ký.")

    now = utcnow()
    user = User(
        email=email,
        password_hash=hash_password(payload.password),
        display_name=payload.display_name.strip(),
        auth_provider="local",
        is_active=True,
        created_at=now,
        last_login_at=now,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.email, password_hash=user.password_hash)
    return AuthTokenOut(access_token=token, user=UserOut.model_validate(user))


@router.post("/api/v1/auth/login", response_model=AuthTokenOut)
def login_user(
    payload: AuthLoginIn,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthTokenOut:
    enforce_ip_rate_limit(
        request,
        bucket="auth",
        limit=settings.auth_rate_limit_per_minute,
        window_seconds=60,
        detail="Bạn thử đăng nhập quá nhiều lần. Vui lòng đợi một lát rồi thử lại.",
    )
    email = payload.email.strip().lower()
    user = db.query(User).filter(User.email == email, User.is_active.is_(True)).first()
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Email hoặc mật khẩu không đúng.")

    user.last_login_at = utcnow()
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.email, password_hash=user.password_hash)
    return AuthTokenOut(access_token=token, user=UserOut.model_validate(user))


@router.post("/api/v1/auth/forgot-password", status_code=204)
def forgot_password(
    payload: ForgotPasswordIn,
    request: Request,
    background: BackgroundTasks,
    db: Session = Depends(get_db),
) -> None:
    """Same answer whether or not the account exists, so nobody can probe who is registered."""
    if not is_email_configured():
        raise HTTPException(status_code=503, detail="Chức năng gửi email chưa được bật. Vui lòng liên hệ quản trị viên.")
    too_many = "Bạn yêu cầu quá nhiều lần. Vui lòng đợi 15 phút rồi thử lại."
    enforce_ip_rate_limit(request, bucket="forgot", limit=10, window_seconds=900, detail=too_many)
    email = payload.email.strip().lower()
    if auth_rate_limiter.check_and_hit(f"forgot-email:{email}", limit=3, window_seconds=900) is not None:
        raise HTTPException(status_code=429, detail=too_many)

    user = db.query(User).filter(User.email == email, User.is_active.is_(True)).first()
    # built-in accounts (demo, owner) use .local addresses that can only bounce
    if user and not email.endswith(".local"):
        background.add_task(send_password_reset, user.email, create_password_reset_token(user.id, user.password_hash))


@router.post("/api/v1/auth/reset-password", response_model=AuthTokenOut)
def reset_password(
    payload: ResetPasswordIn,
    request: Request,
    db: Session = Depends(get_db),
) -> AuthTokenOut:
    enforce_ip_rate_limit(
        request,
        bucket="auth",
        limit=settings.auth_rate_limit_per_minute,
        window_seconds=60,
        detail="Bạn thử quá nhiều lần. Vui lòng đợi một lát rồi thử lại.",
    )
    invalid = HTTPException(status_code=400, detail="Liên kết không hợp lệ, đã hết hạn hoặc đã được dùng.")
    try:
        claims = decode_password_reset_token(payload.token)
    except ValueError as exc:
        raise invalid from exc
    user = db.query(User).filter(User.id == claims["sub"], User.is_active.is_(True)).with_for_update().first()
    if not user or claims.get("pwd") != password_fingerprint(user.password_hash):
        raise invalid

    user.password_hash = hash_password(payload.password)
    user.last_login_at = utcnow()
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.email, password_hash=user.password_hash)
    return AuthTokenOut(access_token=token, user=UserOut.model_validate(user))


@router.get("/api/v1/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)
