from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models import (
    DailyCardProgress,
    DailyStudyPlan,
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
    DashboardDeckOut,
    DashboardDeckStatus,
    DashboardForecastDayOut,
    DashboardForgottenWordOut,
    DashboardTodayOut,
    DashboardWeekDayOut,
    DashboardWeekStatus,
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


def _stage_label(srs_stage: int, is_early_practice: bool) -> str:
    if is_early_practice:
        return "Ôn sớm"
    if srs_stage <= 0:
        return "Bài mới"
    idx = min(srs_stage - 1, len(DECK_SRS_INTERVALS_DAYS) - 1)
    return f"Mốc {DECK_SRS_INTERVALS_DAYS[idx]} ngày"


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
    files_with_counts = _get_user_active_vocab_files_with_counts(db, user_id)
    active_ids = {vf.id for vf, _, cnt in files_with_counts if cnt > 0}

    due_files = [
        vf
        for vf, _, cnt in files_with_counts
        if cnt > 0 and vf.next_review_date is not None and vf.next_review_date <= study_date
    ]
    due_files.sort(key=lambda vf: (vf.next_review_date or study_date, vf.created_at))
    due_ids = [vf.id for vf in due_files]

    overdue_srs = _has_overdue_mandatory_srs(files_with_counts, study_date)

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
    if changed:
        plan.deck_ids_json = cleaned_ids
        plan.updated_at = utcnow()
        db.commit()
        db.refresh(plan)

    return plan


def add_deck_to_daily_plan(
    db: Session,
    user_id: str,
    study_date: date,
    vocab_file_id: str,
) -> DailyStudyPlan:
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    card_map = _get_active_card_ids_by_file(db, [vf.id])
    if len(card_map.get(vf.id, [])) == 0:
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
    if is_first_time_unfinished:
        vf.next_review_date = None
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


def _advance_deck_srs_if_due(vf: VocabFile, study_date: date) -> bool:
    """Advance deck SRS schedule once per study_date when due (never for early practice)."""
    is_due_or_new = vf.next_review_date is None or vf.next_review_date <= study_date
    if is_due_or_new and vf.last_completed_date != study_date:
        stage = int(vf.srs_stage or 0)
        interval_days = DECK_SRS_INTERVALS_DAYS[min(stage, len(DECK_SRS_INTERVALS_DAYS) - 1)]
        vf.last_completed_date = study_date
        vf.next_review_date = study_date + timedelta(days=interval_days)
        vf.srs_stage = min(stage + 1, len(DECK_SRS_INTERVALS_DAYS) - 1)
        return True
    return False


def record_daily_card_review(
    db: Session,
    user_id: str,
    study_date: date,
    vocab_file_id: str,
    card_id: str,
    rating: StudyRating,
    commit: bool = True,
) -> None:
    vf = _get_owned_vocab_file(db, user_id, vocab_file_id)
    plan = get_or_sync_daily_plan(db, user_id, study_date)
    deck_ids, card_ids_by_file, easy_by_file = _deck_completion_snapshot(db, plan)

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

    active_cards = card_ids_by_file.get(vf.id, [])
    if card_id not in active_cards:
        return

    was_already_completed = len(active_cards) > 0 and len(easy_by_file.get(vf.id, set())) >= len(active_cards)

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
    easy_now = set(easy_by_file.get(vf.id, set()))
    if row.is_easy:
        easy_now.add(card_id)
    else:
        easy_now.discard(card_id)

    if len(active_cards) > 0 and len(easy_now) >= len(active_cards):
        _advance_deck_srs_if_due(vf, study_date)

    if commit:
        db.commit()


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
                _advance_deck_srs_if_due(vf, study_date)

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
        if is_completed and _advance_deck_srs_if_due(vf, study_date):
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

        decks_out.append(
            DashboardDeckOut(
                vocab_file_id=vf.id,
                folder_id=folder.id,
                folder_name=folder.name,
                name=vf.name,
                srs_stage=int(vf.srs_stage or 0),
                stage_label=_stage_label(int(vf.srs_stage or 0), is_early),
                is_first_time=is_first_time,
                is_early_practice=is_early,
                can_remove=can_remove,
                total_cards=total,
                easy_today_count=easy_cnt,
                progress_pct=pct,
                status=status,
                next_review_date=vf.next_review_date,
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
            had_missed = any(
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
