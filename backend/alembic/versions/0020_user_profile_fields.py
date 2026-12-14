"""Phase 6: Add bio and avatar_url profile columns to users table.

Revision ID: 0020_user_profile_fields
Revises: 0019_team_messages_table
Create Date: 2026-12-10
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0020_user_profile_fields"
down_revision = "0019_team_messages_table"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    cols = set() if context.is_offline_mode() else {c["name"] for c in sa.inspect(bind).get_columns("users")}

    if "bio" not in cols:
        op.add_column("users", sa.Column("bio", sa.Text(), nullable=True))
    if "avatar_url" not in cols:
        op.add_column("users", sa.Column("avatar_url", sa.String(length=512), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "avatar_url")
    op.drop_column("users", "bio")
