from datetime import date, timedelta
from pathlib import Path
import sys
import uuid

import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database import SessionLocal, init_db_with_retry
from app.models import (
    DeckStudySchedule,
    FlashcardDraft,
    PdfDocument,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
)


@pytest.fixture
def db_session():
    init_db_with_retry(max_attempts=1)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _seed_user_and_deck(
    db,
    user_id: str | None = None,
    deck_name: str = "TOEIC 1",
    card_terms: list[str] | None = None,
):
    if user_id is None:
        user = User(
            id=str(uuid.uuid4()),
            email=f"sched-{uuid.uuid4().hex[:8]}@example.com",
            display_name="Learner",
            auth_provider="local",
        )
        db.add(user)
        db.flush()
        user_id = user.id

    doc = PdfDocument(
        id=str(uuid.uuid4()),
        user_id=user_id,
        file_hash=uuid.uuid4().hex,
        file_name=f"{deck_name}.pdf",
        title=deck_name,
        file_size_bytes=1024,
        total_pages=1,
        has_text_layer=True,
        storage_type="local",
        storage_ref="local://manual",
    )
    db.add(doc)
    folder = db.query(VocabFolder).filter(VocabFolder.user_id == user_id).first()
    if not folder:
        folder = VocabFolder(id=str(uuid.uuid4()), user_id=user_id, name="TOEIC")
        db.add(folder)
        db.flush()

    vf = VocabFile(
        id=str(uuid.uuid4()),
        folder_id=folder.id,
        document_id=doc.id,
        name=deck_name,
    )
    db.add(vf)
    db.flush()

    cards = []
    terms = ["w1", "w2"] if card_terms is None else card_terms
    for idx, term in enumerate(terms, start=1):
        card = FlashcardDraft(
            id=str(uuid.uuid4()),
            document_id=doc.id,
            term=term,
            definition=f"meaning of {term}",
            source_type="manual",
            review_status="draft",
            sort_order=idx,
        )
        db.add(card)
        db.flush()
        db.add(VocabFileCard(vocab_file_id=vf.id, card_id=card.id, sort_order=idx))
        cards.append(card)

    db.commit()
    return user_id, vf, cards


def test_stage_6_reaches_60_day_label_and_repeats_60d(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        record_daily_card_review,
    )

    day = date(2026, 1, 1)
    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Ladder 60", card_terms=["alpha"])
    add_deck_to_daily_plan(db_session, uid, day, vf.id)

    expected_intervals = [1, 3, 7, 14, 30, 60, 60]
    expected_labels = [
        "Bài mới",
        "Mốc 1 ngày",
        "Mốc 3 ngày",
        "Mốc 7 ngày",
        "Mốc 14 ngày",
        "Mốc 30 ngày",
        "Mốc 60 ngày",
    ]

    for step_idx, (interval, label) in enumerate(zip(expected_intervals, expected_labels)):
        dash = build_dashboard_today(db_session, uid, day)
        assert len(dash.decks) == 1
        assert dash.decks[0].stage_label == label
        record_daily_card_review(db_session, uid, day, vf.id, cards[0].id, "easy")
        db_session.refresh(vf)
        next_day = day + timedelta(days=interval)
        assert vf.next_review_date == next_day
        expected_stage = min(step_idx + 1, 6)
        assert vf.srs_stage == expected_stage
        day = next_day

    # After completing stage 6, stage remains 6 and label stays "Mốc 60 ngày"
    dash_after = build_dashboard_today(db_session, uid, day)
    assert dash_after.decks[0].srs_stage == 6
    assert dash_after.decks[0].stage_label == "Mốc 60 ngày"


