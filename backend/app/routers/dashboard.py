from datetime import date as date_type, datetime, timezone

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import (
    StudySession,
    User,
    utcnow,
)
from app.schemas import (
    DailyPlanAddDeckIn,
    DailySynthesisCompleteIn,
    DailySynthesisCompleteOut,
    DailySynthesisOut,
    DashboardCalendarOut,
    DashboardDayDetailOut,
    DashboardTodayOut,
    DeckRoadmapOut,
    DeckScheduleCreateIn,
    PronunciationOut,
    StudySessionCreateIn,
    StudySessionOut,
)
from app.services.dashboard_service import (
    add_deck_to_daily_plan,
    build_dashboard_calendar,
    build_dashboard_day_detail,
    build_dashboard_today,
    build_deck_roadmap,
    complete_daily_synthesis,
    delete_deck_schedule,
    get_synthesis_cards,
    remove_deck_from_daily_plan,
    schedule_deck_for_date,
    validate_study_date,
)
from app.services.study_service import lookup_pronunciation
from fastapi import APIRouter
from app.deps import (
    get_current_user,
    _get_owned_doc,
)

router = APIRouter()


# --- Daily Learning Dashboard & Spaced-Repetition Plan ---


@router.get("/api/v1/dashboard/today", response_model=DashboardTodayOut)
def get_dashboard_today(
    date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardTodayOut:
    target_date = validate_study_date(date or datetime.now(timezone.utc).date())
    return build_dashboard_today(db, current_user.id, target_date)


@router.post("/api/v1/dashboard/today/decks", response_model=DashboardTodayOut)
def post_dashboard_today_deck(
    payload: DailyPlanAddDeckIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardTodayOut:
    target_date = validate_study_date(payload.date)
    add_deck_to_daily_plan(db, current_user.id, target_date, payload.vocab_file_id)
    return build_dashboard_today(db, current_user.id, target_date)


@router.delete("/api/v1/dashboard/today/decks/{vocab_file_id}", response_model=DashboardTodayOut)
def delete_dashboard_today_deck(
    vocab_file_id: str,
    date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardTodayOut:
    target_date = validate_study_date(date or datetime.now(timezone.utc).date())
    remove_deck_from_daily_plan(db, current_user.id, target_date, vocab_file_id)
    return build_dashboard_today(db, current_user.id, target_date)


@router.get("/api/v1/dashboard/today/synthesis", response_model=DailySynthesisOut)
def get_dashboard_today_synthesis(
    date: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DailySynthesisOut:
    target_date = validate_study_date(date or datetime.now(timezone.utc).date())
    return get_synthesis_cards(db, current_user.id, target_date)


@router.post("/api/v1/dashboard/today/synthesis/complete", response_model=DailySynthesisCompleteOut)
def post_dashboard_today_synthesis_complete(
    payload: DailySynthesisCompleteIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DailySynthesisCompleteOut:
    target_date = validate_study_date(payload.date)
    return complete_daily_synthesis(db, current_user.id, target_date)


@router.get("/api/v1/dashboard/calendar", response_model=DashboardCalendarOut)
def get_dashboard_calendar(
    month: str,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardCalendarOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return build_dashboard_calendar(db, current_user.id, month, ref_today)


@router.get("/api/v1/dashboard/day", response_model=DashboardDayDetailOut)
def get_dashboard_day(
    date: date_type,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardDayDetailOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return build_dashboard_day_detail(db, current_user.id, date, ref_today)


@router.post("/api/v1/dashboard/schedule", response_model=DashboardDayDetailOut)
def post_dashboard_schedule(
    payload: DeckScheduleCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardDayDetailOut:
    ref_today = validate_study_date(payload.today or datetime.now(timezone.utc).date())
    return schedule_deck_for_date(db, current_user.id, payload.vocab_file_id, payload.target_date, ref_today)


@router.delete("/api/v1/dashboard/schedule/{schedule_id}", response_model=DashboardDayDetailOut)
def delete_dashboard_schedule_endpoint(
    schedule_id: str,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DashboardDayDetailOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return delete_deck_schedule(db, current_user.id, schedule_id, ref_today)


@router.get("/api/v1/study/vocab-files/{file_id}/roadmap", response_model=DeckRoadmapOut)
def get_vocab_file_roadmap(
    file_id: str,
    today: date_type | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> DeckRoadmapOut:
    ref_today = validate_study_date(today or datetime.now(timezone.utc).date())
    return build_deck_roadmap(db, current_user.id, file_id, ref_today)


@router.post("/api/v1/study/sessions", response_model=StudySessionOut)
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


@router.get("/api/v1/study/pronounce", response_model=PronunciationOut)
async def pronounce_term(term: str) -> PronunciationOut:
    if not term.strip():
        raise HTTPException(status_code=400, detail="Thiếu từ cần phát âm.")
    data = await lookup_pronunciation(term)
    return PronunciationOut(**data)
