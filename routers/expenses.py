from typing import List, Literal, Optional

import httpx
from fastapi import APIRouter, Depends, File, HTTPException, Query, Response, UploadFile, status
from sqlalchemy import asc, desc, or_
from sqlalchemy.orm import Session, selectinload

from core.database import get_db
from models.domain import Expense, ExpenseLineItem, User, Vehicle
from schemas.api_schemas import (
    AccountingStandard,
    BatchExtractResponse,
    BatchFileResult,
    ExpenseCreate,
    ExpenseRead,
    ExpenseStatus,
    ExpenseUpdate,
    ExtractionResponse,
    get_default_currency,
)
from services.accounting import (
    compute_tax_breakdown,
    get_account_label,
    get_default_accounting_standard,
    resolve_imputation,
)
from services.ai_extractor import (
    ALLOWED_MIME_TYPES,
    MAX_UPLOAD_SIZE_BYTES,
    ReceiptAIParser,
)
from services.ingestion import (
    ReceiptValidationError,
    persist_extraction,
    validate_receipt_bytes,
)
from services.audit import record_audit, serialize_expense
from services.auth import get_current_user
from services.policy_engine import PolicyEvaluation, apply_policy_evaluation, blocking_detail
from services.storage import get_receipt_storage
from sqlalchemy.exc import SQLAlchemyError

router = APIRouter(prefix="/api/v1/expenses", tags=["expenses"])

MAX_BATCH_FILES = 20


def _enforce_blocking(
    db: Session,
    expense: Expense,
    evaluation: PolicyEvaluation,
    *,
    wants_approval: bool,
    override: bool,
    reason: Optional[str],
) -> None:
    """Raise HTTP 409 when approving with blocking flags and no valid override."""
    if not wants_approval or not evaluation.blocking_flags:
        return
    if override and reason and reason.strip():
        expense.override_reason = reason.strip()
        return
    db.rollback()
    raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=blocking_detail(evaluation))


@router.post("/extract", response_model=ExtractionResponse)
async def extract_expense(
    receipt: UploadFile = File(...),
    accounting_standard: Optional[AccountingStandard] = Query(default=None),
    db: Session = Depends(get_db),
    _current_user: User = Depends(get_current_user),
):
    content_type = (receipt.content_type or "").split(";")[0].strip().lower()
    if content_type not in ALLOWED_MIME_TYPES:
        allowed_list = ", ".join(sorted(ALLOWED_MIME_TYPES))
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail=f"Unsupported file type '{content_type or 'unknown'}'. Allowed: {allowed_list}.",
        )

    file_bytes = await receipt.read(MAX_UPLOAD_SIZE_BYTES + 1)
    if not file_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Uploaded file is empty.",
        )
    if len(file_bytes) > MAX_UPLOAD_SIZE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="File too large. Maximum allowed size is 10 MB.",
        )

    storage = get_receipt_storage()
    stored = storage.save(file_bytes, content_type)

    parser = ReceiptAIParser()
    try:
        return await parser.extract_data_from_image(
            file_bytes,
            stored=stored,
            content_type=content_type,
            filename=receipt.filename or "receipt",
            accounting_standard=accounting_standard.value if accounting_standard else None,
            db=db,
        )
    except (httpx.HTTPError, ValueError) as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"AI extraction provider error: {exc}",
        ) from exc


