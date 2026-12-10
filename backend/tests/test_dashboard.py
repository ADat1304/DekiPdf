from datetime import date, datetime, timedelta, timezone
from pathlib import Path
import sys
import uuid

from fastapi import HTTPException
import pytest

BACKEND_ROOT = Path(__file__).resolve().parents[1]
if str(BACKEND_ROOT) not in sys.path:
    sys.path.insert(0, str(BACKEND_ROOT))

from app.database import Base, SessionLocal, engine, init_db_with_retry
from app.models import (
    CardStudyProgress,
    DailyCardProgress,
    DailyStudyPlan,
    FlashcardDraft,
    PdfDocument,
    User,
    VocabFile,
    VocabFileCard,
    VocabFolder,
)
from app.services.study_service import apply_sm2_review


@pytest.fixture
def db_session():
    init_db_with_retry(max_attempts=1)
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


def _seed_user_and_deck(db, user_id: str | None = None, deck_name: str = "TOEIC 1", card_terms: list[str] | None = None):
    if user_id is None:
        user = User(
            id=str(uuid.uuid4()),
            email=f"u-{uuid.uuid4().hex[:8]}@example.com",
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
    for idx, term in enumerate(card_terms or ["alleviate", "discrepancy"], start=1):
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


def test_dashboard_models_and_migrations_create_cleanly(db_session):
    assert hasattr(VocabFile, "srs_stage")
    assert hasattr(VocabFile, "next_review_date")
    assert hasattr(VocabFile, "last_completed_date")
    assert DailyStudyPlan.__tablename__ == "daily_study_plans"
    assert DailyCardProgress.__tablename__ == "daily_card_progress"


def test_validate_study_date_rejects_far_dates():
    from app.services.dashboard_service import validate_study_date

    now_utc = datetime(2026, 12, 8, 10, 0, tzinfo=timezone.utc)
    assert validate_study_date(date(2026, 12, 8), now_utc) == date(2026, 12, 8)
    assert validate_study_date(date(2026, 12, 9), now_utc) == date(2026, 12, 9)
    assert validate_study_date(date(2026, 12, 7), now_utc) == date(2026, 12, 7)

    with pytest.raises(HTTPException) as exc_past:
        validate_study_date(date(2026, 12, 5), now_utc)
    assert exc_past.value.status_code == 400

    with pytest.raises(HTTPException) as exc_future:
        validate_study_date(date(2026, 12, 11), now_utc)
    assert exc_future.value.status_code == 400


def test_daily_plan_sequential_lock_and_100pct_easy_unlock(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        record_daily_card_review,
    )

    today = date(2026, 12, 8)
    uid, vf1, cards1 = _seed_user_and_deck(db_session, deck_name="TOEIC 1", card_terms=["w1", "w2"])
    _, vf2, cards2 = _seed_user_and_deck(db_session, user_id=uid, deck_name="TOEIC 2", card_terms=["w3"])

    add_deck_to_daily_plan(db_session, uid, today, vf1.id)
    add_deck_to_daily_plan(db_session, uid, today, vf2.id)

    dash = build_dashboard_today(db_session, uid, today)
    assert [d.status for d in dash.decks] == ["active", "locked"]
    assert dash.synthesis_unlocked is False

    # Locked deck 2 must reject daily review with 409
    with pytest.raises(HTTPException) as exc:
        record_daily_card_review(db_session, uid, today, vf2.id, cards2[0].id, "easy")
    assert exc.value.status_code == 409

    # Rate card 1 again -> increments forgot_count_today, still not completed
    record_daily_card_review(db_session, uid, today, vf1.id, cards1[0].id, "again")
    record_daily_card_review(db_session, uid, today, vf1.id, cards1[0].id, "easy")
    dash_mid = build_dashboard_today(db_session, uid, today)
    assert dash_mid.decks[0].easy_today_count == 1
    assert dash_mid.decks[1].status == "locked"
    assert len(dash_mid.forgotten_today) == 1
    assert dash_mid.forgotten_today[0].term == "w1"
    assert dash_mid.forgotten_today[0].forgot_count_today == 1

    # Complete Deck 1 -> Deck 2 unlocks & Deck 1 advances to srs_stage=1 (+1 day)
    record_daily_card_review(db_session, uid, today, vf1.id, cards1[1].id, "easy")
    db_session.refresh(vf1)
    assert vf1.srs_stage == 1
    assert vf1.next_review_date == today + timedelta(days=1)

    dash_after = build_dashboard_today(db_session, uid, today)
    assert [d.status for d in dash_after.decks] == ["completed", "active"]
    assert dash_after.synthesis_unlocked is False
    # Ephemeral forgotten list never creates any extra VocabFile for this user
    user_vf_count = (
        db_session.query(VocabFile)
        .join(VocabFolder, VocabFolder.id == VocabFile.folder_id)
        .filter(VocabFolder.user_id == uid)
        .count()
    )
    assert user_vf_count == 2


def test_midnight_reset_preserves_lapses_and_clears_daily_easy(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        record_daily_card_review,
    )

    day1 = date(2026, 12, 8)
    day2 = date(2026, 12, 9)
    uid, vf1, cards1 = _seed_user_and_deck(db_session, deck_name="TOEIC 1", card_terms=["w1"])

    add_deck_to_daily_plan(db_session, uid, day1, vf1.id)
    prog = CardStudyProgress(card_id=cards1[0].id)
    db_session.add(prog)
    apply_sm2_review(prog, "again")
    record_daily_card_review(db_session, uid, day1, vf1.id, cards1[0].id, "again")
    apply_sm2_review(prog, "easy")
    record_daily_card_review(db_session, uid, day1, vf1.id, cards1[0].id, "easy")
    db_session.commit()

    # Day 2 at 00:00 -> daily easy resets to 0%, forgotten_today resets empty, lapses kept!
    dash_day2 = build_dashboard_today(db_session, uid, day2)
    assert len(dash_day2.decks) == 1
    assert dash_day2.decks[0].easy_today_count == 0
    assert dash_day2.decks[0].status == "active"
    assert dash_day2.forgotten_today == []

    db_session.refresh(prog)
    assert prog.lapses == 1
    assert prog.mastery_level == "mastered"


def test_first_time_deck_rollover_vs_mandatory_srs_streak_break(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        complete_daily_synthesis,
        record_daily_card_review,
    )

    day1 = date(2026, 12, 8)
    day2 = date(2026, 12, 9)
    day3 = date(2026, 12, 10)
    day4 = date(2026, 12, 11)
    day6 = date(2026, 12, 13)  # Day 5 (Dec 12) skipped completely!

    uid, vf1, cards1 = _seed_user_and_deck(db_session, deck_name="TOEIC 1", card_terms=["a"])
    _, vf2, cards2 = _seed_user_and_deck(db_session, user_id=uid, deck_name="TOEIC 2", card_terms=["b", "c"])

    # Day 1: complete TOEIC 1 -> stage 1, next_review=Day 2, streak=1
    add_deck_to_daily_plan(db_session, uid, day1, vf1.id)
    record_daily_card_review(db_session, uid, day1, vf1.id, cards1[0].id, "easy")
    res1 = complete_daily_synthesis(db_session, uid, day1)
    assert res1.current_streak == 1

    # Day 2: complete TOEIC 1 -> stage 2, next_review=Day 5 (Dec 12), streak=2
    record_daily_card_review(db_session, uid, day2, vf1.id, cards1[0].id, "easy")
    res2 = complete_daily_synthesis(db_session, uid, day2)
    assert res2.current_streak == 2
    db_session.refresh(vf1)
    assert vf1.next_review_date == date(2026, 12, 12)

    # Day 3 (gap day): add first-time TOEIC 2, finish only 1/2 cards -> stops before 00:00
    add_deck_to_daily_plan(db_session, uid, day3, vf2.id)
    record_daily_card_review(db_session, uid, day3, vf2.id, cards2[0].id, "easy")

    # Day 4 (gap day): TOEIC 2 rolls over cleanly at 0%, streak STILL 2!
    dash4 = build_dashboard_today(db_session, uid, day4)
    assert dash4.had_overdue_srs is False
    assert dash4.current_streak == 2
    assert len(dash4.decks) == 1
    assert dash4.decks[0].vocab_file_id == vf2.id
    assert dash4.decks[0].easy_today_count == 0

    # Skip Day 5 (TOEIC 1 was mandatory on Dec 12!) -> on Day 6, streak resets to 0
    dash6 = build_dashboard_today(db_session, uid, day6)
    assert dash6.had_overdue_srs is True
    assert dash6.current_streak == 0

    # Complete all decks on Day 6 -> synthesis check-in restarts streak at 1
    for d in dash6.decks:
        target_cards = cards1 if d.vocab_file_id == vf1.id else cards2
        for c in target_cards:
            record_daily_card_review(db_session, uid, day6, d.vocab_file_id, c.id, "easy")
    res6 = complete_daily_synthesis(db_session, uid, day6)
    assert res6.current_streak == 1
    assert res6.best_streak == 2


def test_early_completion_does_not_advance_srs_and_post_checkin_add_keeps_streak(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        complete_daily_synthesis,
        record_daily_card_review,
    )

    today = date(2026, 12, 8)
    uid, vf1, cards1 = _seed_user_and_deck(db_session, deck_name="TOEIC 1", card_terms=["a"])
    _, vf_future, cards_future = _seed_user_and_deck(db_session, user_id=uid, deck_name="TOEIC Future", card_terms=["f"])
    vf_future.srs_stage = 2
    vf_future.next_review_date = today + timedelta(days=5)
    db_session.commit()

    # Finish TOEIC 1 & check-in
    add_deck_to_daily_plan(db_session, uid, today, vf1.id)
    record_daily_card_review(db_session, uid, today, vf1.id, cards1[0].id, "easy")
    res = complete_daily_synthesis(db_session, uid, today)
    assert res.current_streak == 1

    # Add future deck early AFTER check-in: streak preserved, early completion keeps srs_stage & next_review_date
    add_deck_to_daily_plan(db_session, uid, today, vf_future.id)
    dash_mid = build_dashboard_today(db_session, uid, today)
    assert dash_mid.checked_in_today is True
    assert dash_mid.current_streak == 1
    assert dash_mid.synthesis_completed is False
    assert dash_mid.decks[1].is_early_practice is True

    record_daily_card_review(db_session, uid, today, vf_future.id, cards_future[0].id, "easy")
    db_session.refresh(vf_future)
    assert vf_future.srs_stage == 2
    assert vf_future.next_review_date == today + timedelta(days=5)


def test_completed_deck_revisit_never_relocks_and_empty_deck_filtered(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        record_daily_card_review,
    )

    today = date(2026, 12, 8)
    uid, vf1, cards1 = _seed_user_and_deck(db_session, deck_name="TOEIC 1", card_terms=["a"])
    _, vf2, cards2 = _seed_user_and_deck(db_session, user_id=uid, deck_name="TOEIC 2", card_terms=["b"])

    add_deck_to_daily_plan(db_session, uid, today, vf1.id)
    add_deck_to_daily_plan(db_session, uid, today, vf2.id)
    record_daily_card_review(db_session, uid, today, vf1.id, cards1[0].id, "easy")

    # Re-rating card in already-completed Deck 1 as "again" must NOT re-lock Deck 2
    record_daily_card_review(db_session, uid, today, vf1.id, cards1[0].id, "again")
    dash = build_dashboard_today(db_session, uid, today)
    assert dash.decks[0].status == "completed"
    assert dash.decks[1].status == "active"

    # Deleting all cards from Deck 2 filters it safely with no ZeroDivisionError
    db_session.query(VocabFileCard).filter(VocabFileCard.vocab_file_id == vf2.id).delete()
    db_session.commit()
    dash_empty = build_dashboard_today(db_session, uid, today)
    assert len(dash_empty.decks) == 1
    assert dash_empty.synthesis_unlocked is True


def _make_auth_client(email: str):
    from fastapi.testclient import TestClient
    from app.main import app

    c = TestClient(app)
    res = c.post(
        "/api/v1/auth/register",
        json={"email": email, "password": "testpassword123", "display_name": "Dash Tester"},
    )
    if res.status_code != 200:
        res = c.post("/api/v1/auth/login", json={"email": email, "password": "testpassword123"})
    assert res.status_code == 200, res.text
    c.headers.update({"Authorization": f"Bearer {res.json()['access_token']}"})
    return c


def test_dashboard_api_full_daily_loop(db_session):
    c = _make_auth_client(f"dash-{uuid.uuid4().hex[:8]}@example.com")
    today_str = datetime.now(timezone.utc).date().isoformat()

    # Create folder + 2 decks with cards
    folder = c.post("/api/v1/vocab/folders", json={"name": "TOEIC"}).json()
    f1 = c.post(f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "TOEIC 1"}).json()["file"]
    f2 = c.post(f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "TOEIC 2"}).json()["file"]
    c1a = c.post(f"/api/v1/vocab/files/{f1['id']}/cards", json={"term": "alleviate", "definition": "làm dịu"}).json()["card"]
    c1b = c.post(f"/api/v1/vocab/files/{f1['id']}/cards", json={"term": "discrepancy", "definition": "sự khác biệt"}).json()["card"]
    c2a = c.post(f"/api/v1/vocab/files/{f2['id']}/cards", json={"term": "mitigate", "definition": "giảm nhẹ"}).json()["card"]

    # Add both decks to today's plan
    r_add1 = c.post("/api/v1/dashboard/today/decks", json={"date": today_str, "vocab_file_id": f1["id"]})
    assert r_add1.status_code == 200, r_add1.text
    r_add2 = c.post("/api/v1/dashboard/today/decks", json={"date": today_str, "vocab_file_id": f2["id"]})
    assert r_add2.status_code == 200, r_add2.text

    dash = r_add2.json()
    assert [d["status"] for d in dash["decks"]] == ["active", "locked"]

    # Non-daily review (no study_date) must NOT affect daily progress
    r_free = c.post(f"/api/v1/study/cards/{c1a['id']}/review", json={"rating": "easy"})
    assert r_free.status_code == 200
    assert c.get(f"/api/v1/dashboard/today?date={today_str}").json()["decks"][0]["easy_today_count"] == 0

    # Locked deck 2 daily review returns 409
    r_locked = c.post(
        f"/api/v1/study/cards/{c2a['id']}/review",
        json={"rating": "easy", "study_date": today_str, "vocab_file_id": f2["id"]},
    )
    assert r_locked.status_code == 409

    # Rate c1a again then easy, c1b easy -> unlocks TOEIC 2
    assert c.post(
        f"/api/v1/study/cards/{c1a['id']}/review",
        json={"rating": "again", "study_date": today_str, "vocab_file_id": f1["id"]},
    ).status_code == 200
    assert c.post(
        f"/api/v1/study/cards/{c1a['id']}/review",
        json={"rating": "easy", "study_date": today_str, "vocab_file_id": f1["id"]},
    ).status_code == 200

    # Vocab file study-cards endpoint reflects is_easy_today accurately
    deck_cards = c.get(f"/api/v1/vocab/files/{f1['id']}/study-cards?filter=all&study_date={today_str}").json()["cards"]
    easy_map = {item["id"]: item["is_easy_today"] for item in deck_cards}
    assert easy_map[c1a["id"]] is True
    assert easy_map[c1b["id"]] is False

    assert c.post(
        f"/api/v1/study/cards/{c1b['id']}/review",
        json={"rating": "easy", "study_date": today_str, "vocab_file_id": f1["id"]},
    ).status_code == 200

    # Complete TOEIC 2 -> unlocks synthesis
    assert c.post(
        f"/api/v1/study/cards/{c2a['id']}/review",
        json={"rating": "easy", "study_date": today_str, "vocab_file_id": f2["id"]},
    ).status_code == 200

    dash_ready = c.get(f"/api/v1/dashboard/today?date={today_str}").json()
    assert dash_ready["synthesis_unlocked"] is True
    assert len(dash_ready["forgotten_today"]) == 1
    assert dash_ready["forgotten_today"][0]["term"] == "alleviate"
    # Verify NO phantom VocabFile was created for forgotten words
    folders_after = c.get("/api/v1/vocab/folders").json()
    assert sum(len(fl["files"]) for fl in folders_after) == 2

    # Synthesis fetch & complete -> check-in + streak = 1
    syn = c.get(f"/api/v1/dashboard/today/synthesis?date={today_str}")
    assert syn.status_code == 200
    assert syn.json()["total_cards"] == 3

    done = c.post("/api/v1/dashboard/today/synthesis/complete", json={"date": today_str})
    assert done.status_code == 200
    assert done.json()["checked_in_today"] is True
    assert done.json()["current_streak"] == 1


