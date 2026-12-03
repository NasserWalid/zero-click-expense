import re
import unicodedata
from dataclasses import dataclass, field
from datetime import date, datetime
from difflib import SequenceMatcher
from typing import Any, Optional

from sqlalchemy.orm import Session

from models.domain import Expense, SpendPolicy

FUZZY_AMOUNT_RELATIVE_TOLERANCE = 0.01
FUZZY_AMOUNT_ABSOLUTE_TOLERANCE = 0.50
FUZZY_DATE_WINDOW_DAYS = 2  # +/- 48 hours
FUZZY_DUPLICATE_CONFIDENCE = 0.85
MERCHANT_SIMILARITY_THRESHOLD = 0.8

SEVERITY_WARNING = "warning"
SEVERITY_BLOCKING = "blocking"


@dataclass
class PolicyEvaluation:
    flags: list[dict[str, str]] = field(default_factory=list)
    duplicate_of_id: Optional[int] = None
    duplicate_confidence: Optional[float] = None
    duplicate_reason: Optional[str] = None

    @property
    def blocking_flags(self) -> list[dict[str, str]]:
        return [f for f in self.flags if f.get("severity") == SEVERITY_BLOCKING]


def normalize_merchant(name: Optional[str]) -> str:
    """Lowercase, strip accents and punctuation, collapse whitespace."""
    if not name:
        return ""
    decomposed = unicodedata.normalize("NFKD", name)
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    cleaned = re.sub(r"[^a-z0-9]+", " ", ascii_only.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def merchants_similar(first: Optional[str], second: Optional[str]) -> bool:
    a = normalize_merchant(first)
    b = normalize_merchant(second)
    if not a or not b:
        return False
    if a == b:
        return True
    shorter, longer = (a, b) if len(a) <= len(b) else (b, a)
    if len(shorter) >= 4 and shorter in longer:
        return True
    tokens_a, tokens_b = set(a.split()), set(b.split())
    if tokens_a and tokens_b:
        jaccard = len(tokens_a & tokens_b) / len(tokens_a | tokens_b)
        if jaccard >= 0.6:
            return True
    return SequenceMatcher(None, a, b).ratio() >= MERCHANT_SIMILARITY_THRESHOLD


def _expense_date(expense: Expense) -> Optional[date]:
    if expense.invoice_date:
        try:
            return date.fromisoformat(str(expense.invoice_date)[:10])
        except ValueError:
            pass
    created = expense.created_at
    if isinstance(created, datetime):
        return created.date()
    return None


def amount_tolerance(amount: float) -> float:
    return max(FUZZY_AMOUNT_ABSOLUTE_TOLERANCE, abs(amount) * FUZZY_AMOUNT_RELATIVE_TOLERANCE)


def _earlier_filter(query, expense: Expense):
    query = query.filter(Expense.id != expense.id) if expense.id is not None else query
    if expense.id is not None:
        # The oldest record is the "original"; only earlier records can be originals.
        query = query.filter(Expense.id < expense.id)
    return query


def find_exact_duplicate(db: Session, expense: Expense) -> Optional[Expense]:
    if not expense.file_sha256:
        return None
    query = db.query(Expense).filter(Expense.file_sha256 == expense.file_sha256)
    return _earlier_filter(query, expense).order_by(Expense.id.asc()).first()


def find_fuzzy_duplicate(db: Session, expense: Expense) -> Optional[Expense]:
    amount = float(expense.amount_ttc or 0)
    if amount <= 0:
        return None
    tolerance = amount_tolerance(amount)
    own_date = _expense_date(expense)
    query = db.query(Expense).filter(
        Expense.currency == expense.currency,
        Expense.amount_ttc >= amount - tolerance,
        Expense.amount_ttc <= amount + tolerance,
    )
    for candidate in _earlier_filter(query, expense).order_by(Expense.id.asc()).all():
        if not merchants_similar(expense.merchant, candidate.merchant):
            continue
        other_date = _expense_date(candidate)
        if own_date and other_date and abs((own_date - other_date).days) > FUZZY_DATE_WINDOW_DAYS:
            continue
        return candidate
    return None


def _policy_applies(policy: SpendPolicy, expense: Expense) -> bool:
    if not policy.is_active:
        return False
    if (policy.currency or "").upper() != (expense.currency or "").upper():
        return False
    if policy.category and policy.category.strip().lower() != (expense.category or "").lower():
        return False
    return True


def _severity(policy: SpendPolicy) -> str:
    return SEVERITY_BLOCKING if policy.block_on_violation else SEVERITY_WARNING


def evaluate_expense(db: Session, expense: Expense) -> PolicyEvaluation:
    """Run duplicate detection and every active SpendPolicy against an expense."""
    result = PolicyEvaluation()

    exact = find_exact_duplicate(db, expense)
    if exact is not None:
        result.duplicate_of_id = exact.id
        result.duplicate_confidence = 1.0
        result.duplicate_reason = f"Same file checksum (SHA-256) as expense #{exact.id}"
        result.flags.append(
            {
                "code": "exact_duplicate",
                "severity": SEVERITY_BLOCKING,
                "message": f"Exact duplicate of expense #{exact.id} (identical file checksum).",
            }
        )
    else:
        fuzzy = find_fuzzy_duplicate(db, expense)
        if fuzzy is not None:
            result.duplicate_of_id = fuzzy.id
            result.duplicate_confidence = FUZZY_DUPLICATE_CONFIDENCE
            result.duplicate_reason = (
                f"Similar merchant, amount within tolerance and invoice date within 48h "
                f"of expense #{fuzzy.id}"
            )
            result.flags.append(
                {
                    "code": "fuzzy_duplicate",
                    "severity": SEVERITY_WARNING,
                    "message": (
                        f"Possible duplicate of expense #{fuzzy.id} "
                        f"(similar merchant, amount and date)."
                    ),
                }
            )

    amount = float(expense.amount_ttc or 0)
    expense_day = _expense_date(expense)
    policies = db.query(SpendPolicy).filter(SpendPolicy.is_active.is_(True)).order_by(SpendPolicy.id).all()
    for policy in policies:
        if not _policy_applies(policy, expense):
            continue
        threshold = float(policy.max_amount) if policy.max_amount is not None else None

        if policy.require_receipt:
            if threshold is not None and amount > threshold and not expense.receipt_storage_key:
                result.flags.append(
                    {
                        "code": "missing_receipt",
                        "severity": _severity(policy),
                        "message": (
                            f"Receipt required above {threshold:,.0f} {policy.currency} "
                            f"({policy.name})."
                        ),
                    }
                )
        elif threshold is not None and amount > threshold:
            result.flags.append(
                {
                    "code": "over_category_limit",
                    "severity": _severity(policy),
                    "message": (
                        f"Amount exceeds the {threshold:,.0f} {policy.currency} limit "
                        f"({policy.name})."
                    ),
                }
            )

        if policy.flag_weekend and expense_day is not None and expense_day.weekday() >= 5:
            result.flags.append(
                {
                    "code": "weekend_spend",
                    "severity": SEVERITY_BLOCKING if policy.block_on_violation else SEVERITY_WARNING,
                    "message": f"Expense dated on a weekend ({expense_day.isoformat()}) ({policy.name}).",
                }
            )

    if expense.tax_mismatch_flag:
        result.flags.append(
            {
                "code": "tax_mismatch",
                "severity": SEVERITY_WARNING,
                "message": "HT + VAT does not match the TTC total.",
            }
        )

    # De-duplicate identical (code, message) pairs coming from overlapping policies.
    seen: set[tuple[str, str]] = set()
    unique_flags: list[dict[str, str]] = []
    for flag in result.flags:
        key = (flag["code"], flag["message"])
        if key not in seen:
            seen.add(key)
            unique_flags.append(flag)
    result.flags = unique_flags
    return result


def apply_policy_evaluation(db: Session, expense: Expense) -> PolicyEvaluation:
    """Evaluate and persist flags/duplicate metadata on the expense (caller commits)."""
    evaluation = evaluate_expense(db, expense)
    expense.policy_flags = list(evaluation.flags)
    expense.duplicate_of_id = evaluation.duplicate_of_id
    expense.duplicate_confidence = evaluation.duplicate_confidence
    expense.duplicate_reason = evaluation.duplicate_reason
    return evaluation


def blocking_detail(evaluation: PolicyEvaluation) -> dict[str, Any]:
    return {
        "message": "Approval blocked by policy. Provide override_policy_blocks=true and an override_reason to proceed.",
        "blocking_flags": evaluation.blocking_flags,
    }
