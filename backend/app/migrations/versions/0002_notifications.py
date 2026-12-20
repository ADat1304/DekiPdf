"""Push notification settings on users + notification_logs.

Idempotent: the pre-Alembic boot path runs create_all before upgrading, so the table/columns may exist.

Revision ID: 0002_notifications
Revises: 0001_baseline
"""
from alembic import op
import sqlalchemy as sa

revision = "0002_notifications"
down_revision = "0001_baseline"
branch_labels = None
depends_on = None

USER_COLUMNS = [
    sa.Column("notify_enabled", sa.Boolean(), nullable=False, server_default=sa.false()),
    sa.Column("notify_morning_time", sa.String(5), nullable=False, server_default="08:00"),
    sa.Column("notify_evening_time", sa.String(5), nullable=False, server_default="21:00"),
    sa.Column("timezone", sa.String(64), nullable=False, server_default="Asia/Ho_Chi_Minh"),
]


def upgrade() -> None:
    inspector = sa.inspect(op.get_bind())
    existing = {c["name"] for c in inspector.get_columns("users")}
    missing = [col for col in USER_COLUMNS if col.name not in existing]
    if missing:
        with op.batch_alter_table("users") as batch:
            for col in missing:
                batch.add_column(col)

    if "notification_logs" not in inspector.get_table_names():
        op.create_table(
            "notification_logs",
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("kind", sa.Enum("morning", "evening", name="notification_kind_enum"), nullable=False),
            sa.Column("local_date", sa.Date(), nullable=False),
            sa.Column(
                "status",
                sa.Enum("sent", "skipped", "failed", name="notification_status_enum"),
                nullable=False,
            ),
            sa.Column("detail", sa.String(255), nullable=True),
            sa.Column("sent_at", sa.DateTime(), nullable=False),
            sa.UniqueConstraint("user_id", "kind", "local_date", name="uq_notification_user_kind_date"),
        )


def downgrade() -> None:
    op.drop_table("notification_logs")
    with op.batch_alter_table("users") as batch:
        for col in USER_COLUMNS:
            batch.drop_column(col.name)
