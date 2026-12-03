from typing import Optional

from sqlalchemy.orm import Session

from models.domain import Expense, ExpenseLineItem, User, Vehicle
from schemas.api_schemas import ExpenseLineItemIn, ExtractionResponse
from services.accounting import (
    compute_tax_breakdown,
    get_default_accounting_standard,
    resolve_imputation,
)
from services.ai_extractor import ALLOWED_MIME_TYPES, MAX_UPLOAD_SIZE_BYTES
from services.audit import record_audit, serialize_expense
from services.policy_engine import apply_policy_evaluation

MAX_RAW_PAYLOAD_CHARS = 4000


class ReceiptValidationError(Exception):
    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


def validate_receipt_bytes(content_type: Optional[str], data: bytes) -> str:
    """Validate MIME type, emptiness and size. Returns the normalized MIME type."""
    normalized = (content_type or "").split(";")[0].strip().lower()
    if normalized not in ALLOWED_MIME_TYPES:
        allowed = ", ".join(sorted(ALLOWED_MIME_TYPES))
        raise ReceiptValidationError(
            415, f"Unsupported file type '{normalized or 'unknown'}'. Allowed: {allowed}."
        )
    if not data:
        raise ReceiptValidationError(400, "Uploaded file is empty.")
    if len(data) > MAX_UPLOAD_SIZE_BYTES:
        raise ReceiptValidationError(413, "File too large. Maximum allowed size is 10 MB.")
    return normalized



def truncate_payload(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    return value if len(value) <= MAX_RAW_PAYLOAD_CHARS else value[:MAX_RAW_PAYLOAD_CHARS] + "…"


def persist_expense(
    db: Session,
    *,
    merchant: str,
    amount_ttc: float,
    currency: str,
    category: str,
    source_channel: str,
    extraction_mode: str,
    invoice_number: Optional[str] = None,
    invoice_date: Optional[str] = None,
    amount_ht: Optional[float] = None,
    tax_rate: Optional[float] = None,
    tax_amount: Optional[float] = None,
    payment_method: str = "card",
    accounting_standard: Optional[str] = None,
    line_items: Optional[list[ExpenseLineItemIn]] = None,
    confidence_score: Optional[float] = None,
    field_confidences: Optional[dict[str, float]] = None,
    receipt_url: Optional[str] = None,
    receipt_storage_key: Optional[str] = None,
    receipt_mime_type: Optional[str] = None,
    file_name: Optional[str] = None,
    file_sha256: Optional[str] = None,
    raw_payload: Optional[str] = None,
    status: str = "pending",
    notes: Optional[str] = None,
    user_id: Optional[int] = None,
    actor: Optional[User] = None,
    actor_email: Optional[str] = None,
    actor_role: Optional[str] = None,
) -> Expense:
    """Create, impute, policy-check, audit and commit a new expense. Never blocks on policy flags."""
    standard = accounting_standard or get_default_accounting_standard()
    imputation = resolve_imputation(
        merchant=merchant, category=category, standard=standard, db=db
    )
    ht, rate, tax, ttc, mismatch = compute_tax_breakdown(
        amount_ttc=amount_ttc,
        amount_ht=amount_ht,
        tax_rate=tax_rate if tax_rate is not None else imputation.default_tax_rate,
        tax_amount=tax_amount,
    )

    resolved_user_id = user_id
    if resolved_user_id is None:
        default_user = db.query(User).order_by(User.id).first()
        resolved_user_id = default_user.id if default_user else None
    default_vehicle = db.query(Vehicle).order_by(Vehicle.id).first()

    expense = Expense(
        user_id=resolved_user_id,
        vehicle_id=default_vehicle.id if default_vehicle else None,
        merchant=merchant.strip() or "Unknown Merchant",
        invoice_number=invoice_number,
        invoice_date=invoice_date[:10] if invoice_date else None,
        amount=ttc,
        amount_ht=ht,
        tax_rate=rate,
        tax_amount=tax,
        amount_ttc=ttc,
        currency=currency.upper(),
        category=category.lower(),
        account_code=imputation.account_code,
        account_label=imputation.account_label,
        payment_method=payment_method,
        accounting_standard=imputation.accounting_standard,
        cost_center=imputation.cost_center,
        notes=notes,
        confidence_score=confidence_score,
        field_confidences=field_confidences or {},
        tax_mismatch_flag=mismatch,
        receipt_url=receipt_url,
        receipt_storage_key=receipt_storage_key,
        receipt_mime_type=receipt_mime_type,
        file_name=file_name,
        file_sha256=file_sha256,
        status=status,
        extraction_mode=extraction_mode,
        source_channel=source_channel,
        raw_payload=truncate_payload(raw_payload),
        line_items=[
            ExpenseLineItem(
                description=item.description.strip(),
                quantity=round(item.quantity, 2),
                unit_price=round(item.unit_price, 2),
                tax_rate=round(item.tax_rate, 2),
                line_total=round(
                    item.line_total if item.line_total is not None else item.quantity * item.unit_price,
                    2,
                ),
                account_code=item.account_code or imputation.account_code,
            )
            for item in (line_items or [])
        ],
    )
    db.add(expense)
    db.flush()
    apply_policy_evaluation(db, expense)
    record_audit(
        db,
        action="expense.created",
        entity_type="expense",
        entity_id=expense.id,
        actor=actor,
        actor_email=actor_email,
        actor_role=actor_role,
        after_state=serialize_expense(expense),
        metadata={"source_channel": source_channel},
    )
    db.commit()
    db.refresh(expense)
    return expense


def persist_extraction(
    db: Session,
    extraction: ExtractionResponse,
    *,
    file_name: Optional[str],
    source_channel: str,
    raw_payload: Optional[str] = None,
    user_id: Optional[int] = None,
    actor: Optional[User] = None,
    actor_email: Optional[str] = None,
    actor_role: Optional[str] = None,
) -> Expense:
    return persist_expense(
        db,
        merchant=extraction.merchant,
        amount_ttc=extraction.amount_ttc,
        currency=extraction.currency,
        category=extraction.category,
        source_channel=source_channel,
        extraction_mode=extraction.mode.value,
        invoice_number=extraction.invoice_number,
        invoice_date=extraction.invoice_date,
        amount_ht=extraction.amount_ht,
        tax_rate=extraction.tax_rate,
        tax_amount=extraction.tax_amount,
        payment_method=extraction.payment_method.value,
        accounting_standard=extraction.accounting_standard.value,
        line_items=extraction.line_items,
        confidence_score=extraction.confidence_score,
        field_confidences=extraction.field_confidences,
        receipt_url=extraction.receipt_url,
        receipt_storage_key=extraction.receipt_storage_key,
        receipt_mime_type=extraction.mime_type,
        file_name=file_name,
        file_sha256=extraction.file_sha256,
        raw_payload=raw_payload,
        user_id=user_id,
        actor=actor,
        actor_email=actor_email,
        actor_role=actor_role,
    )
