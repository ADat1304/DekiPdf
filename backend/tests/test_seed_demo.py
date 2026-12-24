from datetime import datetime, timedelta

from fastapi.testclient import TestClient
import pytest

from app.database import SessionLocal, init_db_with_retry
from app.main import app
from app.models import User
from app.seed_demo import DEMO_EMAIL, DEMO_PASSWORD, DEMO_TZ, seed_demo


def test_demo_account_is_usable_and_reset_only_replaces_it():
    init_db_with_retry(max_attempts=1)
    today = datetime.now(DEMO_TZ).date()
    with SessionLocal() as db:
        first_id = seed_demo(db, today, reset=True).id
        others = {u.id for u in db.query(User).filter(User.email != DEMO_EMAIL)}
        with pytest.raises(SystemExit):
            seed_demo(db, today)
        assert seed_demo(db, today, reset=True).id != first_id
        assert {u.id for u in db.query(User).filter(User.email != DEMO_EMAIL)} == others

    client = TestClient(app)
    login = client.post("/api/v1/auth/login", json={"email": DEMO_EMAIL, "password": DEMO_PASSWORD})
    assert login.status_code == 200
    client.headers["Authorization"] = f"Bearer {login.json()['access_token']}"

    docs = [d for d in client.get("/api/v1/documents").json() if d["annotation_count"]]
    assert len(docs) == 2
    for doc in docs:
        assert doc["flagged_count"] == 2
        assert client.get(f"/api/v1/documents/{doc['id']}/file").content.startswith(b"%PDF-")

    dash = client.get("/api/v1/dashboard/today", params={"study_date": today.isoformat()}).json()
    assert dash["current_streak"] == 4
    assert not dash["had_overdue_srs"]
    assert [d["name"] for d in dash["decks"]] == ["Environment"]
    due_later = {f["date"]: f["deck_names"] for f in dash["forecast_7d"]}
    assert due_later[(today + timedelta(days=2)).isoformat()] == ["Software Engineering"]
