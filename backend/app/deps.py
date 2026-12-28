"""Shared settings, auth and ownership helpers used by the routers."""
import logging

from fastapi import Depends, Header, HTTPException, Request, UploadFile
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import get_db
from app.models import (
    Board,
    FlashcardDraft,
    PdfDocument,
    User,
    VocabFile,
    VocabFolder,
    utcnow,
)
from app.services.auth_service import (
    decode_access_token,
    decrypt_secret,
    password_fingerprint,
)
from app.services.storage_service import (
    DriveCredentials,
    PdfStorageService,
)

settings = get_settings()
logger = logging.getLogger("dekipdf")


async def _read_upload(file: UploadFile, *, require_pdf: bool = False) -> bytes:
    """Read an upload in 1 MB chunks, rejecting it (413) once it exceeds max_pdf_upload_mb (0 = unlimited)."""
    limit = settings.max_pdf_upload_mb * 1024 * 1024
    chunks: list[bytes] = []
    size = 0
    while chunk := await file.read(1024 * 1024):
        size += len(chunk)
        if limit > 0 and size > limit:
            raise HTTPException(
                status_code=413,
                detail=f"File vượt quá giới hạn dung lượng {settings.max_pdf_upload_mb} MB cho phép.",
            )
        chunks.append(chunk)
    content = b"".join(chunks)
    # PDF spec allows the header within the first 1024 bytes
    if require_pdf and content and b"%PDF-" not in content[:1024]:
        raise HTTPException(status_code=400, detail="File tải lên không phải PDF hợp lệ.")
    return content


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


def _check_user_storage(db: Session, user_id: str, new_bytes: int, replaced: PdfDocument | None = None) -> None:
    """Refuse (413) a PDF that would take the user over max_user_storage_mb in R2 (0 = unlimited)."""
    if settings.max_user_storage_mb <= 0 or settings.resolved_storage_mode != "r2":
        return
    query = db.query(func.coalesce(func.sum(PdfDocument.file_size_bytes), 0)).filter(
        PdfDocument.user_id == user_id, PdfDocument.storage_type == "r2"
    )
    if replaced:
        query = query.filter(PdfDocument.id != replaced.id)
    # shortcut: uploads sent at the same moment can pass together, lock the user row if that gets abused
    if int(query.scalar()) + new_bytes > settings.max_user_storage_mb * 1024 * 1024:
        raise HTTPException(
            status_code=413,
            detail=f"Bạn đã dùng hết {settings.max_user_storage_mb} MB lưu trữ PDF. Hãy xóa bớt tài liệu cũ rồi thử lại.",
        )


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
    # sessions issued before this claim existed have no "pwd" and simply run out
    if "pwd" in payload and payload["pwd"] != password_fingerprint(user.password_hash):
        raise HTTPException(status_code=401, detail="Mật khẩu đã thay đổi, vui lòng đăng nhập lại.")
    return user


def _get_owned_doc(db: Session, doc_id: str, user_id: str) -> PdfDocument:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id, PdfDocument.user_id == user_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")
    return doc


def _get_owned_board(db: Session, board_id: str, user_id: str) -> Board:
    board = db.query(Board).filter(Board.id == board_id, Board.user_id == user_id).first()
    if not board:
        raise HTTPException(status_code=404, detail="Không tìm thấy trang ghi chú.")
    return board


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


def _replace_strokes(db: Session, model: type, owner: dict[str, str], delete_ids: list[str], rows: list[dict]) -> list:
    """Delete and create the strokes of one document or board in one transaction."""
    ids = set(delete_ids)
    if ids:
        deleted = db.query(model).filter_by(**owner).filter(model.id.in_(ids)).delete(synchronize_session=False)
        if deleted != len(ids):
            db.rollback()
            raise HTTPException(status_code=404, detail="Không tìm thấy nét vẽ.")

    strokes = [model(**{**row, "created_at": row["created_at"] or utcnow()}, **owner) for row in rows]
    db.add_all(strokes)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Nét vẽ này đã tồn tại.") from exc
    return strokes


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