def test_dashboard_api_rejects_out_of_range_date(db_session):
    c = _make_auth_client(f"dash-date-{uuid.uuid4().hex[:8]}@example.com")
    res = c.get("/api/v1/dashboard/today?date=2020-01-01")
    assert res.status_code == 400


def test_dashboard_api_delete_manual_deck(db_session):
    c = _make_auth_client(f"dash-del-{uuid.uuid4().hex[:8]}@example.com")
    today_str = datetime.now(timezone.utc).date().isoformat()
    folder = c.post("/api/v1/vocab/folders", json={"name": "IELTS"}).json()
    f1 = c.post(f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "IELTS 1"}).json()["file"]
    c.post(f"/api/v1/vocab/files/{f1['id']}/cards", json={"term": "ubiquitous", "definition": "khắp nơi"})

    c.post("/api/v1/dashboard/today/decks", json={"date": today_str, "vocab_file_id": f1["id"]})
    r_del = c.delete(f"/api/v1/dashboard/today/decks/{f1['id']}?date={today_str}")
    assert r_del.status_code == 200
    assert r_del.json()["decks"] == []


def test_partial_card_deletion_advances_srs_and_preserves_next_day_streak(db_session):
    from app.services.dashboard_service import (
        add_deck_to_daily_plan,
        build_dashboard_today,
        complete_daily_synthesis,
        record_daily_card_review,
    )

    day1 = date(2026, 12, 8)
    day2 = date(2026, 12, 9)
    day3 = date(2026, 12, 10)
    uid, vf1, cards1 = _seed_user_and_deck(db_session, deck_name="TOEIC Del", card_terms=["k1", "k2"])

    # Day 1: complete both cards -> srs_stage=1, next_review_date=day2, streak=1
    add_deck_to_daily_plan(db_session, uid, day1, vf1.id)
    record_daily_card_review(db_session, uid, day1, vf1.id, cards1[0].id, "easy")
    record_daily_card_review(db_session, uid, day1, vf1.id, cards1[1].id, "easy")
    assert complete_daily_synthesis(db_session, uid, day1).current_streak == 1

    # Day 2: rate k1 easy, then delete k2 mid-day -> remaining active cards are 100% easy!
    record_daily_card_review(db_session, uid, day2, vf1.id, cards1[0].id, "easy")
    db_session.query(VocabFileCard).filter(
        VocabFileCard.vocab_file_id == vf1.id,
        VocabFileCard.card_id == cards1[1].id,
    ).delete()
    db_session.commit()

    dash2 = build_dashboard_today(db_session, uid, day2)
    assert dash2.decks[0].status == "completed"
    assert dash2.synthesis_unlocked is True

    res2 = complete_daily_synthesis(db_session, uid, day2)
    assert res2.current_streak == 2

    db_session.refresh(vf1)
    assert vf1.srs_stage == 2
    assert vf1.next_review_date == day2 + timedelta(days=3)

    # Day 3 must NOT falsely mark vf1 as overdue or reset streak to 0!
    dash3 = build_dashboard_today(db_session, uid, day3)
    assert dash3.had_overdue_srs is False
    assert dash3.current_streak == 2


