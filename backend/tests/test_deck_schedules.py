from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import sys
import uuid

from fastapi.testclient import TestClient
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database import SessionLocal, init_db_with_retry
from app.main import app
from app.models import (
    DailyCardProgress,
    DailyStudyPlan,
    DeckStudySchedule,
    FlashcardDraft,
    PdfDocument,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
    utcnow,
)
from app.services.auth_service import create_access_token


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


def _authed_client(db, user_id: str) -> TestClient:
    user = db.query(User).filter(User.id == user_id).first()
    token = create_access_token(user_id, user.email if user else "test@example.com")
    return TestClient(app, headers={"Authorization": f"Bearer {token}"})


def test_calendar_and_day_detail_across_past_today_future(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        record_daily_card_review,
    )

    today = datetime.now(timezone.utc).date()
    day1 = today - timedelta(days=2)
    day2 = today - timedelta(days=1)

    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Cal Deck", card_terms=["k1", "k2"])
    add_deck_to_daily_plan(db_session, uid, day1, vf.id)
    for c in cards:
        record_daily_card_review(db_session, uid, day1, vf.id, c.id, "easy")
    # Trigger rollover on today (day2 stage 1 was missed -> rolled to today)
    build_dashboard_today(db_session, uid, today)

    c = _authed_client(db_session, uid)
    month_str = today.strftime("%Y-%m")
    cal_res = c.get(f"/api/v1/dashboard/calendar?month={month_str}&today={today.isoformat()}")
    assert cal_res.status_code == 200, cal_res.text
    cal = cal_res.json()
    days_by_iso = {d["date"]: d for d in cal["days"]}

    assert days_by_iso[today.isoformat()]["scheduled_count"] >= 1
    if day2.month == today.month:
        assert days_by_iso[day2.isoformat()]["rescheduled_count"] == 1
        assert days_by_iso[day2.isoformat()]["day_status"] == "missed"
    if day1.month == today.month:
        assert days_by_iso[day1.isoformat()]["completed_count"] >= 1

    # Past missed day detail
    res_day2 = c.get(f"/api/v1/dashboard/day?date={day2.isoformat()}&today={today.isoformat()}")
    assert res_day2.status_code == 200, res_day2.text
    d2 = res_day2.json()
    assert d2["relation"] == "past"
    assert len(d2["items"]) == 1
    assert d2["items"][0]["status"] == "rescheduled"
    assert d2["items"][0]["shifted_to_date"] == today.isoformat()

    # Future projected day detail (+3d from today's active stage 1 -> stage 2)
    future_stage2 = today + timedelta(days=3)
    res_fut = c.get(f"/api/v1/dashboard/day?date={future_stage2.isoformat()}&today={today.isoformat()}")
    assert res_fut.status_code == 200, res_fut.text
    df = res_fut.json()
    assert df["relation"] == "future"
    assert any(
        item["vocab_file_id"] == vf.id
        and item["status"] == "projected"
        and item["is_projected"] is True
        and item["stage_index"] == 2
        for item in df["items"]
    )


def test_past_day_fallback_renders_early_practice_checked_in_plan(db_session):
    today = datetime.now(timezone.utc).date()
    past = today - timedelta(days=2)

    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Early Only", card_terms=["e1"])
    plan = DailyStudyPlan(
        user_id=uid,
        study_date=past,
        deck_ids_json=[vf.id],
        had_overdue_srs=False,
        synthesis_completed_at=utcnow(),
        checked_in_at=utcnow(),
        streak_after_checkin=1,
    )
    db_session.add(plan)
    db_session.flush()
    db_session.add(
        DailyCardProgress(
            plan_id=plan.id,
            vocab_file_id=vf.id,
            card_id=cards[0].id,
            is_easy=True,
            forgot_count_today=0,
            last_rating="easy",
        )
    )
    db_session.commit()

    c = _authed_client(db_session, uid)
    res = c.get(f"/api/v1/dashboard/day?date={past.isoformat()}&today={today.isoformat()}")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["checked_in"] is True
    assert len(body["items"]) == 1
    assert body["items"][0]["vocab_file_id"] == vf.id
    assert body["items"][0]["status"] == "completed"
    assert body["items"][0]["easy_cards_count"] == 1


