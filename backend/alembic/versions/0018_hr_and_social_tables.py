"""Add HR & Social Collaboration tables and ensure HR enum value on users.

Revision ID: 0018_hr_and_social_tables
Revises: 0017_phase1_multitenancy_audit
Create Date: 2026-12-10 16:55:00
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0018_hr_and_social_tables"
down_revision = "0017_phase1_multitenancy_audit"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    offline = context.is_offline_mode()
    inspector = None if offline else sa.inspect(bind)
    tables = set() if offline else set(inspector.get_table_names())

    # 1. Ensure 'HR' exists in PostgreSQL userrole enum (idempotent)
    if bind.dialect.name == "postgresql":
        op.execute("ALTER TYPE userrole ADD VALUE IF NOT EXISTS 'HR'")

    # 2. attendance_logs
    if "attendance_logs" not in tables:
        op.create_table(
            "attendance_logs",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("date", sa.Date(), nullable=False),
            sa.Column("check_in_time", sa.DateTime(), nullable=True),
            sa.Column("check_in_lat", sa.Float(), nullable=True),
            sa.Column("check_in_lng", sa.Float(), nullable=True),
            sa.Column("check_out_time", sa.DateTime(), nullable=True),
            sa.Column("check_out_lat", sa.Float(), nullable=True),
            sa.Column("check_out_lng", sa.Float(), nullable=True),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="present"),
            sa.Column("total_hours", sa.Float(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_attendance_logs_user_id", "attendance_logs", ["user_id"])
        op.create_index("ix_attendance_logs_date", "attendance_logs", ["date"])

    # 3. leave_requests
    if "leave_requests" not in tables:
        op.create_table(
            "leave_requests",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("leave_type", sa.String(length=64), nullable=False, server_default="Casual"),
            sa.Column("start_date", sa.Date(), nullable=False),
            sa.Column("end_date", sa.Date(), nullable=False),
            sa.Column("reason", sa.Text(), nullable=False),
            sa.Column("status", sa.String(length=32), nullable=False, server_default="pending"),
            sa.Column("approved_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_leave_requests_user_id", "leave_requests", ["user_id"])
        op.create_index("ix_leave_requests_status", "leave_requests", ["status"])

    # 4. daily_worklogs
    if "daily_worklogs" not in tables:
        op.create_table(
            "daily_worklogs",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("date", sa.Date(), nullable=False),
            sa.Column("morning_plan", sa.Text(), nullable=True),
            sa.Column("eod_pulse", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_daily_worklogs_user_id", "daily_worklogs", ["user_id"])
        op.create_index("ix_daily_worklogs_date", "daily_worklogs", ["date"])

    # 5. spotlight_posts
    if "spotlight_posts" not in tables:
        op.create_table(
            "spotlight_posts",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("author_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("category", sa.String(length=80), nullable=False, server_default="General Updates"),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("image_url", sa.String(length=512), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_spotlight_posts_author_id", "spotlight_posts", ["author_id"])
        op.create_index("ix_spotlight_posts_category", "spotlight_posts", ["category"])

    # 6. moments
    if "moments" not in tables:
        op.create_table(
            "moments",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("category", sa.String(length=80), nullable=False, server_default="Team Moments"),
            sa.Column("caption", sa.Text(), nullable=False),
            sa.Column("image_url", sa.String(length=512), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_moments_user_id", "moments", ["user_id"])
        op.create_index("ix_moments_category", "moments", ["category"])

    # 7. kpi_scores
    if "kpi_scores" not in tables:
        op.create_table(
            "kpi_scores",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("month", sa.Integer(), nullable=False),
            sa.Column("year", sa.Integer(), nullable=False),
            sa.Column("attendance_score", sa.Float(), nullable=False, server_default="0"),
            sa.Column("on_time_score", sa.Float(), nullable=False, server_default="0"),
            sa.Column("task_score", sa.Float(), nullable=False, server_default="0"),
            sa.Column("qc_score", sa.Float(), nullable=False, server_default="0"),
            sa.Column("ownership_score", sa.Float(), nullable=False, server_default="0"),
            sa.Column("overall_score", sa.Float(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_kpi_scores_user_id", "kpi_scores", ["user_id"])
        op.create_index("ix_kpi_scores_month_year", "kpi_scores", ["month", "year"])


def downgrade() -> None:
    for tbl in (
        "kpi_scores",
        "moments",
        "spotlight_posts",
        "daily_worklogs",
        "leave_requests",
        "attendance_logs",
    ):
        op.drop_table(tbl)
