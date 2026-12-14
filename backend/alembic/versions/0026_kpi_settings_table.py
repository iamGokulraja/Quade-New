"""Phase 16: Add kpi_settings table for configurable KPI weights, cutoffs, and grade thresholds.

Revision ID: 0026_kpi_settings_table
Revises: 0025_user_profile_ext
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0026_kpi_settings_table"
down_revision = "0025_user_profile_ext"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set() if context.is_offline_mode() else set(sa.inspect(bind).get_table_names())

    if "kpi_settings" not in existing:
        op.create_table(
            "kpi_settings",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("organization_id", sa.String(length=36), nullable=True, unique=True),
            sa.Column("attendance_weight", sa.Float(), nullable=False, server_default="15.0"),
            sa.Column("on_time_weight", sa.Float(), nullable=False, server_default="10.0"),
            sa.Column("task_delivery_weight", sa.Float(), nullable=False, server_default="30.0"),
            sa.Column("qc_quality_weight", sa.Float(), nullable=False, server_default="25.0"),
            sa.Column("ownership_weight", sa.Float(), nullable=False, server_default="20.0"),
            sa.Column("late_cutoff_time", sa.String(length=5), nullable=False, server_default="08:30"),
            sa.Column("grace_minutes", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("working_days_mode", sa.String(length=16), nullable=False, server_default="mon_fri"),
            sa.Column("worklog_points", sa.Float(), nullable=False, server_default="0.5"),
            sa.Column("rework_penalty_points", sa.Float(), nullable=False, server_default="2.0"),
            sa.Column("grade_a_plus_min", sa.Float(), nullable=False, server_default="95.0"),
            sa.Column("grade_a_min", sa.Float(), nullable=False, server_default="85.0"),
            sa.Column("grade_b_min", sa.Float(), nullable=False, server_default="70.0"),
            sa.Column("grade_c_min", sa.Float(), nullable=False, server_default="50.0"),
            sa.Column("updated_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_kpi_settings_org_id", "kpi_settings", ["organization_id"], unique=True)


def downgrade() -> None:
    op.drop_table("kpi_settings")
