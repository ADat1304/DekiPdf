import calendar
from datetime import date, datetime, timedelta, timezone
import re

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import (
    DailyCardProgress,
    DailyStudyPlan,
    DeckStudySchedule,
    FlashcardDraft,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.schemas import (
    DailySynthesisCardOut,
    DailySynthesisCompleteOut,
    DailySynthesisOut,
    DashboardCalendarDayOut,
    DashboardCalendarDayStatus,
    DashboardCalendarOut,
    DashboardDayDetailOut,
    DashboardDeckOut,
    DashboardDeckStatus,
    DashboardForecastDayOut,
    DashboardForgottenWordOut,
    DashboardTodayOut,
    DashboardWeekDayOut,
    DashboardWeekStatus,
    DayRelation,
    DayScheduleItemOut,
    DayScheduleItemStatus,
    DeckRoadmapEntryOut,
    DeckRoadmapOut,
    DeckRoadmapUpcomingOut,
    StudyRating,
)

DECK_SRS_INTERVALS_DAYS = [1, 3, 7, 14, 30, 60]
WEEKDAY_LABELS_VI = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"]


def validate_study_date(study_date: date, now_utc: datetime | None = None) -> date:
    """Ensure client local date is within +/- 1 calendar day of UTC."""
    ref = now_utc or datetime.now(timezone.utc)
    utc_today = ref.astimezone(timezone.utc).date()
    if abs((study_date - utc_today).days) > 1:
        raise HTTPException(
            status_code=400,
            detail="Ngày học không hợp lệ so với thời gian hiện tại.",
        )
    return study_date


def _next_stage_and_interval(stage_index: int) -> tuple[int, int]:
    """Return (next_stage_index, interval_days) for stage 0..6 on [1, 3, 7, 14, 30, 60]."""
    safe_stage = max(0, int(stage_index or 0))
    interval_days = DECK_SRS_INTERVALS_DAYS[min(safe_stage, len(DECK_SRS_INTERVALS_DAYS) - 1)]
    next_stage = min(safe_stage + 1, len(DECK_SRS_INTERVALS_DAYS))
    return next_stage, interval_days


def _stage_label(srs_stage: int, is_early_practice: bool = False) -> str:
    if is_early_practice:
        return "Ôn sớm"
    if srs_stage <= 0:
        return "Bài mới"
    idx = min(srs_stage - 1, len(DECK_SRS_INTERVALS_DAYS) - 1)
    return f"Mốc {DECK_SRS_INTERVALS_DAYS[idx]} ngày"


def _get_active_schedule_row(db: Session, vocab_file_id: str) -> DeckStudySchedule | None:
    return (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.vocab_file_id == vocab_file_id,
            DeckStudySchedule.status == "scheduled",
        )
        .order_by(DeckStudySchedule.scheduled_date.asc(), DeckStudySchedule.created_at.asc())
        .first()
    )


def _create_schedule_row_idempotent(
    db: Session,
    *,
    user_id: str,
    vocab_file_id: str,
    stage_index: int,
    scheduled_date: date,
    original_date: date,
    shifted_from_date: date | None = None,
    status: str = "scheduled",
    easy_cards_count: int = 0,
    total_cards_count: int = 0,
    completed_at: datetime | None = None,
) -> DeckStudySchedule:
    existing = (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.vocab_file_id == vocab_file_id,
            DeckStudySchedule.scheduled_date == scheduled_date,
            DeckStudySchedule.stage_index == stage_index,
        )
        .first()
    )
    if existing:
        existing.status = status
        existing.original_date = original_date
        if shifted_from_date is not None:
            existing.shifted_from_date = shifted_from_date
        existing.easy_cards_count = easy_cards_count
        existing.total_cards_count = total_cards_count
        if completed_at is not None:
            existing.completed_at = completed_at
        existing.updated_at = utcnow()
        db.flush()
        return existing

    row = DeckStudySchedule(
        user_id=user_id,
        vocab_file_id=vocab_file_id,
        stage_index=stage_index,
        scheduled_date=scheduled_date,
        original_date=original_date,
        shifted_from_date=shifted_from_date,
        status=status,
        easy_cards_count=easy_cards_count,
        total_cards_count=total_cards_count,
        completed_at=completed_at,
    )
    try:
        with db.begin_nested():
            db.add(row)
            db.flush()
        return row
    except IntegrityError:
        existing = (
            db.query(DeckStudySchedule)
            .filter(
                DeckStudySchedule.vocab_file_id == vocab_file_id,
                DeckStudySchedule.scheduled_date == scheduled_date,
                DeckStudySchedule.stage_index == stage_index,
            )
            .first()
        )
        if existing:
            return existing
        raise


def sync_user_deck_schedules(
    db: Session,
    user_id: str,
    today: date,
    commit: bool = False,
) -> bool:
    """Lazy-backfill legacy VocabFiles and roll over overdue scheduled rows to `today`.

    Returns True if any overdue mandatory SRS row (stage_index >= 1) was rolled over.
    """
    is_sqlite = bool(db.bind is not None and db.bind.dialect.name == "sqlite")

    for attempt in range(2):
        try:
            files_with_counts = _get_user_active_vocab_files_with_counts(db, user_id)
            file_map = {vf.id: (vf, cnt) for vf, _, cnt in files_with_counts}

            active_query = db.query(DeckStudySchedule).filter(
                DeckStudySchedule.user_id == user_id,
                DeckStudySchedule.status == "scheduled",
            )
            if not is_sqlite:
                active_query = active_query.with_for_update()
            active_rows = active_query.all()

            active_by_file: dict[str, list[DeckStudySchedule]] = {}
            for r in active_rows:
                active_by_file.setdefault(r.vocab_file_id, []).append(r)

            mutated = False

            # 1. Lazy backfill for legacy VocabFiles with next_review_date but no active schedule row
            for vf, _, cnt in files_with_counts:
                if cnt > 0 and vf.next_review_date is not None and vf.id not in active_by_file:
                    created = _create_schedule_row_idempotent(
                        db,
                        user_id=user_id,
                        vocab_file_id=vf.id,
                        stage_index=int(vf.srs_stage or 0),
                        scheduled_date=vf.next_review_date,
                        original_date=vf.next_review_date,
                        status="scheduled",
                        easy_cards_count=0,
                        total_cards_count=cnt,
                    )
                    active_by_file.setdefault(vf.id, []).append(created)
                    mutated = True

            # 2. Clean up empty decks (regardless of scheduled_date) & roll over overdue rows
            missed_mandatory = False
            for fid, rows in list(active_by_file.items()):
                vf_entry = file_map.get(fid)
                cnt = vf_entry[1] if vf_entry else 0
                vf = vf_entry[0] if vf_entry else None
                for row in rows:
                    if cnt <= 0 or vf is None:
                        db.delete(row)
                        if vf is not None:
                            vf.next_review_date = None
                        mutated = True
                        continue
                    if row.scheduled_date >= today:
                        continue

                    if int(row.stage_index or 0) >= 1:
                        missed_mandatory = True

                    old_date = row.scheduled_date
                    row.status = "rescheduled"
                    row.shifted_to_date = today
                    row.updated_at = utcnow()
                    db.flush()

                    _create_schedule_row_idempotent(
                        db,
                        user_id=user_id,
                        vocab_file_id=fid,
                        stage_index=int(row.stage_index or 0),
                        scheduled_date=today,
                        original_date=row.original_date,
                        shifted_from_date=old_date,
                        status="scheduled",
                        easy_cards_count=0,
                        total_cards_count=cnt,
                    )
                    vf.next_review_date = today
                    vf.srs_stage = int(row.stage_index or 0)
                    mutated = True

            if mutated:
                if commit:
                    db.commit()
                else:
                    db.flush()

            return missed_mandatory
        except IntegrityError:
            db.rollback()
            if attempt == 1:
                raise
    return False


