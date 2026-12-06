from contextlib import asynccontextmanager
import hashlib
from pathlib import Path

from fastapi import Depends, FastAPI, File, Form, HTTPException, Response, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import get_settings
from app.database import engine, get_db, init_db_with_retry
from app.models import (
    AnnotationItem,
    ExportPreset,
    ExtractionBatch,
    FlashcardDraft,
    PdfDocument,
    utcnow,
)
from app.schemas import (
    AnnotationCreateIn,
    AnnotationOut,
    AnnotationUpdateIn,
    DocumentSummaryOut,
    DocumentUpdateIn,
    DocumentUploadOut,
    DocumentWorkspaceOut,
    ExportPresetCreateIn,
    ExportPresetOut,
    ExportPresetUpdateIn,
    ExportRequest,
    ExtractionRequest,
    ExtractionResponse,
    FlashcardDraftOut,
    FlashcardUpdateIn,
    ManualFlashcardCreateIn,
    PdfDocumentOut,
    SelectAllFlashcardsIn,
)
from app.services.ai_extractor import extract_flagged_items
from app.services.exporter import compile_export
from app.services.storage_service import PdfStorageService

settings = get_settings()


@asynccontextmanager
async def lifespan(_: FastAPI):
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


def _get_storage() -> PdfStorageService:
    return PdfStorageService(settings)


@app.get("/api/v1/health")
def health_check() -> dict[str, str]:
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
    }


# --- Documents & PDF Storage (MySQL + Google Drive) ---


@app.get("/api/v1/documents", response_model=list[DocumentSummaryOut])
def list_documents(db: Session = Depends(get_db)) -> list[DocumentSummaryOut]:
    docs = db.query(PdfDocument).order_by(PdfDocument.last_opened_at.desc()).all()
    if not docs:
        return []

    ann_counts = dict(
        db.query(AnnotationItem.document_id, func.count(AnnotationItem.id))
        .group_by(AnnotationItem.document_id)
        .all()
    )
    flagged_counts = dict(
        db.query(AnnotationItem.document_id, func.count(AnnotationItem.id))
        .filter(AnnotationItem.is_flagged.is_(True))
        .group_by(AnnotationItem.document_id)
        .all()
    )
    draft_counts = dict(
        db.query(FlashcardDraft.document_id, func.count(FlashcardDraft.id))
        .filter(FlashcardDraft.review_status != "superseded")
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
    db: Session = Depends(get_db),
) -> DocumentUploadOut:
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail="File PDF rỗng.")

    file_hash = hashlib.sha256(content).hexdigest()
    now = utcnow()
    existing = db.query(PdfDocument).filter(PdfDocument.file_hash == file_hash).first()

    if existing:
        existing.last_opened_at = now
        existing.total_pages = max(1, total_pages)
        existing.has_text_layer = has_text_layer
        db.commit()
        db.refresh(existing)
        return DocumentUploadOut(
            document=PdfDocumentOut.model_validate(existing),
            is_restored=True,
        )

    file_name = Path(file.filename or "document.pdf").name
    title = Path(file_name).stem or "Untitled PDF"

    storage = _get_storage()
    try:
        storage_type, storage_ref = storage.save_pdf(
            file_hash=file_hash,
            file_name=file_name,
            content=content,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Lỗi lưu file PDF ({settings.resolved_storage_mode}): {exc}") from exc

    doc = PdfDocument(
        file_hash=file_hash,
        file_name=file_name,
        title=title,
        file_size_bytes=len(content),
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
    )


@app.get("/api/v1/documents/{doc_id}", response_model=DocumentWorkspaceOut)
def get_document_workspace(doc_id: str, db: Session = Depends(get_db)) -> DocumentWorkspaceOut:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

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

    return DocumentWorkspaceOut(
        document=PdfDocumentOut.model_validate(doc),
        annotations=[AnnotationOut.model_validate(a) for a in annotations],
        drafts=[FlashcardDraftOut.model_validate(d) for d in drafts],
        latest_batch=latest_batch,
    )


@app.patch("/api/v1/documents/{doc_id}", response_model=PdfDocumentOut)
def update_document(
    doc_id: str,
    payload: DocumentUpdateIn,
    db: Session = Depends(get_db),
) -> PdfDocumentOut:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

    data = payload.model_dump(exclude_unset=True)
    for k, v in data.items():
        setattr(doc, k, v)
    db.commit()
    db.refresh(doc)
    return PdfDocumentOut.model_validate(doc)


@app.get("/api/v1/documents/{doc_id}/file")
def download_document_pdf(doc_id: str, db: Session = Depends(get_db)) -> Response:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

    storage = _get_storage()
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
def delete_document(doc_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

    storage = _get_storage()
    storage.delete_pdf(
        file_hash=doc.file_hash,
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
) -> AnnotationOut:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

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
) -> AnnotationOut:
    ann = db.query(AnnotationItem).filter(AnnotationItem.id == ann_id).first()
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
def delete_annotation(ann_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    ann = db.query(AnnotationItem).filter(AnnotationItem.id == ann_id).first()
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


# --- AI Extraction + Persistence ---


@app.post("/api/v1/extractions/flagged", response_model=ExtractionResponse)
async def extract_flagged(
    payload: ExtractionRequest,
    db: Session = Depends(get_db),
) -> ExtractionResponse:
    result = await extract_flagged_items(payload, settings)

    if payload.document_id:
        doc = db.query(PdfDocument).filter(PdfDocument.id == payload.document_id).first()
        if doc:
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
) -> FlashcardDraftOut:
    doc = db.query(PdfDocument).filter(PdfDocument.id == doc_id).first()
    if not doc:
        raise HTTPException(status_code=404, detail="Không tìm thấy tài liệu.")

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
) -> FlashcardDraftOut:
    draft = db.query(FlashcardDraft).filter(FlashcardDraft.id == draft_id).first()
    if not draft:
        raise HTTPException(status_code=404, detail="Không tìm thấy thẻ.")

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
) -> dict[str, bool]:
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
def delete_flashcard(draft_id: str, db: Session = Depends(get_db)) -> dict[str, bool]:
    draft = db.query(FlashcardDraft).filter(FlashcardDraft.id == draft_id).first()
    if not draft:
        raise HTTPException(status_code=404, detail="Không tìm thấy thẻ.")
    db.delete(draft)
    db.commit()
    return {"deleted": True}


