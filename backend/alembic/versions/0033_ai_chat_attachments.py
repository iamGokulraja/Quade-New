"""Create ai_chat_attachments table for QUADE AI Chatbot file analysis."""

from alembic import op
import sqlalchemy as sa


revision = "0033_ai_chat_attachments"
down_revision = "0032_kpi_performance_thresholds"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "ai_chat_attachments",
        sa.Column("id", sa.String(length=36), primary_key=True),
        sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True),
        sa.Column("file_name", sa.String(length=255), nullable=False),
        sa.Column("file_type", sa.String(length=50), nullable=False),
        sa.Column("s3_key", sa.String(length=512), nullable=False),
        sa.Column("extracted_text", sa.Text(), nullable=False, server_default=""),
        sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("ai_chat_attachments")