def _get_owned_vocab_file(db: Session, user_id: str, vocab_file_id: str) -> VocabFile:
    vf = (
        db.query(VocabFile)
        .join(VocabFolder, VocabFolder.id == VocabFile.folder_id)
        .filter(VocabFile.id == vocab_file_id, VocabFolder.user_id == user_id)
        .first()
    )
    if not vf:
        raise HTTPException(status_code=404, detail="Không tìm thấy bộ thẻ này.")
    return vf


def _get_active_card_ids_by_file(
    db: Session, vocab_file_ids: list[str]
) -> dict[str, list[str]]:
    if not vocab_file_ids:
        return {}
    rows = (
        db.query(VocabFileCard.vocab_file_id, VocabFileCard.card_id)
        .join(FlashcardDraft, FlashcardDraft.id == VocabFileCard.card_id)
        .filter(
            VocabFileCard.vocab_file_id.in_(vocab_file_ids),
            FlashcardDraft.review_status != "superseded",
        )
        .order_by(VocabFileCard.sort_order.asc(), VocabFileCard.added_at.asc())
        .all()
    )
    result: dict[str, list[str]] = {fid: [] for fid in vocab_file_ids}
    for fid, cid in rows:
        result.setdefault(fid, []).append(cid)
    return result


def _get_user_active_vocab_files_with_counts(
    db: Session, user_id: str
) -> list[tuple[VocabFile, VocabFolder, int]]:
    rows = (
        db.query(VocabFile, VocabFolder, func.count(FlashcardDraft.id))
        .join(VocabFolder, VocabFolder.id == VocabFile.folder_id)
        .outerjoin(VocabFileCard, VocabFileCard.vocab_file_id == VocabFile.id)
        .outerjoin(
            FlashcardDraft,
            (FlashcardDraft.id == VocabFileCard.card_id)
            & (FlashcardDraft.review_status != "superseded"),
        )
        .filter(VocabFolder.user_id == user_id)
        .group_by(VocabFile.id, VocabFolder.id)
        .all()
    )
    return [(vf, folder, int(cnt or 0)) for vf, folder, cnt in rows]


def _has_overdue_mandatory_srs(
    files_with_counts: list[tuple[VocabFile, VocabFolder, int]],
    study_date: date,
) -> bool:
    return any(
        cnt > 0
        and (vf.srs_stage or 0) >= 1
        and vf.next_review_date is not None
        and vf.next_review_date < study_date
        for vf, _, cnt in files_with_counts
    )


def get_or_sync_daily_plan(
    db: Session,
    user_id: str,
    study_date: date,
) -> DailyStudyPlan:
    missed_mandatory = sync_user_deck_schedules(db, user_id, study_date, commit=False)
    files_with_counts = _get_user_active_vocab_files_with_counts(db, user_id)
    active_ids = {vf.id for vf, _, cnt in files_with_counts if cnt > 0}

    due_files = [
        vf
        for vf, _, cnt in files_with_counts
        if cnt > 0 and vf.next_review_date is not None and vf.next_review_date <= study_date
    ]
    due_files.sort(key=lambda vf: (vf.next_review_date or study_date, vf.created_at))
    due_ids = [vf.id for vf in due_files]

    overdue_srs = missed_mandatory or _has_overdue_mandatory_srs(files_with_counts, study_date)

    plan = (
        db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date == study_date,
        )
        .first()
    )

    if not plan:
        plan = DailyStudyPlan(
            user_id=user_id,
            study_date=study_date,
            deck_ids_json=due_ids,
            had_overdue_srs=overdue_srs,
        )
        db.add(plan)
        try:
            db.commit()
            db.refresh(plan)
            return plan
        except IntegrityError:
            db.rollback()
            plan = (
                db.query(DailyStudyPlan)
                .filter(
                    DailyStudyPlan.user_id == user_id,
                    DailyStudyPlan.study_date == study_date,
                )
                .first()
            )
            if not plan:
                raise

    existing_ids: list[str] = list(plan.deck_ids_json or [])
    cleaned_ids = [fid for fid in existing_ids if fid in active_ids]
    seen = set(cleaned_ids)
    for fid in due_ids:
        if fid not in seen:
            cleaned_ids.append(fid)
            seen.add(fid)

    changed = cleaned_ids != existing_ids
    if overdue_srs and not plan.had_overdue_srs:
        plan.had_overdue_srs = True
        changed = True
    if changed:
        plan.deck_ids_json = cleaned_ids
        plan.updated_at = utcnow()
        db.commit()
        db.refresh(plan)
    else:
        db.commit()

    return plan


def add_deck_to_daily_plan(
    db: Session,
    user_id: str,
    study_date: date,
    vocab_file_id: str,
) -> DailyStudyPlan:
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    card_map = _get_active_card_ids_by_file(db, [vf.id])
    total_cards = len(card_map.get(vf.id, []))
    if total_cards == 0:
        raise HTTPException(
            status_code=400,
            detail="Bộ thẻ này chưa có thẻ nào để học.",
        )

    plan = get_or_sync_daily_plan(db, user_id, study_date)
    deck_ids = list(plan.deck_ids_json or [])
    if vf.id not in deck_ids:
        deck_ids.append(vf.id)
        plan.deck_ids_json = deck_ids
        if (vf.srs_stage or 0) == 0 and vf.next_review_date is None:
            vf.next_review_date = study_date
            _create_schedule_row_idempotent(
                db,
                user_id=user_id,
                vocab_file_id=vf.id,
                stage_index=0,
                scheduled_date=study_date,
                original_date=study_date,
                status="scheduled",
                easy_cards_count=0,
                total_cards_count=total_cards,
            )
        if plan.synthesis_completed_at is not None:
            plan.synthesis_completed_at = None
        plan.updated_at = utcnow()
        db.commit()
        db.refresh(plan)
    return plan


