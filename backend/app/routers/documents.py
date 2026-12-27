import asyncio
import hashlib
from pathlib import Path
from urllib.parse import quote

from fastapi import Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import case, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    AnnotationItem,
    ExtractionBatch,
    FlashcardDraft,
    PdfDocument,
    PdfInkStroke,
    User,
    utcnow,
)
from app.schemas import (
    AnnotationCreateIn,
    AnnotationOut,
    AnnotationUpdateIn,
    DocumentOcrOut,
    DocumentSummaryOut,
    DocumentUpdateIn,
    DocumentUploadOut,
    DocumentWorkspaceOut,
    FlashcardDraftOut,
    InkStrokeCreateIn,
    InkStrokeOut,
    InkStrokesReplaceIn,
    InkStrokeUpdateIn,
    PdfDocumentOut,
)
from app.services.ocr_service import is_ocr_available, run_ocr_on_pdf_bytes
from app.services.rate_limit_service import (
    consume_daily_quota,
)
from fastapi import APIRouter
from app.deps import (
    settings,
    _check_user_storage,
    _read_upload,
    _get_storage,
    get_current_user,
    _get_owned_doc,
)

router = APIRouter()


# --- Documents & PDF Storage (MySQL + Google Drive) ---


@router.get("/api/v1/documents", response_model=list[DocumentSummaryOut])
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


