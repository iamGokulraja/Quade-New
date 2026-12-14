"""Add must_change_password column to users table

Revision ID: 0030_user_must_change_password
Revises: 0029_worklog_sheets_and_pm
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0030_user_must_change_password"
down_revision = "0029_worklog_sheets_and_pm"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = set() if context.is_offline_mode() else {c["name"] for c in sa.inspect(bind).get_columns("users")}
    if "must_change_password" not in cols:
        op.add_column(
            "users",
            sa.Column(
                "must_change_password",
                sa.Boolean(),
                nullable=False,
                server_default=sa.text("false"),
            ),
        )


def downgrade() -> None:
    bind = op.get_bind()
    if context.is_offline_mode():
        op.drop_column("users", "must_change_password")
        return
    inspector = sa.inspect(bind)
    cols = {c["name"] for c in inspector.get_columns("users")}
    if "must_change_password" in cols:
        op.drop_column("users", "must_change_password")
