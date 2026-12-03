from typing import Any, Optional

from sqlalchemy.orm import Session

from models.domain import AccountingRule, AuditLog, Expense, SpendPolicy, User

AUDITED_EXPENSE_FIELDS = (
    "merchant",
    "invoice_number",
    "invoice_date",
    "amount_ht",
    "tax_rate",
    "tax_amount",
    "amount_ttc",
    "currency",
    "category",
    "account_code",
    "accounting_standard",
    "payment_method",
    "cost_center",
    "status",
    "override_reason",
    "duplicate_of_id",
    "tax_mismatch_flag",
    "source_channel",
)


def serialize_expense(expense: Expense) -> dict[str, Any]:
    snap: dict[str, Any] = {}
    for field in AUDITED_EXPENSE_FIELDS:
        val = getattr(expense, field, None)
        snap[field] = float(val) if isinstance(val, (int, float)) and not isinstance(val, bool) and field in {"amount_ht", "tax_rate", "tax_amount", "amount_ttc"} else val
    snap["line_items_count"] = len(expense.line_items or [])
    snap["policy_flag_codes"] = [f.get("code") for f in (expense.policy_flags or []) if isinstance(f, dict)]
    return snap


def serialize_policy(policy: SpendPolicy) -> dict[str, Any]:
    return {
        "name": policy.name,
        "category": policy.category,
        "max_amount": float(policy.max_amount) if policy.max_amount is not None else None,
        "currency": policy.currency,
        "require_receipt": policy.require_receipt,
        "flag_weekend": policy.flag_weekend,
        "block_on_violation": policy.block_on_violation,
        "is_active": policy.is_active,
    }


def serialize_rule(rule: AccountingRule) -> dict[str, Any]:
    return {
        "name": rule.name,
        "accounting_standard": rule.accounting_standard,
        "merchant_pattern": rule.merchant_pattern,
        "category": rule.category,
        "account_code": rule.account_code,
        "account_label": rule.account_label,
        "default_tax_rate": float(rule.default_tax_rate),
        "cost_center": rule.cost_center,
        "priority": rule.priority,
        "is_active": rule.is_active,
    }


def compute_diff(
    before_state: Optional[dict[str, Any]],
    after_state: Optional[dict[str, Any]],
) -> Optional[dict[str, dict[str, Any]]]:
    if before_state is None or after_state is None:
        return None
    diff: dict[str, dict[str, Any]] = {}
    all_keys = sorted(set(before_state.keys()) | set(after_state.keys()))
    for key in all_keys:
        old_val = before_state.get(key)
        new_val = after_state.get(key)
        if old_val != new_val:
            diff[key] = {"old": old_val, "new": new_val}
    return diff or None


def record_audit(
    db: Session,
    *,
    action: str,
    entity_type: str,
    entity_id: Optional[Any] = None,
    actor: Optional[User] = None,
    actor_email: Optional[str] = None,
    actor_role: Optional[str] = None,
    before_state: Optional[dict[str, Any]] = None,
    after_state: Optional[dict[str, Any]] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> AuditLog:
    """Append an immutable entry to `audit_logs` (caller commits)."""
    entry = AuditLog(
        actor_id=actor.id if actor is not None and actor.id else None,
        actor_email=actor.email if actor is not None else actor_email,
        actor_role=actor.role if actor is not None else actor_role,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id) if entity_id is not None else None,
        before_state=before_state,
        after_state=after_state,
        diff=compute_diff(before_state, after_state),
        metadata_json=metadata,
    )
    db.add(entry)
    return entry
