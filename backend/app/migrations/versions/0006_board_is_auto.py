"""boards.is_auto: made by opening a PDF, not by the user.

Idempotent: the pre-Alembic boot path runs create_all before upgrading, so the column may exist.

Revision ID: 0006_board_is_auto
Revises: 0005_boards
"""
from alembic import op
import sqlalchemy as sa

revision = "0006_board_is_auto"
down_revision = "0005_boards"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("boards")}
    if "is_auto" not in columns:
        op.add_column("boards", sa.Column("is_auto", sa.Boolean(), nullable=False, server_default=sa.false()))


def downgrade() -> None:
    op.drop_column("boards", "is_auto")
