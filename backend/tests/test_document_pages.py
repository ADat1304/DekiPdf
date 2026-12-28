import json
from pathlib import Path
import uuid

import pytest

from app.database import SessionLocal
from app.models import CardStudyProgress, FlashcardDraft, PdfDocument
from app.routers import documents as documents_module
from app.services.storage_service import PdfStorageService
from test_ink_replace import _client


def _pdf() -> bytes:
    return b"%PDF-1.4\n" + uuid.uuid4().bytes


class Notebook:
    """A three-page document with one stroke, one note and one studied card on every page."""

    def __init__(self):
        self.client = _client()
        self.original = _pdf()
        self.doc = self.client.post(
            "/api/v1/documents/upload",
            files={"file": ("Chương 1.pdf", self.original, "application/pdf")},
            data={"total_pages": "3", "has_text_layer": "true", "auto_ocr": "false"},
        ).json()["document"]
        self.url = f"/api/v1/documents/{self.doc['id']}"
        for page in (1, 2, 3):
            self.client.post(
                f"{self.url}/ink-strokes",
                json={"page_number": page, "tool": "typewriter", "text_content": f"p{page}",
                      "points_json": [{"x": 0.1, "y": 0.1}]},
            ).raise_for_status()
            self.client.post(
                f"{self.url}/annotations",
                json={"page_number": page, "item_type": "note", "user_input": f"p{page}", "anchor_json": {"rects": []}},
            ).raise_for_status()
        with SessionLocal() as db:
            for page in (1, 2, 3):
                card = FlashcardDraft(document_id=self.doc["id"], term=f"p{page}", definition="d", page_number=page)
                card.study_progress = CardStudyProgress(repetitions=page)
                db.add(card)
            db.commit()

    def send(self, page_map, content=None, base_hash=None, client=None):
        return (client or self.client).post(
            f"{self.url}/pages",
            files={"file": ("x.pdf", content or _pdf(), "application/pdf")},
            data={"base_hash": base_hash or self.doc["file_hash"],
                  "page_map": page_map if isinstance(page_map, str) else json.dumps(page_map)},
        )

    def state(self):
        ws = self.client.get(self.url).json()
        return {
            "total": ws["document"]["total_pages"],
            "hash": ws["document"]["file_hash"],
            "ink": {s["text_content"]: s["page_number"] for s in ws["ink_strokes"]},
            "notes": {a["user_input"]: a["page_number"] for a in ws["annotations"]},
            "cards": {d["term"]: d["page_number"] for d in ws["drafts"]},
            "file": self.client.get(f"{self.url}/file").content,
        }

    def stored_path(self) -> Path:
        with SessionLocal() as db:
            return Path(db.get(PdfDocument, self.doc["id"]).storage_ref)


@pytest.fixture
def book():
    return Notebook()


@pytest.mark.parametrize(
    "page_map, where",
    [
        ([None, None, 1, 2, 3], {"p1": 3, "p2": 4, "p3": 5}),
        ([1, None, 2, 3], {"p1": 1, "p2": 3, "p3": 4}),
        ([1, 2, 3, None], {"p1": 1, "p2": 2, "p3": 3}),
        ([3, 1, 2], {"p1": 2, "p2": 3, "p3": 1}),
    ],
)
def test_marks_and_cards_follow_their_page(book, page_map, where):
    old_path, new_file = book.stored_path(), _pdf()
    res = book.send(page_map, new_file)
    assert res.status_code == 200, res.text
    after = book.state()
    assert after["ink"] == after["notes"] == after["cards"] == where
    assert after["total"] == len(page_map)
    assert after["file"] == new_file
    assert not old_path.exists()


def test_dropped_page_loses_marks_but_keeps_card_and_progress(book):
    assert book.send([1, 3]).status_code == 200
    after = book.state()
    assert after["ink"] == after["notes"] == {"p1": 1, "p3": 2}
    assert after["cards"] == {"p1": 1, "p2": None, "p3": 2}
    with SessionLocal() as db:
        card = db.query(FlashcardDraft).filter_by(document_id=book.doc["id"], term="p2").one()
        assert card.study_progress.repetitions == 2


@pytest.mark.parametrize("bad", ["[]", "[1, 1]", "[0]", "[4]", '["1"]', "[true]", "{}", "nope"])
def test_bad_page_map_changes_nothing(book, bad):
    before = book.state()
    assert book.send(bad).status_code == 422
    assert book.state() == before


def test_outdated_copy_is_refused(book):
    assert book.send([1, 2, 3, None]).status_code == 200
    before = book.state()
    assert book.send([1, 2]).status_code == 409
    assert book.state() == before


def test_other_users_cannot_change_it(book):
    before = book.state()
    assert book.send([1], client=_client()).status_code == 404
    assert book.state() == before


def test_same_bytes_are_refused_and_file_survives(book):
    before = book.state()
    assert book.send([1, 2, 3], content=book.original).status_code == 409
    assert book.state() == before


def test_storage_failure_changes_nothing(book, monkeypatch):
    before = book.state()

    def fail(self, **_):
        raise RuntimeError("storage down")

    monkeypatch.setattr(PdfStorageService, "save_pdf", fail)
    assert book.send([1]).status_code == 502
    assert book.state() == before


def test_database_failure_keeps_old_file_and_cleans_new(book, monkeypatch):
    before, folder = book.state(), book.stored_path().parent
    files = set(folder.iterdir())
    real = documents_module._move_rows_to_new_pages

    def fail(*args):
        real(*args)
        raise RuntimeError("db down")

    monkeypatch.setattr(documents_module, "_move_rows_to_new_pages", fail)
    with pytest.raises(RuntimeError):
        book.send([1])
    assert book.state() == before
    assert set(folder.iterdir()) == files


def test_only_inserting_uses_the_daily_quota(book, monkeypatch):
    monkeypatch.setattr(documents_module.settings, "daily_upload_limit", 1)
    assert book.send([1, 2, 3, None]).status_code == 429
    assert book.send([1, 2]).status_code == 200


def test_original_pdf_opens_as_a_new_document_after_inserting(book):
    book.send([1, 2, 3, None])
    res = book.client.post(
        "/api/v1/documents/upload",
        files={"file": ("a.pdf", book.original, "application/pdf")},
        data={"total_pages": "3", "has_text_layer": "true", "auto_ocr": "false"},
    ).json()
    assert res["is_restored"] is False
    assert res["document"]["id"] != book.doc["id"]
