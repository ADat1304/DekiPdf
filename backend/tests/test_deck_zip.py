"""A deck exported as .zip comes back as a new deck with its cards and study progress."""
from datetime import datetime
import io
import json
import zipfile

import pytest

from app.database import SessionLocal
from app.models import CardStudyProgress
from app.routers import vocab as vocab_module
from test_ink_replace import _client


def _deck(client, cards=()):
    folder = client.post("/api/v1/vocab/folders", json={"name": "F"}).json()
    vf = client.post(f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "Bài 1: từ/vựng"}).json()["file"]
    ids = [
        client.post(f"/api/v1/vocab/files/{vf['id']}/cards", json={"term": t, "definition": d}).json()["card"]["id"]
        for t, d in cards
    ]
    return folder, vf, ids


def _study_cards(client, file_id):
    return client.get(f"/api/v1/vocab/files/{file_id}/study-cards").json()["cards"]


def _import(client, folder_id, raw):
    return client.post(
        f"/api/v1/vocab/folders/{folder_id}/import-zip", files={"file": ("d.zip", raw, "application/zip")}
    )


def _zip(text, name="deck.json"):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(name, text)
    return buf.getvalue()


def test_round_trip_to_another_account_keeps_order_and_progress():
    a, b = _client(), _client()
    _, deck, ids = _deck(a, [("banana", "chuối"), ("=apple", "quả táo\nđỏ")])
    with SessionLocal() as db:
        db.add(CardStudyProgress(card_id=ids[1], mastery_level="learning", ease_factor=2.1, interval_days=6,
                                 repetitions=2, lapses=1, next_review_at=datetime(2030, 1, 2, 3, 4, 5)))
        db.commit()
    exported = a.get(f"/api/v1/vocab/files/{deck['id']}/export-zip")
    assert exported.status_code == 200

    folder_b, _, _ = _deck(b)
    res = _import(b, folder_b["id"], exported.content)
    assert res.status_code == 200, res.text
    assert res.json()["imported_count"] == 2
    new = res.json()["file"]
    assert new["name"] == deck["name"] and new["id"] != deck["id"]

    same = ("term", "definition", "mastery_level", "ease_factor", "interval_days", "repetitions", "lapses", "next_review_at")
    before, after = _study_cards(a, deck["id"]), _study_cards(b, new["id"])
    assert [[c[k] for k in same] for c in after] == [[c[k] for k in same] for c in before]
    assert after[1]["interval_days"] == 6


def test_importing_next_to_the_original_leaves_it_untouched():
    client = _client()
    folder, deck, ids = _deck(client, [("one", "một")])
    raw = client.get(f"/api/v1/vocab/files/{deck['id']}/export-zip").content
    new = _import(client, folder["id"], raw).json()["file"]
    assert [c["id"] for c in _study_cards(client, deck["id"])] == ids
    assert [c["id"] for c in _study_cards(client, new["id"])] != ids


def test_other_users_cannot_export_or_import_into_my_folder():
    mine, other = _client(), _client()
    folder, deck, _ = _deck(mine, [("one", "một")])
    raw = mine.get(f"/api/v1/vocab/files/{deck['id']}/export-zip").content
    assert other.get(f"/api/v1/vocab/files/{deck['id']}/export-zip").status_code == 404
    assert _import(other, folder["id"], raw).status_code == 404


_CARD = {"term": "a", "definition": "b"}


@pytest.mark.parametrize("raw", [
    b"not a zip",
    _zip("{}", name="other.json"),
    _zip("not json"),
    _zip(json.dumps({"format": "something-else", "version": 1, "name": "x", "cards": []})),
    _zip(json.dumps({"format": "dekipdf-deck", "version": 1, "name": "x",
                     "cards": [{**_CARD, "progress": {"interval_days": 10**12}}]})),
])
def test_bad_files_are_refused_and_create_nothing(raw):
    client = _client()
    folder, _, _ = _deck(client)
    assert _import(client, folder["id"], raw).status_code == 400
    assert len(client.get("/api/v1/vocab/folders").json()[0]["files"]) == 1


def test_zip_that_unpacks_too_large_is_refused(monkeypatch):
    monkeypatch.setattr(vocab_module, "MAX_DECK_JSON_BYTES", 1000)
    client = _client()
    folder, _, _ = _deck(client)
    raw = _zip(json.dumps({"format": "dekipdf-deck", "version": 1, "name": "x", "cards": [_CARD] * 500}))
    assert len(raw) < 1000
    assert _import(client, folder["id"], raw).status_code == 400
