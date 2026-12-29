"""A board holds several PDFs and free ink; it never owns the PDFs or their marks."""
import uuid

import pytest

from test_data_safety import _upload
from test_ink_replace import _client


def _ok(res):
    assert res.status_code == 200, res.text
    return res.json()


def _open(c, doc):
    return _ok(c.post("/api/v1/boards/open", json={"document_id": doc["id"]}))


def _board(c, title="B"):
    return _ok(c.post("/api/v1/boards", json={"title": title}))


def _place(c, board, doc, x=400, y=200):
    return c.post(f"/api/v1/boards/{board['id']}/items", json={"document_id": doc["id"], "x": x, "y": y})


def _get(c, board):
    return _ok(c.get(f"/api/v1/boards/{board['id']}"))


def _stroke(**extra):
    return {"id": str(uuid.uuid4()), "page_number": 1, "tool": "pencil",
            "points_json": [{"x": 0.0000012, "y": 0.5}], **extra}


def _replace(c, board, delete=(), create=()):
    return c.post(f"/api/v1/boards/{board['id']}/ink-strokes/replace",
                  json={"delete_ids": list(delete), "create": list(create)})


def test_open_creates_one_board_then_returns_it():
    c = _client()
    doc = _upload(c)
    first = _open(c, doc)
    assert _open(c, doc)["id"] == first["id"]
    assert first["title"] == doc["title"]
    assert [(i["document_id"], i["x"], i["y"]) for i in first["items"]] == [(doc["id"], 400, 200)]


def test_open_picks_the_board_opened_last():
    c = _client()
    doc = _upload(c)
    a, b = _board(c, "A"), _board(c, "B")
    _ok(_place(c, a, doc))
    _ok(_place(c, b, doc))
    _get(c, b)
    _get(c, a)
    assert _open(c, doc)["id"] == a["id"]
    assert [x["title"] for x in _ok(c.get("/api/v1/boards"))] == ["A", "B"]


def test_same_pdf_twice_and_an_eleventh_pdf_are_refused():
    c = _client()
    board = _board(c)
    docs = [_upload(c) for _ in range(11)]
    for d in docs[:10]:
        _ok(_place(c, board, d))
    assert _place(c, board, docs[0]).status_code == 409
    assert _place(c, board, docs[10]).status_code == 409
    assert _ok(c.get("/api/v1/boards"))[0]["document_count"] == 10


def test_item_can_be_moved_and_removed_without_touching_the_pdf():
    c = _client()
    board, doc = _board(c), _upload(c)
    item = _ok(_place(c, board, doc))
    url = f"/api/v1/boards/{board['id']}/items/{item['id']}"
    _ok(c.patch(url, json={"x": 12.5, "y": 7}))
    assert [(i["x"], i["y"]) for i in _get(c, board)["items"]] == [(12.5, 7)]
    _ok(c.delete(url))
    assert _get(c, board)["items"] == []
    _ok(c.get(f"/api/v1/documents/{doc['id']}"))


def test_other_users_get_404():
    mine, other = _client(), _client()
    board, doc = _board(mine), _upload(mine)
    item = _ok(_place(mine, board, doc))
    base = f"/api/v1/boards/{board['id']}"
    assert other.get(base).status_code == 404
    assert other.patch(base, json={"title": "x"}).status_code == 404
    assert other.delete(base).status_code == 404
    assert other.patch(f"{base}/items/{item['id']}", json={"x": 1, "y": 1}).status_code == 404
    assert other.delete(f"{base}/items/{item['id']}").status_code == 404
    assert _replace(other, board, create=[_stroke()]).status_code == 404
    # someone else's PDF, on my own board
    assert _place(other, _board(other), doc).status_code == 404
    assert other.post("/api/v1/boards/open", json={"document_id": doc["id"]}).status_code == 404
    # my item through another of my boards
    assert mine.delete(f"/api/v1/boards/{_board(mine)['id']}/items/{item['id']}").status_code == 404


