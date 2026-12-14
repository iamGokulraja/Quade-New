"""Add extended profile fields (date_of_birth, city, employee_code, department, designation) to users.

Revision ID: 0025_user_profile_ext
Revises: 0024_public_holidays_table
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0025_user_profile_ext"
down_revision = "0024_public_holidays_table"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = set() if context.is_offline_mode() else {c["name"] for c in sa.inspect(bind).get_columns("users")}

    additions = [
        ("date_of_birth", sa.String(length=32)),
        ("city", sa.String(length=120)),
        ("employee_code", sa.String(length=64)),
        ("department", sa.String(length=120)),
        ("designation", sa.String(length=120)),
    ]
    for col_name, col_type in additions:
        if col_name not in cols:
            op.add_column("users", sa.Column(col_name, col_type, nullable=True))


def downgrade() -> None:
    for col_name in ("designation", "department", "employee_code", "city", "date_of_birth"):
        op.drop_column("users", col_name)
