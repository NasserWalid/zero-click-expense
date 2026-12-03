"""Initial full schema (SQLite WAL & PostgreSQL compatible)

Revision ID: 0001_initial
Revises:
Create Date: 2026-12-03 00:00:00
"""

from alembic import op
import sqlalchemy as sa

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "users",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("email", sa.String(), nullable=False),
        sa.Column("full_name", sa.String(), nullable=False),
        sa.Column("password_hash", sa.String(), nullable=True),
        sa.Column("role", sa.String(length=32), nullable=False, server_default="employee"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_users_email", "users", ["email"], unique=True)
    op.create_index("ix_users_role", "users", ["role"])

    op.create_table(
        "vehicles",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("plate_number", sa.String(), nullable=False),
        sa.Column("model", sa.String(), nullable=False),
    )
    op.create_index("ix_vehicles_plate_number", "vehicles", ["plate_number"], unique=True)

    op.create_table(
        "expenses",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("vehicle_id", sa.Integer(), sa.ForeignKey("vehicles.id"), nullable=True),
        sa.Column("merchant", sa.String(), nullable=False),
        sa.Column("invoice_number", sa.String(), nullable=True),
        sa.Column("invoice_date", sa.String(length=10), nullable=True),
        sa.Column("amount", sa.Numeric(12, 2), nullable=False),
        sa.Column("amount_ht", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("tax_rate", sa.Numeric(5, 2), nullable=False, server_default="0"),
        sa.Column("tax_amount", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("amount_ttc", sa.Numeric(12, 2), nullable=False),
        sa.Column("currency", sa.String(length=3), nullable=False, server_default="XOF"),
        sa.Column("category", sa.String(), nullable=False),
        sa.Column("account_code", sa.String(), nullable=False),
        sa.Column("account_label", sa.String(), nullable=False),
        sa.Column("payment_method", sa.String(), nullable=False, server_default="card"),
        sa.Column("accounting_standard", sa.String(length=16), nullable=False, server_default="SYSCOHADA"),
        sa.Column("cost_center", sa.String(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("confidence_score", sa.Float(), nullable=True),
        sa.Column("field_confidences", sa.JSON(), nullable=False),
        sa.Column("tax_mismatch_flag", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("receipt_url", sa.String(), nullable=True),
        sa.Column("receipt_storage_key", sa.String(), nullable=True),
        sa.Column("receipt_mime_type", sa.String(), nullable=True),
        sa.Column("file_name", sa.String(), nullable=True),
        sa.Column("file_sha256", sa.String(length=64), nullable=True),
        sa.Column("status", sa.String(), nullable=False, server_default="pending"),
        sa.Column("extraction_mode", sa.String(), nullable=False, server_default="demo"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("source_channel", sa.String(), nullable=False, server_default="manual_upload"),
        sa.Column("duplicate_of_id", sa.Integer(), sa.ForeignKey("expenses.id", ondelete="SET NULL"), nullable=True),
        sa.Column("duplicate_confidence", sa.Float(), nullable=True),
        sa.Column("duplicate_reason", sa.String(), nullable=True),
        sa.Column("policy_flags", sa.JSON(), nullable=False),
        sa.Column("override_reason", sa.Text(), nullable=True),
        sa.Column("raw_payload", sa.Text(), nullable=True),
    )
    op.create_index("ix_expenses_merchant", "expenses", ["merchant"])
    op.create_index("ix_expenses_status", "expenses", ["status"])
    op.create_index("ix_expenses_file_sha256", "expenses", ["file_sha256"])
    op.create_index("ix_expenses_created_at", "expenses", ["created_at"])

    op.create_table(
        "expense_line_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("expense_id", sa.Integer(), sa.ForeignKey("expenses.id", ondelete="CASCADE"), nullable=False),
        sa.Column("description", sa.String(), nullable=False),
        sa.Column("quantity", sa.Numeric(10, 2), nullable=False, server_default="1"),
        sa.Column("unit_price", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("tax_rate", sa.Numeric(5, 2), nullable=False, server_default="0"),
        sa.Column("line_total", sa.Numeric(12, 2), nullable=False, server_default="0"),
        sa.Column("account_code", sa.String(), nullable=True),
    )
    op.create_index("ix_expense_line_items_expense_id", "expense_line_items", ["expense_id"])

    op.create_table(
        "accounting_rules",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("accounting_standard", sa.String(length=16), nullable=False, server_default="SYSCOHADA"),
        sa.Column("merchant_pattern", sa.String(), nullable=True),
        sa.Column("category", sa.String(), nullable=True),
        sa.Column("account_code", sa.String(), nullable=False),
        sa.Column("account_label", sa.String(), nullable=False),
        sa.Column("default_tax_rate", sa.Numeric(5, 2), nullable=False, server_default="18"),
        sa.Column("cost_center", sa.String(), nullable=True),
        sa.Column("priority", sa.Integer(), nullable=False, server_default="50"),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
    )
    op.create_index("ix_accounting_rules_standard", "accounting_rules", ["accounting_standard"])

    op.create_table(
        "spend_policies",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("category", sa.String(), nullable=True),
        sa.Column("max_amount", sa.Numeric(12, 2), nullable=True),
        sa.Column("currency", sa.String(length=3), nullable=False, server_default="XOF"),
        sa.Column("require_receipt", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("flag_weekend", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("block_on_violation", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )

    op.create_table(
        "ingestion_api_keys",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("key_prefix", sa.String(length=16), nullable=False),
        sa.Column("key_hash", sa.String(length=64), nullable=False),
        sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("last_used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_ingestion_api_keys_key_hash", "ingestion_api_keys", ["key_hash"], unique=True)

    op.create_table(
        "audit_logs",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("actor_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("actor_email", sa.String(), nullable=True),
        sa.Column("actor_role", sa.String(length=32), nullable=True),
        sa.Column("action", sa.String(length=64), nullable=False),
        sa.Column("entity_type", sa.String(length=32), nullable=False),
        sa.Column("entity_id", sa.String(length=64), nullable=True),
        sa.Column("before_state", sa.JSON(), nullable=True),
        sa.Column("after_state", sa.JSON(), nullable=True),
        sa.Column("diff", sa.JSON(), nullable=True),
        sa.Column("metadata_json", sa.JSON(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_audit_logs_action", "audit_logs", ["action"])
    op.create_index("ix_audit_logs_entity", "audit_logs", ["entity_type", "entity_id"])
    op.create_index("ix_audit_logs_created_at", "audit_logs", ["created_at"])

    op.create_table(
        "export_batches",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("format", sa.String(length=32), nullable=False),
        sa.Column("accounting_standard", sa.String(length=16), nullable=True),
        sa.Column("status_filter", sa.String(length=32), nullable=True),
        sa.Column("row_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("total_ttc", sa.Numeric(14, 2), nullable=False, server_default="0"),
        sa.Column("currency_summary", sa.JSON(), nullable=False),
        sa.Column("filename", sa.String(), nullable=False),
        sa.Column("generated_by_email", sa.String(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_export_batches_created_at", "export_batches", ["created_at"])


def downgrade() -> None:
    op.drop_table("export_batches")
    op.drop_table("audit_logs")
    op.drop_table("ingestion_api_keys")
    op.drop_table("spend_policies")
    op.drop_table("accounting_rules")
    op.drop_table("expense_line_items")
    op.drop_table("expenses")
    op.drop_table("vehicles")
    op.drop_table("users")
