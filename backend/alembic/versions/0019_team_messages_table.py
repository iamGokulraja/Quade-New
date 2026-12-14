"""Phase 4: Add team_messages table for Team Connect chat.

Revision ID: 0019_team_messages_table
Revises: 0018_hr_and_social_tables
Create Date: 2026-12-10
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0019_team_messages_table"
down_revision = "0018_hr_and_social_tables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set() if context.is_offline_mode() else set(sa.inspect(bind).get_table_names())

    if "team_messages" not in existing:
        op.create_table(
            "team_messages",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("sender_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("receiver_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("group_id", sa.String(length=80), nullable=True),
            sa.Column("message", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_team_messages_sender_id", "team_messages", ["sender_id"])
        op.create_index("ix_team_messages_receiver_id", "team_messages", ["receiver_id"])
        op.create_index("ix_team_messages_group_id", "team_messages", ["group_id"])
        op.create_index("ix_team_messages_created_at", "team_messages", ["created_at"])


def downgrade() -> None:
    op.drop_table("team_messages")

