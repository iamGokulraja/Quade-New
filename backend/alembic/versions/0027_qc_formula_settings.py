"""Add qc_formula_settings table

Revision ID: 0027_qc_formula_settings
Revises: 0026_kpi_settings_table
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0027_qc_formula_settings"
down_revision = "0026_kpi_settings_table"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = None if context.is_offline_mode() else sa.inspect(bind)
    if inspector is not None and "qc_formula_settings" in inspector.get_table_names():
        return

    op.create_table(
        "qc_formula_settings",
        sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
        sa.Column("organization_id", sa.String(length=36), nullable=True),
        sa.Column("name", sa.String(length=160), nullable=False, server_default="QUADE QC Formula v1"),
        sa.Column(
            "basic_categories_json",
            sa.Text(),
            nullable=False,
            server_default='["rfi_conflict_errors","drawing_mismatch_errors"]',
        ),
        sa.Column("basic_weight", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("critical_weight", sa.Float(), nullable=False, server_default="3.0"),
        sa.Column("density_method", sa.String(length=32), nullable=False, server_default="standard"),
        sa.Column("density_scale_max", sa.Float(), nullable=False, server_default="4.0"),
        sa.Column("decimal_precision", sa.Integer(), nullable=False, server_default="2"),
        sa.Column("a_plus_max", sa.Float(), nullable=False, server_default="0.5"),
        sa.Column("a_max", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("b_max", sa.Float(), nullable=False, server_default="2.0"),
        sa.Column("c_max", sa.Float(), nullable=False, server_default="4.0"),
        sa.Column(
            "grade_score_map_json",
            sa.Text(),
            nullable=False,
            server_default='{"A+":100,"A":90,"B":75,"C":55,"D":35}',
        ),
        sa.Column("project_agg_method", sa.String(length=32), nullable=False, server_default="equal_average"),
        sa.Column("revision_month_rule", sa.String(length=32), nullable=False, server_default="latest_approved"),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("updated_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_qc_formula_settings_org", "qc_formula_settings", ["organization_id"], unique=True)


def downgrade() -> None:
    bind = op.get_bind()
    if context.is_offline_mode():
        op.drop_table("qc_formula_settings")
        return
    inspector = sa.inspect(bind)
    if "qc_formula_settings" not in inspector.get_table_names():
        return
    op.drop_index("ix_qc_formula_settings_org", table_name="qc_formula_settings")
    op.drop_table("qc_formula_settings")
