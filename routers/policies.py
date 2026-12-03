from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import SpendPolicy, User
from schemas.api_schemas import SpendPolicyCreate, SpendPolicyRead, SpendPolicyUpdate
from services.audit import record_audit, serialize_policy
from services.auth import require_roles

router = APIRouter(
    prefix="/api/v1/policies",
    tags=["policies"],
    dependencies=[Depends(require_roles("accountant", "admin"))],
)


def _clean_category(value: Optional[str]) -> Optional[str]:
    return value.strip().lower() if isinstance(value, str) and value.strip() else None


@router.get("", response_model=List[SpendPolicyRead])
@router.get("/", response_model=List[SpendPolicyRead], include_in_schema=False)
def list_policies(
    active_only: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    query = db.query(SpendPolicy)
    if active_only:
        query = query.filter(SpendPolicy.is_active.is_(True))
    return query.order_by(SpendPolicy.id.asc()).all()


@router.post("", response_model=SpendPolicyRead, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=SpendPolicyRead, status_code=status.HTTP_201_CREATED, include_in_schema=False)
def create_policy(
    payload: SpendPolicyCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    policy = SpendPolicy(
        name=payload.name.strip(),
        category=_clean_category(payload.category),
        max_amount=round(payload.max_amount, 2) if payload.max_amount is not None else None,
        currency=payload.currency.strip().upper(),
        require_receipt=payload.require_receipt,
        flag_weekend=payload.flag_weekend,
        block_on_violation=payload.block_on_violation,
        is_active=payload.is_active,
    )
    db.add(policy)
    db.flush()
    record_audit(
        db,
        action="policy.created",
        entity_type="policy",
        entity_id=policy.id,
        actor=current_user,
        after_state=serialize_policy(policy),
    )
    db.commit()
    db.refresh(policy)
    return policy


@router.get("/{policy_id}", response_model=SpendPolicyRead)
def get_policy(policy_id: int, db: Session = Depends(get_db)):
    policy = db.get(SpendPolicy, policy_id)
    if policy is None:
        raise HTTPException(status_code=404, detail="Spend policy not found.")
    return policy


@router.patch("/{policy_id}", response_model=SpendPolicyRead)
def update_policy(
    policy_id: int,
    payload: SpendPolicyUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    policy = db.get(SpendPolicy, policy_id)
    if policy is None:
        raise HTTPException(status_code=404, detail="Spend policy not found.")

    before = serialize_policy(policy)
    updates = payload.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"] is not None:
        policy.name = updates["name"].strip()
    if "category" in updates:
        policy.category = _clean_category(updates["category"])
    if "max_amount" in updates:
        value = updates["max_amount"]
        policy.max_amount = round(value, 2) if value is not None else None
    if "currency" in updates and updates["currency"] is not None:
        policy.currency = updates["currency"].strip().upper()
    for flag in ("require_receipt", "flag_weekend", "block_on_violation", "is_active"):
        if flag in updates and updates[flag] is not None:
            setattr(policy, flag, updates[flag])

    db.flush()
    record_audit(
        db,
        action="policy.updated",
        entity_type="policy",
        entity_id=policy.id,
        actor=current_user,
        before_state=before,
        after_state=serialize_policy(policy),
    )
    db.commit()
    db.refresh(policy)
    return policy


@router.delete("/{policy_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_policy(
    policy_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    policy = db.get(SpendPolicy, policy_id)
    if policy is None:
        raise HTTPException(status_code=404, detail="Spend policy not found.")
    before = serialize_policy(policy)
    db.delete(policy)
    record_audit(
        db,
        action="policy.deleted",
        entity_type="policy",
        entity_id=policy_id,
        actor=current_user,
        before_state=before,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
