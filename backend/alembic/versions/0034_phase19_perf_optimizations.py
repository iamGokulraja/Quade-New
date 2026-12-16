"""Phase 19 performance optimizations: project_analytics_cache table and time_logs indexes."""

from alembic import op
import sqlalchemy as sa


revision = "0034_phase19_perf_optimizations"
down_revision = "0033_ai_chat_attachments"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    dialect_name = bind.dialect.name if bind is not None else "sqlite"

    op.create_table(
        "project_analytics_cache",
        sa.Column(
            "project_id",
            sa.String(length=36),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("payload_json", sa.Text(), nullable=False),
        sa.Column("computed_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        sa.Column("expires_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_project_analytics_cache_expires_at",
        "project_analytics_cache",
        ["expires_at"],
    )

    op.create_index(
        "ix_time_logs_user_id_end_time",
        "time_logs",
        ["user_id", "end_time"],
    )

    if dialect_name == "postgresql":
        op.create_index(
            "uq_time_logs_active_user",
            "time_logs",
            ["user_id"],
            unique=True,
            postgresql_where=sa.text("is_running = true AND end_time IS NULL"),
        )
    else:
        op.create_index(
            "uq_time_logs_active_user",
            "time_logs",
            ["user_id"],
            unique=True,
            sqlite_where=sa.text("is_running = 1 AND end_time IS NULL"),
        )


def downgrade() -> None:
    op.drop_index("uq_time_logs_active_user", table_name="time_logs")
    op.drop_index("ix_time_logs_user_id_end_time", table_name="time_logs")
    op.drop_index("ix_project_analytics_cache_expires_at", table_name="project_analytics_cache")
    op.drop_table("project_analytics_cache")
