"""Phase 12: Add public_holidays table for Unified Calendar.

Revision ID: 0024_public_holidays_table
Revises: 0023_advanced_spotlight
Create Date: 2026-12-11
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0024_public_holidays_table"
down_revision = "0023_advanced_spotlight"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set() if context.is_offline_mode() else set(sa.inspect(bind).get_table_names())

    if "public_holidays" not in existing:
        op.create_table(
            "public_holidays",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("name", sa.String(length=160), nullable=False),
            sa.Column("date", sa.Date(), nullable=False),
            sa.Column("description", sa.Text(), nullable=True),
            sa.Column("organization_id", sa.String(length=36), nullable=True),
            sa.Column("created_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_public_holidays_date", "public_holidays", ["date"])
        op.create_index("ix_public_holidays_org_id", "public_holidays", ["organization_id"])


def downgrade() -> None:
    op.drop_table("public_holidays")
