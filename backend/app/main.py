import asyncio
from contextlib import asynccontextmanager
from datetime import date as date_type, datetime, timezone
import hashlib
import io
import json
import logging
from pathlib import Path
import re
from urllib.parse import quote
from urllib.parse import urlencode

from fastapi import Depends, FastAPI, File, Form, Header, HTTPException, Request, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.config import get_settings, validate_production_settings
from app.database import engine, get_db, init_db_with_retry
from app.models import (
    AnnotationItem,
    CardStudyProgress,
    ExportPreset,
    ExtractionBatch,
    FlashcardDraft,
    PdfDocument,
    PdfInkStroke,
    StudySession,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.schemas import (
    AnnotationCreateIn,
    AnnotationOut,
    AnnotationUpdateIn,
    AuthConfigOut,
    AuthLoginIn,
    AuthRegisterIn,
    AuthTokenOut,
    CardReviewIn,
    CardStudyProgressOut,
    DailyPlanAddDeckIn,
    DailySynthesisCompleteIn,
    DailySynthesisCompleteOut,
    DailySynthesisOut,
    DashboardCalendarOut,
    DashboardDayDetailOut,
    DashboardTodayOut,
    DeckRoadmapOut,
    DeckScheduleCreateIn,
    DocumentOcrOut,
    DocumentStudyDeckOut,
    DocumentSummaryOut,
    DocumentUpdateIn,
    DocumentUploadOut,
    DocumentWorkspaceOut,
    ExportConfigIn,
    ExportDraftIn,
    ExportPresetCreateIn,
    ExportPresetOut,
    ExportPresetUpdateIn,
    ExportRequest,
    ExtractionRequest,
    ExtractionResponse,
    FlashcardDraftOut,
    FlashcardUpdateIn,
    GdriveAuthorizeOut,
    GdriveImportPdfsIn,
    GdriveImportPdfsOut,
    GdrivePickerTokenOut,
    GdriveRootFolderUpdateIn,
    GdriveStatusOut,
    GoogleAuthIn,
    InkStrokeCreateIn,
    InkStrokeOut,
    InkStrokeUpdateIn,
    ManualFlashcardCreateIn,
    PdfDocumentOut,
    PronunciationOut,
    SelectAllFlashcardsIn,
    StudyCardCreateIn,
    StudyCardOut,
    StudyDeckProgressOut,
    StudyOverviewOut,
    StudySessionCreateIn,
    StudySessionOut,
    StudySummaryOut,
    UserOut,
    VocabFileActionOut,
    VocabFileCardCreateIn,
    VocabFileCardCreateOut,
    VocabFileCreateIn,
    VocabFileOut,
    VocabFileProgressOut,
    VocabFolderCreateIn,
    VocabFolderOut,
    VocabFolderWithProgressOut,
)
from app.services.ai_extractor import extract_flagged_items
from app.services.auth_service import (
    create_access_token,
    create_oauth_state,
    decode_access_token,
    decode_oauth_state,
    decrypt_secret,
    encrypt_secret,
    hash_password,
    verify_google_id_token,
    verify_password,
)
from app.services.exporter import build_vocab_excel_bytes, compile_export, parse_xlsx_cards, safe_filename
from app.services.ocr_service import is_ocr_available, run_ocr_on_pdf_bytes
from app.services.rate_limit_service import (
    consume_daily_quota,
    enforce_ip_rate_limit,
    enforce_pdf_size_limit,
)
from app.services.storage_service import (
    GOOGLE_DRIVE_OAUTH_SCOPE,
    DriveCredentials,
    PdfStorageService,
)
from app.services.dashboard_service import (
    add_deck_to_daily_plan,
    build_dashboard_calendar,
    build_dashboard_day_detail,
    build_dashboard_today,
    build_deck_roadmap,
    complete_daily_synthesis,
    delete_deck_schedule,
    get_daily_easy_counts_by_file,
    get_daily_easy_map,
    get_synthesis_cards,
    record_daily_card_review,
    remove_deck_from_daily_plan,
    schedule_deck_for_date,
    stage_label_for_vocab_file,
    validate_study_date,
)
from app.services.study_service import apply_sm2_review, compute_deck_progress, lookup_pronunciation

settings = get_settings()
logger = logging.getLogger("dekipdf")


@asynccontextmanager
async def lifespan(_: FastAPI):
    for warn in validate_production_settings(settings):
        logger.warning(warn)
    init_db_with_retry()
    yield


app = FastAPI(
    title="DekiPdf API — MySQL & Google Drive",
    version="0.2.0",
    description="Persistent MySQL + Google Drive / Local PDF Storage + AI extraction & flashcard export service for DekiPdf.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origin_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Disposition", "X-Delimiter-Conflicts"],
)


def _get_storage(user: User | None = None) -> PdfStorageService:
    drive_creds: DriveCredentials | None = None
    if user and user.gdrive_refresh_token_enc:
        try:
            rt = decrypt_secret(user.gdrive_refresh_token_enc)
            if rt:
                drive_creds = DriveCredentials(
                    refresh_token=rt,
                    root_folder_id=(user.gdrive_root_folder_id or "").strip(),
                )
        except Exception:
            drive_creds = None
    return PdfStorageService(settings, drive_creds=drive_creds)


def _resolve_gdrive_redirect_uri(request: Request) -> str:
    if settings.google_oauth_redirect_uri.strip():
        return settings.google_oauth_redirect_uri.strip()
    return str(request.url_for("gdrive_oauth_callback"))


def _resolve_safe_frontend_origin(frontend_origin: str | None) -> str:
    allowed = [o.rstrip("/") for o in settings.cors_origin_list]
    if frontend_origin:
        cleaned = frontend_origin.strip().rstrip("/")
        if cleaned in allowed:
            return cleaned
    return allowed[0] if allowed else "http://localhost:5173"


def get_current_user(
    authorization: str | None = Header(default=None),
    db: Session = Depends(get_db),
) -> User:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Vui lòng đăng nhập để tiếp tục.")
    token = authorization.split(" ", 1)[1].strip()
    try:
        payload = decode_access_token(token)
    except ValueError as exc:
        raise HTTPException(status_code=401, detail=str(exc)) from exc

    user = db.query(User).filter(User.id == payload["sub"], User.is_active.is_(True)).first()
    if not user:
        raise HTTPException(status_code=401, detail="Tài khoản không tồn tại hoặc đã bị khóa.")
    return user


def _get_owned_doc(db: Session, doc_id: str, user_id: str) -> PdfDocument:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id, PdfDocument.user_id == user_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")
    return doc


def _get_owned_folder(db: Session, folder_id: str, user_id: str) -> VocabFolder:
    folder = db.query(VocabFolder).filter(VocabFolder.id == folder_id, VocabFolder.user_id == user_id).first()
    if not folder:
        raise HTTPException(status_code=404, detail="Không tìm thấy thư mục.")
    return folder


def _get_owned_vocab_file(db: Session, file_id: str, user_id: str) -> VocabFile:
    vf = (
        db.query(VocabFile)
        .join(VocabFolder, VocabFolder.id == VocabFile.folder_id)
        .filter(VocabFile.id == file_id, VocabFolder.user_id == user_id)
        .first()
    )
    if not vf:
        raise HTTPException(status_code=404, detail="Không tìm thấy file từ vựng.")
    return vf


def _get_owned_draft(db: Session, draft_id: str, user_id: str) -> FlashcardDraft:
    draft = (
        db.query(FlashcardDraft)
        .join(PdfDocument, PdfDocument.id == FlashcardDraft.document_id)
        .filter(FlashcardDraft.id == draft_id, PdfDocument.user_id == user_id)
        .first()
    )
    if not draft:
        raise HTTPException(status_code=404, detail="Không tìm thấy thẻ flashcard.")
    return draft


def _get_or_create_manual_deck_doc(db: Session, user_id: str) -> PdfDocument:
    target_doc = (
        db.query(PdfDocument)
        .filter(PdfDocument.user_id == user_id, PdfDocument.file_hash == "manual-deck-default")
        .first()
    )
    if target_doc is None:
        now = utcnow()
        target_doc = PdfDocument(
            user_id=user_id,
            file_hash="manual-deck-default",
            file_name="manual-deck.pdf",
            title="Bộ thẻ tự tạo",
            file_size_bytes=0,
            total_pages=1,
            has_text_layer=True,
            storage_type="local",
            storage_ref="manual",
            last_export_preset_id="preset-quizlet-tab",
            created_at=now,
            last_opened_at=now,
        )
        db.add(target_doc)
        db.flush()
    return target_doc


# --- Authentication Endpoints ---


@app.get("/api/v1/auth/config", response_model=AuthConfigOut)
def get_auth_config() -> AuthConfigOut:
    cfg = get_settings()
    cid = cfg.google_auth_client_id.strip() or None
    return AuthConfigOut(google_client_id=cid, google_enabled=bool(cid))


@app.post("/api/v1/auth/register", response_model=AuthTokenOut)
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


@app.post("/api/v1/auth/login", response_model=AuthTokenOut)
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


@app.post("/api/v1/auth/google", response_model=AuthTokenOut)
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


