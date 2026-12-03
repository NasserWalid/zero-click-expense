from typing import List

from fastapi import APIRouter, Depends, Response
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import ExportBatch, User
from schemas.api_schemas import ExportBatchRead, ExportGenerateRequest
from services.audit import record_audit
from services.auth import require_roles
from services.exports import (
    build_export_artifact,
    query_export_expenses,
    summarize_currencies,
)

router = APIRouter(
    prefix="/api/v1/exports",
    tags=["exports"],
    dependencies=[Depends(require_roles("accountant", "admin"))],
)


@router.post("/generate")
def generate_export(
    payload: ExportGenerateRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    standard_str = payload.accounting_standard.value if payload.accounting_standard else None
    expenses = query_export_expenses(
        db,
        status_filter=payload.status,
        accounting_standard=standard_str,
        date_from=payload.date_from,
        date_to=payload.date_to,
    )
    content, media_type, filename = build_export_artifact(
        payload.format,
        expenses,
        generated_by=current_user.email,
        status_filter=payload.status,
        accounting_standard=standard_str,
        date_from=payload.date_from,
        date_to=payload.date_to,
    )
    total_ttc, currency_summary = summarize_currencies(expenses)

    batch = ExportBatch(
        format=payload.format.value,
        accounting_standard=standard_str,
        status_filter=payload.status or "all",
        row_count=len(expenses),
        total_ttc=total_ttc,
        currency_summary=currency_summary,
        filename=filename,
        generated_by_email=current_user.email,
    )
    db.add(batch)
    db.flush()

    record_audit(
        db,
        action="export.generated",
        entity_type="export_batch",
        entity_id=batch.id,
        actor=current_user,
        after_state={
            "format": batch.format,
            "accounting_standard": batch.accounting_standard,
            "status_filter": batch.status_filter,
            "row_count": batch.row_count,
            "total_ttc": float(batch.total_ttc),
            "filename": batch.filename,
        },
        metadata={"currency_summary": currency_summary},
    )
    db.commit()

    return Response(
        content=content,
        media_type=media_type,
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "X-Export-Batch-Id": str(batch.id),
            "Access-Control-Expose-Headers": "Content-Disposition, X-Export-Batch-Id",
        },
    )


@router.get("/history", response_model=List[ExportBatchRead])
def export_history(db: Session = Depends(get_db)):
    return (
        db.query(ExportBatch)
        .order_by(ExportBatch.created_at.desc(), ExportBatch.id.desc())
        .limit(100)
        .all()
    )
