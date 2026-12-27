"""Boards: note pages holding several PDFs and free ink.

Idempotent: the pre-Alembic boot path runs create_all before upgrading, so the tables may exist.

Revision ID: 0005_boards
Revises: 0004_r2_storage_type
"""
from alembic import op
import sqlalchemy as sa

revision = "0005_boards"
down_revision = "0004_r2_storage_type"
branch_labels = None
depends_on = None


def _id(name: str, target: str | None = None, **kw) -> sa.Column:
    if target is None:
        return sa.Column(name, sa.String(36), primary_key=True)
    return sa.Column(name, sa.String(36), sa.ForeignKey(target, ondelete="CASCADE"), nullable=False, **kw)


def upgrade() -> None:
    existing = set(sa.inspect(op.get_bind()).get_table_names())
    if "boards" not in existing:
        op.create_table(
            "boards",
            _id("id"),
            _id("user_id", "users.id"),
            sa.Column("title", sa.String(255), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("last_opened_at", sa.DateTime(), nullable=False),
            sa.Index("ix_board_user_opened", "user_id", "last_opened_at"),
        )
    if "board_items" not in existing:
        op.create_table(
            "board_items",
            _id("id"),
            _id("board_id", "boards.id"),
            _id("document_id", "pdf_documents.id", index=True),
            sa.Column("x", sa.Double(), nullable=False),
            sa.Column("y", sa.Double(), nullable=False),
            sa.UniqueConstraint("board_id", "document_id", name="uq_board_item_document"),
        )
    if "board_ink_strokes" not in existing:
        op.create_table(
            "board_ink_strokes",
            _id("id"),
            _id("board_id", "boards.id", index=True),
            sa.Column("tool", sa.String(20), nullable=False),
            sa.Column("color", sa.String(20), nullable=False),
            sa.Column("stroke_width", sa.Float(), nullable=False),
            sa.Column("opacity", sa.Float(), nullable=False),
            sa.Column("points_json", sa.JSON(), nullable=False),
            sa.Column("text_content", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )


def downgrade() -> None:
    for table in ("board_ink_strokes", "board_items", "boards"):
        op.drop_table(table)
