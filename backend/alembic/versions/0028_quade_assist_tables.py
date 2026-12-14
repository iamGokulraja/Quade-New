"""Add assistant_conversations, assistant_messages, assistant_documents tables

Revision ID: 0028_quade_assist_tables
Revises: 0027_qc_formula_settings
Create Date: 2026-12-12
"""

from alembic import op, context
import sqlalchemy as sa


revision = "0028_quade_assist_tables"
down_revision = "0027_qc_formula_settings"
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    existing = set() if context.is_offline_mode() else set(sa.inspect(bind).get_table_names())

    if "assistant_conversations" not in existing:
        op.create_table(
            "assistant_conversations",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("title", sa.String(length=160), nullable=False, server_default="New chat"),
            sa.Column("language", sa.String(length=8), nullable=False, server_default="en"),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
            sa.Column("updated_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_assistant_conv_user", "assistant_conversations", ["user_id"])

    if "assistant_messages" not in existing:
        op.create_table(
            "assistant_messages",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column(
                "conversation_id",
                sa.String(length=36),
                sa.ForeignKey("assistant_conversations.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("role", sa.String(length=16), nullable=False),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_assistant_msg_conv", "assistant_messages", ["conversation_id"])
        op.create_index("ix_assistant_msg_user", "assistant_messages", ["user_id"])

    if "assistant_documents" not in existing:
        op.create_table(
            "assistant_documents",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column("created_by", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("filename", sa.String(length=255), nullable=False),
            sa.Column("file_type", sa.String(length=16), nullable=False),
            sa.Column("extracted_text", sa.Text(), nullable=False),
            sa.Column("created_at", sa.DateTime(), nullable=False, server_default=sa.func.now()),
        )
        op.create_index("ix_assistant_doc_user", "assistant_documents", ["created_by"])


def downgrade() -> None:
    bind = op.get_bind()
    if context.is_offline_mode():
        op.drop_table("assistant_documents")
        op.drop_table("assistant_messages")
        op.drop_table("assistant_conversations")
        return
    inspector = sa.inspect(bind)
    existing = set(inspector.get_table_names())
    if "assistant_documents" in existing:
        op.drop_table("assistant_documents")
    if "assistant_messages" in existing:
        op.drop_table("assistant_messages")
    if "assistant_conversations" in existing:
        op.drop_table("assistant_conversations")