# --- Export Presets & File Export ---


@app.get("/api/v1/presets", response_model=list[ExportPresetOut])
def list_presets(db: Session = Depends(get_db)) -> list[ExportPresetOut]:
    presets = db.query(ExportPreset).order_by(ExportPreset.is_default.desc(), ExportPreset.name.asc()).all()
    return [ExportPresetOut.model_validate(p) for p in presets]


@app.post("/api/v1/presets", response_model=ExportPresetOut)
def create_preset(
    payload: ExportPresetCreateIn,
    db: Session = Depends(get_db),
) -> ExportPresetOut:
    preset = ExportPreset(**payload.model_dump(), updated_at=utcnow())
    db.add(preset)
    db.commit()
    db.refresh(preset)
    return ExportPresetOut.model_validate(preset)


@app.patch("/api/v1/presets/{preset_id}", response_model=ExportPresetOut)
def update_preset(
    preset_id: str,
    payload: ExportPresetUpdateIn,
    db: Session = Depends(get_db),
) -> ExportPresetOut:
    preset = db.query(ExportPreset).filter(ExportPreset.id == preset_id).first()
    if not preset:
        raise HTTPException(status_code=404, detail="Không tìm thấy preset.")
    for k, v in payload.model_dump(exclude_unset=True).items():
        setattr(preset, k, v)
    preset.updated_at = utcnow()
    db.commit()
    db.refresh(preset)
    return ExportPresetOut.model_validate(preset)


@app.post("/api/v1/exports")
def export_flashcards(payload: ExportRequest) -> Response:
    content, media_type, disposition, conflicts = compile_export(payload)
    headers = {"Content-Disposition": disposition}
    if conflicts:
        headers["X-Delimiter-Conflicts"] = ",".join(str(i) for i in conflicts)
    return Response(content=content, media_type=media_type, headers=headers)
