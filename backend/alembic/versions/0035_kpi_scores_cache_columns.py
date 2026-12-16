"""Add is_locked, cached_payload_json, and updated_at columns to kpi_scores for 24h DB caching."""

from alembic import op
import sqlalchemy as sa


revision = "0035_kpi_scores_cache_columns"
down_revision = "0034_phase19_perf_optimizations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "kpi_scores",
        sa.Column("is_locked", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.add_column(
        "kpi_scores",
        sa.Column("cached_payload_json", sa.Text(), nullable=True),
    )
    op.add_column(
        "kpi_scores",
        sa.Column("updated_at", sa.DateTime(), nullable=True, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_column("kpi_scores", "updated_at")
    op.drop_column("kpi_scores", "cached_payload_json")
    op.drop_column("kpi_scores", "is_locked")