@router.post("/batch-extract", response_model=BatchExtractResponse)
async def batch_extract(
    receipts: List[UploadFile] = File(...),
    accounting_standard: Optional[AccountingStandard] = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Extract, store, persist and policy-check up to 20 receipts. Files are isolated from each other."""
    if not receipts:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No files provided.")
    if len(receipts) > MAX_BATCH_FILES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"A batch accepts at most {MAX_BATCH_FILES} files (received {len(receipts)}).",
        )

    storage = get_receipt_storage()
    parser = ReceiptAIParser()
    results: List[BatchFileResult] = []

    for upload in receipts:
        filename = upload.filename or "receipt"
        try:
            data = await upload.read(MAX_UPLOAD_SIZE_BYTES + 1)
            mime_type = validate_receipt_bytes(upload.content_type, data)
        except ReceiptValidationError as exc:
            results.append(BatchFileResult(filename=filename, outcome="rejected", reason=exc.message))
            continue

        stored = storage.save(data, mime_type)
        try:
            extraction = await parser.extract_data_from_image(
                data,
                stored=stored,
                content_type=mime_type,
                filename=filename,
                accounting_standard=accounting_standard.value if accounting_standard else None,
                db=db,
            )
            expense = persist_extraction(
                db,
                extraction,
                file_name=filename,
                source_channel="batch_upload",
                user_id=current_user.id if current_user.id else None,
                actor=current_user,
            )
        except (httpx.HTTPError, ValueError, SQLAlchemyError) as exc:
            db.rollback()
            storage.delete(stored.storage_key)
            results.append(
                BatchFileResult(filename=filename, outcome="rejected", reason=f"Extraction failed: {exc}")
            )
            continue

        results.append(
            BatchFileResult(
                filename=filename,
                outcome="duplicate_flagged" if expense.duplicate_of_id is not None else "created",
                expense_id=expense.id,
                merchant=expense.merchant,
                amount_ttc=expense.amount_ttc,
                currency=expense.currency,
                duplicate_of_id=expense.duplicate_of_id,
                duplicate_confidence=expense.duplicate_confidence,
                flags=expense.policy_flags or [],
            )
        )

    return BatchExtractResponse(
        total=len(results),
        created=sum(1 for r in results if r.outcome == "created"),
        duplicate_flagged=sum(1 for r in results if r.outcome == "duplicate_flagged"),
        rejected=sum(1 for r in results if r.outcome == "rejected"),
        results=results,
    )


@router.post(
    "/",
    response_model=ExpenseRead,
    status_code=status.HTTP_201_CREATED,
)
def create_expense(
    payload: ExpenseCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if current_user.role == "employee" and payload.status != ExpenseStatus.pending:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Employees can only submit expenses in 'pending' status.",
        )
    if payload.override_policy_blocks and current_user.role not in {"accountant", "admin"}:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only accountants or admins can override policy blocks.",
        )

    user_id = payload.user_id
    if current_user.role == "employee" and current_user.id:
        user_id = current_user.id
    elif user_id is not None:
        if db.get(User, user_id) is None:
            raise HTTPException(status_code=404, detail="User not found.")
    elif current_user.id:
        user_id = current_user.id
    else:
        default_user = db.query(User).order_by(User.id).first()
        user_id = default_user.id if default_user is not None else None

    vehicle_id = payload.vehicle_id
    if vehicle_id is not None:
        if db.get(Vehicle, vehicle_id) is None:
            raise HTTPException(status_code=404, detail="Vehicle not found.")
    else:
        default_vehicle = db.query(Vehicle).order_by(Vehicle.id).first()
        vehicle_id = default_vehicle.id if default_vehicle is not None else None

    standard = (
        payload.accounting_standard.value
        if payload.accounting_standard is not None
        else get_default_accounting_standard()
    )
    imputation = resolve_imputation(
        merchant=payload.merchant,
        category=payload.category,
        standard=standard,
        db=db,
    )

    account_code = (
        payload.account_code.strip()
        if payload.account_code and payload.account_code.strip()
        else imputation.account_code
    )
    account_label = (
        payload.account_label.strip()
        if payload.account_label and payload.account_label.strip()
        else (
            imputation.account_label
            if account_code == imputation.account_code
            else get_account_label(account_code, standard)
        )
    )
    cost_center = payload.cost_center if payload.cost_center is not None else imputation.cost_center
    currency = (payload.currency or get_default_currency()).strip().upper()

    amount_ht, tax_rate, tax_amount, amount_ttc, tax_mismatch = compute_tax_breakdown(
        amount_ttc=payload.amount_ttc or payload.amount or 0.0,
        amount_ht=payload.amount_ht,
        tax_rate=payload.tax_rate if payload.tax_rate is not None else 0.0,
        tax_amount=payload.tax_amount,
    )

    expense = Expense(
        user_id=user_id,
        vehicle_id=vehicle_id,
        merchant=payload.merchant.strip(),
        invoice_number=payload.invoice_number.strip() if payload.invoice_number else None,
        invoice_date=payload.invoice_date.strip()[:10] if payload.invoice_date else None,
        amount=amount_ttc,
        amount_ht=amount_ht,
        tax_rate=tax_rate,
        tax_amount=tax_amount,
        amount_ttc=amount_ttc,
        currency=currency,
        category=payload.category.strip().lower(),
        account_code=account_code,
        account_label=account_label,
        payment_method=payload.payment_method.value,
        accounting_standard=standard,
        cost_center=cost_center.strip() if isinstance(cost_center, str) and cost_center.strip() else None,
        notes=payload.notes.strip() if payload.notes and payload.notes.strip() else None,
        confidence_score=payload.confidence_score,
        field_confidences=payload.field_confidences or {},
        tax_mismatch_flag=tax_mismatch,
        receipt_url=payload.receipt_url,
        receipt_storage_key=payload.receipt_storage_key,
        receipt_mime_type=payload.receipt_mime_type,
        file_name=payload.file_name,
        file_sha256=payload.file_sha256,
        status=payload.status.value,
        extraction_mode=payload.extraction_mode.value,
        source_channel=payload.source_channel.value,
        raw_payload=payload.raw_payload,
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
                account_code=(item.account_code.strip() if item.account_code else account_code),
            )
            for item in payload.line_items
        ],
    )
    db.add(expense)
    db.flush()
    evaluation = apply_policy_evaluation(db, expense)
    _enforce_blocking(
        db,
        expense,
        evaluation,
        wants_approval=payload.status == ExpenseStatus.approved,
        override=payload.override_policy_blocks,
        reason=payload.override_reason,
    )
    record_audit(
        db,
        action="expense.created",
        entity_type="expense",
        entity_id=expense.id,
        actor=current_user,
        after_state=serialize_expense(expense),
        metadata={"source_channel": expense.source_channel},
    )
    db.commit()
    db.refresh(expense)
    return expense


@router.get("/", response_model=List[ExpenseRead])
def list_expenses(
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=1000),
    status_filter: Optional[ExpenseStatus] = Query(None, alias="status"),
    category: Optional[str] = Query(None),
    accounting_standard: Optional[AccountingStandard] = Query(None),
    search: Optional[str] = Query(None),
    sort_by: Literal["created_at", "invoice_date", "amount_ttc", "merchant"] = Query("created_at"),
    sort_dir: Literal["asc", "desc"] = Query("desc"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(Expense).options(selectinload(Expense.line_items))
    if current_user.role == "employee" and current_user.id:
        query = query.filter(Expense.user_id == current_user.id)

    if status_filter is not None:
        query = query.filter(Expense.status == status_filter.value)
    if category:
        query = query.filter(Expense.category == category.strip().lower())
    if accounting_standard is not None:
        query = query.filter(Expense.accounting_standard == accounting_standard.value)
    if search and search.strip():
        pattern = f"%{search.strip()}%"
        query = query.filter(
            or_(
                Expense.merchant.ilike(pattern),
                Expense.invoice_number.ilike(pattern),
                Expense.account_code.ilike(pattern),
            )
        )

    sort_column_map = {
        "created_at": Expense.created_at,
        "invoice_date": Expense.invoice_date,
        "amount_ttc": Expense.amount_ttc,
        "merchant": Expense.merchant,
    }
    primary_col = sort_column_map[sort_by]
    order_fn = asc if sort_dir == "asc" else desc

    return (
        query.order_by(order_fn(primary_col), desc(Expense.id))
        .offset(skip)
        .limit(limit)
        .all()
    )


@router.get("/{expense_id}", response_model=ExpenseRead)
def get_expense(
    expense_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    expense = (
        db.query(Expense)
        .options(selectinload(Expense.line_items))
        .filter(Expense.id == expense_id)
        .first()
    )
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found.")
    if current_user.role == "employee" and current_user.id and expense.user_id != current_user.id:
        raise HTTPException(status_code=403, detail="Employees can only view their own expenses.")
    return expense


@router.patch("/{expense_id}", response_model=ExpenseRead)
def update_expense(
    expense_id: int,
    payload: ExpenseUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    expense = (
        db.query(Expense)
        .options(selectinload(Expense.line_items))
        .filter(Expense.id == expense_id)
        .first()
    )
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found.")

    updates = payload.model_dump(exclude_unset=True)
    if current_user.role == "employee":
        if current_user.id and expense.user_id != current_user.id:
            raise HTTPException(status_code=403, detail="Employees can only edit their own drafts.")
        if expense.status != "pending":
            raise HTTPException(status_code=403, detail="Employees cannot edit finalized expenses.")
        if "status" in updates and updates["status"] not in (None, ExpenseStatus.pending):
            raise HTTPException(
                status_code=403,
                detail="Employees cannot approve or reject expenses.",
            )
    if payload.override_policy_blocks and current_user.role not in {"accountant", "admin"}:
        raise HTTPException(
            status_code=403,
            detail="Only accountants or admins can override blocking policy flags.",
        )

    before_state = serialize_expense(expense)
    previous_status = expense.status

    if "merchant" in updates and updates["merchant"] is not None:
        expense.merchant = updates["merchant"].strip()
    if "invoice_number" in updates:
        expense.invoice_number = updates["invoice_number"].strip() if updates["invoice_number"] else None
    if "invoice_date" in updates:
        expense.invoice_date = updates["invoice_date"].strip()[:10] if updates["invoice_date"] else None
    if "currency" in updates and updates["currency"] is not None:
        expense.currency = updates["currency"].strip().upper()
    if "payment_method" in updates and updates["payment_method"] is not None:
        expense.payment_method = updates["payment_method"].value
    if "cost_center" in updates:
        val = updates["cost_center"]
        expense.cost_center = val.strip() if isinstance(val, str) and val.strip() else None
    if "notes" in updates:
        val = updates["notes"]
        expense.notes = val.strip() if isinstance(val, str) and val.strip() else None
    if "confidence_score" in updates:
        expense.confidence_score = updates["confidence_score"]
    if "field_confidences" in updates and updates["field_confidences"] is not None:
        expense.field_confidences = updates["field_confidences"]
    if "receipt_url" in updates:
        expense.receipt_url = updates["receipt_url"]
    if "receipt_storage_key" in updates:
        expense.receipt_storage_key = updates["receipt_storage_key"]
    if "receipt_mime_type" in updates:
        expense.receipt_mime_type = updates["receipt_mime_type"]
    if "file_name" in updates:
        expense.file_name = updates["file_name"]
    if "file_sha256" in updates:
        expense.file_sha256 = updates["file_sha256"]
    if "status" in updates and updates["status"] is not None:
        expense.status = updates["status"].value
    if "extraction_mode" in updates and updates["extraction_mode"] is not None:
        expense.extraction_mode = updates["extraction_mode"].value

    standard_changed = "accounting_standard" in updates and updates["accounting_standard"] is not None
    if standard_changed:
        expense.accounting_standard = updates["accounting_standard"].value

    category_changed = "category" in updates and updates["category"] is not None
    if category_changed:
        expense.category = updates["category"].strip().lower()

    if "account_code" in updates and updates["account_code"] is not None:
        expense.account_code = updates["account_code"].strip()
        if "account_label" in updates and updates["account_label"]:
            expense.account_label = updates["account_label"].strip()
        else:
            expense.account_label = get_account_label(expense.account_code, expense.accounting_standard)
    elif category_changed or standard_changed:
        imputation = resolve_imputation(
            merchant=expense.merchant,
            category=expense.category,
            standard=expense.accounting_standard,
            db=db,
        )
        expense.account_code = imputation.account_code
        expense.account_label = imputation.account_label

    if "account_label" in updates and updates["account_label"]:
        expense.account_label = updates["account_label"].strip()

    # Tax / amount recalculation
    tax_fields_touched = any(
        field in updates for field in ("amount", "amount_ttc", "amount_ht", "tax_rate", "tax_amount")
    )
    if tax_fields_touched:
        new_ttc = updates.get("amount_ttc")
        if new_ttc is None:
            new_ttc = updates.get("amount")
        if new_ttc is None:
            new_ttc = float(expense.amount_ttc)

        new_ht = updates["amount_ht"] if "amount_ht" in updates else (
            float(expense.amount_ht) if ("amount_ttc" not in updates and "amount" not in updates) or "tax_amount" in updates else None
        )
        new_tax = updates["tax_amount"] if "tax_amount" in updates else (
            float(expense.tax_amount) if ("amount_ttc" not in updates and "amount" not in updates) or "amount_ht" in updates else None
        )
        new_rate = updates["tax_rate"] if "tax_rate" in updates else float(expense.tax_rate)

        ht, rate, tax, ttc, mismatch = compute_tax_breakdown(
            amount_ttc=float(new_ttc),
            amount_ht=float(new_ht) if new_ht is not None else None,
            tax_rate=float(new_rate),
            tax_amount=float(new_tax) if new_tax is not None else None,
        )
        expense.amount = ttc
        expense.amount_ttc = ttc
        expense.amount_ht = ht
        expense.tax_rate = rate
        expense.tax_amount = tax
        expense.tax_mismatch_flag = mismatch

    if "line_items" in updates and updates["line_items"] is not None:
        expense.line_items.clear()
        for item in payload.line_items or []:
            expense.line_items.append(
                ExpenseLineItem(
                    description=item.description.strip(),
                    quantity=round(item.quantity, 2),
                    unit_price=round(item.unit_price, 2),
                    tax_rate=round(item.tax_rate, 2),
                    line_total=round(
                        item.line_total if item.line_total is not None else item.quantity * item.unit_price,
                        2,
                    ),
                    account_code=(item.account_code.strip() if item.account_code else expense.account_code),
                )
            )

    db.flush()
    evaluation = apply_policy_evaluation(db, expense)
    _enforce_blocking(
        db,
        expense,
        evaluation,
        wants_approval=updates.get("status") == ExpenseStatus.approved,
        override=payload.override_policy_blocks,
        reason=payload.override_reason,
    )

    if expense.status == "approved" and previous_status != "approved":
        audit_action = (
            "expense.approved_override"
            if payload.override_policy_blocks and evaluation.blocking_flags
            else "expense.approved"
        )
    elif expense.status == "rejected" and previous_status != "rejected":
        audit_action = "expense.rejected"
    else:
        audit_action = "expense.updated"

    record_audit(
        db,
        action=audit_action,
        entity_type="expense",
        entity_id=expense.id,
        actor=current_user,
        before_state=before_state,
        after_state=serialize_expense(expense),
        metadata=(
            {"override_reason": expense.override_reason}
            if audit_action == "expense.approved_override"
            else None
        ),
    )

    db.commit()
    db.refresh(expense)
    return expense


@router.delete("/{expense_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_expense(
    expense_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    expense = (
        db.query(Expense)
        .options(selectinload(Expense.line_items))
        .filter(Expense.id == expense_id)
        .first()
    )
    if expense is None:
        raise HTTPException(status_code=404, detail="Expense not found.")
    if current_user.role == "employee":
        if (current_user.id and expense.user_id != current_user.id) or expense.status != "pending":
            raise HTTPException(
                status_code=403,
                detail="Employees can only delete their own pending drafts.",
            )
    before_state = serialize_expense(expense)
    db.delete(expense)
    record_audit(
        db,
        action="expense.deleted",
        entity_type="expense",
        entity_id=expense_id,
        actor=current_user,
        before_state=before_state,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