def test_missed_day_rollover_single_and_multi_day_absence(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        complete_daily_synthesis,
        record_daily_card_review,
    )

    day1 = date(2026, 12, 1)
    day2 = date(2026, 12, 2)
    day5 = date(2026, 12, 5)

    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Rollover Deck", card_terms=["a", "b"])
    add_deck_to_daily_plan(db_session, uid, day1, vf.id)
    for c in cards:
        record_daily_card_review(db_session, uid, day1, vf.id, c.id, "easy")
    complete_daily_synthesis(db_session, uid, day1)

    # Skip Days 2, 3, 4; open on Day 5
    dash5 = build_dashboard_today(db_session, uid, day5)
    assert dash5.had_overdue_srs is True
    assert dash5.current_streak == 0
    assert len(dash5.decks) == 1
    assert dash5.decks[0].vocab_file_id == vf.id
    assert dash5.decks[0].shifted_from_date == day2
    assert dash5.decks[0].easy_today_count == 0
    assert dash5.decks[0].status == "active"

    rows = (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id)
        .order_by(DeckStudySchedule.scheduled_date.asc(), DeckStudySchedule.stage_index.asc())
        .all()
    )
    dates_statuses = [(r.scheduled_date, r.stage_index, r.status) for r in rows]
    assert dates_statuses == [
        (day1, 0, "completed"),
        (day2, 1, "rescheduled"),
        (day5, 1, "scheduled"),
    ]
    rescheduled_row = rows[1]
    active_row = rows[2]
    assert rescheduled_row.shifted_to_date == day5
    assert active_row.original_date == day2
    assert active_row.shifted_from_date == day2

    # Idempotent on repeated calls on Day 5
    dash5_again = build_dashboard_today(db_session, uid, day5)
    assert dash5_again.had_overdue_srs is True
    assert dash5_again.current_streak == 0
    assert (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id)
        .count()
        == 3
    )


def test_lazy_backfill_seeds_schedule_from_legacy_vocab_file(db_session):
    from app.services.dashboard_service import build_dashboard_today

    day1 = date(2026, 12, 3)
    day2 = date(2026, 12, 4)

    uid, vf, _ = _seed_user_and_deck(db_session, deck_name="Legacy Deck", card_terms=["x"])
    vf.srs_stage = 2
    vf.next_review_date = day1
    db_session.commit()

    assert (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id)
        .count()
        == 0
    )

    dash = build_dashboard_today(db_session, uid, day2)
    assert dash.had_overdue_srs is True
    assert len(dash.decks) == 1
    assert dash.decks[0].srs_stage == 2
    assert dash.decks[0].shifted_from_date == day1

    rows = (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id)
        .order_by(DeckStudySchedule.scheduled_date.asc())
        .all()
    )
    assert [(r.scheduled_date, r.stage_index, r.status) for r in rows] == [
        (day1, 2, "rescheduled"),
        (day2, 2, "scheduled"),
    ]


def test_prescheduled_stage_0_completed_early_pulls_forward(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        record_daily_card_review,
    )

    day1 = date(2026, 12, 5)
    day4 = date(2026, 12, 8)
    day2 = date(2026, 12, 6)

    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Early Stage0", card_terms=["m"])
    vf.srs_stage = 0
    vf.next_review_date = day4
    db_session.add(
        DeckStudySchedule(
            user_id=uid,
            vocab_file_id=vf.id,
            stage_index=0,
            scheduled_date=day4,
            original_date=day4,
            status="scheduled",
            total_cards_count=1,
        )
    )
    db_session.commit()

    add_deck_to_daily_plan(db_session, uid, day1, vf.id)
    record_daily_card_review(db_session, uid, day1, vf.id, cards[0].id, "easy")
    db_session.refresh(vf)

    assert vf.srs_stage == 1
    assert vf.last_completed_date == day1
    assert vf.next_review_date == day2

    rows = (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id)
        .order_by(DeckStudySchedule.scheduled_date.asc())
        .all()
    )
    assert [(r.scheduled_date, r.stage_index, r.status) for r in rows] == [
        (day1, 0, "completed"),
        (day2, 1, "scheduled"),
    ]
