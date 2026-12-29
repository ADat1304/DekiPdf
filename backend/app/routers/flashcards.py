
from fastapi import Depends, HTTPException, Response
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    AnnotationItem,
    CardStudyProgress,
    ExportPreset,
    ExtractionBatch,
    FlashcardDraft,
    User,
    VocabFileCard,
    utcnow,
)
from app.schemas import (
    ExportPresetCreateIn,
    ExportPresetOut,
    ExportPresetUpdateIn,
    ExportRequest,
    ExtractionRequest,
    ExtractionResponse,
    FlashcardDraftOut,
    FlashcardUpdateIn,
    ManualFlashcardCreateIn,
    SelectAllFlashcardsIn,
)
from app.services.ai_extractor import extract_flagged_items
from app.services.exporter import compile_export
from app.services.rate_limit_service import (
    consume_daily_quota,
)
from fastapi import APIRouter
from app.deps import (
    settings,
    get_current_user,
    _get_owned_doc,
    _get_owned_draft,
)

router = APIRouter()


# --- AI Extraction + Persistence ---


@router.post("/api/v1/extractions/flagged", response_model=ExtractionResponse)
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

    scan_started = utcnow()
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
                # Replacing a card in a deck or already studied would empty the deck and lose its schedule
                in_use_ids = {
                    card_id
                    for column in (VocabFileCard.card_id, CardStudyProgress.card_id)
                    for (card_id,) in db.query(column)
                    .join(FlashcardDraft, FlashcardDraft.id == column)
                    .filter(FlashcardDraft.document_id == doc.id)
                }
                kept_ann_ids = {
                    d.annotation_id
                    for d in active_drafts
                    if d.annotation_id
                    and (d.id in in_use_ids or (payload.preserve_edited and d.review_status == "edited"))
                }

                for old in active_drafts:
                    if not old.annotation_id or old.annotation_id not in scanned_ids:
                        continue
                    if old.annotation_id in kept_ann_ids:
                        continue
                    old.review_status = "superseded"
                    old.updated_at = now

                added_count = 0
                skipped_edited = 0
                for item in result.drafts:
                    if item.annotation_id in kept_ann_ids:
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
                    {
                        # The start: a note edited while the AI was working still needs another scan
                        AnnotationItem.last_extracted_at: scan_started,
                        # Kept as is, or onupdate would make every scanned note look edited
                        AnnotationItem.updated_at: AnnotationItem.updated_at,
                    },
                    synchronize_session=False,
                )

                result.added_count = added_count
                result.skipped_edited_count = skipped_edited

            db.commit()

    return result


# --- Flashcard Drafts (Review) ---


@router.post("/api/v1/documents/{doc_id}/flashcards", response_model=FlashcardDraftOut)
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


@router.patch("/api/v1/flashcards/{draft_id}", response_model=FlashcardDraftOut)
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


@router.post("/api/v1/documents/{doc_id}/flashcards/select-all")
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


@router.delete("/api/v1/flashcards/{draft_id}")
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


@router.get("/api/v1/presets", response_model=list[ExportPresetOut])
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


@router.post("/api/v1/presets", response_model=ExportPresetOut)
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


@router.patch("/api/v1/presets/{preset_id}", response_model=ExportPresetOut)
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


@router.post("/api/v1/exports")
def export_flashcards(
    payload: ExportRequest,
    _current_user: User = Depends(get_current_user),
) -> Response:
    content, media_type, disposition, conflicts = compile_export(payload)
    headers = {"Content-Disposition": disposition}
    if conflicts:
        headers["X-Delimiter-Conflicts"] = ",".join(str(i) for i in conflicts)
    return Response(content=content, media_type=media_type, headers=headers)
