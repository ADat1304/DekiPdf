"""Allow 'r2' as a storage type for PDF files.

Revision ID: 0004_r2_storage_type
Revises: 0003_owns_drive_file
"""
from alembic import op
import sqlalchemy as sa

revision = "0004_r2_storage_type"
down_revision = "0003_owns_drive_file"
branch_labels = None
depends_on = None


def _set_values(old: tuple[str, ...], new: tuple[str, ...]) -> None:
    # SQLite keeps the column as plain text, so only MySQL has a list of values to change
    if op.get_bind().dialect.name != "sqlite":
        op.alter_column(
            "pdf_documents",
            "storage_type",
            existing_type=sa.Enum(*old, name="storage_type_enum"),
            type_=sa.Enum(*new, name="storage_type_enum"),
            existing_nullable=False,
        )


def upgrade() -> None:
    _set_values(("local", "gdrive"), ("local", "gdrive", "r2"))


def downgrade() -> None:
    _set_values(("local", "gdrive", "r2"), ("local", "gdrive"))