def remove_deck_from_daily_plan(
    db: Session,
    user_id: str,
    study_date: date,
    vocab_file_id: str,
) -> DailyStudyPlan:
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    deck_ids = list(plan.deck_ids_json or [])
    if vf.id not in deck_ids:
        return plan

    card_ids = _get_active_card_ids_by_file(db, [vf.id]).get(vf.id, [])
    easy_count = (
        db.query(func.count(DailyCardProgress.id))
        .filter(
            DailyCardProgress.plan_id == plan.id,
            DailyCardProgress.vocab_file_id == vf.id,
            DailyCardProgress.is_easy.is_(True),
            DailyCardProgress.card_id.in_(card_ids) if card_ids else False,
        )
        .scalar()
        or 0
    )
    if card_ids and easy_count >= len(card_ids):
        raise HTTPException(
            status_code=400,
            detail="Không thể gỡ bộ thẻ đã hoàn thành hôm nay.",
        )

    is_first_time_unfinished = (vf.srs_stage or 0) == 0 and vf.last_completed_date is None
    is_future_early = vf.next_review_date is not None and vf.next_review_date > study_date
    if not (is_first_time_unfinished or is_future_early):
        raise HTTPException(
            status_code=400,
            detail="Không thể gỡ bài ôn bắt buộc đã đến hạn trong lộ trình.",
        )

    plan.deck_ids_json = [fid for fid in deck_ids if fid != vf.id]
    db.query(DailyCardProgress).filter(
        DailyCardProgress.plan_id == plan.id,
        DailyCardProgress.vocab_file_id == vf.id,
    ).delete(synchronize_session=False)
    if is_first_time_unfinished and not is_future_early:
        vf.next_review_date = None
        db.query(DeckStudySchedule).filter(
            DeckStudySchedule.vocab_file_id == vf.id,
            DeckStudySchedule.status == "scheduled",
            DeckStudySchedule.stage_index == 0,
            DeckStudySchedule.scheduled_date <= study_date,
        ).delete(synchronize_session=False)
    plan.updated_at = utcnow()
    db.commit()
    db.refresh(plan)
    return plan


def _deck_completion_snapshot(
    db: Session,
    plan: DailyStudyPlan,
) -> tuple[list[str], dict[str, list[str]], dict[str, set[str]]]:
    deck_ids = list(plan.deck_ids_json or [])
    card_ids_by_file = _get_active_card_ids_by_file(db, deck_ids)
    easy_by_file: dict[str, set[str]] = {fid: set() for fid in deck_ids}
    if deck_ids:
        rows = (
            db.query(DailyCardProgress.vocab_file_id, DailyCardProgress.card_id)
            .filter(
                DailyCardProgress.plan_id == plan.id,
                DailyCardProgress.vocab_file_id.in_(deck_ids),
                DailyCardProgress.is_easy.is_(True),
            )
            .all()
        )
        for fid, cid in rows:
            if cid in card_ids_by_file.get(fid, []):
                easy_by_file.setdefault(fid, set()).add(cid)
    return deck_ids, card_ids_by_file, easy_by_file


def _advance_deck_srs_if_due(
    db: Session,
    user_id: str,
    vf: VocabFile,
    study_date: date,
    total_cards: int,
) -> bool:
    """Advance deck SRS schedule once per study_date when due (or pre-scheduled stage 0)."""
    if vf.last_completed_date == study_date:
        return False

    active_row = _get_active_schedule_row(db, vf.id)
    stage = int(active_row.stage_index if active_row is not None else (vf.srs_stage or 0))
    is_prescheduled_stage_0 = (
        active_row is not None
        and stage == 0
        and active_row.scheduled_date > study_date
    )
    is_due_or_new = (
        (active_row is not None and active_row.scheduled_date <= study_date)
        or (active_row is None and (vf.next_review_date is None or vf.next_review_date <= study_date))
    )
    if not (is_due_or_new or is_prescheduled_stage_0):
        return False

    now = utcnow()
    next_stage, interval_days = _next_stage_and_interval(stage)
    next_date = study_date + timedelta(days=interval_days)

    if active_row is not None:
        active_row.scheduled_date = study_date
        if is_prescheduled_stage_0:
            active_row.original_date = study_date
        active_row.status = "completed"
        active_row.easy_cards_count = total_cards
        active_row.total_cards_count = total_cards
        active_row.completed_at = now
        active_row.updated_at = now
        db.flush()
    else:
        _create_schedule_row_idempotent(
            db,
            user_id=user_id,
            vocab_file_id=vf.id,
            stage_index=stage,
            scheduled_date=study_date,
            original_date=study_date,
            status="completed",
            easy_cards_count=total_cards,
            total_cards_count=total_cards,
            completed_at=now,
        )

    _create_schedule_row_idempotent(
        db,
        user_id=user_id,
        vocab_file_id=vf.id,
        stage_index=next_stage,
        scheduled_date=next_date,
        original_date=next_date,
        status="scheduled",
        easy_cards_count=0,
        total_cards_count=total_cards,
    )

    vf.last_completed_date = study_date
    vf.next_review_date = next_date
    vf.srs_stage = next_stage
    return True


def record_daily_card_review(
    db: Session,
    user_id: str,
    study_date: date,
    vocab_file_id: str,
    card_id: str,
    rating: StudyRating,
    commit: bool = True,
    enforce_sequential_lock: bool = True,
) -> None:
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    deck_ids, card_ids_by_file, easy_by_file = _deck_completion_snapshot(db, plan)

    if enforce_sequential_lock:
        if vf.id not in deck_ids:
            raise HTTPException(
                status_code=400,
                detail="Bộ thẻ này không nằm trong lộ trình hôm nay.",
            )

        deck_idx = deck_ids.index(vf.id)
        for prev_fid in deck_ids[:deck_idx]:
            prev_cards = card_ids_by_file.get(prev_fid, [])
            if prev_cards and len(easy_by_file.get(prev_fid, set())) < len(prev_cards):
                raise HTTPException(
                    status_code=409,
                    detail="Vui lòng hoàn thành 100% Dễ cho bài trước đó trước khi mở bài này.",
                )

    active_cards = card_ids_by_file.get(vf.id)
    if active_cards is None:
        active_cards = _get_active_card_ids_by_file(db, [vf.id]).get(vf.id, [])
    if card_id not in active_cards:
        return

    if vf.id in easy_by_file:
        existing_easy_ids = set(easy_by_file[vf.id])
    else:
        existing_easy_ids = {
            cid
            for (cid,) in db.query(DailyCardProgress.card_id)
            .filter(
                DailyCardProgress.plan_id == plan.id,
                DailyCardProgress.vocab_file_id == vf.id,
                DailyCardProgress.is_easy.is_(True),
            )
            .all()
            if cid in active_cards
        }

    was_already_completed = len(active_cards) > 0 and len(existing_easy_ids) >= len(active_cards)

    row = (
        db.query(DailyCardProgress)
        .filter(
            DailyCardProgress.plan_id == plan.id,
            DailyCardProgress.vocab_file_id == vf.id,
            DailyCardProgress.card_id == card_id,
        )
        .first()
    )
    if not row:
        row = DailyCardProgress(
            plan_id=plan.id,
            vocab_file_id=vf.id,
            card_id=card_id,
            is_easy=False,
            forgot_count_today=0,
        )
        db.add(row)

    row.last_rating = rating
    if rating in ("again", "hard"):
        row.forgot_count_today = int(row.forgot_count_today or 0) + 1

    if was_already_completed:
        row.is_easy = True
    else:
        row.is_easy = rating == "easy"
    row.updated_at = utcnow()
    db.flush()

    # Check if deck just reached 100% easy today -> advance SRS schedule if due (not early practice)
    easy_now = set(existing_easy_ids)
    if row.is_easy:
        easy_now.add(card_id)
    else:
        easy_now.discard(card_id)

    if len(active_cards) > 0 and len(easy_now) >= len(active_cards):
        advanced = _advance_deck_srs_if_due(db, user_id, vf, study_date, len(active_cards))
        if advanced and vf.id not in deck_ids:
            plan.deck_ids_json = [*deck_ids, vf.id]
            plan.updated_at = utcnow()
    else:
        active_row = _get_active_schedule_row(db, vf.id)
        if active_row is not None and active_row.scheduled_date == study_date:
            active_row.easy_cards_count = len(easy_now)
            active_row.total_cards_count = len(active_cards)
            active_row.updated_at = utcnow()

    if commit:
        db.commit()


