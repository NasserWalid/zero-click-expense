import base64
import binascii
import json
from typing import Optional

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import User
from routers.integrations import require_ingestion_key
from schemas.api_schemas import (
    ExpenseRead,
    IngestResult,
    IngestTextRequest,
    IngestWebhookRequest,
)
from services.ai_extractor import ReceiptAIParser
from services.auth import get_current_user
from services.ingestion import (
    ReceiptValidationError,
    persist_expense,
    persist_extraction,
    validate_receipt_bytes,
)
from services.storage import get_receipt_storage
from services.text_parser import (
    parse_message_deterministic,
    parsed_from_ai_payload,
)

router = APIRouter(prefix="/api/v1/ingest", tags=["ingest"])


async def ingest_message(
    db: Session,
    text: str,
    *,
    standard: Optional[str],
    source_channel: str,
    raw_payload: str,
    user_id: Optional[int] = None,
    actor: Optional[User] = None,
    actor_email: Optional[str] = None,
    actor_role: Optional[str] = None,
) -> IngestResult:
    """Parse a free-text payment message (deterministic first, AI fallback in live mode)."""
    parsed = parse_message_deterministic(text)
    if parsed is None:
        try:
            ai_payload = await ReceiptAIParser().extract_text_payload(text)
        except (httpx.HTTPError, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"AI text extraction provider error: {exc}",
            ) from exc
        if ai_payload:
            parsed = parsed_from_ai_payload(ai_payload, text)
    if parsed is None:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Could not detect a payment amount in the message.",
        )

    expense = persist_expense(
        db,
        merchant=parsed.merchant,
        amount_ttc=parsed.amount_ttc,
        currency=parsed.currency,
        category=parsed.category,
        source_channel=source_channel,
        extraction_mode="live" if parsed.parsed_by == "ai" else "demo",
        invoice_number=parsed.invoice_number,
        invoice_date=parsed.invoice_date,
        tax_rate=parsed.tax_rate,
        tax_amount=parsed.tax_amount,
        payment_method=parsed.payment_method,
        accounting_standard=standard,
        line_items=parsed.line_items,
        confidence_score=parsed.confidence_score,
        field_confidences=parsed.field_confidences,
        raw_payload=raw_payload,
        user_id=user_id,
        actor=actor,
        actor_email=actor_email,
        actor_role=actor_role,
    )
    return IngestResult(
        expense=ExpenseRead.model_validate(expense),
        parsed_by=parsed.parsed_by,  # type: ignore[arg-type]
        detected_provider=parsed.provider,
    )


@router.post("/text", response_model=IngestResult, status_code=status.HTTP_201_CREATED)
async def ingest_text(
    payload: IngestTextRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return await ingest_message(
        db,
        payload.text,
        standard=payload.accounting_standard.value if payload.accounting_standard else None,
        source_channel="sms_text",
        raw_payload=payload.text,
        user_id=current_user.id if current_user.id else None,
        actor=current_user,
    )


@router.post("/webhook", response_model=IngestResult, status_code=status.HTTP_201_CREATED)
async def ingest_webhook(
    payload: IngestWebhookRequest,
    db: Session = Depends(get_db),
    api_key_owner: str = Depends(require_ingestion_key),
):
    standard = payload.accounting_standard.value if payload.accounting_standard else None
    summary = {
        "from": payload.sender,
        "subject": payload.subject,
        "has_attachment": payload.attachment is not None,
    }

    if payload.attachment is not None:
        attachment = payload.attachment
        try:
            data = base64.b64decode(attachment.content_base64, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="attachment.content_base64 is not valid base64.",
            ) from exc
        try:
            mime_type = validate_receipt_bytes(attachment.content_type, data)
        except ReceiptValidationError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

        stored = get_receipt_storage().save(data, mime_type)
        try:
            extraction = await ReceiptAIParser().extract_data_from_image(
                data,
                stored=stored,
                content_type=mime_type,
                filename=attachment.filename,
                accounting_standard=standard,
                db=db,
            )
        except (httpx.HTTPError, ValueError) as exc:
            get_receipt_storage().delete(stored.storage_key)
            raise HTTPException(
                status_code=status.HTTP_502_BAD_GATEWAY,
                detail=f"AI extraction provider error: {exc}",
            ) from exc

        expense = persist_extraction(
            db,
            extraction,
            file_name=attachment.filename,
            source_channel="webhook",
            raw_payload=json.dumps(summary),
            actor_email=f"webhook:{api_key_owner}",
            actor_role="webhook",
        )
        return IngestResult(
            expense=ExpenseRead.model_validate(expense),
            parsed_by="extraction",
            detected_provider="attachment",
        )

    body_text = "\n".join(
        part.strip() for part in (payload.subject, payload.text or payload.body) if part and part.strip()
    )
    if len(body_text) < 5:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Provide an attachment or a text/body/subject to ingest.",
        )
    return await ingest_message(
        db,
        body_text,
        standard=standard,
        source_channel="webhook",
        raw_payload=json.dumps({**summary, "text": body_text}),
        actor_email=f"webhook:{api_key_owner}",
        actor_role="webhook",
    )
