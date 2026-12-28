"""Rescanning must not drop studied cards."""
import uuid

import pytest

from app.database import SessionLocal
from app.models import CardStudyProgress, PdfDocument
from test_ink_replace import _client


def _pdf() -> bytes:
    return b"%PDF-1.4\n" + uuid.uuid4().bytes


def _upload(client) -> dict:
    return client.post(
        "/api/v1/documents/upload",
        files={"file": ("a.pdf", _pdf(), "application/pdf")},
        data={"total_pages": "2", "has_text_layer": "true", "auto_ocr": "false"},
    ).json()["document"]


# --- Rescan ---


class ScannedDoc:
    def __init__(self):
        self.client = _client()
        self.doc = _upload(self.client)
        ann = self.client.post(
            f"/api/v1/documents/{self.doc['id']}/annotations",
            json={"page_number": 1, "item_type": "highlight", "selected_text": "apple",
                  "user_input": "quả táo", "anchor_json": {}, "is_flagged": True},
        ).json()
        self.item = {"id": ann["id"], "page_number": 1, "item_type": "highlight",
                     "selected_text": "apple", "user_input": "quả táo"}
        assert self.scan()["added_count"] == 1
        self.card_id = self.card_ids()[0]

    def scan(self, preserve_edited=True) -> dict:
        res = self.client.post(
            "/api/v1/extractions/flagged",
            json={"document_id": self.doc["id"], "document_title": "a", "provider": "heuristic",
                  "preserve_edited": preserve_edited, "items": [self.item]},
        )
        assert res.status_code == 200, res.text
        return res.json()

    def card_ids(self) -> list[str]:
        return [d["id"] for d in self.client.get(f"/api/v1/documents/{self.doc['id']}").json()["drafts"]]


@pytest.mark.parametrize("preserve_edited", [True, False])
def test_rescan_keeps_card_saved_in_a_deck(preserve_edited):
    s = ScannedDoc()
    folder = s.client.post("/api/v1/vocab/folders", json={"name": "F"}).json()
    s.client.post(
        f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "deck", "document_id": s.doc["id"]}
    ).raise_for_status()

    result = s.scan(preserve_edited)

    assert s.card_ids() == [s.card_id]
    assert (result["added_count"], result["skipped_edited_count"]) == (0, 1)


def test_rescan_keeps_card_with_study_progress():
    s = ScannedDoc()
    with SessionLocal() as db:
        db.add(CardStudyProgress(card_id=s.card_id, repetitions=2))
        db.commit()
    s.scan()
    assert s.card_ids() == [s.card_id]


def test_rescan_still_replaces_untouched_draft():
    s = ScannedDoc()
    assert s.scan()["added_count"] == 1
    assert len(s.card_ids()) == 1 and s.card_ids() != [s.card_id]


def test_pdf_from_the_removed_drive_storage_is_listed_and_deletable():
    client = _client()
    doc = _upload(client)
    with SessionLocal() as db:
        row = db.get(PdfDocument, doc["id"])
        row.storage_type, row.storage_ref = "gdrive", "drive-id"
        row.file_hash = uuid.uuid4().hex
        db.commit()
    assert client.get("/api/v1/documents").json()[0]["storage_type"] == "gdrive"
    assert client.get(f"/api/v1/documents/{doc['id']}/file").status_code == 404
    client.delete(f"/api/v1/documents/{doc['id']}").raise_for_status()
    assert client.get("/api/v1/documents").json() == []


def test_adding_a_card_moves_the_deck_up():
    client = _client()
    folder = client.post("/api/v1/vocab/folders", json={"name": "f"}).json()
    first, _second = (
        client.post(f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": n}).json()["file"] for n in "ab"
    )
    client.post(f"/api/v1/vocab/files/{first['id']}/cards", json={"term": "x", "definition": "y"}).raise_for_status()
    assert client.get("/api/v1/vocab/folders").json()[0]["files"][0]["id"] == first["id"]


def test_deck_card_count_skips_loose_cards_and_counts_a_shared_card_once():
    client = _client()
    doc = _upload(client)
    folder = client.post("/api/v1/vocab/folders", json={"name": "f"}).json()
    client.post("/api/v1/study/cards", json={"document_id": doc["id"], "term": "a", "definition": "b"}).raise_for_status()
    for name in ("one", "two"):  # both decks take the same card
        client.post(
            f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": name, "document_id": doc["id"]}
        ).raise_for_status()
    client.post("/api/v1/study/cards", json={"document_id": doc["id"], "term": "c", "definition": "d"}).raise_for_status()
    summary = client.get("/api/v1/documents").json()[0]
    assert (summary["draft_count"], summary["deck_card_count"]) == (2, 1)
