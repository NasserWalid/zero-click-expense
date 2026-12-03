from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    Numeric,
    String,
    Text,
)
from sqlalchemy.orm import mapped_column, relationship

from core.database import Base
from services.accounting import resolve_imputation


def resolve_account_code(category: str, standard: str = "SYSCOHADA") -> str:
    return resolve_imputation(merchant="", category=category, standard=standard).account_code


class User(Base):
    __tablename__ = "users"

    id = mapped_column(Integer, primary_key=True, index=True)
    email = mapped_column(String, unique=True, nullable=False, index=True)
    full_name = mapped_column(String, nullable=False)
    password_hash = mapped_column(String, nullable=True)
    role = mapped_column(String(32), nullable=False, default="employee", index=True)
    is_active = mapped_column(Boolean, nullable=False, default=True)
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )

    expenses = relationship("Expense", back_populates="user")


class Vehicle(Base):
    __tablename__ = "vehicles"

    id = mapped_column(Integer, primary_key=True, index=True)
    plate_number = mapped_column(String, unique=True, nullable=False, index=True)
    model = mapped_column(String, nullable=False)

    expenses = relationship("Expense", back_populates="vehicle")


class Expense(Base):
    __tablename__ = "expenses"

    id = mapped_column(Integer, primary_key=True, index=True)
    user_id = mapped_column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    vehicle_id = mapped_column(Integer, ForeignKey("vehicles.id"), nullable=True, index=True)

    merchant = mapped_column(String, nullable=False, default="Unknown Merchant", index=True)
    invoice_number = mapped_column(String, nullable=True, index=True)
    invoice_date = mapped_column(String(10), nullable=True, index=True)

    amount = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False)
    amount_ht = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False, default=0.0)
    tax_rate = mapped_column(Numeric(5, 2, asdecimal=False), nullable=False, default=0.0)
    tax_amount = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False, default=0.0)
    amount_ttc = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False)
    currency = mapped_column(String(3), nullable=False, default="XOF")

    category = mapped_column(String, nullable=False, index=True)
    account_code = mapped_column(String, nullable=False, default="658000")
    account_label = mapped_column(String, nullable=False, default="Miscellaneous Operating Expenses")
    payment_method = mapped_column(String, nullable=False, default="card")
    accounting_standard = mapped_column(String(16), nullable=False, default="SYSCOHADA", index=True)
    cost_center = mapped_column(String, nullable=True)
    notes = mapped_column(Text, nullable=True)

    confidence_score = mapped_column(Float, nullable=True)
    field_confidences = mapped_column(JSON, nullable=False, default=dict)
    tax_mismatch_flag = mapped_column(Boolean, nullable=False, default=False)

    receipt_url = mapped_column(String, nullable=True)
    receipt_storage_key = mapped_column(String, nullable=True)
    receipt_mime_type = mapped_column(String, nullable=True)
    file_name = mapped_column(String, nullable=True)
    file_sha256 = mapped_column(String(64), nullable=True, index=True)

    status = mapped_column(String, nullable=False, default="pending", index=True)
    extraction_mode = mapped_column(String, nullable=False, default="demo")
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )

    # Sprint 2: ingestion channel, duplicate detection and spend policy outcome
    source_channel = mapped_column(String, nullable=False, default="manual_upload", index=True)
    duplicate_of_id = mapped_column(
        Integer,
        ForeignKey("expenses.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    duplicate_confidence = mapped_column(Float, nullable=True)
    duplicate_reason = mapped_column(String, nullable=True)
    policy_flags = mapped_column(JSON, nullable=False, default=list)
    override_reason = mapped_column(Text, nullable=True)
    raw_payload = mapped_column(Text, nullable=True)

    user = relationship("User", back_populates="expenses")
    vehicle = relationship("Vehicle", back_populates="expenses")
    line_items = relationship(
        "ExpenseLineItem",
        back_populates="expense",
        cascade="all, delete-orphan",
        order_by="ExpenseLineItem.id",
    )


class ExpenseLineItem(Base):
    __tablename__ = "expense_line_items"

    id = mapped_column(Integer, primary_key=True, index=True)
    expense_id = mapped_column(
        Integer,
        ForeignKey("expenses.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    description = mapped_column(String, nullable=False)
    quantity = mapped_column(Numeric(10, 2, asdecimal=False), nullable=False, default=1.0)
    unit_price = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False, default=0.0)
    tax_rate = mapped_column(Numeric(5, 2, asdecimal=False), nullable=False, default=0.0)
    line_total = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False, default=0.0)
    account_code = mapped_column(String, nullable=True)

    expense = relationship("Expense", back_populates="line_items")


class SpendPolicy(Base):
    __tablename__ = "spend_policies"

    id = mapped_column(Integer, primary_key=True, index=True)
    name = mapped_column(String, nullable=False)
    category = mapped_column(String, nullable=True)
    max_amount = mapped_column(Numeric(12, 2, asdecimal=False), nullable=True)
    currency = mapped_column(String(3), nullable=False, default="XOF")
    require_receipt = mapped_column(Boolean, nullable=False, default=False)
    flag_weekend = mapped_column(Boolean, nullable=False, default=False)
    block_on_violation = mapped_column(Boolean, nullable=False, default=False)
    is_active = mapped_column(Boolean, nullable=False, default=True, index=True)
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


class IngestionApiKey(Base):
    __tablename__ = "ingestion_api_keys"

    id = mapped_column(Integer, primary_key=True, index=True)
    name = mapped_column(String, nullable=False)
    key_prefix = mapped_column(String(16), nullable=False)
    key_hash = mapped_column(String(64), nullable=False, unique=True, index=True)
    is_active = mapped_column(Boolean, nullable=False, default=True, index=True)
    last_used_at = mapped_column(DateTime(timezone=True), nullable=True)
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
    )


class AuditLog(Base):
    """Append-only immutable audit trail for every mutation, export, and sign-in."""

    __tablename__ = "audit_logs"

    id = mapped_column(Integer, primary_key=True, index=True)
    actor_id = mapped_column(
        Integer,
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    actor_email = mapped_column(String, nullable=True, index=True)
    actor_role = mapped_column(String(32), nullable=True)
    action = mapped_column(String(64), nullable=False, index=True)
    entity_type = mapped_column(String(32), nullable=False, index=True)
    entity_id = mapped_column(String(64), nullable=True, index=True)
    before_state = mapped_column(JSON, nullable=True)
    after_state = mapped_column(JSON, nullable=True)
    diff = mapped_column(JSON, nullable=True)
    metadata_json = mapped_column(JSON, nullable=True)
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )


class ExportBatch(Base):
    __tablename__ = "export_batches"

    id = mapped_column(Integer, primary_key=True, index=True)
    format = mapped_column(String(32), nullable=False, index=True)
    accounting_standard = mapped_column(String(16), nullable=True)
    status_filter = mapped_column(String(32), nullable=True)
    row_count = mapped_column(Integer, nullable=False, default=0)
    total_ttc = mapped_column(Numeric(14, 2, asdecimal=False), nullable=False, default=0.0)
    currency_summary = mapped_column(JSON, nullable=False, default=dict)
    filename = mapped_column(String, nullable=False)
    generated_by_email = mapped_column(String, nullable=True)
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )


class AccountingRule(Base):
    __tablename__ = "accounting_rules"

    id = mapped_column(Integer, primary_key=True, index=True)
    name = mapped_column(String, nullable=False)
    accounting_standard = mapped_column(String(16), nullable=False, default="SYSCOHADA", index=True)
    merchant_pattern = mapped_column(String, nullable=True)
    category = mapped_column(String, nullable=True)
    account_code = mapped_column(String, nullable=False)
    account_label = mapped_column(String, nullable=False)
    default_tax_rate = mapped_column(Numeric(5, 2, asdecimal=False), nullable=False, default=18.0)
    cost_center = mapped_column(String, nullable=True)
    priority = mapped_column(Integer, nullable=False, default=50)
    is_active = mapped_column(Boolean, nullable=False, default=True, index=True)
