import uuid

from fastapi.testclient import TestClient
import pytest

from app.database import init_db_with_retry
from app.main import app


def _client() -> TestClient:
    init_db_with_retry(max_attempts=1)
    client = TestClient(app)
    res = client.post(
        "/api/v1/auth/register",
        json={"email": f"ink-{uuid.uuid4().hex[:8]}@example.com", "password": "secret123", "display_name": "Ink"},
    )
    client.headers["Authorization"] = f"Bearer {res.json()['access_token']}"
    return client


def _upload(client: TestClient) -> str:
    res = client.post(
        "/api/v1/documents/upload",
        files={"file": ("ink.pdf", b"%PDF-1.4\n" + uuid.uuid4().bytes, "application/pdf")},
        data={"total_pages": "1", "has_text_layer": "true", "auto_ocr": "false"},
    )
    return res.json()["document"]["id"]


def _stroke(x1: float, x2: float, **extra) -> dict:
    return {
        "id": str(uuid.uuid4()),
        "page_number": 1,
        "tool": "pencil",
        "points_json": [{"x": x1, "y": 0.5}, {"x": x2, "y": 0.5}],
        **extra,
    }


@pytest.fixture
def ctx():
    client = _client()
    doc_id = _upload(client)

    def replace(delete_ids, create, doc=doc_id):
        return client.post(
            f"/api/v1/documents/{doc}/ink-strokes/replace", json={"delete_ids": delete_ids, "create": create}
        )

    def saved_ids():
        return [s["id"] for s in client.get(f"/api/v1/documents/{doc_id}").json()["ink_strokes"]]

    return replace, saved_ids


def test_erase_splits_and_undo_restores_same_id(ctx):
    replace, saved_ids = ctx
    whole = _stroke(0.1, 0.9)
    created = replace([], [whole]).json()[0]
    left, right = (_stroke(a, b, created_at=created["created_at"]) for a, b in ((0.1, 0.4), (0.6, 0.9)))

    assert replace([whole["id"]], [left, right]).status_code == 200
    assert set(saved_ids()) == {left["id"], right["id"]}

    restored = replace([left["id"], right["id"]], [{**whole, "created_at": created["created_at"]}])
    assert restored.json()[0]["created_at"] == created["created_at"]
    assert saved_ids() == [whole["id"]]


def test_utc_suffix_is_stored_as_naive_utc(ctx):
    replace, _ = ctx
    out = replace([], [_stroke(0.1, 0.2, created_at="2026-12-24T03:00:00.000Z")]).json()[0]
    assert out["created_at"].startswith("2026-12-24T03:00:00")
    assert not out["created_at"].endswith("Z")


def test_failed_replace_changes_nothing(ctx):
    replace, saved_ids = ctx
    first = _stroke(0.1, 0.9)
    replace([], [first])

    assert replace([first["id"], str(uuid.uuid4())], [_stroke(0.1, 0.2)]).status_code == 404
    assert saved_ids() == [first["id"]]

    second = _stroke(0.2, 0.3)
    replace([], [second])
    assert replace([first["id"]], [second]).status_code == 409
    assert set(saved_ids()) == {first["id"], second["id"]}


def test_cannot_touch_another_users_strokes(ctx):
    replace, saved_ids = ctx
    mine = _stroke(0.1, 0.9)
    replace([], [mine])

    other = _client()
    other_doc = _upload(other)
    url = "/api/v1/documents/{}/ink-strokes/replace"
    my_doc_attempt = replace([], [_stroke(0.1, 0.2)], doc=other_doc)
    assert my_doc_attempt.status_code == 404
    res = other.post(url.format(other_doc), json={"delete_ids": [mine["id"]], "create": []})
    assert res.status_code == 404
    res = other.post(url.format(other_doc), json={"delete_ids": [], "create": [mine]})
    assert res.status_code == 409
    assert saved_ids() == [mine["id"]]
