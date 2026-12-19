
from fastapi import Depends, HTTPException, Request
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import (
    User,
    utcnow,
)
from app.schemas import (
    AuthConfigOut,
    AuthLoginIn,
    AuthRegisterIn,
    AuthTokenOut,
    GoogleAuthIn,
    UserOut,
)
from app.services.auth_service import (
    create_access_token,
    hash_password,
    verify_google_id_token,
    verify_password,
)
from app.services.rate_limit_service import (
    enforce_ip_rate_limit,
)
from fastapi import APIRouter
from app.deps import (
    settings,
    get_current_user,
)

router = APIRouter()


# --- Authentication Endpoints ---


@router.get("/api/v1/auth/config", response_model=AuthConfigOut)
def get_auth_config() -> AuthConfigOut:
    cfg = get_settings()
    cid = cfg.google_auth_client_id.strip() or None
    return AuthConfigOut(google_client_id=cid, google_enabled=bool(cid))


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
    token = create_access_token(user.id, user.email)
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
    token = create_access_token(user.id, user.email)
    return AuthTokenOut(access_token=token, user=UserOut.model_validate(user))


@router.post("/api/v1/auth/google", response_model=AuthTokenOut)
async def login_with_google(
    payload: GoogleAuthIn,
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
    cfg = get_settings()
    try:
        info = await verify_google_id_token(payload.id_token, cfg.google_auth_client_id)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc

    sub = str(info["sub"])
    email = str(info["email"]).lower()
    display_name = str(info["name"] or email.split("@")[0])
    picture = info.get("picture")
    now = utcnow()

    user = db.query(User).filter(User.google_sub == sub).first()
    if not user:
        user = db.query(User).filter(User.email == email).first()
        if user:
            user.google_sub = sub
            user.auth_provider = "both" if user.password_hash else "google"
            if picture and not user.avatar_url:
                user.avatar_url = picture
        else:
            user = User(
                email=email,
                password_hash=None,
                google_sub=sub,
                display_name=display_name,
                avatar_url=picture,
                auth_provider="google",
                is_active=True,
                created_at=now,
                last_login_at=now,
            )
            db.add(user)

    if not user.is_active:
        raise HTTPException(status_code=401, detail="Tài khoản đã bị khóa.")

    user.last_login_at = now
    db.commit()
    db.refresh(user)
    token = create_access_token(user.id, user.email)
    return AuthTokenOut(access_token=token, user=UserOut.model_validate(user))


@router.get("/api/v1/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)