def get_daily_easy_counts_by_file(
    db: Session,
    user_id: str,
    study_date: date,
    cards_by_file: dict[str, list[str]],
) -> dict[str, int]:
    """Return {vocab_file_id: easy_today_count} for the given local study_date."""
    sync_user_deck_schedules(db, user_id, study_date, commit=True)
    plan = (
        db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date == study_date,
        )
        .first()
    )
    if not plan or not cards_by_file:
        return {fid: 0 for fid in cards_by_file}

    fids = list(cards_by_file.keys())
    rows = (
        db.query(DailyCardProgress.vocab_file_id, DailyCardProgress.card_id)
        .filter(
            DailyCardProgress.plan_id == plan.id,
            DailyCardProgress.vocab_file_id.in_(fids),
            DailyCardProgress.is_easy.is_(True),
        )
        .all()
    )
    active_sets = {fid: set(cids) for fid, cids in cards_by_file.items()}
    counts: dict[str, int] = {fid: 0 for fid in fids}
    for fid, cid in rows:
        if cid in active_sets.get(fid, set()):
            counts[fid] = counts.get(fid, 0) + 1
    return counts


def stage_label_for_vocab_file(vf: VocabFile) -> str | None:
    if vf.next_review_date is None and (vf.srs_stage or 0) == 0 and vf.last_completed_date is None:
        return None
    return _stage_label(int(vf.srs_stage or 0))


def get_daily_easy_map(
    db: Session,
    user_id: str,
    study_date: date,
    vocab_file_id: str,
) -> dict[str, bool]:
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    rows = (
        db.query(DailyCardProgress.card_id, DailyCardProgress.is_easy)
        .filter(
            DailyCardProgress.plan_id == plan.id,
            DailyCardProgress.vocab_file_id == vocab_file_id,
        )
        .all()
    )
    return {cid: bool(is_easy) for cid, is_easy in rows}


def _compute_streak_stats(
    db: Session,
    user_id: str,
    plan: DailyStudyPlan,
    has_live_overdue: bool,
) -> tuple[int, int]:
    best_streak = (
        db.query(func.max(DailyStudyPlan.streak_after_checkin))
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.streak_after_checkin.isnot(None),
        )
        .scalar()
        or 0
    )

    if plan.checked_in_at is not None and plan.streak_after_checkin is not None:
        return int(plan.streak_after_checkin), int(best_streak)

    if plan.had_overdue_srs or has_live_overdue:
        return 0, int(best_streak)

    last_checked = (
        db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date < plan.study_date,
            DailyStudyPlan.checked_in_at.isnot(None),
        )
        .order_by(DailyStudyPlan.study_date.desc())
        .first()
    )
    current = int(last_checked.streak_after_checkin or 0) if last_checked else 0
    return current, int(best_streak)


def get_synthesis_cards(
    db: Session,
    user_id: str,
    study_date: date,
) -> DailySynthesisOut:
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    deck_ids, card_ids_by_file, easy_by_file = _deck_completion_snapshot(db, plan)

    if not deck_ids:
        raise HTTPException(status_code=400, detail="Hôm nay chưa có bài học nào để tổng hợp.")

    for fid in deck_ids:
        cids = card_ids_by_file.get(fid, [])
        if cids and len(easy_by_file.get(fid, set())) < len(cids):
            raise HTTPException(
                status_code=409,
                detail="Hãy hoàn thành 100% Dễ cho tất cả bài trong ngày trước khi vào Tổng hợp cuối buổi.",
            )

    deck_names = {
        vf.id: vf.name
        for vf in db.query(VocabFile).filter(VocabFile.id.in_(deck_ids)).all()
    }
    rows = (
        db.query(VocabFileCard.vocab_file_id, FlashcardDraft)
        .join(FlashcardDraft, FlashcardDraft.id == VocabFileCard.card_id)
        .filter(
            VocabFileCard.vocab_file_id.in_(deck_ids),
            FlashcardDraft.review_status != "superseded",
        )
        .order_by(VocabFileCard.sort_order.asc(), VocabFileCard.added_at.asc())
        .all()
    )

    seen_card_ids: set[str] = set()
    cards_out: list[DailySynthesisCardOut] = []
    rows_by_deck: dict[str, list[FlashcardDraft]] = {fid: [] for fid in deck_ids}
    for fid, card in rows:
        rows_by_deck.setdefault(fid, []).append(card)

    for fid in deck_ids:
        for card in rows_by_deck.get(fid, []):
            if card.id in seen_card_ids:
                continue
            seen_card_ids.add(card.id)
            cards_out.append(
                DailySynthesisCardOut(
                    id=card.id,
                    term=card.term,
                    definition=card.definition,
                    vocab_file_id=fid,
                    deck_name=deck_names.get(fid, "Bộ thẻ"),
                )
            )

    return DailySynthesisOut(
        study_date=study_date,
        total_cards=len(cards_out),
        cards=cards_out,
        already_completed=plan.synthesis_completed_at is not None,
    )


def complete_daily_synthesis(
    db: Session,
    user_id: str,
    study_date: date,
) -> DailySynthesisCompleteOut:
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    deck_ids, card_ids_by_file, easy_by_file = _deck_completion_snapshot(db, plan)

    if not deck_ids:
        raise HTTPException(status_code=400, detail="Hôm nay chưa có bài học nào để check-in.")

    for fid in deck_ids:
        cids = card_ids_by_file.get(fid, [])
        if cids and len(easy_by_file.get(fid, set())) < len(cids):
            raise HTTPException(
                status_code=409,
                detail="Chưa thể check-in vì vẫn còn bài trong ngày chưa đạt 100% Dễ.",
            )

    # Reconcile SRS advancement in case mid-day card deletions completed a due deck
    if deck_ids:
        for vf in db.query(VocabFile).filter(VocabFile.id.in_(deck_ids)).all():
            cids = card_ids_by_file.get(vf.id, [])
            if cids and len(easy_by_file.get(vf.id, set())) >= len(cids):
                _advance_deck_srs_if_due(db, user_id, vf, study_date, len(cids))

    now = utcnow()
    plan.synthesis_completed_at = now
    if plan.checked_in_at is None:
        plan.checked_in_at = now
        if plan.had_overdue_srs:
            plan.streak_after_checkin = 1
        else:
            prev_checked = (
                db.query(DailyStudyPlan)
                .filter(
                    DailyStudyPlan.user_id == user_id,
                    DailyStudyPlan.study_date < study_date,
                    DailyStudyPlan.checked_in_at.isnot(None),
                )
                .order_by(DailyStudyPlan.study_date.desc())
                .first()
            )
            prev_streak = int(prev_checked.streak_after_checkin or 0) if prev_checked else 0
            plan.streak_after_checkin = prev_streak + 1

    plan.updated_at = now
    db.commit()
    db.refresh(plan)

    current_streak, best_streak = _compute_streak_stats(db, user_id, plan, has_live_overdue=False)
    return DailySynthesisCompleteOut(
        study_date=study_date,
        checked_in_today=True,
        checked_in_at=plan.checked_in_at or now,
        current_streak=current_streak,
        best_streak=best_streak,
        synthesis_completed=True,
    )