def test_preschedule_future_deck_and_guardrails(db_session):
    today = datetime.now(timezone.utc).date()
    future = today + timedelta(days=3)
    past = today - timedelta(days=1)

    uid, vf, _ = _seed_user_and_deck(db_session, deck_name="PreSched Deck", card_terms=["p1"])
    _, empty_vf, _ = _seed_user_and_deck(db_session, user_id=uid, deck_name="Empty Deck", card_terms=[])

    c = _authed_client(db_session, uid)
    # Past date rejected
    r_past = c.post(
        "/api/v1/dashboard/schedule",
        json={"vocab_file_id": vf.id, "target_date": past.isoformat(), "today": today.isoformat()},
    )
    assert r_past.status_code == 400

    # Empty deck rejected
    r_empty = c.post(
        "/api/v1/dashboard/schedule",
        json={"vocab_file_id": empty_vf.id, "target_date": future.isoformat(), "today": today.isoformat()},
    )
    assert r_empty.status_code == 400

    # Valid future pre-schedule succeeds
    r_ok = c.post(
        "/api/v1/dashboard/schedule",
        json={"vocab_file_id": vf.id, "target_date": future.isoformat(), "today": today.isoformat()},
    )
    assert r_ok.status_code == 200, r_ok.text
    body = r_ok.json()
    sched_item = next(i for i in body["items"] if i["vocab_file_id"] == vf.id)
    assert sched_item["status"] == "scheduled"
    assert sched_item["can_remove"] is True
    assert sched_item["schedule_id"] is not None

    # Duplicate pre-schedule rejected with 400
    r_dup = c.post(
        "/api/v1/dashboard/schedule",
        json={
            "vocab_file_id": vf.id,
            "target_date": (future + timedelta(days=1)).isoformat(),
            "today": today.isoformat(),
        },
    )
    assert r_dup.status_code == 400

    # Delete future schedule restores next_review_date = None
    r_del = c.delete(
        f"/api/v1/dashboard/schedule/{sched_item['schedule_id']}?today={today.isoformat()}"
    )
    assert r_del.status_code == 200, r_del.text
    db_session.expire_all()
    vf_reloaded = db_session.query(VocabFile).filter(VocabFile.id == vf.id).first()
    assert vf_reloaded is not None and vf_reloaded.next_review_date is None


def test_calendar_rejects_invalid_month_and_far_dates(db_session):
    today = datetime.now(timezone.utc).date()
    uid, _, _ = _seed_user_and_deck(db_session, deck_name="Val Deck", card_terms=["v1"])
    c = _authed_client(db_session, uid)

    assert c.get(f"/api/v1/dashboard/calendar?month=2026-13&today={today.isoformat()}").status_code == 400
    assert c.get(f"/api/v1/dashboard/calendar?month=bad&today={today.isoformat()}").status_code == 400
    far = today + timedelta(days=365 * 10)
    assert c.get(f"/api/v1/dashboard/day?date={far.isoformat()}&today={today.isoformat()}").status_code == 400


def test_deck_roadmap_endpoint_returns_history_active_and_upcoming(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        record_daily_card_review,
    )

    today = datetime.now(timezone.utc).date()
    day1 = today - timedelta(days=2)
    day2 = today - timedelta(days=1)

    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Roadmap Deck", card_terms=["r1"])
    add_deck_to_daily_plan(db_session, uid, day1, vf.id)
    record_daily_card_review(db_session, uid, day1, vf.id, cards[0].id, "easy")

    c = _authed_client(db_session, uid)
    res = c.get(f"/api/v1/study/vocab-files/{vf.id}/roadmap?today={today.isoformat()}")
    assert res.status_code == 200, res.text
    rm = res.json()
    assert rm["has_started"] is True
    assert rm["completed_count"] == 1
    assert rm["rescheduled_count"] == 1
    assert [(h["scheduled_date"], h["status"]) for h in rm["history"]] == [
        (day1.isoformat(), "completed"),
        (day2.isoformat(), "rescheduled"),
    ]
    assert rm["active"] is not None
    assert rm["active"]["scheduled_date"] == today.isoformat()
    assert rm["active"]["shifted_from_date"] == day2.isoformat()
    assert [u["stage_index"] for u in rm["upcoming"]] == [2, 3, 4, 5, 6]
    # Projected chain from today's stage 1: +3, +7, +14, +30, +60
    expected_dates = []
    cur = today
    for delta in (3, 7, 14, 30, 60):
        cur = cur + timedelta(days=delta)
        expected_dates.append(cur.isoformat())
    assert [u["projected_date"] for u in rm["upcoming"]] == expected_dates