@router.post("/api/v1/documents/upload", response_model=DocumentUploadOut)
async def upload_document(
    file: UploadFile = File(...),
    total_pages: int = Form(1),
    has_text_layer: bool = Form(True),
    auto_ocr: bool = Form(True),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentUploadOut:
    content = await _read_upload(file, require_pdf=True)
    if not content:
        raise HTTPException(status_code=400, detail="File PDF rỗng.")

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

    _check_user_storage(db, current_user.id, len(content))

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
        storage_type, storage_ref = await asyncio.to_thread(
            storage.save_pdf,
            file_hash=storage_key,
            file_name=file_name,
            content=final_content,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Lỗi lưu file PDF: {exc}") from exc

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


@router.post("/api/v1/documents/{doc_id}/ocr", response_model=DocumentOcrOut)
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
        raw_bytes = await asyncio.to_thread(
            storage.load_pdf,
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
        owned_old = doc.owns_drive_file
        try:
            new_type, new_ref = await asyncio.to_thread(
                storage.save_pdf,
                file_hash=doc.file_hash,
                file_name=doc.file_name,
                content=ocr_bytes,
            )
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Lỗi lưu PDF sau khi OCR: {exc}") from exc

        doc.storage_type = new_type
        doc.storage_ref = new_ref
        doc.owns_drive_file = True
        doc.file_size_bytes = len(ocr_bytes)
        doc.has_text_layer = True
        db.commit()
        db.refresh(doc)

        # The old file goes last, so a failed commit never leaves the document without its file
        if old_type != "local" and old_ref != new_ref:
            await asyncio.to_thread(
                storage.delete_pdf,
                file_hash="__skip_cache_delete__",
                storage_type=old_type,
                storage_ref=old_ref,
                owns_drive_file=owned_old,
            )

    return DocumentOcrOut(
        document=PdfDocumentOut.model_validate(doc),
        ocr_applied=ocr_applied,
    )


@router.get("/api/v1/documents/{doc_id}", response_model=DocumentWorkspaceOut)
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


@router.patch("/api/v1/documents/{doc_id}", response_model=PdfDocumentOut)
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


@router.post("/api/v1/documents/{doc_id}/save-annotated-drive")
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
    content = await _read_upload(file, require_pdf=True)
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


@router.get("/api/v1/documents/{doc_id}/file")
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
        # Headers are latin-1 only, so Vietnamese names need the RFC 5987 form
        headers={"Content-Disposition": f"inline; filename*=UTF-8''{quote(doc.file_name, safe='')}"},
    )


def _move_rows_to_new_pages(db: Session, doc: PdfDocument, page_map: list[int | None]) -> None:
    """Make every row follow its page. Marks on dropped pages go; flashcards stay without a page."""
    new_page = {old: new for new, old in enumerate(page_map, start=1) if old is not None}
    dropped = [p for p in range(1, doc.total_pages + 1) if p not in new_page]
    moved = {old: new for old, new in new_page.items() if old != new}

    for model in (AnnotationItem, PdfInkStroke):
        db.query(model).filter(model.document_id == doc.id, model.page_number.in_(dropped)).delete(
            synchronize_session=False
        )
    db.query(FlashcardDraft).filter(
        FlashcardDraft.document_id == doc.id, FlashcardDraft.page_number.in_(dropped)
    ).update({"page_number": None, "updated_at": FlashcardDraft.updated_at}, synchronize_session=False)

    for model in (AnnotationItem, PdfInkStroke, FlashcardDraft):
        rows = db.query(model).filter(model.document_id == doc.id)
        used = {page for (page,) in rows.with_entities(model.page_number).distinct()}
        moves = {old: new for old, new in moved.items() if old in used}
        if not moves:
            continue
        # One statement: moving 1->2 and then 2->3 would carry the same rows twice
        values = {"page_number": case(moves, value=model.page_number)}
        if model is not PdfInkStroke:
            values["updated_at"] = model.updated_at
        rows.filter(model.page_number.in_(moves)).update(values, synchronize_session=False)


@router.post("/api/v1/documents/{doc_id}/pages", response_model=PdfDocumentOut)
async def replace_document_pages(
    doc_id: str,
    file: UploadFile = File(...),
    base_hash: str = Form(...),
    page_map: str = Form(...),
    has_text_layer: bool = Form(False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> PdfDocumentOut:
    """Swap in a PDF with pages inserted or dropped.

    page_map lists, for each page of the new PDF, its old page number, or null for a new page.
    """
    doc = _get_owned_doc(db, doc_id, current_user.id)
    if doc.storage_ref == "manual":
        raise HTTPException(status_code=400, detail="Bộ thẻ tự tạo không có file PDF.")
    changed_elsewhere = HTTPException(
        status_code=409, detail="Tài liệu này vừa được thay đổi ở nơi khác. Hãy tải lại trang rồi thử lại."
    )
    if doc.file_hash != base_hash:
        raise changed_elsewhere

    try:
        pages = TypeAdapter(list[int | None]).validate_json(page_map, strict=True)
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail="Danh sách trang không hợp lệ.") from exc
    kept = [p for p in pages if p is not None]
    if not pages or len(set(kept)) != len(kept) or any(not 1 <= p <= doc.total_pages for p in kept):
        raise HTTPException(status_code=422, detail="Danh sách trang không hợp lệ.")

    content = await _read_upload(file, require_pdf=True)
    if not content:
        raise HTTPException(status_code=400, detail="File PDF rỗng.")
    file_hash = hashlib.sha256(content).hexdigest()
    if (
        db.query(PdfDocument.id)
        .filter(PdfDocument.user_id == current_user.id, PdfDocument.file_hash == file_hash)
        .first()
    ):
        raise HTTPException(status_code=409, detail="Bạn đã có một tài liệu giống hệt bản này.")
    _check_user_storage(db, current_user.id, len(content), replaced=doc)

    if len(kept) < len(pages):
        consume_daily_quota(
            db,
            current_user.id,
            "upload",
            settings.daily_upload_limit,
            detail=f"Bạn đã đạt giới hạn tải lên {settings.daily_upload_limit} lượt hôm nay. Vui lòng thử lại vào ngày mai.",
        )

    storage = _get_storage(current_user)
    key_prefix, file_name = current_user.id[:8], doc.file_name
    # End the transaction, so marks added while the file is being stored are seen and moved too
    db.commit()
    try:
        new_type, new_ref = await asyncio.to_thread(
            storage.save_pdf, file_hash=f"{key_prefix}_{file_hash}", file_name=file_name, content=content
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Lỗi lưu file PDF: {exc}") from exc

    try:
        db.refresh(doc, with_for_update=True)
        if doc.file_hash != base_hash:
            raise changed_elsewhere
        old_type, old_ref, owned_old = doc.storage_type, doc.storage_ref, doc.owns_drive_file
        _move_rows_to_new_pages(db, doc, pages)
        doc.file_hash = file_hash
        doc.storage_type = new_type
        doc.storage_ref = new_ref
        doc.owns_drive_file = True
        doc.file_size_bytes = len(content)
        doc.total_pages = len(pages)
        doc.has_text_layer = bool(doc.has_text_layer or has_text_layer)
        db.commit()
    except Exception:
        db.rollback()
        await asyncio.to_thread(
            storage.delete_pdf,
            file_hash=f"{key_prefix}_{file_hash}",
            storage_type=new_type,
            storage_ref=new_ref,
            owns_drive_file=True,
        )
        raise

    result = PdfDocumentOut.model_validate(doc)
    # The old file goes last, so any failure above leaves the document as it was
    await asyncio.to_thread(
        storage.delete_pdf,
        file_hash=f"{key_prefix}_{base_hash}",
        storage_type=old_type,
        storage_ref=old_ref,
        owns_drive_file=owned_old,
    )
    return result


@router.delete("/api/v1/documents/{doc_id}")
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
        owns_drive_file=doc.owns_drive_file,
    )
    db.delete(doc)
    db.commit()
    return {"deleted": True}


# --- Annotations ---


@router.post("/api/v1/documents/{doc_id}/annotations", response_model=AnnotationOut)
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


@router.patch("/api/v1/annotations/{ann_id}", response_model=AnnotationOut)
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


@router.delete("/api/v1/annotations/{ann_id}")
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


@router.post("/api/v1/documents/{doc_id}/ink-strokes", response_model=InkStrokeOut)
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


@router.post("/api/v1/documents/{doc_id}/ink-strokes/replace", response_model=list[InkStrokeOut])
def replace_ink_strokes(
    doc_id: str,
    payload: InkStrokesReplaceIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[InkStrokeOut]:
    """Delete and create strokes in one transaction (erase, undo and redo)."""
    _get_owned_doc(db, doc_id, current_user.id)

    delete_ids = set(payload.delete_ids)
    if delete_ids:
        deleted = (
            db.query(PdfInkStroke)
            .filter(PdfInkStroke.document_id == doc_id, PdfInkStroke.id.in_(delete_ids))
            .delete(synchronize_session=False)
        )
        if deleted != len(delete_ids):
            db.rollback()
            raise HTTPException(status_code=404, detail="Không tìm thấy nét vẽ.")

    strokes = [
        PdfInkStroke(
            **item.model_dump(exclude={"created_at"}),
            document_id=doc_id,
            created_at=item.created_at or utcnow(),
        )
        for item in payload.create
    ]
    db.add_all(strokes)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="Nét vẽ này đã tồn tại.") from exc
    return [InkStrokeOut.model_validate(s) for s in strokes]


@router.patch("/api/v1/ink-strokes/{stroke_id}", response_model=InkStrokeOut)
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


@router.delete("/api/v1/ink-strokes/{stroke_id}")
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


@router.delete("/api/v1/documents/{doc_id}/pages/{page_number}/ink-strokes")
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