def build_dashboard_today(
    db: Session,
    user_id: str,
    study_date: date,
) -> DashboardTodayOut:
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    files_with_counts = _get_user_active_vocab_files_with_counts(db, user_id)
    file_meta = {vf.id: (vf, folder, cnt) for vf, folder, cnt in files_with_counts}
    has_live_overdue = _has_overdue_mandatory_srs(files_with_counts, study_date)

    deck_ids, card_ids_by_file, easy_by_file = _deck_completion_snapshot(db, plan)

    today_sched_rows = (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.user_id == user_id,
            DeckStudySchedule.scheduled_date == study_date,
        )
        .all()
    )
    today_sched_by_file: dict[str, DeckStudySchedule] = {}
    for srow in today_sched_rows:
        existing = today_sched_by_file.get(srow.vocab_file_id)
        if existing is None or srow.status == "completed":
            today_sched_by_file[srow.vocab_file_id] = srow

    decks_out: list[DashboardDeckOut] = []
    all_prev_completed = True
    completed_count = 0
    total_cards_today = 0

    srs_reconciled = False
    for fid in deck_ids:
        meta = file_meta.get(fid)
        if not meta:
            continue
        vf, folder, _ = meta
        active_cards = card_ids_by_file.get(fid, [])
        total = len(active_cards)
        if total == 0:
            continue

        easy_cnt = len(easy_by_file.get(fid, set()))
        is_completed = easy_cnt >= total
        if is_completed and _advance_deck_srs_if_due(db, user_id, vf, study_date, total):
            srs_reconciled = True
        pct = 100 if is_completed else min(99, round((easy_cnt / total) * 100))

        status: DashboardDeckStatus
        if is_completed:
            status = "completed"
            completed_count += 1
        elif all_prev_completed:
            status = "active"
            all_prev_completed = False
        else:
            status = "locked"
            all_prev_completed = False

        is_first_time = (vf.srs_stage or 0) == 0 and vf.last_completed_date is None
        is_early = vf.next_review_date is not None and vf.next_review_date > study_date and vf.last_completed_date != study_date
        can_remove = (not is_completed) and (is_first_time or is_early)
        total_cards_today += total

        sched_row = today_sched_by_file.get(vf.id)
        display_stage = (
            int(sched_row.stage_index)
            if sched_row is not None
            else int(vf.srs_stage or 0)
        )

        decks_out.append(
            DashboardDeckOut(
                vocab_file_id=vf.id,
                folder_id=folder.id,
                folder_name=folder.name,
                name=vf.name,
                srs_stage=display_stage,
                stage_label=_stage_label(display_stage, is_early),
                is_first_time=is_first_time,
                is_early_practice=is_early,
                can_remove=can_remove,
                total_cards=total,
                easy_today_count=easy_cnt,
                progress_pct=pct,
                status=status,
                next_review_date=vf.next_review_date,
                shifted_from_date=sched_row.shifted_from_date if sched_row is not None else None,
            )
        )

    if srs_reconciled:
        db.commit()

    synthesis_unlocked = len(decks_out) > 0 and completed_count == len(decks_out)

    # Ephemeral forgotten words today (strictly virtual query — never creates any VocabFile)
    forgotten_rows = (
        db.query(DailyCardProgress, FlashcardDraft, VocabFile.name)
        .join(FlashcardDraft, FlashcardDraft.id == DailyCardProgress.card_id)
        .join(VocabFile, VocabFile.id == DailyCardProgress.vocab_file_id)
        .filter(
            DailyCardProgress.plan_id == plan.id,
            DailyCardProgress.forgot_count_today >= 1,
            FlashcardDraft.review_status != "superseded",
        )
        .order_by(
            DailyCardProgress.forgot_count_today.desc(),
            DailyCardProgress.updated_at.desc(),
        )
        .limit(20)
        .all()
    )
    forgotten_today = [
        DashboardForgottenWordOut(
            card_id=card.id,
            term=card.term,
            definition=card.definition,
            forgot_count_today=int(prog.forgot_count_today or 1),
            vocab_file_id=prog.vocab_file_id,
            deck_name=deck_name,
        )
        for prog, card, deck_name in forgotten_rows
    ]

    # Current Monday-Sunday week strip
    week_start = study_date - timedelta(days=study_date.weekday())
    week_end = week_start + timedelta(days=6)
    week_plans = {
        p.study_date: p
        for p in db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date >= week_start,
            DailyStudyPlan.study_date <= week_end,
        )
        .all()
    }
    week_rescheduled_mandatory_days = {
        r[0]
        for r in db.query(DeckStudySchedule.scheduled_date)
        .filter(
            DeckStudySchedule.user_id == user_id,
            DeckStudySchedule.scheduled_date >= week_start,
            DeckStudySchedule.scheduled_date < study_date,
            DeckStudySchedule.status == "rescheduled",
            DeckStudySchedule.stage_index >= 1,
        )
        .all()
    }
    week_days: list[DashboardWeekDayOut] = []
    for offset in range(7):
        day = week_start + timedelta(days=offset)
        wp = week_plans.get(day)
        day_status: DashboardWeekStatus
        if day > study_date:
            day_status = "future"
        elif wp and wp.checked_in_at is not None:
            day_status = "checked_in"
        elif day == study_date:
            day_status = "today_pending"
        else:
            had_missed = (day in week_rescheduled_mandatory_days) or any(
                cnt > 0
                and (vf.srs_stage or 0) >= 1
                and vf.next_review_date is not None
                and vf.next_review_date == day
                for vf, _, cnt in files_with_counts
            )
            day_status = "missed" if had_missed else "rest"
        week_days.append(
            DashboardWeekDayOut(
                date=day,
                label=WEEKDAY_LABELS_VI[offset],
                status=day_status,
            )
        )

    # 7-day upcoming forecast (tomorrow .. +7 days)
    forecast_7d: list[DashboardForecastDayOut] = []
    for offset in range(1, 8):
        target_day = study_date + timedelta(days=offset)
        matching = [
            (vf.name, cnt)
            for vf, _, cnt in files_with_counts
            if cnt > 0 and vf.next_review_date == target_day
        ]
        forecast_7d.append(
            DashboardForecastDayOut(
                date=target_day,
                label=WEEKDAY_LABELS_VI[target_day.weekday()],
                deck_count=len(matching),
                card_count=sum(cnt for _, cnt in matching),
                deck_names=[name for name, _ in matching],
            )
        )

    current_streak, best_streak = _compute_streak_stats(db, user_id, plan, has_live_overdue)

    return DashboardTodayOut(
        study_date=study_date,
        current_streak=current_streak,
        best_streak=best_streak,
        checked_in_today=plan.checked_in_at is not None,
        checked_in_at=plan.checked_in_at,
        had_overdue_srs=bool(plan.had_overdue_srs or (plan.checked_in_at is None and has_live_overdue)),
        week_days=week_days,
        decks=decks_out,
        completed_decks_count=completed_count,
        total_decks_count=len(decks_out),
        total_cards_today=total_cards_today,
        synthesis_unlocked=synthesis_unlocked,
        synthesis_completed=plan.synthesis_completed_at is not None,
        forgotten_today=forgotten_today,
        forecast_7d=forecast_7d,
    )


