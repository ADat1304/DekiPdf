import asyncio
import hashlib
import io
import json
from pathlib import Path
import re
from urllib.parse import urlencode

from fastapi import Depends, HTTPException, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    FlashcardDraft,
    PdfDocument,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.schemas import (
    GdriveAuthorizeOut,
    GdriveImportPdfsIn,
    GdriveImportPdfsOut,
    GdrivePickerTokenOut,
    GdriveRootFolderUpdateIn,
    GdriveStatusOut,
    PdfDocumentOut,
)
from app.services.auth_service import (
    create_oauth_state,
    decode_oauth_state,
    decrypt_secret,
    encrypt_secret,
)
from app.services.ocr_service import is_ocr_available, run_ocr_on_pdf_bytes
from app.services.storage_service import (
    GOOGLE_DRIVE_OAUTH_SCOPE,
)
from fastapi import APIRouter
from app.deps import (
    settings,
    _check_user_storage,
    _get_storage,
    _resolve_gdrive_redirect_uri,
    _resolve_safe_frontend_origin,
    get_current_user,
    _get_or_create_manual_deck_doc,
)

router = APIRouter()


# --- Per-User Google Drive OAuth2 (drive.file scope) ---


@router.get("/api/v1/gdrive/status", response_model=GdriveStatusOut)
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


@router.get("/api/v1/gdrive/authorize", response_model=GdriveAuthorizeOut)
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


@router.get("/api/v1/gdrive/callback", name="gdrive_oauth_callback")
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


@router.delete("/api/v1/gdrive/disconnect")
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


@router.get("/api/v1/gdrive/picker-token", response_model=GdrivePickerTokenOut)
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


@router.patch("/api/v1/gdrive/root-folder", response_model=GdriveStatusOut)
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
    # Only a file the app wrote may be linked: a linked file is overwritten on sync and trashed on delete
    is_app_file = False

    if mime_type == "application/json" or lower_name.endswith(".json"):
        try:
            data = json.loads(raw_bytes.decode("utf-8"))
        except Exception:
            return False, 0
        if not isinstance(data, dict) or not isinstance(data.get("cards"), list):
            return False, 0
        is_app_file = bool(data.get("vocab_file_id"))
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
            drive_file_id=drive_file_id if is_app_file else None,
            last_synced_at=now if is_app_file else None,
            created_at=now,
            updated_at=now,
        )
        db.add(vf)
        db.flush()
    else:
        if is_app_file:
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


@router.post("/api/v1/gdrive/import-pdfs", response_model=GdriveImportPdfsOut)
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

        clean_name = Path(file_name).name or "document.pdf"
        cache_key = f"{current_user.id[:8]}_{file_hash}"
        in_r2 = settings.resolved_storage_mode == "r2"
        if in_r2:
            try:
                _check_user_storage(db, current_user.id, len(final_content))
                storage_type, storage_ref = await asyncio.to_thread(
                    storage.save_pdf, file_hash=cache_key, file_name=clean_name, content=final_content
                )
            except Exception as exc:
                skipped_count += 1
                warnings.append(f"Bỏ qua '{file_name}': {exc.detail if isinstance(exc, HTTPException) else exc}")
                continue
        else:
            # Cache locally for instant reading; keep storage_ref linked to the user's Google Drive file
            storage_type, storage_ref = "gdrive", drive_file_id
            try:
                (storage.cache_dir / f"{cache_key}.pdf").write_bytes(final_content)
            except Exception:
                pass

        title = Path(clean_name).stem or "Untitled PDF"
        doc = PdfDocument(
            user_id=current_user.id,
            file_hash=file_hash,
            file_name=clean_name,
            title=title,
            file_size_bytes=len(final_content),
            total_pages=max(1, _count_pdf_pages(final_content)),
            has_text_layer=has_text_layer,
            storage_type=storage_type,
            storage_ref=storage_ref,
            owns_drive_file=in_r2,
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


@router.post("/api/v1/gdrive/sync-root-folder", response_model=GdriveImportPdfsOut)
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
