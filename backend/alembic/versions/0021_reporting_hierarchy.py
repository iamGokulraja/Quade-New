"""Phase 7: Add manager_id and team_id to users table for Reporting Hierarchy.

Revision ID: 0021_reporting_hierarchy
Revises: 0020_user_profile_fields
Create Date: 2026-12-11
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0021_reporting_hierarchy"
down_revision = "0020_user_profile_fields"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    offline = context.is_offline_mode()
    cols = set() if offline else {c["name"] for c in sa.inspect(bind).get_columns("users")}

    if "manager_id" not in cols:
        if bind.dialect.name == "sqlite":
            op.add_column("users", sa.Column("manager_id", sa.String(length=36), nullable=True))
        else:
            op.add_column(
                "users",
                sa.Column(
                    "manager_id",
                    sa.String(length=36),
                    sa.ForeignKey("users.id", ondelete="SET NULL"),
                    nullable=True,
                ),
            )
        op.create_index("ix_users_manager_id", "users", ["manager_id"])

    if "team_id" not in cols:
        op.add_column("users", sa.Column("team_id", sa.String(length=36), nullable=True))
        op.create_index("ix_users_team_id", "users", ["team_id"])


def downgrade() -> None:
    op.drop_index("ix_users_team_id", table_name="users")
    op.drop_column("users", "team_id")
    op.drop_index("ix_users_manager_id", table_name="users")
    op.drop_column("users", "manager_id")