MONTH_RE = re.compile(r"^(\d{4})-(\d{2})$")


def validate_inspection_date(target_date: date, ref_today: date) -> date:
    """Ensure calendar/day inspection dates stay within +/- 5 years of today."""
    if abs((target_date - ref_today).days) > 366 * 5:
        raise HTTPException(
            status_code=400,
            detail="Ngày tra cứu vượt quá phạm vi cho phép (±5 năm).",
        )
    return target_date


def parse_calendar_month(month_str: str, ref_today: date) -> tuple[date, date]:
    match = MONTH_RE.match((month_str or "").strip())
    if not match:
        raise HTTPException(status_code=400, detail="Định dạng tháng không hợp lệ (cần YYYY-MM).")
    year = int(match.group(1))
    month = int(match.group(2))
    if year < 1 or year > 9999 or month < 1 or month > 12:
        raise HTTPException(status_code=400, detail="Năm hoặc tháng không hợp lệ (cần YYYY-MM).")
    try:
        _, last_day = calendar.monthrange(year, month)
        start_date = date(year, month, 1)
        end_date = date(year, month, last_day)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Ngày tháng không hợp lệ.") from exc
    validate_inspection_date(start_date, ref_today)
    return start_date, end_date


def project_future_milestones(
    stage_index: int,
    anchor_date: date,
    *,
    max_date: date | None = None,
    stop_at_stage_6: bool = True,
) -> list[tuple[int, date]]:
    """Project upcoming Ebbinghaus milestones strictly AFTER the active (stage_index, anchor_date)."""
    projected: list[tuple[int, date]] = []
    curr_stage = max(0, int(stage_index or 0))
    curr_date = anchor_date
    max_stage = len(DECK_SRS_INTERVALS_DAYS)

    # Guard against runaway loops on huge horizons
    for _ in range(40):
        next_stage, interval_days = _next_stage_and_interval(curr_stage)
        next_date = curr_date + timedelta(days=interval_days)
        if max_date is not None and next_date > max_date:
            break
        projected.append((next_stage, next_date))
        curr_stage = next_stage
        curr_date = next_date
        if stop_at_stage_6 and curr_stage >= max_stage:
            break
    return projected


def _fallback_past_plan_items(
    db: Session,
    plan: DailyStudyPlan,
    existing_fids: set[str],
    file_meta: dict[str, tuple[VocabFile, VocabFolder, int]],
) -> list[DayScheduleItemOut]:
    """Build read-only items from legacy/early-practice DailyStudyPlan decks lacking schedule rows."""
    deck_ids = [fid for fid in (plan.deck_ids_json or []) if fid not in existing_fids and fid in file_meta]
    if not deck_ids:
        return []
    card_ids_by_file = _get_active_card_ids_by_file(db, deck_ids)
    easy_rows = (
        db.query(DailyCardProgress.vocab_file_id, DailyCardProgress.card_id)
        .filter(
            DailyCardProgress.plan_id == plan.id,
            DailyCardProgress.vocab_file_id.in_(deck_ids),
            DailyCardProgress.is_easy.is_(True),
        )
        .all()
    )
    easy_by_file: dict[str, set[str]] = {fid: set() for fid in deck_ids}
    for fid, cid in easy_rows:
        if cid in card_ids_by_file.get(fid, []):
            easy_by_file.setdefault(fid, set()).add(cid)

    items: list[DayScheduleItemOut] = []
    for fid in deck_ids:
        vf, folder, _ = file_meta[fid]
        total = len(card_ids_by_file.get(fid, []))
        easy_cnt = len(easy_by_file.get(fid, set()))
        is_done = total > 0 and easy_cnt >= total
        pct = 100 if is_done else (min(99, round((easy_cnt / total) * 100)) if total > 0 else 0)
        items.append(
            DayScheduleItemOut(
                schedule_id=None,
                vocab_file_id=vf.id,
                folder_id=folder.id,
                folder_name=folder.name,
                deck_name=vf.name,
                stage_index=int(vf.srs_stage or 0),
                stage_label="Ôn sớm" if plan.checked_in_at is not None else "Đã học",
                status="completed" if is_done else "rescheduled",
                is_projected=False,
                original_date=plan.study_date,
                total_cards=total,
                easy_cards_count=easy_cnt,
                progress_pct=pct,
                completed_at=plan.checked_in_at if is_done else None,
                can_remove=False,
            )
        )
    return items


def build_dashboard_calendar(
    db: Session,
    user_id: str,
    month_str: str,
    today: date,
) -> DashboardCalendarOut:
    sync_user_deck_schedules(db, user_id, today, commit=True)
    month_start, month_end = parse_calendar_month(month_str, today)

    files_with_counts = _get_user_active_vocab_files_with_counts(db, user_id)
    active_file_ids = {vf.id for vf, _, cnt in files_with_counts if cnt > 0}

    plans_in_month = {
        p.study_date: p
        for p in db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date >= month_start,
            DailyStudyPlan.study_date <= month_end,
        )
        .all()
    }

    sched_in_month = (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.user_id == user_id,
            DeckStudySchedule.scheduled_date >= month_start,
            DeckStudySchedule.scheduled_date <= month_end,
        )
        .all()
    )
    sched_by_day: dict[date, list[DeckStudySchedule]] = {}
    for row in sched_in_month:
        sched_by_day.setdefault(row.scheduled_date, []).append(row)

    # Project future milestones for all active scheduled decks into [max(today+1, month_start) .. month_end]
    projected_by_day: dict[date, set[str]] = {}
    if month_end > today:
        active_scheds = (
            db.query(DeckStudySchedule)
            .filter(
                DeckStudySchedule.user_id == user_id,
                DeckStudySchedule.status == "scheduled",
            )
            .all()
        )
        for arow in active_scheds:
            if arow.vocab_file_id not in active_file_ids:
                continue
            for _, proj_date in project_future_milestones(
                arow.stage_index,
                arow.scheduled_date,
                max_date=month_end,
                stop_at_stage_6=False,
            ):
                if proj_date > today and month_start <= proj_date <= month_end:
                    projected_by_day.setdefault(proj_date, set()).add(arow.vocab_file_id)

    days_out: list[DashboardCalendarDayOut] = []
    curr = month_start
    while curr <= month_end:
        day_rows = sched_by_day.get(curr, [])
        plan = plans_in_month.get(curr)
        checked_in = bool(plan and plan.checked_in_at is not None)

        completed_cnt = sum(1 for r in day_rows if r.status == "completed")
        scheduled_cnt = sum(1 for r in day_rows if r.status == "scheduled")
        rescheduled_cnt = sum(1 for r in day_rows if r.status == "rescheduled")
        missed_mandatory_cnt = sum(
            1 for r in day_rows if r.status == "rescheduled" and int(r.stage_index or 0) >= 1
        )
        # Fallback count for legacy/early-practice past plans
        if curr < today and plan and plan.deck_ids_json:
            covered_fids = {r.vocab_file_id for r in day_rows}
            extra_fids = [fid for fid in plan.deck_ids_json if fid not in covered_fids and fid in active_file_ids]
            if extra_fids and checked_in:
                completed_cnt += len(extra_fids)

        proj_fids = projected_by_day.get(curr, set())
        # Don't double-count a deck already scheduled on that date
        scheduled_fids = {r.vocab_file_id for r in day_rows}
        projected_cnt = len(proj_fids - scheduled_fids)
        deck_count = completed_cnt + scheduled_cnt + rescheduled_cnt + projected_cnt

        day_status: DashboardCalendarDayStatus
        if curr == today:
            if checked_in:
                day_status = "checked_in"
            elif scheduled_cnt > 0 or completed_cnt > 0:
                day_status = "today_pending"
            else:
                day_status = "rest"
        elif curr < today:
            if checked_in:
                day_status = "checked_in"
            elif missed_mandatory_cnt > 0:
                day_status = "missed"
            elif completed_cnt > 0:
                day_status = "completed"
            elif rescheduled_cnt > 0:
                day_status = "missed"
            else:
                day_status = "rest"
        else:
            if scheduled_cnt > 0:
                day_status = "scheduled"
            elif projected_cnt > 0:
                day_status = "projected"
            else:
                day_status = "rest"

        days_out.append(
            DashboardCalendarDayOut(
                date=curr,
                is_today=curr == today,
                is_past=curr < today,
                is_future=curr > today,
                checked_in=checked_in,
                day_status=day_status,
                completed_count=completed_cnt,
                scheduled_count=scheduled_cnt,
                rescheduled_count=rescheduled_cnt,
                projected_count=projected_cnt,
                deck_count=deck_count,
            )
        )
        curr += timedelta(days=1)

    return DashboardCalendarOut(
        month=month_start.strftime("%Y-%m"),
        today=today,
        days=days_out,
    )


