"""Baseline: the schema as of Dec 2026 (models.py + legacy ALTERs in database.py).

Empty on purpose. New databases get this schema from create_all; existing ones from
_legacy_upgrade. Put every later schema change in a new revision after this one.

Revision ID: 0001_baseline
Revises:
"""

revision = "0001_baseline"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    pass


def downgrade() -> None:
    pass