def test_get_or_sync_daily_plan_handles_concurrent_insert_integrity_error(db_session, monkeypatch):
    from sqlalchemy.exc import IntegrityError
    from app.services.dashboard_service import get_or_sync_daily_plan

    today = date(2026, 12, 8)
    uid, _, _ = _seed_user_and_deck(db_session, deck_name="Race Deck", card_terms=["r1"])

    # Pre-insert row via a separate session to simulate concurrent insert winning the race
    other_db = SessionLocal()
    try:
        winner = DailyStudyPlan(user_id=uid, study_date=today, deck_ids_json=[], had_overdue_srs=False)
        other_db.add(winner)
        other_db.commit()
        winner_id = winner.id
    finally:
        other_db.close()

    # Force the first query inside get_or_sync_daily_plan to miss, so it attempts INSERT -> IntegrityError
    orig_query = db_session.query
    first_plan_lookup = {"missed": False}

    class _FakeFirstMiss:
        def __init__(self, inner):
            self._inner = inner

        def filter(self, *args, **kwargs):
            return _FakeFirstMiss(self._inner.filter(*args, **kwargs))

        def first(self):
            if not first_plan_lookup["missed"]:
                first_plan_lookup["missed"] = True
                return None
            return self._inner.first()

    def patched_query(*entities, **kwargs):
        q = orig_query(*entities, **kwargs)
        if len(entities) == 1 and entities[0] is DailyStudyPlan and not first_plan_lookup["missed"]:
            return _FakeFirstMiss(q)
        return q

    monkeypatch.setattr(db_session, "query", patched_query)
    plan = get_or_sync_daily_plan(db_session, uid, today)
    assert plan.id == winner_id


