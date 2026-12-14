"""Phase 7.1: Add org_teams table for Visual Org-Chart Teams/Squads.

Revision ID: 0022_org_teams_table
Revises: 0021_reporting_hierarchy
Create Date: 2026-12-11
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0022_org_teams_table"
down_revision = "0021_reporting_hierarchy"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set() if context.is_offline_mode() else set(sa.inspect(bind).get_table_names())

    if "org_teams" not in existing:
        op.create_table(
            "org_teams",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("name", sa.String(length=120), nullable=False),
            sa.Column("team_lead_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("organization_id", sa.String(length=36), nullable=True),
            sa.Column("is_active", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("created_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_org_teams_team_lead_id", "org_teams", ["team_lead_id"])
        op.create_index("ix_org_teams_org_id", "org_teams", ["organization_id"])


def downgrade() -> None:
    op.drop_table("org_teams")