def test_study_unlocked_partial_review_does_not_block_dashboard_checkin(db_session):
    today = datetime.now(timezone.utc).date()
    tomorrow = today + timedelta(days=1)

    uid, vf_a, cards_a = _seed_user_and_deck(db_session, deck_name="Plan Deck", card_terms=["a1"])
    _, vf_b, cards_b = _seed_user_and_deck(
        db_session, user_id=uid, deck_name="Unstarted Deck", card_terms=["b1", "b2", "b3"]
    )

    c = _authed_client(db_session, uid)
    # Add Deck A to today's plan and complete it
    assert c.post(
        "/api/v1/dashboard/today/decks",
        json={"date": today.isoformat(), "vocab_file_id": vf_a.id},
    ).status_code == 200
    assert c.post(
        f"/api/v1/study/cards/{cards_a[0].id}/review",
        json={"rating": "easy", "study_date": today.isoformat(), "vocab_file_id": vf_a.id},
    ).status_code == 200

    # Partially review 1 of 3 cards of unstarted Deck B from /study (enforce_sequential_lock=False)
    r_part = c.post(
        f"/api/v1/study/cards/{cards_b[0].id}/review",
        json={
            "rating": "easy",
            "study_date": today.isoformat(),
            "vocab_file_id": vf_b.id,
            "enforce_sequential_lock": False,
        },
    )
    assert r_part.status_code == 200, r_part.text

    # Deck B must NOT block today's Dashboard synthesis/check-in
    dash = c.get(f"/api/v1/dashboard/today?date={today.isoformat()}").json()
    assert [d["vocab_file_id"] for d in dash["decks"]] == [vf_a.id]
    assert dash["synthesis_unlocked"] is True
    assert c.post(
        "/api/v1/dashboard/today/synthesis/complete",
        json={"date": today.isoformat()},
    ).status_code == 200

    # Deck B's partial progress is tracked today and resets cleanly to False on tomorrow
    cards_today = c.get(
        f"/api/v1/vocab/files/{vf_b.id}/study-cards?filter=all&study_date={today.isoformat()}"
    ).json()["cards"]
    assert sum(1 for item in cards_today if item["is_easy_today"] is True) == 1

    cards_tomorrow = c.get(
        f"/api/v1/vocab/files/{vf_b.id}/study-cards?filter=all&study_date={tomorrow.isoformat()}"
    ).json()["cards"]
    assert sum(1 for item in cards_tomorrow if item["is_easy_today"] is True) == 0


def test_study_unlocked_100pct_easy_auto_enrolls_new_deck_into_srs(db_session):
    today = datetime.now(timezone.utc).date()
    tomorrow = today + timedelta(days=1)

    uid, vf_b, cards_b = _seed_user_and_deck(
        db_session, deck_name="Free Study Deck", card_terms=["f1", "f2"]
    )
    c = _authed_client(db_session, uid)

    for card in cards_b:
        r = c.post(
            f"/api/v1/study/cards/{card.id}/review",
            json={
                "rating": "easy",
                "study_date": today.isoformat(),
                "vocab_file_id": vf_b.id,
                "enforce_sequential_lock": False,
            },
        )
        assert r.status_code == 200, r.text

    db_session.expire_all()
    vf_reloaded = db_session.query(VocabFile).filter(VocabFile.id == vf_b.id).first()
    assert vf_reloaded is not None
    assert vf_reloaded.srs_stage == 1
    assert vf_reloaded.next_review_date == tomorrow
    assert vf_reloaded.last_completed_date == today

    rows = (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf_b.id)
        .order_by(DeckStudySchedule.scheduled_date.asc())
        .all()
    )
    assert [(r.scheduled_date, r.stage_index, r.status) for r in rows] == [
        (today, 0, "completed"),
        (tomorrow, 1, "scheduled"),
    ]


def test_study_overview_with_study_date_resets_daily_progress_at_midnight(db_session):
    today = datetime.now(timezone.utc).date()
    tomorrow = today + timedelta(days=1)

    uid, vf_a, cards_a = _seed_user_and_deck(db_session, deck_name="Done Deck", card_terms=["d1"])
    _, vf_b, cards_b = _seed_user_and_deck(
        db_session, user_id=uid, deck_name="Partial Deck", card_terms=["p1", "p2"]
    )
    c = _authed_client(db_session, uid)

    # Complete vf_a (now scheduled for tomorrow at stage 1)
    assert c.post(
        f"/api/v1/study/cards/{cards_a[0].id}/review",
        json={
            "rating": "easy",
            "study_date": today.isoformat(),
            "vocab_file_id": vf_a.id,
            "enforce_sequential_lock": False,
        },
    ).status_code == 200

    # Partial 1/2 easy on unstarted vf_b
    assert c.post(
        f"/api/v1/study/cards/{cards_b[0].id}/review",
        json={
            "rating": "easy",
            "study_date": today.isoformat(),
            "vocab_file_id": vf_b.id,
            "enforce_sequential_lock": False,
        },
    ).status_code == 200

    ov_today = c.get(f"/api/v1/study/overview?study_date={today.isoformat()}").json()
    files_today = {f["id"]: f for folder in ov_today["folders"] for f in folder["files"]}
    assert files_today[vf_a.id]["daily_progress_pct"] == 100
    assert files_today[vf_a.id]["srs_stage"] == 1
    assert files_today[vf_a.id]["next_review_date"] == tomorrow.isoformat()
    assert files_today[vf_b.id]["daily_progress_pct"] == 50
    assert files_today[vf_b.id]["easy_today_count"] == 1

    ov_tomorrow = c.get(f"/api/v1/study/overview?study_date={tomorrow.isoformat()}").json()
    files_tomorrow = {f["id"]: f for folder in ov_tomorrow["folders"] for f in folder["files"]}
    assert files_tomorrow[vf_a.id]["daily_progress_pct"] == 0
    assert files_tomorrow[vf_a.id]["easy_today_count"] == 0
    assert files_tomorrow[vf_b.id]["daily_progress_pct"] == 0
    assert files_tomorrow[vf_b.id]["easy_today_count"] == 0


