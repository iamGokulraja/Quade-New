"""Add worklog_plans and pm_worklog_entries tables

Revision ID: 0029_worklog_sheets_and_pm
Revises: 0028_quade_assist_tables
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0029_worklog_sheets_and_pm"
down_revision = "0028_quade_assist_tables"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set() if context.is_offline_mode() else set(sa.inspect(bind).get_table_names())

    if "worklog_plans" not in existing:
        op.create_table(
            "worklog_plans",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("plan_date", sa.Date(), nullable=False),
            sa.Column("status", sa.String(length=20), nullable=False, server_default="draft"),
            sa.Column("rows_json", sa.Text(), nullable=False, server_default="[]"),
            sa.Column("energy", sa.String(length=24), nullable=True),
            sa.Column("submitted_at", sa.DateTime(), nullable=True),
            sa.Column("pulse_sent_at", sa.DateTime(), nullable=True),
            sa.Column("ack_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("ack_at", sa.DateTime(), nullable=True),
            sa.Column("ack_comment", sa.String(length=240), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.UniqueConstraint("user_id", "plan_date", name="uq_worklog_plan_user_date"),
        )
        op.create_index("ix_worklog_plans_user_date", "worklog_plans", ["user_id", "plan_date"])

    if "pm_worklog_entries" not in existing:
        op.create_table(
            "pm_worklog_entries",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("work_date", sa.Date(), nullable=False),
            sa.Column("project_id", sa.String(length=36), sa.ForeignKey("projects.id", ondelete="SET NULL"), nullable=True),
            sa.Column("project_name", sa.String(length=200), nullable=True),
            sa.Column("activity", sa.String(length=200), nullable=False),
            sa.Column("description", sa.Text(), nullable=False),
            sa.Column("estimated_hours", sa.Float(), nullable=False, server_default="1.0"),
            sa.Column("actual_hours", sa.Float(), nullable=False, server_default="0.0"),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="planned"),
            sa.Column("blockers", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_pm_worklog_user_date", "pm_worklog_entries", ["user_id", "work_date"])


def downgrade() -> None:
    bind = op.get_bind()
    if context.is_offline_mode():
        op.drop_table("pm_worklog_entries")
        op.drop_table("worklog_plans")
        return
    inspector = sa.inspect(bind)
    existing = set(inspector.get_table_names())
    if "pm_worklog_entries" in existing:
        op.drop_table("pm_worklog_entries")
    if "worklog_plans" in existing:
        op.drop_table("worklog_plans")
