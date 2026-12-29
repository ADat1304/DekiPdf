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
        data={"total_pages": "2", "has_text_layer": "true"},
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


def test_only_an_edit_after_the_scan_makes_a_note_look_changed():
    s = ScannedDoc()

    def note() -> dict:
        return s.client.get(f"/api/v1/documents/{s.doc['id']}").json()["annotations"][0]

    assert note()["updated_at"] <= note()["last_extracted_at"]
    s.client.patch(f"/api/v1/annotations/{s.item['id']}", json={"user_input": "trái táo"}).raise_for_status()
    assert note()["updated_at"] > note()["last_extracted_at"]


def test_note_is_in_deck_only_while_its_card_is_in_one():
    s = ScannedDoc()

    def in_deck() -> bool:
        return s.client.get(f"/api/v1/documents/{s.doc['id']}").json()["annotations"][0]["in_deck"]

    assert in_deck() is False  # scanned, but its card is not saved yet
    folder = s.client.post("/api/v1/vocab/folders", json={"name": "F"}).json()
    deck = s.client.post(
        f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "deck", "document_id": s.doc["id"]}
    ).json()["file"]
    assert in_deck() is True
    edited = s.client.patch(f"/api/v1/annotations/{s.item['id']}", json={"user_input": "trái táo"}).json()
    assert edited["in_deck"] is True

    s.client.delete(f"/api/v1/vocab/files/{deck['id']}/cards/{s.card_id}").raise_for_status()
    assert in_deck() is False

    s.client.post(f"/api/v1/vocab/files/{deck['id']}/import-pdf/{s.doc['id']}").raise_for_status()
    assert in_deck() is True
    s.client.delete(f"/api/v1/vocab/files/{deck['id']}").raise_for_status()
    assert in_deck() is False


def test_review_names_the_decks_that_already_have_the_word():
    s = ScannedDoc()
    other = ScannedDoc()  # another user's decks must not show up

    def deck_names() -> list[list[str]]:
        return [d["deck_names"] for d in s.client.get(f"/api/v1/documents/{s.doc['id']}").json()["drafts"]]

    def make_deck(owner: ScannedDoc, name: str, document_id: str | None) -> str:
        folder = owner.client.post("/api/v1/vocab/folders", json={"name": "F"}).json()
        return owner.client.post(
            f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": name, "document_id": document_id}
        ).json()["file"]["id"]

    make_deck(other, "not mine", other.doc["id"])
    assert deck_names() == [[]]
    make_deck(s, "Unit 1", s.doc["id"])
    assert deck_names() == [["Unit 1"]]
    # The same word typed by hand in a deck that has nothing to do with this PDF
    by_hand = make_deck(s, "By hand", None)
    s.client.post(
        f"/api/v1/vocab/files/{by_hand}/cards", json={"term": " Apple ", "definition": "x"}
    ).raise_for_status()
    assert deck_names() == [["By hand", "Unit 1"]]
    s.client.delete(f"/api/v1/vocab/files/{by_hand}").raise_for_status()
    assert deck_names() == [["Unit 1"]]


def test_saving_again_adds_only_the_new_cards_to_the_deck():
    s = ScannedDoc()
    folder = s.client.post("/api/v1/vocab/folders", json={"name": "F"}).json()
    deck = s.client.post(
        f"/api/v1/vocab/folders/{folder['id']}/files", json={"name": "deck", "document_id": s.doc["id"]}
    ).json()["file"]
    s.item = {**s.item, "id": s.client.post(
        f"/api/v1/documents/{s.doc['id']}/annotations",
        json={"page_number": 1, "item_type": "highlight", "selected_text": "pear", "anchor_json": {}, "is_flagged": True},
    ).json()["id"], "selected_text": "pear"}
    assert s.scan()["added_count"] == 1

    again = [s.client.post(f"/api/v1/vocab/files/{deck['id']}/import-pdf/{s.doc['id']}").json() for _ in range(2)]

    assert [(r["imported_count"], r["file"]["card_count"]) for r in again] == [(1, 2), (0, 2)]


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
