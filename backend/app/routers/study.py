from datetime import date as date_type

from fastapi import Depends
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    AnnotationItem,
    CardStudyProgress,
    FlashcardDraft,
    PdfDocument,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.schemas import (
    CardReviewIn,
    CardStudyProgressOut,
    DocumentStudyDeckOut,
    FlashcardDraftOut,
    StudyCardCreateIn,
    StudyCardOut,
    StudyDeckProgressOut,
    StudyOverviewOut,
    StudySummaryOut,
    VocabFileProgressOut,
    VocabFolderWithProgressOut,
)
from app.services.dashboard_service import (
    get_daily_easy_counts_by_file,
    record_daily_card_review,
    stage_label_for_vocab_file,
    validate_study_date,
)
from app.services.study_service import apply_sm2_review, compute_deck_progress
from fastapi import APIRouter
from app.deps import (
    get_current_user,
    _get_owned_doc,
    _get_owned_draft,
    _get_or_create_manual_deck_doc,
)

router = APIRouter()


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


@router.get("/api/v1/study/overview", response_model=StudyOverviewOut)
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


@router.get("/api/v1/study/cards", response_model=DocumentStudyDeckOut)
def get_all_study_cards(
    filter: str = "all",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DocumentStudyDeckOut:
    return _build_study_deck(db, current_user.id, None, filter)


@router.post("/api/v1/study/cards", response_model=FlashcardDraftOut)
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


@router.get("/api/v1/documents/{doc_id}/study-cards", response_model=DocumentStudyDeckOut)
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


@router.post("/api/v1/study/cards/{card_id}/review", response_model=CardStudyProgressOut)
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