def test_manual_deck_document_cannot_be_placed():
    c = _client()
    _ok(c.post("/api/v1/study/cards", json={"document_id": None, "term": "a", "definition": "b"}))
    manual = next(d for d in _ok(c.get("/api/v1/documents")) if d["storage_ref"] == "manual")
    assert _place(c, _board(c), manual).status_code == 400
    assert c.post("/api/v1/boards/open", json={"document_id": manual["id"]}).status_code == 400


def test_deleting_a_document_removes_its_block_only():
    c = _client()
    board, a, b = _board(c), _upload(c), _upload(c)
    _ok(_place(c, board, a))
    _ok(_place(c, board, b))
    _ok(_replace(c, board, create=[_stroke()]))
    _ok(c.delete(f"/api/v1/documents/{a['id']}"))
    got = _get(c, board)
    assert [i["document_id"] for i in got["items"]] == [b["id"]]
    assert len(got["ink_strokes"]) == 1
    assert _ok(c.get("/api/v1/boards"))[0]["document_count"] == 1


def test_deleting_a_board_keeps_documents_and_their_ink():
    c = _client()
    doc = _upload(c)
    board = _open(c, doc)
    _ok(c.post(f"/api/v1/documents/{doc['id']}/ink-strokes/replace", json={"create": [_stroke()]}))
    _ok(_replace(c, board, create=[_stroke()]))
    _ok(c.delete(f"/api/v1/boards/{board['id']}"))
    assert c.get(f"/api/v1/boards/{board['id']}").status_code == 404
    assert len(_ok(c.get(f"/api/v1/documents/{doc['id']}"))["ink_strokes"]) == 1
    assert _open(c, doc)["id"] != board["id"]


def test_board_ink_round_trip_and_atomic():
    c = _client()
    board = _board(c)
    s = _stroke()
    _ok(_replace(c, board, create=[s]))
    got = _get(c, board)["ink_strokes"][0]
    assert (got["document_id"], got["page_number"]) == (board["id"], 1)
    assert got["points_json"] == s["points_json"]
    assert _ok(c.get("/api/v1/boards"))[0]["has_ink"] is True

    assert _replace(c, board, delete=[str(uuid.uuid4())], create=[_stroke()]).status_code == 404
    assert len(_get(c, board)["ink_strokes"]) == 1

    _ok(_replace(c, board, delete=[s["id"]], create=[{**s, "color": "#ff0000"}]))
    assert [x["color"] for x in _get(c, board)["ink_strokes"]] == ["#ff0000"]


@pytest.mark.parametrize("x", ["-1", "1000001", "null"])
def test_bad_position_is_422(x):
    c = _client()
    board, doc = _board(c), _upload(c)
    res = c.post(
        f"/api/v1/boards/{board['id']}/items",
        content=f'{{"document_id": "{doc["id"]}", "x": {x}, "y": 0}}',
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 422


def test_rename_board():
    c = _client()
    board = _board(c)
    assert _ok(c.patch(f"/api/v1/boards/{board['id']}", json={"title": " Tuần 3 "}))["title"] == "Tuần 3"
    assert c.patch(f"/api/v1/boards/{board['id']}", json={"title": "  "}).status_code == 422


def test_only_boards_the_app_made_itself_are_marked_auto():
    c = _client()
    doc = _upload(c)
    auto, mine = _open(c, doc), _board(c, "Tuần 3")
    _ok(_place(c, mine, doc))
    assert auto["is_auto"] and not mine["is_auto"]

    def marks():
        return {b["id"]: b["is_auto"] for b in _ok(c.get("/api/v1/boards"))}

    assert marks() == {auto["id"]: True, mine["id"]: False}
    _ok(c.patch(f"/api/v1/boards/{auto['id']}", json={"title": "Đặt tên riêng"}))
    assert marks()[auto["id"]] is False
