from typing import Optional

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import AuditLog
from schemas.api_schemas import AuditLogListResponse, AuditLogRead
from services.auth import require_roles

router = APIRouter(
    prefix="/api/v1/audit-logs",
    tags=["audit"],
    dependencies=[Depends(require_roles("accountant", "admin"))],
)


@router.get("", response_model=AuditLogListResponse)
@router.get("/", response_model=AuditLogListResponse, include_in_schema=False)
def list_audit_logs(
    entity_type: Optional[str] = Query(default=None),
    entity_id: Optional[str] = Query(default=None),
    action: Optional[str] = Query(default=None),
    actor_email: Optional[str] = Query(default=None),
    limit: int = Query(default=50, ge=1, le=200),
    offset: int = Query(default=0, ge=0),
    db: Session = Depends(get_db),
):
    """Read-only endpoint for the immutable audit trail (no UPDATE or DELETE endpoints exist)."""
    query = db.query(AuditLog)
    if entity_type and entity_type.strip():
        query = query.filter(AuditLog.entity_type == entity_type.strip().lower())
    if entity_id and entity_id.strip():
        query = query.filter(AuditLog.entity_id == entity_id.strip())
    if action and action.strip():
        query = query.filter(AuditLog.action == action.strip())
    if actor_email and actor_email.strip():
        query = query.filter(AuditLog.actor_email.ilike(f"%{actor_email.strip()}%"))

    total = query.count()
    items = (
        query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
        .offset(offset)
        .limit(limit)
        .all()
    )
    return AuditLogListResponse(
        total=total,
        items=[AuditLogRead.model_validate(item) for item in items],
    )
