from datetime import date as date_type
import io
from urllib.parse import quote
import zipfile
import zlib

from fastapi import Depends, File, HTTPException, Response, UploadFile
from pydantic import ValidationError
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    AnnotationItem,
    CardStudyProgress,
    FlashcardDraft,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.schemas import (
    DeckZip,
    DeckZipCard,
    DeckZipProgress,
    DocumentStudyDeckOut,
    ExportDraftIn,
    FlashcardDraftOut,
    StudyCardOut,
    StudySummaryOut,
    VocabFileActionOut,
    VocabFileCardCreateIn,
    VocabFileCardCreateOut,
    VocabFileCreateIn,
    VocabFileOut,
    VocabFolderCreateIn,
    VocabFolderOut,
)
from app.services.exporter import build_vocab_excel_bytes, parse_xlsx_cards, safe_filename
from app.services.dashboard_service import (
    get_daily_easy_map,
    validate_study_date,
)
from fastapi import APIRouter
from app.deps import (
    _read_upload,
    _get_storage,
    get_current_user,
    _get_owned_doc,
    _get_owned_folder,
    _get_owned_vocab_file,
    _get_or_create_manual_deck_doc,
)

router = APIRouter()

MAX_DECK_JSON_BYTES = 5 * 1024 * 1024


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


@router.get("/api/v1/vocab/folders", response_model=list[VocabFolderOut])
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


@router.post("/api/v1/vocab/folders", response_model=VocabFolderOut)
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


@router.delete("/api/v1/vocab/folders/{folder_id}")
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


@router.post("/api/v1/vocab/folders/{folder_id}/files", response_model=VocabFileActionOut)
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


@router.delete("/api/v1/vocab/files/{file_id}")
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


@router.get("/api/v1/vocab/files/{file_id}/study-cards", response_model=DocumentStudyDeckOut)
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


@router.post("/api/v1/vocab/files/{file_id}/cards", response_model=VocabFileCardCreateOut)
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


@router.post("/api/v1/vocab/files/{file_id}/import-pdf/{doc_id}", response_model=VocabFileActionOut)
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


@router.delete("/api/v1/vocab/files/{file_id}/cards/{card_id}")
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


@router.post("/api/v1/vocab/files/{file_id}/sync-drive", response_model=VocabFileActionOut)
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


@router.get("/api/v1/vocab/excel-template")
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


@router.get("/api/v1/vocab/files/{file_id}/export-excel")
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


@router.post("/api/v1/vocab/files/{file_id}/import-excel", response_model=VocabFileActionOut)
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

    raw_bytes = await _read_upload(file)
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


@router.get("/api/v1/vocab/files/{file_id}/export-zip")
def export_vocab_file_zip(
    file_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> Response:
    vf = _get_owned_vocab_file(db, file_id, current_user.id)
    rows = (
        db.query(FlashcardDraft, CardStudyProgress)
        .join(VocabFileCard, VocabFileCard.card_id == FlashcardDraft.id)
        .outerjoin(CardStudyProgress, CardStudyProgress.card_id == FlashcardDraft.id)
        .filter(VocabFileCard.vocab_file_id == file_id, FlashcardDraft.review_status != "superseded")
        .order_by(VocabFileCard.sort_order.asc(), FlashcardDraft.created_at.asc())
        .all()
    )
    deck = DeckZip(
        name=vf.name,
        cards=[
            DeckZipCard(
                term=card.term,
                definition=card.definition,
                progress=DeckZipProgress.model_validate(prog) if prog else None,
            )
            for card, prog in rows
        ],
    )
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("deck.json", deck.model_dump_json(indent=2))

    filename = safe_filename(vf.name, "zip")
    return Response(
        content=buffer.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f"attachment; filename=\"deck.zip\"; filename*=UTF-8''{quote(filename)}"},
    )


def _parse_deck_zip(raw_bytes: bytes) -> DeckZip:
    try:
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            if zf.getinfo("deck.json").file_size > MAX_DECK_JSON_BYTES:
                raise HTTPException(status_code=400, detail="Bộ thẻ trong file .zip quá lớn (tối đa 5 MB).")
            return DeckZip.model_validate_json(zf.read("deck.json"))
    # RuntimeError: password-protected zip; NotImplementedError: unknown compression
    except (zipfile.BadZipFile, KeyError, ValidationError, RuntimeError, NotImplementedError, zlib.error, EOFError) as exc:
        raise HTTPException(
            status_code=400, detail="File .zip này không phải bộ thẻ xuất từ DekiPdf, hoặc đã bị hỏng."
        ) from exc


@router.post("/api/v1/vocab/folders/{folder_id}/import-zip", response_model=VocabFileActionOut)
async def import_vocab_file_zip(
    folder_id: str,
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> VocabFileActionOut:
    """Always create a new deck, so an import can never change an existing one."""
    _get_owned_folder(db, folder_id, current_user.id)
    deck = _parse_deck_zip(await _read_upload(file))

    doc_id = _get_or_create_manual_deck_doc(db, current_user.id).id
    max_doc_order = (
        db.query(func.max(FlashcardDraft.sort_order)).filter(FlashcardDraft.document_id == doc_id).scalar() or 0
    )
    now = utcnow()
    vf = VocabFile(folder_id=folder_id, name=deck.name, created_at=now, updated_at=now)
    drafts = [
        FlashcardDraft(
            document_id=doc_id,
            term=card.term,
            definition=card.definition,
            source_type="manual",
            review_status="edited",
            sort_order=max_doc_order + idx,
            created_at=now,
            updated_at=now,
            study_progress=CardStudyProgress(**card.progress.model_dump()) if card.progress else None,
        )
        for idx, card in enumerate(deck.cards, start=1)
    ]
    db.add(vf)
    db.add_all(drafts)
    db.flush()
    db.add_all(
        VocabFileCard(vocab_file_id=vf.id, card_id=draft.id, sort_order=idx, added_at=now)
        for idx, draft in enumerate(drafts, start=1)
    )
    db.commit()
    drive_warning = _sync_vocab_file_to_storage(db, vf)
    return VocabFileActionOut(
        file=_build_vocab_file_out(db, vf),
        drive_warning=drive_warning,
        imported_count=len(drafts),
    )