def test_review_fixes_guardrails_zero_card_cleanup_and_month_0000(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        remove_deck_from_daily_plan,
    )

    today = datetime.now(timezone.utc).date()
    tomorrow = today + timedelta(days=1)
    yesterday = today - timedelta(days=1)

    uid, vf, cards = _seed_user_and_deck(db_session, deck_name="Fix Deck", card_terms=["z1"])
    c = _authed_client(db_session, uid)

    # Finding #8: month="0000-01" must return 400 (not 500 ValueError)
    assert c.get(f"/api/v1/dashboard/calendar?month=0000-01&today={today.isoformat()}").status_code == 400

    # Finding #4: POST /dashboard/schedule with target_date == today rejects already-scheduled deck
    r_fut = c.post(
        "/api/v1/dashboard/schedule",
        json={"vocab_file_id": vf.id, "target_date": tomorrow.isoformat(), "today": today.isoformat()},
    )
    assert r_fut.status_code == 200
    r_dup_today = c.post(
        "/api/v1/dashboard/schedule",
        json={"vocab_file_id": vf.id, "target_date": today.isoformat(), "today": today.isoformat()},
    )
    assert r_dup_today.status_code == 400

    # Finding #5: Emptying all cards from a future-scheduled deck clears its zombie scheduled row
    db_session.query(VocabFileCard).filter(VocabFileCard.vocab_file_id == vf.id).delete()
    db_session.commit()
    day_fut = c.get(f"/api/v1/dashboard/day?date={tomorrow.isoformat()}&today={today.isoformat()}").json()
    assert all(item["vocab_file_id"] != vf.id for item in day_fut["items"])
    db_session.expire_all()
    assert (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id, DeckStudySchedule.status == "scheduled")
        .count()
        == 0
    )

    # Finding #6: Rolled-over stage 0 deck removed on today -> roadmap reports active=None, current_stage_label="Chưa lên lịch"
    _, vf2, _ = _seed_user_and_deck(db_session, user_id=uid, deck_name="Removed Stage0", card_terms=["q1"])
    add_deck_to_daily_plan(db_session, uid, yesterday, vf2.id)
    build_dashboard_today(db_session, uid, today)  # rolls yesterday -> today
    remove_deck_from_daily_plan(db_session, uid, today, vf2.id)

    rm = c.get(f"/api/v1/study/vocab-files/{vf2.id}/roadmap?today={today.isoformat()}").json()
    assert rm["active"] is None
    assert rm["rescheduled_count"] == 1
    assert rm["current_stage_label"] == "Chưa lên lịch"


def test_sync_user_deck_schedules_handles_concurrent_integrity_error(db_session, monkeypatch):
    from sqlalchemy.exc import IntegrityError
    from app.services import dashboard_service

    today = datetime.now(timezone.utc).date()
    yesterday = today - timedelta(days=1)
    uid, vf, _ = _seed_user_and_deck(db_session, deck_name="Race Deck", card_terms=["r1"])
    vf.srs_stage = 1
    vf.next_review_date = yesterday
    db_session.add(
        DeckStudySchedule(
            user_id=uid,
            vocab_file_id=vf.id,
            stage_index=1,
            scheduled_date=yesterday,
            original_date=yesterday,
            status="scheduled",
            total_cards_count=1,
        )
    )
    db_session.commit()

    orig_create = dashboard_service._create_schedule_row_idempotent
    called = {"once": False}

    def flaky_create(*args, **kwargs):
        if not called["once"]:
            called["once"] = True
            raise IntegrityError("INSERT", {}, Exception("Duplicate entry"))
        return orig_create(*args, **kwargs)

    monkeypatch.setattr(dashboard_service, "_create_schedule_row_idempotent", flaky_create)

    # Must recover via full rollback + re-sync without raising IntegrityError (HTTP 500)
    missed = dashboard_service.sync_user_deck_schedules(db_session, uid, today, commit=True)
    assert isinstance(missed, bool)
    active = (
        db_session.query(DeckStudySchedule)
        .filter(DeckStudySchedule.vocab_file_id == vf.id, DeckStudySchedule.status == "scheduled")
        .first()
    )
    assert active is not None and active.scheduled_date == today



