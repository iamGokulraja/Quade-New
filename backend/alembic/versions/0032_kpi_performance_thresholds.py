"""Add configurable performance classification thresholds to KPI settings."""

from alembic import op
import sqlalchemy as sa


revision = "0032_kpi_performance_thresholds"
down_revision = "0031_attendance_location_names"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("kpi_settings", sa.Column("performance_excellent_min", sa.Float(), nullable=False, server_default="90.0"))
    op.add_column("kpi_settings", sa.Column("performance_good_min", sa.Float(), nullable=False, server_default="75.0"))
    op.add_column("kpi_settings", sa.Column("performance_average_min", sa.Float(), nullable=False, server_default="60.0"))
    op.add_column("kpi_settings", sa.Column("performance_at_risk_min", sa.Float(), nullable=False, server_default="40.0"))


def downgrade() -> None:
    op.drop_column("kpi_settings", "performance_at_risk_min")
    op.drop_column("kpi_settings", "performance_average_min")
    op.drop_column("kpi_settings", "performance_good_min")
    op.drop_column("kpi_settings", "performance_excellent_min")