def build_dashboard_day_detail(
    db: Session,
    user_id: str,
    target_date: date,
    today: date,
) -> DashboardDayDetailOut:
    validate_inspection_date(target_date, today)
    sync_user_deck_schedules(db, user_id, today, commit=True)

    files_with_counts = _get_user_active_vocab_files_with_counts(db, user_id)
    file_meta = {vf.id: (vf, folder, cnt) for vf, folder, cnt in files_with_counts}

    relation: DayRelation
    if target_date < today:
        relation = "past"
    elif target_date == today:
        relation = "today"
    else:
        relation = "future"

    if relation == "today":
        dash = build_dashboard_today(db, user_id, today)
        sched_by_file = {
            r.vocab_file_id: r
            for r in db.query(DeckStudySchedule)
            .filter(
                DeckStudySchedule.user_id == user_id,
                DeckStudySchedule.scheduled_date == today,
            )
            .all()
        }
        items = [
            DayScheduleItemOut(
                schedule_id=sched_by_file[d.vocab_file_id].id if d.vocab_file_id in sched_by_file else None,
                vocab_file_id=d.vocab_file_id,
                folder_id=d.folder_id,
                folder_name=d.folder_name,
                deck_name=d.name,
                stage_index=d.srs_stage,
                stage_label=d.stage_label,
                status=d.status,
                is_projected=False,
                original_date=(
                    sched_by_file[d.vocab_file_id].original_date
                    if d.vocab_file_id in sched_by_file
                    else today
                ),
                shifted_from_date=d.shifted_from_date,
                shifted_to_date=None,
                total_cards=d.total_cards,
                easy_cards_count=d.easy_today_count,
                progress_pct=d.progress_pct,
                completed_at=(
                    sched_by_file[d.vocab_file_id].completed_at
                    if d.vocab_file_id in sched_by_file
                    else None
                ),
                can_remove=d.can_remove,
            )
            for d in dash.decks
        ]
        return DashboardDayDetailOut(
            date=today,
            today=today,
            relation="today",
            checked_in=dash.checked_in_today,
            checked_in_at=dash.checked_in_at,
            synthesis_completed=dash.synthesis_completed,
            had_overdue_srs=dash.had_overdue_srs,
            items=items,
        )

    plan = (
        db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date == target_date,
        )
        .first()
    )

    persisted_rows = (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.user_id == user_id,
            DeckStudySchedule.scheduled_date == target_date,
        )
        .order_by(DeckStudySchedule.created_at.asc())
        .all()
    )

    items_out: list[DayScheduleItemOut] = []
    covered_fids: set[str] = set()

    for row in persisted_rows:
        meta = file_meta.get(row.vocab_file_id)
        if not meta:
            continue
        vf, folder, live_cnt = meta
        if relation == "future" and live_cnt <= 0:
            continue
        covered_fids.add(vf.id)
        total = row.total_cards_count if (relation == "past" and row.total_cards_count > 0) else live_cnt
        easy = int(row.easy_cards_count or 0)
        pct = 100 if row.status == "completed" else (min(99, round((easy / total) * 100)) if total > 0 else 0)
        can_remove = relation == "future" and row.status == "scheduled" and int(row.stage_index or 0) == 0
        items_out.append(
            DayScheduleItemOut(
                schedule_id=row.id,
                vocab_file_id=vf.id,
                folder_id=folder.id,
                folder_name=folder.name,
                deck_name=vf.name,
                stage_index=int(row.stage_index or 0),
                stage_label=_stage_label(int(row.stage_index or 0)),
                status=row.status,
                is_projected=False,
                original_date=row.original_date,
                shifted_from_date=row.shifted_from_date,
                shifted_to_date=row.shifted_to_date,
                total_cards=total,
                easy_cards_count=easy,
                progress_pct=pct,
                completed_at=row.completed_at,
                can_remove=can_remove,
            )
        )

    if relation == "past" and plan is not None:
        items_out.extend(_fallback_past_plan_items(db, plan, covered_fids, file_meta))

    if relation == "future":
        active_scheds = (
            db.query(DeckStudySchedule)
            .filter(
                DeckStudySchedule.user_id == user_id,
                DeckStudySchedule.status == "scheduled",
            )
            .all()
        )
        for arow in active_scheds:
            if arow.vocab_file_id in covered_fids:
                continue
            meta = file_meta.get(arow.vocab_file_id)
            if not meta or meta[2] <= 0:
                continue
            vf, folder, live_cnt = meta
            for proj_stage, proj_date in project_future_milestones(
                arow.stage_index,
                arow.scheduled_date,
                max_date=target_date,
                stop_at_stage_6=False,
            ):
                if proj_date == target_date:
                    covered_fids.add(vf.id)
                    items_out.append(
                        DayScheduleItemOut(
                            schedule_id=None,
                            vocab_file_id=vf.id,
                            folder_id=folder.id,
                            folder_name=folder.name,
                            deck_name=vf.name,
                            stage_index=proj_stage,
                            stage_label=_stage_label(proj_stage),
                            status="projected",
                            is_projected=True,
                            original_date=target_date,
                            total_cards=live_cnt,
                            easy_cards_count=0,
                            progress_pct=0,
                            can_remove=False,
                        )
                    )
                    break

    return DashboardDayDetailOut(
        date=target_date,
        today=today,
        relation=relation,
        checked_in=bool(plan and plan.checked_in_at is not None),
        checked_in_at=plan.checked_in_at if plan else None,
        synthesis_completed=bool(plan and plan.synthesis_completed_at is not None),
        had_overdue_srs=bool(plan and plan.had_overdue_srs),
        items=items_out,
    )


