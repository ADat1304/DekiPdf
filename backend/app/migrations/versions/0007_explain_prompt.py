"""users.explain_prompt: how each user wants the AI to explain a question. Null = the default prompt.

Idempotent: the pre-Alembic boot path runs create_all before upgrading, so the column may exist.

Revision ID: 0007_explain_prompt
Revises: 0006_board_is_auto
"""
from alembic import op
import sqlalchemy as sa

revision = "0007_explain_prompt"
down_revision = "0006_board_is_auto"
branch_labels = None
depends_on = None


def upgrade() -> None:
    columns = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("users")}
    if "explain_prompt" not in columns:
        op.add_column("users", sa.Column("explain_prompt", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "explain_prompt")
