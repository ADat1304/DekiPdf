import json
import uuid

import httpx
import pytest
from fastapi.testclient import TestClient

from app.database import SessionLocal, init_db_with_retry
from app.deps import get_current_user, settings
from app.main import app
from app.models import User, UserDailyUsage
from app.services import ai_explainer

IMAGE = "data:image/jpeg;base64,/9j/4AAQ"


@pytest.fixture
def client():
    """Signed in as a new user; the row is loaded per request, as in production."""
    init_db_with_retry(max_attempts=1)
    user_id = str(uuid.uuid4())
    with SessionLocal() as db:
        db.add(User(id=user_id, email=f"x-{user_id[:8]}@example.com", display_name="X", auth_provider="local"))
        db.commit()

    from fastapi import Depends
    from app.database import get_db

    app.dependency_overrides[get_current_user] = lambda db=Depends(get_db): db.get(User, user_id)
    test_client = TestClient(app)
    test_client.user_id = user_id
    yield test_client
    app.dependency_overrides.pop(get_current_user, None)


@pytest.fixture
def upstream(monkeypatch):
    """Stands in for Gemini and OpenAI; keeps the requests it got."""

    class Upstream:
        reply = httpx.Response(200, json={"choices": [{"message": {"content": "Đáp án: B"}}]})

        def body(self):
            return json.loads(self.requests[-1].content)

    monkeypatch.setattr(settings, "ai_provider", "auto")  # whatever backend/.env says
    up = Upstream()
    up.requests: list[httpx.Request] = []

    def handle(request):
        up.requests.append(request)
        return up.reply

    real = httpx.AsyncClient
    monkeypatch.setattr(
        ai_explainer.httpx, "AsyncClient", lambda **kw: real(transport=httpx.MockTransport(handle), **kw)
    )
    return up


def _used(client) -> int:
    with SessionLocal() as db:
        row = db.query(UserDailyUsage).filter_by(user_id=client.user_id, metric="ai_explain").first()
        return row.count if row else 0


def test_openai_gets_the_image_and_the_default_prompt(client, upstream):
    res = client.post("/api/v1/ai/explain", json={"image": IMAGE, "api_key": "sk-mine"})
    assert res.status_code == 200
    assert res.json()["text"] == "Đáp án: B"
    system, user = upstream.body()["messages"]
    assert system["content"].startswith(ai_explainer.DEFAULT_PROMPT)
    assert ai_explainer.FIXED_RULES in system["content"]
    assert {"type": "image_url", "image_url": {"url": IMAGE}} in user["content"]
    assert _used(client) == 0  # a personal key has no daily limit


def test_gemini_gets_the_image_and_thoughts_are_left_out(client, upstream):
    parts = [{"text": "nghĩ...", "thought": True}, {"text": "Đáp án: "}, {"text": "C"}]
    upstream.reply = httpx.Response(200, json={"candidates": [{"content": {"parts": parts}}]})
    res = client.post("/api/v1/ai/explain", json={"image": IMAGE, "api_key": "AIza-mine"})
    assert res.status_code == 200
    assert res.json()["text"] == "Đáp án: C"
    assert {"inlineData": {"mimeType": "image/jpeg", "data": "/9j/4AAQ"}} in upstream.body()["contents"][0]["parts"]


def test_each_user_has_their_own_prompt(client, upstream):
    first = client.get("/api/v1/ai/explain-prompt").json()
    assert first == {"prompt": ai_explainer.DEFAULT_PROMPT, "default_prompt": ai_explainer.DEFAULT_PROMPT}

    assert client.put("/api/v1/ai/explain-prompt", json={"prompt": "  Chỉ gợi ý thôi. "}).status_code == 200
    assert client.get("/api/v1/ai/explain-prompt").json()["prompt"] == "Chỉ gợi ý thôi."
    client.post("/api/v1/ai/explain", json={"image": IMAGE, "api_key": "sk-mine"})
    assert upstream.body()["messages"][0]["content"].startswith("Chỉ gợi ý thôi.")

    for back_to_default in ("  ", ai_explainer.DEFAULT_PROMPT):
        client.put("/api/v1/ai/explain-prompt", json={"prompt": back_to_default})
        with SessionLocal() as db:
            assert db.get(User, client.user_id).explain_prompt is None

    assert client.put("/api/v1/ai/explain-prompt", json={"prompt": "x" * 4001}).status_code == 422


def test_server_key_is_limited_per_day(client, upstream, monkeypatch):
    monkeypatch.setattr(settings, "openai_api_key", "sk-server")
    monkeypatch.setattr(settings, "daily_ai_explain_limit", 1)
    assert client.post("/api/v1/ai/explain", json={"image": IMAGE}).status_code == 200
    res = client.post("/api/v1/ai/explain", json={"image": IMAGE})
    assert res.status_code == 429
    assert "1 lượt" in res.json()["detail"]
    assert len(upstream.requests) == 1


@pytest.mark.parametrize("provider", ["heuristic", "auto", "gemini"])
def test_without_an_ai_it_says_so_and_costs_nothing(client, upstream, provider):
    res = client.post("/api/v1/ai/explain", json={"image": IMAGE, "provider": provider})
    assert res.status_code == 400
    assert "Cài đặt" in res.json()["detail"]
    assert upstream.requests == [] and _used(client) == 0


@pytest.mark.parametrize(
    "reply",
    [
        httpx.Response(429, json={"error": {"message": "quota"}}),
        httpx.Response(400, json=[{"error": {"message": "list"}}]),
        httpx.Response(500, text="<html>"),
        httpx.Response(200, json={"choices": [{"message": {"content": None}}]}),
        httpx.Response(200, json={}),
    ],
)
def test_ai_failure_is_a_readable_error(client, upstream, reply):
    upstream.reply = reply
    res = client.post("/api/v1/ai/explain", json={"image": IMAGE, "api_key": "sk-mine"})
    assert res.status_code == 502
    assert isinstance(res.json()["detail"], str) and res.json()["detail"]


@pytest.mark.parametrize("image", ["https://example.com/a.jpg", "data:text/html;base64,AAAA", "data:image/png;base64,<x>"])
def test_only_an_inline_image_is_accepted(client, upstream, image):
    assert client.post("/api/v1/ai/explain", json={"image": image, "api_key": "sk-mine"}).status_code == 422
    assert upstream.requests == []