@app.get("/api/v1/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)) -> UserOut:
    return UserOut.model_validate(current_user)


# --- Per-User Google Drive OAuth2 (drive.file scope) ---


@app.get("/api/v1/gdrive/status", response_model=GdriveStatusOut)
def gdrive_status(current_user: User = Depends(get_current_user)) -> GdriveStatusOut:
    connected = bool(current_user.gdrive_refresh_token_enc and settings.has_gdrive_oauth_client)
    folder_id = current_user.gdrive_root_folder_id if connected else None
    return GdriveStatusOut(
        oauth_configured=settings.has_gdrive_oauth_client,
        picker_configured=bool(settings.google_picker_api_key.strip()),
        connected=connected,
        drive_email=current_user.gdrive_email if connected else None,
        root_folder_id=folder_id,
        root_folder_url=f"https://drive.google.com/drive/folders/{folder_id}" if folder_id else None,
    )


@app.get("/api/v1/gdrive/authorize", response_model=GdriveAuthorizeOut)
def gdrive_authorize(
    request: Request,
    frontend_origin: str | None = None,
    current_user: User = Depends(get_current_user),
) -> GdriveAuthorizeOut:
    if not settings.has_gdrive_oauth_client:
        raise HTTPException(
            status_code=503,
            detail="Backend chưa cấu hình GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET trong backend/.env.",
        )
    safe_origin = _resolve_safe_frontend_origin(frontend_origin)
    redirect_uri = _resolve_gdrive_redirect_uri(request)
    state = create_oauth_state(current_user.id, safe_origin)
    params = urlencode(
        {
            "client_id": settings.google_client_id.strip(),
            "redirect_uri": redirect_uri,
            "response_type": "code",
            "scope": GOOGLE_DRIVE_OAUTH_SCOPE,
            "access_type": "offline",
            "prompt": "consent",
            "include_granted_scopes": "true",
            "state": state,
        }
    )
    return GdriveAuthorizeOut(auth_url=f"https://accounts.google.com/o/oauth2/v2/auth?{params}")


@app.get("/api/v1/gdrive/callback", name="gdrive_oauth_callback")
def gdrive_oauth_callback(
    request: Request,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
) -> RedirectResponse:
    default_origin = _resolve_safe_frontend_origin(None)
    if not state:
        return RedirectResponse(f"{default_origin}/settings?gdrive=error&reason=missing_state", status_code=302)

    try:
        payload = decode_oauth_state(state)
    except ValueError:
        return RedirectResponse(f"{default_origin}/settings?gdrive=error&reason=invalid_state", status_code=302)

    safe_origin = _resolve_safe_frontend_origin(str(payload.get("origin") or ""))
    if error:
        return RedirectResponse(f"{safe_origin}/settings?gdrive=cancelled", status_code=302)
    if not code:
        return RedirectResponse(f"{safe_origin}/settings?gdrive=error&reason=missing_code", status_code=302)

    user = db.query(User).filter(User.id == payload["sub"], User.is_active.is_(True)).first()
    if not user:
        return RedirectResponse(f"{safe_origin}/settings?gdrive=error&reason=user_not_found", status_code=302)

    storage = _get_storage()
    redirect_uri = _resolve_gdrive_redirect_uri(request)
    try:
        access_token, refresh_token = storage.exchange_oauth_code(code, redirect_uri)
        if refresh_token:
            user.gdrive_refresh_token_enc = encrypt_secret(refresh_token)
        elif not user.gdrive_refresh_token_enc:
            return RedirectResponse(
                f"{safe_origin}/settings?gdrive=error&reason=missing_refresh_token",
                status_code=302,
            )
        user.gdrive_root_folder_id = storage.ensure_user_root_folder(access_token, "DekiPdf")
        drive_email = storage.fetch_drive_user_email(access_token)
        if drive_email:
            user.gdrive_email = drive_email
        db.commit()
    except Exception:
        return RedirectResponse(f"{safe_origin}/settings?gdrive=error&reason=oauth_exchange_failed", status_code=302)

    return RedirectResponse(f"{safe_origin}/settings?gdrive=connected", status_code=302)


@app.delete("/api/v1/gdrive/disconnect")
def gdrive_disconnect(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    if current_user.gdrive_refresh_token_enc:
        try:
            rt = decrypt_secret(current_user.gdrive_refresh_token_enc)
            if rt:
                _get_storage().revoke_oauth_token(rt)
        except Exception:
            pass
    current_user.gdrive_refresh_token_enc = None
    current_user.gdrive_root_folder_id = None
    current_user.gdrive_email = None
    db.commit()
    return {"disconnected": True}


@app.get("/api/v1/gdrive/picker-token", response_model=GdrivePickerTokenOut)
def get_gdrive_picker_token(
    current_user: User = Depends(get_current_user),
) -> GdrivePickerTokenOut:
    if not current_user.gdrive_refresh_token_enc:
        raise HTTPException(
            status_code=400,
            detail="Bạn chưa kết nối Google Drive cá nhân. Hãy vào Cài đặt để kết nối trước.",
        )
    picker_key = settings.google_picker_api_key.strip()
    if not picker_key:
        raise HTTPException(
            status_code=503,
            detail="Chưa cấu hình GOOGLE_PICKER_API_KEY trong backend/.env để mở Google Picker.",
        )

    storage = _get_storage(current_user)
    try:
        access_token = storage.get_fresh_access_token()
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Không lấy được token Google Drive: {exc}") from exc

    return GdrivePickerTokenOut(
        access_token=access_token,
        developer_key=picker_key,
        app_id=settings.resolved_google_app_id,
        root_folder_id=current_user.gdrive_root_folder_id,
    )


@app.patch("/api/v1/gdrive/root-folder", response_model=GdriveStatusOut)
def update_gdrive_root_folder(
    payload: GdriveRootFolderUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> GdriveStatusOut:
    if not current_user.gdrive_refresh_token_enc:
        raise HTTPException(status_code=400, detail="Bạn chưa kết nối Google Drive cá nhân.")
    folder_id = payload.folder_id.strip()
    current_user.gdrive_root_folder_id = folder_id
    db.commit()
    db.refresh(current_user)
    return GdriveStatusOut(
        oauth_configured=settings.has_gdrive_oauth_client,
        picker_configured=bool(settings.google_picker_api_key.strip()),
        connected=True,
        drive_email=current_user.gdrive_email,
        root_folder_id=folder_id,
        root_folder_url=f"https://drive.google.com/drive/folders/{folder_id}",
    )


def _count_pdf_pages(pdf_bytes: bytes) -> int:
    """Best-effort PDF page count without heavy mandatory dependencies."""
    try:
        import pypdf  # type: ignore

        reader = pypdf.PdfReader(io.BytesIO(pdf_bytes))
        if len(reader.pages) >= 1:
            return len(reader.pages)
    except Exception:
        pass

    try:
        import pikepdf  # type: ignore

        with pikepdf.open(io.BytesIO(pdf_bytes)) as pdf:
            if len(pdf.pages) >= 1:
                return len(pdf.pages)
    except Exception:
        pass

    # Fallback: count /Type /Page objects or /Count N in uncompressed PDF streams
    page_objs = len(re.findall(rb"/Type\s*/Page(?![sA-Za-z])", pdf_bytes))
    counts = [int(m) for m in re.findall(rb"/Count\s+(\d+)", pdf_bytes) if m.isdigit()]
    max_count = max(counts, default=0)
    return max(1, page_objs, max_count)


def _import_vocab_deck_from_drive_bytes(
    db: Session,
    current_user: User,
    *,
    raw_bytes: bytes,
    file_name: str,
    mime_type: str,
    drive_file_id: str,
    fallback_folder_name: str = "Google Drive",
) -> tuple[bool, int]:
    """Import a DekiPdf .json or Excel .xlsx flashcard file from Google Drive.
    Returns (file_imported_or_updated, new_cards_added).
    """
    lower_name = file_name.lower()
    folder_name = fallback_folder_name.strip() or "Google Drive"
    deck_name = Path(file_name).stem or "Bộ thẻ từ Drive"
    parsed_cards: list[tuple[str, str, str, int | None]] = []

    if mime_type == "application/json" or lower_name.endswith(".json"):
        try:
            data = json.loads(raw_bytes.decode("utf-8"))
        except Exception:
            return False, 0
        if not isinstance(data, dict) or not isinstance(data.get("cards"), list):
            return False, 0
        if data.get("folder_name"):
            folder_name = str(data["folder_name"]).strip() or folder_name
        if data.get("file_name"):
            deck_name = str(data["file_name"]).strip() or deck_name
        for item in data["cards"]:
            if not isinstance(item, dict):
                continue
            term = str(item.get("term") or "").strip()
            definition = str(item.get("definition") or "").strip()
            if not term or not definition:
                continue
            src = str(item.get("source_type") or "manual")
            if src not in ("highlight", "note", "manual"):
                src = "manual"
            page_num = item.get("page_number")
            parsed_cards.append((term, definition, src, int(page_num) if isinstance(page_num, int) and page_num >= 1 else None))
    elif (
        mime_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        or lower_name.endswith(".xlsx")
    ):
        try:
            from openpyxl import load_workbook

            wb = load_workbook(io.BytesIO(raw_bytes), read_only=True, data_only=True)
            ws = wb.active
            if ws is None:
                return False, 0
            rows = list(ws.iter_rows(values_only=True))
            if not rows:
                return False, 0
            start_idx = 0
            first_a = str(rows[0][0] or "").strip().lower() if len(rows[0]) > 0 else ""
            if first_a in ("tên bộ thẻ", "ten bo the", "deck", "deck name") and len(rows[0]) > 1 and rows[0][1]:
                deck_name = str(rows[0][1]).strip() or deck_name
                start_idx = 1
            if start_idx < len(rows):
                hdr_a = str(rows[start_idx][0] or "").strip().lower() if len(rows[start_idx]) > 0 else ""
                if hdr_a in ("term", "thuật ngữ", "từ vựng", "word"):
                    start_idx += 1
            for row in rows[start_idx:]:
                if not row or len(row) < 2:
                    continue
                term = str(row[0] or "").strip()
                definition = str(row[1] or "").strip()
                if term and definition:
                    parsed_cards.append((term, definition, "manual", None))
        except Exception:
            return False, 0
    else:
        return False, 0

    now = utcnow()
    folder = (
        db.query(VocabFolder)
        .filter(VocabFolder.user_id == current_user.id, VocabFolder.name == folder_name)
        .first()
    )
    if not folder:
        folder = VocabFolder(
            user_id=current_user.id,
            name=folder_name,
            created_at=now,
            updated_at=now,
        )
        db.add(folder)
        db.flush()

    vf = (
        db.query(VocabFile)
        .filter(
            VocabFile.folder_id == folder.id,
            or_(VocabFile.drive_file_id == drive_file_id, VocabFile.name == deck_name),
        )
        .first()
    )
    if not vf:
        vf = VocabFile(
            folder_id=folder.id,
            name=deck_name,
            drive_file_id=drive_file_id,
            last_synced_at=now,
            created_at=now,
            updated_at=now,
        )
        db.add(vf)
        db.flush()
    else:
        vf.drive_file_id = drive_file_id
        vf.last_synced_at = now
        vf.updated_at = now

    existing_rows = (
        db.query(FlashcardDraft.term, FlashcardDraft.definition)
        .join(VocabFileCard, VocabFileCard.card_id == FlashcardDraft.id)
        .filter(VocabFileCard.vocab_file_id == vf.id)
        .all()
    )
    seen_pairs = {(t.strip().lower(), d.strip().lower()) for t, d in existing_rows}

    manual_doc = _get_or_create_manual_deck_doc(db, current_user.id)
    max_doc_order = (
        db.query(func.max(FlashcardDraft.sort_order))
        .filter(FlashcardDraft.document_id == manual_doc.id)
        .scalar()
        or 0
    )
    max_file_order = (
        db.query(func.max(VocabFileCard.sort_order))
        .filter(VocabFileCard.vocab_file_id == vf.id)
        .scalar()
        or 0
    )

    added_cards = 0
    for term, definition, src_type, page_num in parsed_cards:
        key = (term.lower(), definition.lower())
        if key in seen_pairs:
            continue
        seen_pairs.add(key)
        max_doc_order += 1
        max_file_order += 1
        draft = FlashcardDraft(
            document_id=manual_doc.id,
            batch_id=None,
            annotation_id=None,
            term=term,
            definition=definition,
            page_number=page_num,
            source_type=src_type,
            is_selected=True,
            review_status="edited",
            sort_order=max_doc_order,
            created_at=now,
            updated_at=now,
        )
        db.add(draft)
        db.flush()
        db.add(VocabFileCard(vocab_file_id=vf.id, card_id=draft.id, sort_order=max_file_order, added_at=now))
        added_cards += 1

    db.commit()
    return True, added_cards


@app.post("/api/v1/gdrive/import-pdfs", response_model=GdriveImportPdfsOut)
async def import_pdfs_from_gdrive(
    payload: GdriveImportPdfsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> GdriveImportPdfsOut:
    if not current_user.gdrive_refresh_token_enc:
        raise HTTPException(status_code=400, detail="Bạn chưa kết nối Google Drive cá nhân.")

    storage = _get_storage(current_user)
    # List of (drive_file_id, fallback_folder_name)
    target_entries: list[tuple[str, str]] = [
        (fid.strip(), "Google Drive") for fid in payload.file_ids if fid and fid.strip()
    ]
    seen_target_ids: set[str] = {fid for fid, _ in target_entries}
    warnings: list[str] = []

    if payload.folder_id and payload.folder_id.strip():
        try:
            root_items = storage.list_drive_folder_items(payload.folder_id.strip())
            if not root_items:
                # Fallback for tests monkeypatching list_drive_folder_pdfs
                root_items = storage.list_drive_folder_pdfs(payload.folder_id.strip())
            for item in root_items:
                iid = item["id"]
                iname = item.get("name") or ""
                imime = item.get("mimeType") or ""
                if imime == "application/vnd.google-apps.folder":
                    try:
                        sub_items = storage.list_drive_folder_items(iid)
                        for sub in sub_items:
                            if sub.get("mimeType") != "application/vnd.google-apps.folder" and sub["id"] not in seen_target_ids:
                                seen_target_ids.add(sub["id"])
                                target_entries.append((sub["id"], iname or "Google Drive"))
                    except Exception:
                        pass
                elif iid not in seen_target_ids:
                    seen_target_ids.add(iid)
                    target_entries.append((iid, "Google Drive"))
            if not target_entries:
                warnings.append(
                    "Không tìm thấy file PDF hoặc bộ thẻ Flashcard (.json/.xlsx) nào trong thư mục Google Drive đã chọn."
                )
        except Exception as exc:
            warnings.append(f"Không thể quét thư mục Drive: {exc}")

    if not target_entries:
        return GdriveImportPdfsOut(
            documents=[],
            imported_count=0,
            restored_count=0,
            skipped_count=0,
            imported_vocab_files=0,
            imported_vocab_cards=0,
            warnings=warnings,
        )

    imported_docs: list[PdfDocumentOut] = []
    imported_count = 0
    restored_count = 0
    skipped_count = 0
    imported_vocab_files = 0
    imported_vocab_cards = 0
    now = utcnow()

    for drive_file_id, fallback_folder_name in target_entries:
        try:
            raw_bytes, file_name, mime_type = storage.download_drive_file(drive_file_id)
        except Exception as exc:
            skipped_count += 1
            warnings.append(f"Bỏ qua file {drive_file_id}: {exc}")
            continue

        if not raw_bytes:
            skipped_count += 1
            warnings.append(f"File '{file_name}' rỗng.")
            continue

        lower_name = file_name.lower()
        is_vocab_file = (
            mime_type in ("application/json", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            or lower_name.endswith(".json")
            or lower_name.endswith(".xlsx")
        )
        if is_vocab_file:
            ok, new_cards = _import_vocab_deck_from_drive_bytes(
                db,
                current_user,
                raw_bytes=raw_bytes,
                file_name=file_name,
                mime_type=mime_type,
                drive_file_id=drive_file_id,
                fallback_folder_name=fallback_folder_name,
            )
            if ok:
                imported_vocab_files += 1
                imported_vocab_cards += new_cards
            else:
                skipped_count += 1
            continue

        if mime_type != "application/pdf" and not lower_name.endswith(".pdf"):
            skipped_count += 1
            warnings.append(f"Bỏ qua '{file_name}' (chỉ hỗ trợ file PDF, .json hoặc .xlsx).")
            continue

        # Skip previously exported annotated PDF copies during auto-sync to avoid cluttering Library
        if payload.folder_id and lower_name.endswith("-annotated.pdf"):
            continue

        file_hash = hashlib.sha256(raw_bytes).hexdigest()
        detected_pages = _count_pdf_pages(raw_bytes)
        existing = (
            db.query(PdfDocument)
            .filter(PdfDocument.user_id == current_user.id, PdfDocument.file_hash == file_hash)
            .first()
        )
        if existing:
            existing.last_opened_at = now
            if existing.total_pages <= 1 and detected_pages > 1:
                existing.total_pages = detected_pages
            db.commit()
            db.refresh(existing)
            imported_docs.append(PdfDocumentOut.model_validate(existing))
            restored_count += 1
            continue

        final_content = raw_bytes
        has_text_layer = True
        if payload.auto_ocr and is_ocr_available():
            try:
                ocr_bytes, ocr_applied = await asyncio.to_thread(run_ocr_on_pdf_bytes, raw_bytes)
                if ocr_applied:
                    final_content = ocr_bytes
                    has_text_layer = True
            except Exception:
                # Non-fatal: still import original PDF if OCR fails
                pass

        # Cache locally for instant reading; keep storage_ref linked to the user's Google Drive file
        cache_key = f"{current_user.id[:8]}_{file_hash}"
        cache_path = storage.cache_dir / f"{cache_key}.pdf"
        try:
            cache_path.write_bytes(final_content)
        except Exception:
            pass

        clean_name = Path(file_name).name or "document.pdf"
        title = Path(clean_name).stem or "Untitled PDF"
        doc = PdfDocument(
            user_id=current_user.id,
            file_hash=file_hash,
            file_name=clean_name,
            title=title,
            file_size_bytes=len(final_content),
            total_pages=max(1, _count_pdf_pages(final_content)),
            has_text_layer=has_text_layer,
            storage_type="gdrive",
            storage_ref=drive_file_id,
            last_export_preset_id="preset-quizlet-tab",
            created_at=now,
            last_opened_at=now,
        )
        db.add(doc)
        db.commit()
        db.refresh(doc)
        imported_docs.append(PdfDocumentOut.model_validate(doc))
        imported_count += 1

    return GdriveImportPdfsOut(
        documents=imported_docs,
        imported_count=imported_count,
        restored_count=restored_count,
        skipped_count=skipped_count,
        imported_vocab_files=imported_vocab_files,
        imported_vocab_cards=imported_vocab_cards,
        warnings=warnings,
    )


@app.post("/api/v1/gdrive/sync-root-folder", response_model=GdriveImportPdfsOut)
async def sync_gdrive_root_folder(
    auto_ocr: bool = True,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> GdriveImportPdfsOut:
    if not current_user.gdrive_refresh_token_enc:
        raise HTTPException(status_code=400, detail="Bạn chưa kết nối Google Drive cá nhân.")
    if not current_user.gdrive_root_folder_id:
        raise HTTPException(status_code=400, detail="Chưa có thư mục gốc Google Drive để đồng bộ.")
    return await import_pdfs_from_gdrive(
        GdriveImportPdfsIn(
            file_ids=[],
            folder_id=current_user.gdrive_root_folder_id,
            auto_ocr=auto_ocr,
        ),
        db=db,
        current_user=current_user,
    )


@app.get("/api/v1/health")
def health_check() -> dict[str, object]:
    configured_provider = "heuristic"
    if settings.openai_api_key.strip():
        configured_provider = "openai"
    elif settings.gemini_api_key.strip():
        configured_provider = "gemini"
    return {
        "status": "ok",
        "default_provider": configured_provider,
        "db_dialect": engine.dialect.name,
        "storage_mode": settings.resolved_storage_mode,
        "ocr_available": is_ocr_available(),
    }


# --- Documents & PDF Storage (MySQL + Google Drive) ---


@app.get("/api/v1/documents", response_model=list[DocumentSummaryOut])
def list_documents(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[DocumentSummaryOut]:
    docs = (
        db.query(PdfDocument)
        .filter(PdfDocument.user_id == current_user.id)
        .order_by(PdfDocument.last_opened_at.desc())
        .all()
    )
    if not docs:
        return []
    doc_ids = [d.id for d in docs]

    ann_counts = dict(
        db.query(AnnotationItem.document_id, func.count(AnnotationItem.id))
        .filter(AnnotationItem.document_id.in_(doc_ids))
        .group_by(AnnotationItem.document_id)
        .all()
    )
    flagged_counts = dict(
        db.query(AnnotationItem.document_id, func.count(AnnotationItem.id))
        .filter(AnnotationItem.document_id.in_(doc_ids), AnnotationItem.is_flagged.is_(True))
        .group_by(AnnotationItem.document_id)
        .all()
    )
    draft_counts = dict(
        db.query(FlashcardDraft.document_id, func.count(FlashcardDraft.id))
        .filter(FlashcardDraft.document_id.in_(doc_ids), FlashcardDraft.review_status != "superseded")
        .group_by(FlashcardDraft.document_id)
        .all()
    )

    result: list[DocumentSummaryOut] = []
    for d in docs:
        base = PdfDocumentOut.model_validate(d).model_dump()
        result.append(
            DocumentSummaryOut(
                **base,
                annotation_count=ann_counts.get(d.id, 0),
                flagged_count=flagged_counts.get(d.id, 0),
                draft_count=draft_counts.get(d.id, 0),
            )
        )
    return result


@app.post("/api/v1/documents/upload", response_model=DocumentUploadOut)
async def upload_document(
    file: UploadFile = File(...),
    total_pages: int = Form(1),
    has_text_layer: bool = Form(True),
    auto_ocr: bool = Form(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentUploadOut:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="File PDF rỗng.")
    enforce_pdf_size_limit(len(content), settings.max_pdf_upload_mb)

    file_hash = hashlib.sha256(content).hexdigest()
    now = utcnow()
    existing = (
        db.query(PdfDocument)
        .filter(PdfDocument.user_id == current_user.id, PdfDocument.file_hash == file_hash)
        .first()
    )

    if existing:
        existing.last_opened_at = now
        existing.total_pages = max(1, total_pages)
        existing.has_text_layer = bool(existing.has_text_layer or has_text_layer)
        db.commit()
        db.refresh(existing)
        return DocumentUploadOut(
            document=PdfDocumentOut.model_validate(existing),
            is_restored=True,
            ocr_applied=False,
        )

    file_name = Path(file.filename or "document.pdf").name
    title = Path(file_name).stem or "Untitled PDF"

    consume_daily_quota(
        db,
        current_user.id,
        "upload",
        settings.daily_upload_limit,
        detail=f"Bạn đã đạt giới hạn tải lên {settings.daily_upload_limit} file PDF mới hôm nay. Vui lòng thử lại vào ngày mai.",
    )

    final_content = content
    ocr_applied = False
    if not has_text_layer and auto_ocr and is_ocr_available():
        consume_daily_quota(
            db,
            current_user.id,
            "ocr",
            settings.daily_ocr_limit,
            detail=f"Bạn đã đạt giới hạn chạy OCR {settings.daily_ocr_limit} lượt hôm nay. Bạn vẫn có thể tắt Tự động OCR trong Cài đặt.",
        )
        try:
            final_content, ocr_applied = await asyncio.to_thread(run_ocr_on_pdf_bytes, content)
            if ocr_applied:
                has_text_layer = True
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"Lỗi OCR PDF scan: {exc}") from exc

    storage = _get_storage(current_user)
    storage_key = f"{current_user.id[:8]}_{file_hash}"
    try:
        storage_type, storage_ref = storage.save_pdf(
            file_hash=storage_key,
            file_name=file_name,
            content=final_content,
        )
    except Exception as exc:
        mode_label = "gdrive" if storage.is_gdrive_enabled else "local"
        raise HTTPException(status_code=502, detail=f"Lỗi lưu file PDF ({mode_label}): {exc}") from exc

    doc = PdfDocument(
        user_id=current_user.id,
        file_hash=file_hash,
        file_name=file_name,
        title=title,
        file_size_bytes=len(final_content),
        total_pages=max(1, total_pages),
        has_text_layer=has_text_layer,
        storage_type=storage_type,
        storage_ref=storage_ref,
        last_export_preset_id="preset-quizlet-tab",
        created_at=now,
        last_opened_at=now,
    )
    db.add(doc)
    db.commit()
    db.refresh(doc)
    return DocumentUploadOut(
        document=PdfDocumentOut.model_validate(doc),
        is_restored=False,
        ocr_applied=ocr_applied,
    )


@app.post("/api/v1/documents/{doc_id}/ocr", response_model=DocumentOcrOut)
async def ocr_existing_document(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentOcrOut:
    if not is_ocr_available():
        raise HTTPException(
            status_code=501,
            detail="Máy chủ chưa cài đặt OCRmyPDF / Tesseract (chạy qua Docker để có sẵn OCR).",
        )

    doc = _get_owned_doc(db, doc_id, current_user.id)
    consume_daily_quota(
        db,
        current_user.id,
        "ocr",
        settings.daily_ocr_limit,
        detail=f"Bạn đã đạt giới hạn chạy OCR {settings.daily_ocr_limit} lượt hôm nay. Vui lòng thử lại vào ngày mai.",
    )

    storage = _get_storage(current_user)
    try:
        raw_bytes = storage.load_pdf(
            file_hash=doc.file_hash,
            storage_type=doc.storage_type,
            storage_ref=doc.storage_ref,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Không thể tải PDF để OCR: {exc}") from exc

    try:
        ocr_bytes, ocr_applied = await asyncio.to_thread(run_ocr_on_pdf_bytes, raw_bytes)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Lỗi OCR PDF scan: {exc}") from exc

    if ocr_applied:
        old_type = doc.storage_type
        old_ref = doc.storage_ref
        try:
            new_type, new_ref = storage.save_pdf(
                file_hash=doc.file_hash,
                file_name=doc.file_name,
                content=ocr_bytes,
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Lỗi lưu PDF sau khi OCR: {exc}") from exc

        if old_type == "gdrive" and old_ref != new_ref:
            storage.delete_pdf(
                file_hash="__skip_cache_delete__",
                storage_type=old_type,
                storage_ref=old_ref,
            )

        doc.storage_type = new_type
        doc.storage_ref = new_ref
        doc.file_size_bytes = len(ocr_bytes)
        doc.has_text_layer = True
        db.commit()
        db.refresh(doc)

    return DocumentOcrOut(
        document=PdfDocumentOut.model_validate(doc),
        ocr_applied=ocr_applied,
    )


@app.get("/api/v1/documents/{doc_id}", response_model=DocumentWorkspaceOut)
def get_document_workspace(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentWorkspaceOut:
    doc = _get_owned_doc(db, doc_id, current_user.id)

    doc.last_opened_at = utcnow()
    db.commit()
    db.refresh(doc)

    annotations = (
        db.query(AnnotationItem)
        .filter(AnnotationItem.document_id == doc_id)
        .order_by(AnnotationItem.page_number.asc(), AnnotationItem.created_at.asc())
        .all()
    )
    drafts = (
        db.query(FlashcardDraft)
        .filter(
            FlashcardDraft.document_id == doc_id,
            FlashcardDraft.review_status != "superseded",
        )
        .order_by(FlashcardDraft.sort_order.asc())
        .all()
    )
    latest_batch = (
        db.query(ExtractionBatch)
        .filter(ExtractionBatch.document_id == doc_id)
        .order_by(ExtractionBatch.created_at.desc())
        .first()
    )
    ink_strokes = (
        db.query(PdfInkStroke)
        .filter(PdfInkStroke.document_id == doc_id)
        .order_by(PdfInkStroke.page_number.asc(), PdfInkStroke.created_at.asc())
        .all()
    )

    return DocumentWorkspaceOut(
        document=PdfDocumentOut.model_validate(doc),
        annotations=[AnnotationOut.model_validate(a) for a in annotations],
        drafts=[FlashcardDraftOut.model_validate(d) for d in drafts],
        latest_batch=latest_batch,
        ink_strokes=[InkStrokeOut.model_validate(s) for s in ink_strokes],
    )


@app.patch("/api/v1/documents/{doc_id}", response_model=PdfDocumentOut)
def update_document(
    doc_id: str,
    payload: DocumentUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> PdfDocumentOut:
    doc = _get_owned_doc(db, doc_id, current_user.id)

    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(doc, k, v)
    db.commit()
    db.refresh(doc)
    return PdfDocumentOut.model_validate(doc)


@app.post("/api/v1/documents/{doc_id}/save-annotated-drive")
async def save_annotated_pdf_to_drive(
    doc_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, str]:
    doc = _get_owned_doc(db, doc_id, current_user.id)
    if not current_user.gdrive_refresh_token_enc:
        raise HTTPException(
            status_code=400,
            detail="Bạn chưa kết nối Google Drive cá nhân. Hãy vào Cài đặt để kết nối trước.",
        )
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="File PDF xuất ra bị rỗng.")

    file_name = Path(file.filename or f"{doc.title}-annotated.pdf").name
    if not file_name.lower().endswith(".pdf"):
        file_name = f"{file_name}.pdf"

    storage = _get_storage(current_user)
    try:
        drive_file_id, drive_url = storage.save_or_update_drive_pdf(
            file_name=file_name,
            content=content,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Không thể lưu file lên Google Drive: {exc}") from exc

    return {
        "drive_file_id": drive_file_id,
        "file_name": file_name,
        "drive_url": drive_url,
    }


@app.get("/api/v1/documents/{doc_id}/file")
def download_document_pdf(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    doc = _get_owned_doc(db, doc_id, current_user.id)

    storage = _get_storage(current_user)
    try:
        pdf_bytes = storage.load_pdf(
            file_hash=doc.file_hash,
            storage_type=doc.storage_type,
            storage_ref=doc.storage_ref,
        )
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Không thể tải PDF từ {doc.storage_type}: {exc}") from exc

    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'inline; filename="{doc.file_name}"'},
    )


@app.delete("/api/v1/documents/{doc_id}")
def delete_document(
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    doc = _get_owned_doc(db, doc_id, current_user.id)

    storage = _get_storage(current_user)
    storage.delete_pdf(
        file_hash=f"{current_user.id[:8]}_{doc.file_hash}",
        storage_type=doc.storage_type,
        storage_ref=doc.storage_ref,
    )
    db.delete(doc)
    db.commit()
    return {"deleted": True}


# --- Annotations ---


@app.post("/api/v1/documents/{doc_id}/annotations", response_model=AnnotationOut)
def create_annotation(
    doc_id: str,
    payload: AnnotationCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> AnnotationOut:
    _get_owned_doc(db, doc_id, current_user.id)

    now = utcnow()
    ann = AnnotationItem(
        document_id=doc_id,
        page_number=payload.page_number,
        item_type=payload.item_type,
        selected_text=payload.selected_text,
        user_input=payload.user_input,
        context_text=payload.context_text,
        anchor_json=payload.anchor_json,
        color=payload.color,
        is_flagged=payload.is_flagged,
        created_at=now,
        updated_at=now,
    )
    db.add(ann)
    db.commit()
    db.refresh(ann)
    return AnnotationOut.model_validate(ann)


@app.patch("/api/v1/annotations/{ann_id}", response_model=AnnotationOut)
def update_annotation(
    ann_id: str,
    payload: AnnotationUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> AnnotationOut:
    ann = (
        db.query(AnnotationItem)
        .join(PdfDocument, PdfDocument.id == AnnotationItem.document_id)
        .filter(AnnotationItem.id == ann_id, PdfDocument.user_id == current_user.id)
        .first()
    )
    if not ann:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục đánh dấu.")

    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(ann, k, v)
    ann.updated_at = utcnow()
    db.commit()
    db.refresh(ann)
    return AnnotationOut.model_validate(ann)


@app.delete("/api/v1/annotations/{ann_id}")
def delete_annotation(
    ann_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    ann = (
        db.query(AnnotationItem)
        .join(PdfDocument, PdfDocument.id == AnnotationItem.document_id)
        .filter(AnnotationItem.id == ann_id, PdfDocument.user_id == current_user.id)
        .first()
    )
    if not ann:
        raise HTTPException(status_code=404, detail="Không tìm thấy mục đánh dấu.")

    # Preserve reviewed/draft flashcards per ON DELETE SET NULL
    db.query(FlashcardDraft).filter(FlashcardDraft.annotation_id == ann_id).update(
        {FlashcardDraft.annotation_id: None},
        synchronize_session=False,
    )
    db.delete(ann)
    db.commit()
    return {"deleted": True}


# --- Ink Strokes / Drawings / Shapes / Typewriter ---


@app.post("/api/v1/documents/{doc_id}/ink-strokes", response_model=InkStrokeOut)
def create_ink_stroke(
    doc_id: str,
    payload: InkStrokeCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> InkStrokeOut:
    _get_owned_doc(db, doc_id, current_user.id)

    stroke = PdfInkStroke(
        document_id=doc_id,
        page_number=payload.page_number,
        tool=payload.tool,
        color=payload.color,
        stroke_width=payload.stroke_width,
        opacity=payload.opacity,
        points_json=[p.model_dump() for p in payload.points_json],
        text_content=payload.text_content,
        created_at=utcnow(),
    )
    db.add(stroke)
    db.commit()
    db.refresh(stroke)
    return InkStrokeOut.model_validate(stroke)


@app.patch("/api/v1/ink-strokes/{stroke_id}", response_model=InkStrokeOut)
def update_ink_stroke(
    stroke_id: str,
    payload: InkStrokeUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> InkStrokeOut:
    stroke = (
        db.query(PdfInkStroke)
        .join(PdfDocument, PdfDocument.id == PdfInkStroke.document_id)
        .filter(PdfInkStroke.id == stroke_id, PdfDocument.user_id == current_user.id)
        .first()
    )
    if not stroke:
        raise HTTPException(status_code=404, detail="Không tìm thấy nét vẽ.")

    data = payload.model_dump(exclude_unset=True)
    if "points_json" in data and data["points_json"] is not None:
        data["points_json"] = [p.model_dump() if hasattr(p, "model_dump") else p for p in data["points_json"]]
    for k, v in data.items():
        setattr(stroke, k, v)
    db.commit()
    db.refresh(stroke)
    return InkStrokeOut.model_validate(stroke)


@app.delete("/api/v1/ink-strokes/{stroke_id}")
def delete_ink_stroke(
    stroke_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    stroke = (
        db.query(PdfInkStroke)
        .join(PdfDocument, PdfDocument.id == PdfInkStroke.document_id)
        .filter(PdfInkStroke.id == stroke_id, PdfDocument.user_id == current_user.id)
        .first()
    )
    if not stroke:
        raise HTTPException(status_code=404, detail="Không tìm thấy nét vẽ.")

    db.delete(stroke)
    db.commit()
    return {"deleted": True}


@app.delete("/api/v1/documents/{doc_id}/pages/{page_number}/ink-strokes")
def clear_page_ink_strokes(
    doc_id: str,
    page_number: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, int]:
    _get_owned_doc(db, doc_id, current_user.id)
    deleted_count = (
        db.query(PdfInkStroke)
        .filter(PdfInkStroke.document_id == doc_id, PdfInkStroke.page_number == page_number)
        .delete(synchronize_session=False)
    )
    db.commit()
    return {"deleted_count": int(deleted_count)}


# --- AI Extraction + Persistence ---


@app.post("/api/v1/extractions/flagged", response_model=ExtractionResponse)
async def extract_flagged(
    payload: ExtractionRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ExtractionResponse:
    doc = None
    if payload.document_id:
        doc = _get_owned_doc(db, payload.document_id, current_user.id)

    requested_provider = (payload.provider or settings.ai_provider or "auto").strip().lower()
    uses_personal_key = bool((payload.api_key or "").strip())
    has_server_ai_key = bool(settings.gemini_api_key.strip() or settings.openai_api_key.strip())
    if requested_provider != "heuristic" and not uses_personal_key and has_server_ai_key:
        consume_daily_quota(
            db,
            current_user.id,
            "ai_extract",
            settings.daily_ai_extract_limit,
            detail=(
                f"Bạn đã dùng hết {settings.daily_ai_extract_limit} lượt quét AI miễn phí của hệ thống hôm nay. "
                "Bạn có thể nhập API Key cá nhân trong Cài đặt hoặc chọn chế độ Offline (Heuristic)."
            ),
        )

    result = await extract_flagged_items(payload, settings)

    if doc is not None:
        if True:
            now = utcnow()
            batch = ExtractionBatch(
                id=result.batch_id,
                document_id=doc.id,
                ai_model=result.ai_model,
                prompt_version=result.prompt_version,
                flagged_count=result.flagged_count,
                status=result.status,
                error_message=result.error_message,
                created_at=now,
                completed_at=now,
            )
            db.add(batch)

            if result.status != "failed":
                scanned_ids = [item.id for item in payload.items]
                active_drafts = (
                    db.query(FlashcardDraft)
                    .filter(
                        FlashcardDraft.document_id == doc.id,
                        FlashcardDraft.review_status != "superseded",
                    )
                    .all()
                )
                max_order = max((d.sort_order for d in active_drafts), default=0)
                edited_ann_ids = {
                    d.annotation_id
                    for d in active_drafts
                    if d.review_status == "edited" and d.annotation_id
                }

                for old in active_drafts:
                    if not old.annotation_id or old.annotation_id not in scanned_ids:
                        continue
                    if payload.preserve_edited and old.review_status == "edited":
                        continue
                    old.review_status = "superseded"
                    old.updated_at = now

                added_count = 0
                skipped_edited = 0
                for item in result.drafts:
                    if payload.preserve_edited and item.annotation_id in edited_ann_ids:
                        skipped_edited += 1
                        continue
                    max_order += 1
                    db.add(
                        FlashcardDraft(
                            document_id=doc.id,
                            batch_id=batch.id,
                            annotation_id=item.annotation_id,
                            term=item.term,
                            definition=item.definition,
                            page_number=item.page_number,
                            source_type=item.source_type,
                            is_selected=True,
                            review_status="draft",
                            sort_order=max_order,
                            created_at=now,
                            updated_at=now,
                        )
                    )
                    added_count += 1

                db.query(AnnotationItem).filter(
                    AnnotationItem.id.in_(scanned_ids)
                ).update(
                    {AnnotationItem.last_extracted_at: now},
                    synchronize_session=False,
                )

                result.added_count = added_count
                result.skipped_edited_count = skipped_edited

            db.commit()

    return result


# --- Flashcard Drafts (Review) ---


@app.post("/api/v1/documents/{doc_id}/flashcards", response_model=FlashcardDraftOut)
def create_manual_flashcard(
    doc_id: str,
    payload: ManualFlashcardCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FlashcardDraftOut:
    _get_owned_doc(db, doc_id, current_user.id)

    max_order = (
        db.query(func.max(FlashcardDraft.sort_order))
        .filter(
            FlashcardDraft.document_id == doc_id,
            FlashcardDraft.review_status != "superseded",
        )
        .scalar()
        or 0
    )
    now = utcnow()
    draft = FlashcardDraft(
        document_id=doc_id,
        batch_id=None,
        annotation_id=None,
        term=payload.term.strip(),
        definition=payload.definition.strip(),
        page_number=payload.page_number,
        source_type="manual",
        is_selected=True,
        review_status="edited",
        sort_order=max_order + 1,
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    db.commit()
    db.refresh(draft)
    return FlashcardDraftOut.model_validate(draft)


@app.patch("/api/v1/flashcards/{draft_id}", response_model=FlashcardDraftOut)
def update_flashcard(
    draft_id: str,
    payload: FlashcardUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FlashcardDraftOut:
    draft = _get_owned_draft(db, draft_id, current_user.id)

    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(draft, k, v)
    draft.updated_at = utcnow()
    db.commit()
    db.refresh(draft)
    return FlashcardDraftOut.model_validate(draft)


@app.post("/api/v1/documents/{doc_id}/flashcards/select-all")
def toggle_all_flashcards(
    doc_id: str,
    payload: SelectAllFlashcardsIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    _get_owned_doc(db, doc_id, current_user.id)
    db.query(FlashcardDraft).filter(
        FlashcardDraft.document_id == doc_id,
        FlashcardDraft.review_status != "superseded",
    ).update(
        {
            FlashcardDraft.is_selected: payload.is_selected,
            FlashcardDraft.updated_at: utcnow(),
        },
        synchronize_session=False,
    )
    db.commit()
    return {"updated": True}


@app.delete("/api/v1/flashcards/{draft_id}")
def delete_flashcard(
    draft_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    draft = _get_owned_draft(db, draft_id, current_user.id)
    db.delete(draft)
    db.commit()
    return {"deleted": True}


# --- Export Presets & File Export ---


@app.get("/api/v1/presets", response_model=list[ExportPresetOut])
def list_presets(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[ExportPresetOut]:
    presets = (
        db.query(ExportPreset)
        .filter(or_(ExportPreset.user_id.is_(None), ExportPreset.user_id == current_user.id))
        .order_by(ExportPreset.is_default.desc(), ExportPreset.name.asc())
        .all()
    )
    return [ExportPresetOut.model_validate(p) for p in presets]


@app.post("/api/v1/presets", response_model=ExportPresetOut)
def create_preset(
    payload: ExportPresetCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ExportPresetOut:
    preset = ExportPreset(user_id=current_user.id, **payload.model_dump(), updated_at=utcnow())
    db.add(preset)
    db.commit()
    db.refresh(preset)
    return ExportPresetOut.model_validate(preset)


@app.patch("/api/v1/presets/{preset_id}", response_model=ExportPresetOut)
def update_preset(
    preset_id: str,
    payload: ExportPresetUpdateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> ExportPresetOut:
    preset = (
        db.query(ExportPreset)
        .filter(
            ExportPreset.id == preset_id,
            or_(ExportPreset.user_id.is_(None), ExportPreset.user_id == current_user.id),
        )
        .first()
    )
    if not preset:
        raise HTTPException(status_code=404, detail="Không tìm thấy preset.")
    if preset.user_id is None:
        raise HTTPException(
            status_code=403,
            detail="Preset hệ thống không thể sửa trực tiếp — hãy lưu thành preset riêng.",
        )
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(preset, k, v)
    preset.updated_at = utcnow()
    db.commit()
    db.refresh(preset)
    return ExportPresetOut.model_validate(preset)


@app.post("/api/v1/exports")
def export_flashcards(
    payload: ExportRequest,
    _current_user: User = Depends(get_current_user),
) -> Response:
    content, media_type, disposition, conflicts = compile_export(payload)
    headers = {"Content-Disposition": disposition}
    if conflicts:
        headers["X-Delimiter-Conflicts"] = ",".join(str(i) for i in conflicts)
    return Response(content=content, media_type=media_type, headers=headers)


# --- Flashcard Study & Spaced Repetition (Phase 1) ---


def _build_study_deck(
    db: Session,
    user_id: str,
    doc_id: str | None,
    filter_mode: str,
) -> DocumentStudyDeckOut:
    query = (
        db.query(FlashcardDraft, CardStudyProgress, AnnotationItem.context_text)
        .join(PdfDocument, PdfDocument.id == FlashcardDraft.document_id)
        .outerjoin(CardStudyProgress, CardStudyProgress.card_id == FlashcardDraft.id)
        .outerjoin(AnnotationItem, AnnotationItem.id == FlashcardDraft.annotation_id)
        .filter(
            PdfDocument.user_id == user_id,
            FlashcardDraft.review_status != "superseded",
        )
    )
    if doc_id is not None:
        query = query.filter(FlashcardDraft.document_id == doc_id)

    rows = query.order_by(FlashcardDraft.sort_order.asc(), FlashcardDraft.created_at.desc()).all()

    now = utcnow()
    all_cards: list[StudyCardOut] = []
    due_count = 0
    new_count = 0
    learning_count = 0
    mastered_count = 0

    for draft, prog, ctx_text in rows:
        mastery = prog.mastery_level if prog else "new"
        next_rev = prog.next_review_at if prog else None
        is_due = (next_rev is None) or (next_rev <= now)

        if is_due:
            due_count += 1
        if mastery == "new":
            new_count += 1
        elif mastery == "learning":
            learning_count += 1
        else:
            mastered_count += 1

        all_cards.append(
            StudyCardOut(
                id=draft.id,
                document_id=draft.document_id,
                term=draft.term,
                definition=draft.definition,
                page_number=draft.page_number,
                source_type=draft.source_type,
                context_text=ctx_text,
                mastery_level=mastery,
                ease_factor=prog.ease_factor if prog else 2.5,
                interval_days=prog.interval_days if prog else 0,
                repetitions=prog.repetitions if prog else 0,
                lapses=prog.lapses if prog else 0,
                last_reviewed_at=prog.last_reviewed_at if prog else None,
                next_review_at=next_rev,
                is_due=is_due,
            )
        )

    if filter_mode == "due":
        filtered = [c for c in all_cards if c.is_due]
    elif filter_mode == "learning":
        filtered = [c for c in all_cards if c.mastery_level != "mastered"]
    elif filter_mode == "mastered":
        filtered = [c for c in all_cards if c.mastery_level == "mastered"]
    else:
        filtered = all_cards

    return DocumentStudyDeckOut(
        document_id=doc_id or "all",
        summary=StudySummaryOut(
            total=len(all_cards),
            due=due_count,
            new_count=new_count,
            learning=learning_count,
            mastered=mastered_count,
        ),
        cards=filtered,
    )


@app.get("/api/v1/study/overview", response_model=StudyOverviewOut)
def get_study_overview(
    study_date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> StudyOverviewOut:
    now = utcnow()
    valid_study_date = validate_study_date(study_date) if study_date is not None else None
    active_drafts = (
        db.query(FlashcardDraft)
        .join(PdfDocument, PdfDocument.id == FlashcardDraft.document_id)
        .filter(
            PdfDocument.user_id == current_user.id,
            FlashcardDraft.review_status != "superseded",
        )
        .all()
    )
    active_card_ids: set[str] = {d.id for d in active_drafts}
    progress_rows = (
        db.query(CardStudyProgress).filter(CardStudyProgress.card_id.in_(active_card_ids)).all()
        if active_card_ids
        else []
    )
    progress_by_card = {p.card_id: p for p in progress_rows}

    drafts_by_doc: dict[str, list[FlashcardDraft]] = {}
    for d in active_drafts:
        drafts_by_doc.setdefault(d.document_id, []).append(d)

    all_stats = compute_deck_progress([progress_by_card.get(d.id) for d in active_drafts], now=now)

    # 1. Folders & Vocab Files (batched, user-scoped)
    folders = (
        db.query(VocabFolder)
        .filter(VocabFolder.user_id == current_user.id)
        .order_by(VocabFolder.updated_at.desc())
        .all()
    )
    folder_ids = [f.id for f in folders]
    vocab_files = (
        db.query(VocabFile)
        .filter(VocabFile.folder_id.in_(folder_ids))
        .order_by(VocabFile.updated_at.desc())
        .all()
        if folder_ids
        else []
    )
    vf_ids = [vf.id for vf in vocab_files]
    file_links = (
        db.query(VocabFileCard).filter(VocabFileCard.vocab_file_id.in_(vf_ids)).all()
        if vf_ids
        else []
    )

    cards_by_file: dict[str, list[str]] = {}
    for link in file_links:
        if link.card_id in active_card_ids:
            cards_by_file.setdefault(link.vocab_file_id, []).append(link.card_id)

    files_by_folder: dict[str, list[VocabFile]] = {}
    for vf in vocab_files:
        files_by_folder.setdefault(vf.folder_id, []).append(vf)

    daily_easy_counts: dict[str, int] | None = None
    if valid_study_date is not None:
        daily_easy_counts = get_daily_easy_counts_by_file(
            db,
            current_user.id,
            valid_study_date,
            {vf.id: cards_by_file.get(vf.id, []) for vf in vocab_files},
        )
        # Reload vocab_files metadata in case rollover updated next_review_date / srs_stage
        for vf in vocab_files:
            db.refresh(vf)

    folders_out: list[VocabFolderWithProgressOut] = []
    recent_candidates: list[tuple[object, StudyDeckProgressOut]] = []

    for folder in folders:
        folder_files_out: list[VocabFileProgressOut] = []
        for vf in files_by_folder.get(folder.id, []):
            cids = cards_by_file.get(vf.id, [])
            stats = compute_deck_progress([progress_by_card.get(cid) for cid in cids], now=now)
            easy_today = daily_easy_counts.get(vf.id, 0) if daily_easy_counts is not None else 0
            daily_pct: int | None = None
            if daily_easy_counts is not None:
                if stats["total"] > 0:
                    daily_pct = 100 if easy_today >= stats["total"] else min(99, round((easy_today / stats["total"]) * 100))
                else:
                    daily_pct = 0
            lbl = stage_label_for_vocab_file(vf)
            folder_files_out.append(
                VocabFileProgressOut(
                    id=vf.id,
                    folder_id=vf.folder_id,
                    document_id=vf.document_id,
                    name=vf.name,
                    drive_file_id=vf.drive_file_id,
                    last_synced_at=vf.last_synced_at,
                    last_opened_at=vf.last_opened_at,
                    srs_stage=int(vf.srs_stage or 0),
                    next_review_date=vf.next_review_date,
                    last_completed_date=vf.last_completed_date,
                    created_at=vf.created_at,
                    updated_at=vf.updated_at,
                    card_count=stats["total"],
                    mastered_count=stats["mastered"],
                    learning_count=stats["learning"],
                    new_count=stats["new_count"],
                    due_count=stats["due"],
                    progress_pct=stats["progress_pct"],
                    stage_label=lbl,
                    easy_today_count=easy_today,
                    daily_progress_pct=daily_pct,
                )
            )
            if vf.last_opened_at is not None:
                last_act = vf.last_opened_at
                if stats["last_reviewed_at"] and stats["last_reviewed_at"] > last_act:
                    last_act = stats["last_reviewed_at"]
                recent_candidates.append(
                    (
                        last_act,
                        StudyDeckProgressOut(
                            kind="vocab_file",
                            id=vf.id,
                            title=vf.name,
                            subtitle=f"Thư mục: {folder.name}",
                            total_cards=stats["total"],
                            mastered_count=stats["mastered"],
                            learning_count=stats["learning"],
                            new_count=stats["new_count"],
                            due_count=stats["due"],
                            progress_pct=stats["progress_pct"],
                            last_opened_at=last_act,
                            drive_synced=bool(vf.drive_file_id),
                            folder_id=folder.id,
                            folder_name=folder.name,
                            srs_stage=int(vf.srs_stage or 0),
                            stage_label=lbl,
                            next_review_date=vf.next_review_date,
                            easy_today_count=easy_today,
                            daily_progress_pct=daily_pct,
                        ),
                    )
                )
        folders_out.append(
            VocabFolderWithProgressOut(
                id=folder.id,
                name=folder.name,
                description=folder.description,
                drive_folder_id=folder.drive_folder_id,
                created_at=folder.created_at,
                updated_at=folder.updated_at,
                files=folder_files_out,
            )
        )

    # 2. PDF / Document decks
    docs = (
        db.query(PdfDocument)
        .filter(PdfDocument.user_id == current_user.id)
        .order_by(PdfDocument.last_opened_at.desc())
        .all()
    )
    pdf_decks_out: list[StudyDeckProgressOut] = []
    for doc in docs:
        doc_drafts = drafts_by_doc.get(doc.id, [])
        stats = compute_deck_progress([progress_by_card.get(d.id) for d in doc_drafts], now=now)
        is_manual = doc.file_hash == "manual-deck-default" or doc.storage_ref == "manual"
        last_act = doc.last_opened_at
        if stats["last_reviewed_at"] and (last_act is None or stats["last_reviewed_at"] > last_act):
            last_act = stats["last_reviewed_at"]
        deck_item = StudyDeckProgressOut(
            kind="doc",
            id=doc.id,
            title=doc.title,
            subtitle="Bộ thẻ tự tạo" if is_manual else "Tài liệu PDF",
            total_cards=stats["total"],
            mastered_count=stats["mastered"],
            learning_count=stats["learning"],
            new_count=stats["new_count"],
            due_count=stats["due"],
            progress_pct=stats["progress_pct"],
            last_opened_at=last_act,
            drive_synced=doc.storage_type == "gdrive",
        )
        pdf_decks_out.append(deck_item)
        if stats["total"] > 0 and last_act is not None:
            recent_candidates.append((last_act, deck_item))

    recent_candidates.sort(key=lambda pair: pair[0], reverse=True)
    recent_decks = [item for _, item in recent_candidates[:4]]

    return StudyOverviewOut(
        recent_decks=recent_decks,
        folders=folders_out,
        pdf_decks=pdf_decks_out,
        total_cards=all_stats["total"],
        total_mastered=all_stats["mastered"],
        total_due=all_stats["due"],
    )


@app.get("/api/v1/study/cards", response_model=DocumentStudyDeckOut)
def get_all_study_cards(
    filter: str = "all",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentStudyDeckOut:
    return _build_study_deck(db, current_user.id, None, filter)


@app.post("/api/v1/study/cards", response_model=FlashcardDraftOut)
def create_study_card(
    payload: StudyCardCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> FlashcardDraftOut:
    target_doc: PdfDocument | None = None
    if payload.document_id and payload.document_id not in ("all", "manual"):
        target_doc = _get_owned_doc(db, payload.document_id, current_user.id)

    if target_doc is None:
        target_doc = _get_or_create_manual_deck_doc(db, current_user.id)

    max_order = (
        db.query(func.max(FlashcardDraft.sort_order))
        .filter(
            FlashcardDraft.document_id == target_doc.id,
            FlashcardDraft.review_status != "superseded",
        )
        .scalar()
        or 0
    )
    now = utcnow()
    draft = FlashcardDraft(
        document_id=target_doc.id,
        batch_id=None,
        annotation_id=None,
        term=payload.term.strip(),
        definition=payload.definition.strip(),
        page_number=payload.page_number,
        source_type="manual",
        is_selected=True,
        review_status="edited",
        sort_order=max_order + 1,
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    target_doc.last_opened_at = now
    db.commit()
    db.refresh(draft)
    return FlashcardDraftOut.model_validate(draft)


@app.get("/api/v1/documents/{doc_id}/study-cards", response_model=DocumentStudyDeckOut)
def get_study_cards(
    doc_id: str,
    filter: str = "all",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentStudyDeckOut:
    doc = _get_owned_doc(db, doc_id, current_user.id)
    doc.last_opened_at = utcnow()
    db.commit()
    return _build_study_deck(db, current_user.id, doc_id, filter)


@app.post("/api/v1/study/cards/{card_id}/review", response_model=CardStudyProgressOut)
def review_study_card(
    card_id: str,
    payload: CardReviewIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> CardStudyProgressOut:
    _get_owned_draft(db, card_id, current_user.id)

    if payload.study_date is not None and payload.vocab_file_id:
        valid_date = validate_study_date(payload.study_date)
        record_daily_card_review(
            db,
            current_user.id,
            valid_date,
            payload.vocab_file_id,
            card_id,
            payload.rating,
            commit=False,
            enforce_sequential_lock=payload.enforce_sequential_lock,
        )

    prog = db.query(CardStudyProgress).filter(CardStudyProgress.card_id == card_id).first()
    if not prog:
        prog = CardStudyProgress(card_id=card_id)
        db.add(prog)

    apply_sm2_review(prog, payload.rating)
    db.commit()
    db.refresh(prog)
    return CardStudyProgressOut.model_validate(prog)


# --- Daily Learning Dashboard & Spaced-Repetition Plan ---


@app.get("/api/v1/dashboard/today", response_model=DashboardTodayOut)
def get_dashboard_today(
    date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardTodayOut:
    target_date = validate_study_date(date or datetime.now(timezone.utc).date())
    return build_dashboard_today(db, current_user.id, target_date)


@app.post("/api/v1/dashboard/today/decks", response_model=DashboardTodayOut)
def post_dashboard_today_deck(
    payload: DailyPlanAddDeckIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardTodayOut:
    target_date = validate_study_date(payload.date)
    add_deck_to_daily_plan(db, current_user.id, target_date, payload.vocab_file_id)
    return build_dashboard_today(db, current_user.id, target_date)


@app.delete("/api/v1/dashboard/today/decks/{vocab_file_id}", response_model=DashboardTodayOut)
def delete_dashboard_today_deck(
    vocab_file_id: str,
    date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardTodayOut:
    target_date = validate_study_date(date or datetime.now(timezone.utc).date())
    remove_deck_from_daily_plan(db, current_user.id, target_date, vocab_file_id)
    return build_dashboard_today(db, current_user.id, target_date)


@app.get("/api/v1/dashboard/today/synthesis", response_model=DailySynthesisOut)
def get_dashboard_today_synthesis(
    date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DailySynthesisOut:
    target_date = validate_study_date(date or datetime.now(timezone.utc).date())
    return get_synthesis_cards(db, current_user.id, target_date)


@app.post("/api/v1/dashboard/today/synthesis/complete", response_model=DailySynthesisCompleteOut)
def post_dashboard_today_synthesis_complete(
    payload: DailySynthesisCompleteIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DailySynthesisCompleteOut:
    target_date = validate_study_date(payload.date)
    return complete_daily_synthesis(db, current_user.id, target_date)


@app.get("/api/v1/dashboard/calendar", response_model=DashboardCalendarOut)
def get_dashboard_calendar(
    month: str,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardCalendarOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return build_dashboard_calendar(db, current_user.id, month, ref_today)


@app.get("/api/v1/dashboard/day", response_model=DashboardDayDetailOut)
def get_dashboard_day(
    date: date_type,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardDayDetailOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return build_dashboard_day_detail(db, current_user.id, date, ref_today)


@app.post("/api/v1/dashboard/schedule", response_model=DashboardDayDetailOut)
def post_dashboard_schedule(
    payload: DeckScheduleCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardDayDetailOut:
    ref_today = validate_study_date(payload.today or datetime.now(timezone.utc).date())
    return schedule_deck_for_date(db, current_user.id, payload.vocab_file_id, payload.target_date, ref_today)


@app.delete("/api/v1/dashboard/schedule/{schedule_id}", response_model=DashboardDayDetailOut)
def delete_dashboard_schedule_endpoint(
    schedule_id: str,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardDayDetailOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return delete_deck_schedule(db, current_user.id, schedule_id, ref_today)


@app.get("/api/v1/study/vocab-files/{file_id}/roadmap", response_model=DeckRoadmapOut)
def get_vocab_file_roadmap(
    file_id: str,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DeckRoadmapOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return build_deck_roadmap(db, current_user.id, file_id, ref_today)


@app.post("/api/v1/study/sessions", response_model=StudySessionOut)
def create_study_session(
    payload: StudySessionCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> StudySessionOut:
    if payload.document_id:
        _get_owned_doc(db, payload.document_id, current_user.id)
    now = utcnow()
    session = StudySession(
        user_id=current_user.id,
        document_id=payload.document_id,
        mode=payload.mode,
        total_cards=payload.total_cards,
        known_count=payload.known_count,
        started_at=now,
        completed_at=now,
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return StudySessionOut.model_validate(session)


@app.get("/api/v1/study/pronounce", response_model=PronunciationOut)
async def pronounce_term(term: str) -> PronunciationOut:
    if not term.strip():
        raise HTTPException(status_code=400, detail="Thiếu từ cần phát âm.")
    data = await lookup_pronunciation(term)
    return PronunciationOut(**data)


# --- Vocab Folders & Files (MySQL + Google Drive JSON Sync) ---


def _build_vocab_file_out(db: Session, vf: VocabFile) -> VocabFileOut:
    cnt = db.query(func.count(VocabFileCard.card_id)).filter(VocabFileCard.vocab_file_id == vf.id).scalar() or 0
    base = VocabFileOut.model_validate(vf).model_dump()
    base["card_count"] = cnt
    return VocabFileOut(**base)


def _sync_vocab_file_to_storage(db: Session, vf: VocabFile) -> str | None:
    """Serialize all cards of a VocabFile and sync JSON to Google Drive (and local cache)."""
    folder = db.query(VocabFolder).filter(VocabFolder.id == vf.folder_id).first()
    owner = db.query(User).filter(User.id == folder.user_id).first() if folder and folder.user_id else None
    storage = _get_storage(owner)
    warning: str | None = None

    if folder and not folder.drive_folder_id and storage.is_gdrive_enabled:
        try:
            folder.drive_folder_id = storage.create_drive_folder(folder.name)
            db.flush()
        except Exception as exc:
            warning = f"Chưa tạo được thư mục trên Google Drive: {exc}"

    rows = (
        db.query(FlashcardDraft, CardStudyProgress)
        .join(VocabFileCard, VocabFileCard.card_id == FlashcardDraft.id)
        .outerjoin(CardStudyProgress, CardStudyProgress.card_id == FlashcardDraft.id)
        .filter(VocabFileCard.vocab_file_id == vf.id)
        .order_by(VocabFileCard.sort_order.asc())
        .all()
    )
    now = utcnow()
    payload: dict[str, object] = {
        "vocab_file_id": vf.id,
        "folder_name": folder.name if folder else "",
        "file_name": vf.name,
        "updated_at": now.isoformat(),
        "cards": [
            {
                "id": card.id,
                "term": card.term,
                "definition": card.definition,
                "source_type": card.source_type,
                "page_number": card.page_number,
                "mastery_level": prog.mastery_level if prog else "new",
            }
            for card, prog in rows
        ],
    }

    drive_id, sync_warn = storage.sync_vocab_file_json(
        vocab_file_id=vf.id,
        file_name=vf.name,
        payload=payload,
        parent_drive_folder_id=folder.drive_folder_id if folder else None,
        existing_drive_file_id=vf.drive_file_id,
    )
    if drive_id:
        vf.drive_file_id = drive_id
        vf.last_synced_at = now
    vf.updated_at = now
    db.commit()
    db.refresh(vf)
    return sync_warn or warning


@app.get("/api/v1/vocab/folders", response_model=list[VocabFolderOut])
def list_vocab_folders(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[VocabFolderOut]:
    folders = (
        db.query(VocabFolder)
        .filter(VocabFolder.user_id == current_user.id)
        .order_by(VocabFolder.created_at.desc())
        .all()
    )
    if not folders:
        return []
    vf_ids = [vf.id for f in folders for vf in f.files]

    counts = dict(
        db.query(VocabFileCard.vocab_file_id, func.count(VocabFileCard.card_id))
        .filter(VocabFileCard.vocab_file_id.in_(vf_ids))
        .group_by(VocabFileCard.vocab_file_id)
        .all()
    ) if vf_ids else {}
    result: list[VocabFolderOut] = []
    for f in folders:
        files_out = []
        for vf in sorted(f.files, key=lambda item: item.updated_at, reverse=True):
            base_f = VocabFileOut.model_validate(vf).model_dump()
            base_f["card_count"] = counts.get(vf.id, 0)
            files_out.append(VocabFileOut(**base_f))
        result.append(
            VocabFolderOut(
                id=f.id,
                name=f.name,
                description=f.description,
                drive_folder_id=f.drive_folder_id,
                created_at=f.created_at,
                updated_at=f.updated_at,
                files=files_out,
            )
        )
    return result


@app.post("/api/v1/vocab/folders", response_model=VocabFolderOut)
def create_vocab_folder(
    payload: VocabFolderCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFolderOut:
    now = utcnow()
    drive_folder_id: str | None = None
    drive_warning: str | None = None

    storage = _get_storage(current_user)
    if storage.is_gdrive_enabled:
        try:
            drive_folder_id = storage.create_drive_folder(payload.name.strip())
        except Exception as exc:
            drive_warning = f"Đã tạo thư mục trong MySQL nhưng chưa tạo được trên Google Drive: {exc}"

    folder = VocabFolder(
        user_id=current_user.id,
        name=payload.name.strip(),
        description=(payload.description or "").strip() or None,
        drive_folder_id=drive_folder_id,
        created_at=now,
        updated_at=now,
    )
    db.add(folder)
    db.commit()
    db.refresh(folder)
    return VocabFolderOut(
        id=folder.id,
        name=folder.name,
        description=folder.description,
        drive_folder_id=folder.drive_folder_id,
        created_at=folder.created_at,
        updated_at=folder.updated_at,
        files=[],
        drive_warning=drive_warning,
    )


@app.delete("/api/v1/vocab/folders/{folder_id}")
def delete_vocab_folder(
    folder_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    folder = _get_owned_folder(db, folder_id, current_user.id)

    storage = _get_storage(current_user)
    for vf in folder.files:
        storage.delete_vocab_file_storage(vf.id, vf.drive_file_id)
    storage.delete_drive_folder(folder.drive_folder_id)

    db.delete(folder)
    db.commit()
    return {"deleted": True}


@app.post("/api/v1/vocab/folders/{folder_id}/files", response_model=VocabFileActionOut)
def create_vocab_file(
    folder_id: str,
    payload: VocabFileCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFileActionOut:
    _get_owned_folder(db, folder_id, current_user.id)
    if payload.document_id:
        _get_owned_doc(db, payload.document_id, current_user.id)

    now = utcnow()
    vf = VocabFile(
        folder_id=folder_id,
        document_id=payload.document_id or None,
        name=payload.name.strip(),
        created_at=now,
        updated_at=now,
    )
    db.add(vf)
    db.flush()

    imported_count = 0
    if payload.document_id:
        drafts = (
            db.query(FlashcardDraft)
            .filter(
                FlashcardDraft.document_id == payload.document_id,
                FlashcardDraft.review_status != "superseded",
            )
            .order_by(FlashcardDraft.sort_order.asc())
            .all()
        )
        for idx, d in enumerate(drafts, start=1):
            db.add(VocabFileCard(vocab_file_id=vf.id, card_id=d.id, sort_order=idx, added_at=now))
            imported_count += 1

    db.commit()
    db.refresh(vf)
    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return VocabFileActionOut(
        file=_build_vocab_file_out(db, vf),
        drive_warning=drive_warning,
        imported_count=imported_count,
    )


@app.delete("/api/v1/vocab/files/{file_id}")
def delete_vocab_file(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)

    storage = _get_storage(current_user)
    storage.delete_vocab_file_storage(vf.id, vf.drive_file_id)
    db.delete(vf)
    db.commit()
    return {"deleted": True}


@app.get("/api/v1/vocab/files/{file_id}/study-cards", response_model=DocumentStudyDeckOut)
def get_vocab_file_study_cards(
    file_id: str,
    filter: str = "all",
    study_date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentStudyDeckOut:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)
    vf.last_opened_at = utcnow()
    db.commit()

    daily_easy_map: dict[str, bool] | None = None
    if study_date is not None:
        valid_date = validate_study_date(study_date)
        daily_easy_map = get_daily_easy_map(db, current_user.id, valid_date, file_id)

    rows = (
        db.query(FlashcardDraft, CardStudyProgress, AnnotationItem.context_text)
        .join(VocabFileCard, VocabFileCard.card_id == FlashcardDraft.id)
        .outerjoin(CardStudyProgress, CardStudyProgress.card_id == FlashcardDraft.id)
        .outerjoin(AnnotationItem, AnnotationItem.id == FlashcardDraft.annotation_id)
        .filter(
            VocabFileCard.vocab_file_id == file_id,
            FlashcardDraft.review_status != "superseded",
        )
        .order_by(VocabFileCard.sort_order.asc())
        .all()
    )

    now = utcnow()
    all_cards: list[StudyCardOut] = []
    due_count = new_count = learning_count = mastered_count = 0

    for draft, prog, ctx_text in rows:
        mastery = prog.mastery_level if prog else "new"
        next_rev = prog.next_review_at if prog else None
        is_due = (next_rev is None) or (next_rev <= now)
        if is_due:
            due_count += 1
        if mastery == "new":
            new_count += 1
        elif mastery == "learning":
            learning_count += 1
        else:
            mastered_count += 1

        all_cards.append(
            StudyCardOut(
                id=draft.id,
                document_id=draft.document_id,
                term=draft.term,
                definition=draft.definition,
                page_number=draft.page_number,
                source_type=draft.source_type,
                context_text=ctx_text,
                mastery_level=mastery,
                ease_factor=prog.ease_factor if prog else 2.5,
                interval_days=prog.interval_days if prog else 0,
                repetitions=prog.repetitions if prog else 0,
                lapses=prog.lapses if prog else 0,
                last_reviewed_at=prog.last_reviewed_at if prog else None,
                next_review_at=next_rev,
                is_due=is_due,
                is_easy_today=(daily_easy_map.get(draft.id, False) if daily_easy_map is not None else None),
            )
        )

    if filter == "due":
        filtered = [c for c in all_cards if c.is_due]
    elif filter == "learning":
        filtered = [c for c in all_cards if c.mastery_level != "mastered"]
    elif filter == "mastered":
        filtered = [c for c in all_cards if c.mastery_level == "mastered"]
    else:
        filtered = all_cards

    return DocumentStudyDeckOut(
        document_id=file_id,
        summary=StudySummaryOut(
            total=len(all_cards),
            due=due_count,
            new_count=new_count,
            learning=learning_count,
            mastered=mastered_count,
        ),
        cards=filtered,
    )


@app.post("/api/v1/vocab/files/{file_id}/cards", response_model=VocabFileCardCreateOut)
def add_card_to_vocab_file(
    file_id: str,
    payload: VocabFileCardCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFileCardCreateOut:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)

    target_doc_id = vf.document_id or _get_or_create_manual_deck_doc(db, current_user.id).id
    max_doc_order = (
        db.query(func.max(FlashcardDraft.sort_order))
        .filter(FlashcardDraft.document_id == target_doc_id)
        .scalar()
        or 0
    )
    max_file_order = (
        db.query(func.max(VocabFileCard.sort_order))
        .filter(VocabFileCard.vocab_file_id == file_id)
        .scalar()
        or 0
    )

    now = utcnow()
    draft = FlashcardDraft(
        document_id=target_doc_id,
        batch_id=None,
        annotation_id=None,
        term=payload.term.strip(),
        definition=payload.definition.strip(),
        page_number=payload.page_number,
        source_type="manual",
        is_selected=True,
        review_status="edited",
        sort_order=max_doc_order + 1,
        created_at=now,
        updated_at=now,
    )
    db.add(draft)
    db.flush()
    db.add(VocabFileCard(vocab_file_id=file_id, card_id=draft.id, sort_order=max_file_order + 1, added_at=now))
    db.commit()
    db.refresh(draft)

    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return VocabFileCardCreateOut(
        card=FlashcardDraftOut.model_validate(draft),
        drive_file_id=vf.drive_file_id,
        drive_warning=drive_warning,
    )


@app.post("/api/v1/vocab/files/{file_id}/import-pdf/{doc_id}", response_model=VocabFileActionOut)
def import_pdf_cards_to_vocab_file(
    file_id: str,
    doc_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFileActionOut:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)
    _get_owned_doc(db, doc_id, current_user.id)

    existing_ids = {
        row[0]
        for row in db.query(VocabFileCard.card_id)
        .filter(VocabFileCard.vocab_file_id == file_id)
        .all()
    }
    max_order = (
        db.query(func.max(VocabFileCard.sort_order))
        .filter(VocabFileCard.vocab_file_id == file_id)
        .scalar()
        or 0
    )
    drafts = (
        db.query(FlashcardDraft)
        .filter(
            FlashcardDraft.document_id == doc_id,
            FlashcardDraft.review_status != "superseded",
        )
        .order_by(FlashcardDraft.sort_order.asc())
        .all()
    )
    now = utcnow()
    imported = 0
    for d in drafts:
        if d.id in existing_ids:
            continue
        max_order += 1
        db.add(VocabFileCard(vocab_file_id=file_id, card_id=d.id, sort_order=max_order, added_at=now))
        imported += 1

    db.commit()
    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return VocabFileActionOut(
        file=_build_vocab_file_out(db, vf),
        drive_warning=drive_warning,
        imported_count=imported,
    )


@app.delete("/api/v1/vocab/files/{file_id}/cards/{card_id}")
def remove_card_from_vocab_file(
    file_id: str,
    card_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, object]:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)

    link = (
        db.query(VocabFileCard)
        .filter(VocabFileCard.vocab_file_id == file_id, VocabFileCard.card_id == card_id)
        .first()
    )
    if link:
        db.delete(link)
        db.commit()
    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return {"deleted": True, "drive_warning": drive_warning}


@app.post("/api/v1/vocab/files/{file_id}/sync-drive", response_model=VocabFileActionOut)
def sync_vocab_file_drive(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFileActionOut:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)

    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return VocabFileActionOut(
        file=_build_vocab_file_out(db, vf),
        drive_warning=drive_warning,
    )


@app.get("/api/v1/vocab/excel-template")
def download_vocab_excel_template(
    deck_name: str = "",
    current_user: User = Depends(get_current_user),
) -> Response:
    _ = current_user
    clean_name = deck_name.strip()
    data = build_vocab_excel_bytes(deck_name=clean_name, cards=None)
    filename = safe_filename(f"{clean_name}-template" if clean_name else "dekipdf-vocab-template", "xlsx")
    disposition = f'attachment; filename="vocab-template.xlsx"; filename*=UTF-8\'\'{quote(filename)}'
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": disposition,
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@app.get("/api/v1/vocab/files/{file_id}/export-excel")
def export_vocab_file_excel(
    file_id: str,
    mode: str = "with_cards",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)
    if mode not in ("with_cards", "template"):
        raise HTTPException(status_code=400, detail="Chế độ xuất không hợp lệ (chọn 'with_cards' hoặc 'template').")

    if mode == "template":
        data = build_vocab_excel_bytes(deck_name=vf.name, cards=None)
        filename = safe_filename(f"{vf.name}-template", "xlsx")
    else:
        rows = (
            db.query(FlashcardDraft)
            .join(VocabFileCard, VocabFileCard.card_id == FlashcardDraft.id)
            .filter(
                VocabFileCard.vocab_file_id == file_id,
                FlashcardDraft.review_status != "superseded",
            )
            .order_by(VocabFileCard.sort_order.asc(), FlashcardDraft.created_at.asc())
            .all()
        )
        data = build_vocab_excel_bytes(
            deck_name=vf.name,
            cards=[
                ExportDraftIn(
                    term=c.term,
                    definition=c.definition,
                    page_number=c.page_number,
                    source_type=c.source_type,
                )
                for c in rows
            ],
        )
        filename = safe_filename(vf.name, "xlsx")

    disposition = f'attachment; filename="flashcards.xlsx"; filename*=UTF-8\'\'{quote(filename)}'
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": disposition,
            "Access-Control-Expose-Headers": "Content-Disposition",
        },
    )


@app.post("/api/v1/vocab/files/{file_id}/import-excel", response_model=VocabFileActionOut)
async def import_excel_cards_to_vocab_file(
    file_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFileActionOut:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)

    filename = (file.filename or "").lower()
    if filename and not filename.endswith(".xlsx"):
        raise HTTPException(status_code=400, detail="Chỉ hỗ trợ định dạng file Excel (.xlsx).")

    raw_bytes = await file.read()
    try:
        pairs, skipped = parse_xlsx_cards(raw_bytes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing_rows = (
        db.query(FlashcardDraft.term, FlashcardDraft.definition)
        .join(VocabFileCard, VocabFileCard.card_id == FlashcardDraft.id)
        .filter(
            VocabFileCard.vocab_file_id == file_id,
            FlashcardDraft.review_status != "superseded",
        )
        .all()
    )
    seen = {(t.strip().lower(), d.strip().lower()) for t, d in existing_rows}

    target_doc_id = vf.document_id or _get_or_create_manual_deck_doc(db, current_user.id).id
    max_doc_order = (
        db.query(func.max(FlashcardDraft.sort_order))
        .filter(FlashcardDraft.document_id == target_doc_id)
        .scalar()
        or 0
    )
    max_file_order = (
        db.query(func.max(VocabFileCard.sort_order))
        .filter(VocabFileCard.vocab_file_id == file_id)
        .scalar()
        or 0
    )

    now = utcnow()
    imported = 0
    for term, definition in pairs:
        key = (term.lower(), definition.lower())
        if key in seen:
            skipped += 1
            continue
        seen.add(key)
        max_doc_order += 1
        max_file_order += 1
        draft = FlashcardDraft(
            document_id=target_doc_id,
            batch_id=None,
            annotation_id=None,
            term=term,
            definition=definition,
            page_number=None,
            source_type="manual",
            is_selected=True,
            review_status="edited",
            sort_order=max_doc_order,
            created_at=now,
            updated_at=now,
        )
        db.add(draft)
        db.flush()
        db.add(
            VocabFileCard(
                vocab_file_id=file_id,
                card_id=draft.id,
                sort_order=max_file_order,
                added_at=now,
            )
        )
        imported += 1

    db.commit()
    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return VocabFileActionOut(
        file=_build_vocab_file_out(db, vf),
        drive_warning=drive_warning,
        imported_count=imported,
        skipped_count=skipped,
    )
