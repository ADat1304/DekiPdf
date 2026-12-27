"""Mark documents whose Drive file belongs to the user, so the app never removes it.

Idempotent: the pre-Alembic boot path runs create_all before upgrading, so the column may exist.

Revision ID: 0003_owns_drive_file
Revises: 0002_notifications
"""
from alembic import op
import sqlalchemy as sa

revision = "0003_owns_drive_file"
down_revision = "0002_notifications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    existing = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("pdf_documents")}
    if "owns_drive_file" not in existing:
        with op.batch_alter_table("pdf_documents") as batch:
            batch.add_column(sa.Column("owns_drive_file", sa.Boolean(), nullable=False, server_default="1"))


def downgrade() -> None:
    with op.batch_alter_table("pdf_documents") as batch:
        batch.drop_column("owns_drive_file")
