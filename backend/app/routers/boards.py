"""Boards: large note pages that hold several PDFs and free ink."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import _get_owned_board, _get_owned_doc, _replace_strokes, get_current_user
from app.models import Board, BoardInkStroke, BoardItem, PdfDocument, User, utcnow
from app.schemas import (
    BoardItemCreateIn,
    BoardItemMoveIn,
    BoardItemOut,
    BoardOpenIn,
    BoardOut,
    BoardSummaryOut,
    BoardTitleIn,
    InkStrokeOut,
    InkStrokesReplaceIn,
)

router = APIRouter(prefix="/api/v1/boards")

MAX_BOARD_DOCS = 10
FIRST_BLOCK = {"x": 400, "y": 200}


def _stroke_out(s: BoardInkStroke) -> InkStrokeOut:
    # Same shape as the ink on a PDF, so the client draws both the same way
    return InkStrokeOut(
        id=s.id,
        document_id=s.board_id,
        page_number=1,
        tool=s.tool,
        color=s.color,
        stroke_width=s.stroke_width,
        opacity=s.opacity,
        points_json=s.points_json,
        text_content=s.text_content,
        created_at=s.created_at,
    )


def _items(db: Session, board_id: str):
    # The join leaves out blocks of deleted PDFs where the database does not cascade (SQLite)
    return db.query(BoardItem).join(PdfDocument).filter(BoardItem.board_id == board_id)


def _board_out(db: Session, board: Board) -> BoardOut:
    strokes = db.query(BoardInkStroke).filter_by(board_id=board.id).order_by(BoardInkStroke.created_at).all()
    return BoardOut(
        id=board.id,
        title=board.title,
        is_auto=board.is_auto,
        items=[BoardItemOut.model_validate(i) for i in _items(db, board.id).order_by(BoardItem.x, BoardItem.id)],
        ink_strokes=[_stroke_out(s) for s in strokes],
    )


def _get_placeable_doc(db: Session, doc_id: str, user_id: str) -> PdfDocument:
    doc = _get_owned_doc(db, doc_id, user_id)
    if doc.storage_ref == "manual":
        raise HTTPException(status_code=400, detail="Bộ thẻ tự tạo không có file PDF.")
    return doc


def _get_owned_item(db: Session, board_id: str, item_id: str, user_id: str) -> BoardItem:
    _get_owned_board(db, board_id, user_id)
    item = db.query(BoardItem).filter_by(id=item_id, board_id=board_id).first()
    if not item:
        raise HTTPException(status_code=404, detail="PDF này không còn trên trang ghi chú.")
    return item


@router.get("", response_model=list[BoardSummaryOut])
def list_boards(
    db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> list[BoardSummaryOut]:
    boards = db.query(Board).filter_by(user_id=current_user.id).order_by(Board.last_opened_at.desc()).all()
    ids = [b.id for b in boards]
    counts = dict(
        db.query(BoardItem.board_id, func.count(BoardItem.id))
        .join(PdfDocument)
        .filter(BoardItem.board_id.in_(ids))
        .group_by(BoardItem.board_id)
        .all()
    )
    with_ink = {i for (i,) in db.query(BoardInkStroke.board_id).filter(BoardInkStroke.board_id.in_(ids)).distinct()}
    return [
        BoardSummaryOut(
            id=b.id,
            title=b.title,
            document_count=counts.get(b.id, 0),
            has_ink=b.id in with_ink,
            is_auto=b.is_auto,
            last_opened_at=b.last_opened_at,
        )
        for b in boards
    ]


@router.post("", response_model=BoardOut)
def create_board(
    payload: BoardTitleIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> BoardOut:
    board = Board(user_id=current_user.id, title=payload.title)
    db.add(board)
    db.commit()
    return _board_out(db, board)


@router.post("/open", response_model=BoardOut)
def open_board_for_document(
    payload: BoardOpenIn, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> BoardOut:
    """The board last opened with this PDF on it, or a new one."""
    doc = _get_placeable_doc(db, payload.document_id, current_user.id)
    # Locked, so opening a PDF twice at once does not make two boards. The board query locks too:
    # on MySQL only a locking read sees what the other request has just committed.
    db.query(PdfDocument.id).filter(PdfDocument.id == doc.id).with_for_update().one()
    board = (
        db.query(Board)
        .join(BoardItem, BoardItem.board_id == Board.id)
        .filter(Board.user_id == current_user.id, BoardItem.document_id == doc.id)
        .order_by(Board.last_opened_at.desc())
        .with_for_update()
        .first()
    )
    if board is None:
        board = Board(user_id=current_user.id, title=doc.title.strip() or "Trang ghi chú", is_auto=True)
        db.add(board)
        db.flush()
        db.add(BoardItem(board_id=board.id, document_id=doc.id, **FIRST_BLOCK))
    board.last_opened_at = utcnow()
    db.commit()
    return _board_out(db, board)


@router.get("/{board_id}", response_model=BoardOut)
def get_board(
    board_id: str, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> BoardOut:
    board = _get_owned_board(db, board_id, current_user.id)
    board.last_opened_at = utcnow()
    db.commit()
    return _board_out(db, board)


@router.patch("/{board_id}", response_model=BoardOut)
def rename_board(
    board_id: str,
    payload: BoardTitleIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> BoardOut:
    board = _get_owned_board(db, board_id, current_user.id)
    board.title = payload.title
    board.is_auto = False
    db.commit()
    return _board_out(db, board)


@router.delete("/{board_id}")
def delete_board(
    board_id: str, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
) -> dict[str, bool]:
    board = _get_owned_board(db, board_id, current_user.id)
    for model in (BoardItem, BoardInkStroke):
        db.query(model).filter_by(board_id=board_id).delete(synchronize_session=False)
    db.delete(board)
    db.commit()
    return {"deleted": True}


@router.post("/{board_id}/items", response_model=BoardItemOut)
def add_board_item(
    board_id: str,
    payload: BoardItemCreateIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> BoardItemOut:
    _get_owned_board(db, board_id, current_user.id)
    doc = _get_placeable_doc(db, payload.document_id, current_user.id)
    if _items(db, board_id).count() >= MAX_BOARD_DOCS:
        raise HTTPException(status_code=409, detail=f"Tối đa {MAX_BOARD_DOCS} PDF mỗi trang.")
    item = BoardItem(board_id=board_id, document_id=doc.id, x=payload.x, y=payload.y)
    db.add(item)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=409, detail="PDF này đã có trên trang.") from exc
    return BoardItemOut.model_validate(item)


@router.patch("/{board_id}/items/{item_id}", response_model=BoardItemOut)
def move_board_item(
    board_id: str,
    item_id: str,
    payload: BoardItemMoveIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> BoardItemOut:
    item = _get_owned_item(db, board_id, item_id, current_user.id)
    item.x, item.y = payload.x, payload.y
    db.commit()
    return BoardItemOut.model_validate(item)


@router.delete("/{board_id}/items/{item_id}")
def remove_board_item(
    board_id: str,
    item_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> dict[str, bool]:
    db.delete(_get_owned_item(db, board_id, item_id, current_user.id))
    db.commit()
    return {"deleted": True}


@router.post("/{board_id}/ink-strokes/replace", response_model=list[InkStrokeOut])
def replace_board_ink(
    board_id: str,
    payload: InkStrokesReplaceIn,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[InkStrokeOut]:
    _get_owned_board(db, board_id, current_user.id)
    rows = [s.model_dump(exclude={"page_number"}) for s in payload.create]
    strokes = _replace_strokes(db, BoardInkStroke, {"board_id": board_id}, payload.delete_ids, rows)
    return [_stroke_out(s) for s in strokes]
