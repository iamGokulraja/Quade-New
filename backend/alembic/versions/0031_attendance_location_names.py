"""Add check_in_location and check_out_location to attendance_logs

Revision ID: 0031_attendance_location_names
Revises: 0030_user_must_change_password
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0031_attendance_location_names"
down_revision = "0030_user_must_change_password"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = set() if context.is_offline_mode() else {c["name"] for c in sa.inspect(bind).get_columns("attendance_logs")}
    if "check_in_location" not in cols:
        op.add_column("attendance_logs", sa.Column("check_in_location", sa.String(length=255), nullable=True))
    if "check_out_location" not in cols:
        op.add_column("attendance_logs", sa.Column("check_out_location", sa.String(length=255), nullable=True))


def downgrade() -> None:
    bind = op.get_bind()
    if context.is_offline_mode():
        op.drop_column("attendance_logs", "check_out_location")
        op.drop_column("attendance_logs", "check_in_location")
        return
    inspector = sa.inspect(bind)
    cols = {c["name"] for c in inspector.get_columns("attendance_logs")}
    if "check_out_location" in cols:
        op.drop_column("attendance_logs", "check_out_location")
    if "check_in_location" in cols:
        op.drop_column("attendance_logs", "check_in_location")
