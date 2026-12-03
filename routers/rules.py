from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy.orm import Session

from core.database import get_db
from models.domain import AccountingRule, User
from schemas.api_schemas import (
    AccountingRuleCreate,
    AccountingRuleRead,
    AccountingRuleUpdate,
    AccountingStandard,
    AccountingStandardsResponse,
    AccountSchema,
)
from services.accounting import CHARTS_OF_ACCOUNTS, get_default_accounting_standard
from services.audit import record_audit, serialize_rule
from services.auth import get_current_user, require_roles

router = APIRouter(tags=["accounting"])


@router.get(
    "/api/v1/accounting/standards",
    response_model=AccountingStandardsResponse,
    dependencies=[Depends(get_current_user)],
)
def list_accounting_standards():
    standards_payload = {
        std: [
            AccountSchema(
                code=acct.code,
                label=acct.label,
                category=acct.category,
                default_tax_rate=acct.default_tax_rate,
                is_tax_account=acct.is_tax_account,
            )
            for acct in accounts
        ]
        for std, accounts in CHARTS_OF_ACCOUNTS.items()
    }
    return AccountingStandardsResponse(
        default_standard=AccountingStandard(get_default_accounting_standard()),
        standards=standards_payload,
    )


@router.get(
    "/api/v1/accounting-rules",
    response_model=List[AccountingRuleRead],
    dependencies=[Depends(require_roles("accountant", "admin"))],
)
def list_accounting_rules(
    standard: Optional[AccountingStandard] = Query(default=None),
    active_only: bool = Query(default=False),
    db: Session = Depends(get_db),
):
    query = db.query(AccountingRule)
    if standard is not None:
        query = query.filter(AccountingRule.accounting_standard == standard.value)
    if active_only:
        query = query.filter(AccountingRule.is_active.is_(True))
    return query.order_by(AccountingRule.priority.desc(), AccountingRule.id.asc()).all()


@router.post(
    "/api/v1/accounting-rules",
    response_model=AccountingRuleRead,
    status_code=status.HTTP_201_CREATED,
)
def create_accounting_rule(
    payload: AccountingRuleCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    rule = AccountingRule(
        name=payload.name.strip(),
        accounting_standard=payload.accounting_standard.value,
        merchant_pattern=(
            payload.merchant_pattern.strip()
            if payload.merchant_pattern and payload.merchant_pattern.strip()
            else None
        ),
        category=(
            payload.category.strip().lower()
            if payload.category and payload.category.strip()
            else None
        ),
        account_code=payload.account_code.strip(),
        account_label=payload.account_label.strip(),
        default_tax_rate=round(payload.default_tax_rate, 2),
        cost_center=(
            payload.cost_center.strip()
            if payload.cost_center and payload.cost_center.strip()
            else None
        ),
        priority=payload.priority,
        is_active=payload.is_active,
    )
    db.add(rule)
    db.flush()
    record_audit(
        db,
        action="rule.created",
        entity_type="rule",
        entity_id=rule.id,
        actor=current_user,
        after_state=serialize_rule(rule),
    )
    db.commit()
    db.refresh(rule)
    return rule


@router.patch("/api/v1/accounting-rules/{rule_id}", response_model=AccountingRuleRead)
def update_accounting_rule(
    rule_id: int,
    payload: AccountingRuleUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    rule = db.get(AccountingRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=404, detail="Accounting rule not found.")

    before = serialize_rule(rule)
    updates = payload.model_dump(exclude_unset=True)
    if "name" in updates and updates["name"] is not None:
        rule.name = updates["name"].strip()
    if "accounting_standard" in updates and updates["accounting_standard"] is not None:
        rule.accounting_standard = updates["accounting_standard"].value
    if "merchant_pattern" in updates:
        val = updates["merchant_pattern"]
        rule.merchant_pattern = val.strip() if isinstance(val, str) and val.strip() else None
    if "category" in updates:
        val = updates["category"]
        rule.category = val.strip().lower() if isinstance(val, str) and val.strip() else None
    if "account_code" in updates and updates["account_code"] is not None:
        rule.account_code = updates["account_code"].strip()
    if "account_label" in updates and updates["account_label"] is not None:
        rule.account_label = updates["account_label"].strip()
    if "default_tax_rate" in updates and updates["default_tax_rate"] is not None:
        rule.default_tax_rate = round(updates["default_tax_rate"], 2)
    if "cost_center" in updates:
        val = updates["cost_center"]
        rule.cost_center = val.strip() if isinstance(val, str) and val.strip() else None
    if "priority" in updates and updates["priority"] is not None:
        rule.priority = updates["priority"]
    if "is_active" in updates and updates["is_active"] is not None:
        rule.is_active = updates["is_active"]

    db.flush()
    record_audit(
        db,
        action="rule.updated",
        entity_type="rule",
        entity_id=rule.id,
        actor=current_user,
        before_state=before,
        after_state=serialize_rule(rule),
    )
    db.commit()
    db.refresh(rule)
    return rule


@router.delete("/api/v1/accounting-rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_accounting_rule(
    rule_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_roles("accountant", "admin")),
):
    rule = db.get(AccountingRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=404, detail="Accounting rule not found.")
    before = serialize_rule(rule)
    db.delete(rule)
    record_audit(
        db,
        action="rule.deleted",
        entity_type="rule",
        entity_id=rule_id,
        actor=current_user,
        before_state=before,
    )
    db.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