def schedule_deck_for_date(
    db: Session,
    user_id: str,
    vocab_file_id: str,
    target_date: date,
    today: date,
) -> DashboardDayDetailOut:
    validate_inspection_date(target_date, today)
    if target_date < today:
        raise HTTPException(
            status_code=400,
            detail="Không thể lên lịch bộ thẻ vào ngày trong quá khứ.",
        )

    sync_user_deck_schedules(db, user_id, today, commit=True)
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    card_ids = _get_active_card_ids_by_file(db, [vf.id]).get(vf.id, [])
    if len(card_ids) == 0:
        raise HTTPException(
            status_code=400,
            detail="Bộ thẻ này chưa có thẻ nào để lên lịch.",
        )

    existing_active = _get_active_schedule_row(db, vf.id)
    if existing_active is not None or (vf.srs_stage or 0) > 0 or vf.last_completed_date is not None:
        raise HTTPException(
            status_code=400,
            detail="Bộ thẻ này đã nằm trong lộ trình ôn tập rồi.",
        )

    if target_date == today:
        add_deck_to_daily_plan(db, user_id, today, vf.id)
        return build_dashboard_day_detail(db, user_id, today, today)

    _create_schedule_row_idempotent(
        db,
        user_id=user_id,
        vocab_file_id=vf.id,
        stage_index=0,
        scheduled_date=target_date,
        original_date=target_date,
        status="scheduled",
        easy_cards_count=0,
        total_cards_count=len(card_ids),
    )
    vf.srs_stage = 0
    vf.next_review_date = target_date
    db.commit()
    return build_dashboard_day_detail(db, user_id, target_date, today)


def delete_deck_schedule(
    db: Session,
    user_id: str,
    schedule_id: str,
    today: date,
) -> DashboardDayDetailOut:
    sync_user_deck_schedules(db, user_id, today, commit=True)
    row = (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.id == schedule_id,
            DeckStudySchedule.user_id == user_id,
        )
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Không tìm thấy lịch học này.")
    if row.status != "scheduled" or int(row.stage_index or 0) != 0:
        raise HTTPException(
            status_code=400,
            detail="Chỉ có thể hủy lịch bài mới chưa hoàn thành.",
        )

    target_date = row.scheduled_date
    vf_id = row.vocab_file_id
    if target_date == today:
        remove_deck_from_daily_plan(db, user_id, today, vf_id)
        return build_dashboard_day_detail(db, user_id, today, today)

    vf = db.query(VocabFile).filter(VocabFile.id == vf_id).first()
    db.delete(row)
    if vf is not None and vf.last_completed_date is None and (vf.srs_stage or 0) == 0:
        vf.next_review_date = None
    db.commit()
    return build_dashboard_day_detail(db, user_id, target_date, today)


def build_deck_roadmap(
    db: Session,
    user_id: str,
    vocab_file_id: str,
    today: date,
) -> DeckRoadmapOut:
    sync_user_deck_schedules(db, user_id, today, commit=True)
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    folder = db.query(VocabFolder).filter(VocabFolder.id == vf.folder_id).first()
    folder_name = folder.name if folder else "Thư mục"

    active_cards = _get_active_card_ids_by_file(db, [vf.id]).get(vf.id, [])
    total_cards = len(active_cards)

    all_rows = (
        db.query(DeckStudySchedule)
        .filter(
            DeckStudySchedule.user_id == user_id,
            DeckStudySchedule.vocab_file_id == vf.id,
        )
        .order_by(DeckStudySchedule.scheduled_date.asc(), DeckStudySchedule.created_at.asc())
        .all()
    )

    today_easy_cnt = 0
    today_plan = (
        db.query(DailyStudyPlan)
        .filter(
            DailyStudyPlan.user_id == user_id,
            DailyStudyPlan.study_date == today,
        )
        .first()
    )
    if today_plan and active_cards:
        today_easy_cnt = (
            db.query(func.count(DailyCardProgress.id))
            .filter(
                DailyCardProgress.plan_id == today_plan.id,
                DailyCardProgress.vocab_file_id == vf.id,
                DailyCardProgress.is_easy.is_(True),
                DailyCardProgress.card_id.in_(active_cards),
            )
            .scalar()
            or 0
        )

    history: list[DeckRoadmapEntryOut] = []
    active_entry: DeckRoadmapEntryOut | None = None
    active_row: DeckStudySchedule | None = None
    completed_count = 0
    rescheduled_count = 0

    for row in all_rows:
        is_today_active = row.status == "scheduled" and row.scheduled_date == today
        row_total = total_cards if row.status == "scheduled" else (row.total_cards_count or total_cards)
        row_easy = today_easy_cnt if is_today_active else int(row.easy_cards_count or 0)
        pct = (
            100
            if row.status == "completed"
            else (min(99, round((row_easy / row_total) * 100)) if row_total > 0 else 0)
        )
        entry = DeckRoadmapEntryOut(
            schedule_id=row.id,
            stage_index=int(row.stage_index or 0),
            stage_label=_stage_label(int(row.stage_index or 0)),
            scheduled_date=row.scheduled_date,
            original_date=row.original_date,
            shifted_from_date=row.shifted_from_date,
            shifted_to_date=row.shifted_to_date,
            status=row.status,
            easy_cards_count=row_easy,
            total_cards_count=row_total,
            progress_pct=pct,
            completed_at=row.completed_at,
        )
        if row.status == "scheduled":
            active_entry = entry
            active_row = row
        else:
            history.append(entry)
            if row.status == "completed":
                completed_count += 1
            elif row.status == "rescheduled":
                rescheduled_count += 1

    upcoming: list[DeckRoadmapUpcomingOut] = []
    if active_row is not None:
        for proj_stage, proj_date in project_future_milestones(
            active_row.stage_index,
            active_row.scheduled_date,
            stop_at_stage_6=True,
        ):
            upcoming.append(
                DeckRoadmapUpcomingOut(
                    stage_index=proj_stage,
                    stage_label=_stage_label(proj_stage),
                    projected_date=proj_date,
                )
            )

    has_started = bool(all_rows)
    curr_stage = int(active_row.stage_index) if active_row is not None else int(vf.srs_stage or 0)
    if active_row is not None:
        curr_label = _stage_label(curr_stage)
    elif has_started:
        curr_label = "Chưa lên lịch"
    else:
        curr_label = "Chưa bắt đầu"
    return DeckRoadmapOut(
        vocab_file_id=vf.id,
        deck_name=vf.name,
        folder_id=vf.folder_id,
        folder_name=folder_name,
        total_cards=total_cards,
        has_started=has_started,
        current_stage=curr_stage,
        current_stage_label=curr_label,
        next_review_date=active_row.scheduled_date if active_row is not None else vf.next_review_date,
        completed_count=completed_count,
        rescheduled_count=rescheduled_count,
        history=history,
        active=active_entry,
        upcoming=upcoming,
    )
