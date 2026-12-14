"""Phase 9: Advanced Spotlight — image_urls/updated_at, spotlight_likes, spotlight_comments.

Revision ID: 0023_advanced_spotlight
Revises: 0022_org_teams_table
Create Date: 2026-12-11
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0023_advanced_spotlight"
down_revision = "0022_org_teams_table"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    offline = context.is_offline_mode()
    inspector = None if offline else sa.inspect(bind)
    tables = {"spotlight_posts"} if offline else set(inspector.get_table_names())

    if "spotlight_posts" in tables:
        cols = set() if offline else {c["name"] for c in inspector.get_columns("spotlight_posts")}
        if "image_urls" not in cols:
            op.add_column("spotlight_posts", sa.Column("image_urls", sa.Text(), nullable=True))
        if "updated_at" not in cols:
            op.add_column("spotlight_posts", sa.Column("updated_at", sa.DateTime(), nullable=True))

    if "spotlight_likes" not in tables:
        op.create_table(
            "spotlight_likes",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("post_id", sa.String(length=36), sa.ForeignKey("spotlight_posts.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.UniqueConstraint("post_id", "user_id", name="uq_spotlight_like_post_user"),
        )
        op.create_index("ix_spotlight_likes_post_id", "spotlight_likes", ["post_id"])
        op.create_index("ix_spotlight_likes_user_id", "spotlight_likes", ["user_id"])

    if "spotlight_comments" not in tables:
        op.create_table(
            "spotlight_comments",
            sa.Column("id", sa.String(length=36), primary_key=True),
            sa.Column("post_id", sa.String(length=36), sa.ForeignKey("spotlight_posts.id", ondelete="CASCADE"), nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("parent_id", sa.String(length=36), sa.ForeignKey("spotlight_comments.id", ondelete="CASCADE"), nullable=True),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("updated_at", sa.DateTime(), nullable=False),
        )
        op.create_index("ix_spotlight_comments_post_id", "spotlight_comments", ["post_id"])
        op.create_index("ix_spotlight_comments_user_id", "spotlight_comments", ["user_id"])
        op.create_index("ix_spotlight_comments_parent_id", "spotlight_comments", ["parent_id"])


def downgrade() -> None:
    op.drop_table("spotlight_comments")
    op.drop_table("spotlight_likes")
