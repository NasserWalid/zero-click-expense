import re
from typing import Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from models.domain import AuditLog, Expense, SpendPolicy, User
from schemas.api_schemas import (
    AnalyticsSummaryResponse,
    AutomationMetrics,
    CategorySpendItem,
    CurrencyTotals,
    MonthlyTrendItem,
    PriorityAnomalyItem,
    SourceChannelItem,
    StatusCounts,
)

LOW_CONFIDENCE_THRESHOLD = 0.80
CURRENCY_ORDER = {"XOF": 0, "EUR": 1, "USD": 2}
MONTH_RE = re.compile(r"^\d{4}-\d{2}")


def _extract_flags(expense: Expense) -> Tuple[int, int, List[str]]:
    blocking = 0
    warning = 0
    messages: List[str] = []
    for raw in expense.policy_flags or []:
        if not isinstance(raw, dict):
            continue
        severity = raw.get("severity")
        msg = str(raw.get("message") or raw.get("code") or "Policy flag")
        if severity == "blocking":
            blocking += 1
            messages.append(msg)
        elif severity == "warning":
            warning += 1
    return blocking, warning, messages


def _resolve_month(expense: Expense) -> str:
    if expense.invoice_date and MONTH_RE.match(expense.invoice_date):
        return expense.invoice_date[:7]
    if expense.created_at is not None:
        return expense.created_at.strftime("%Y-%m")
    return "1970-01"


def _resolve_policy_cap(
    policies: List[SpendPolicy],
    *,
    category: str,
    currency: str,
) -> Optional[float]:
    cat_lower = category.lower()
    cur_upper = currency.upper()

    category_caps = [
        float(p.max_amount)
        for p in policies
        if p.is_active
        and not p.require_receipt
        and p.max_amount is not None
        and (p.currency or "").upper() == cur_upper
        and p.category
        and p.category.lower() == cat_lower
    ]
    if category_caps:
        return min(category_caps)

    global_caps = [
        float(p.max_amount)
        for p in policies
        if p.is_active
        and not p.require_receipt
        and p.max_amount is not None
        and (p.currency or "").upper() == cur_upper
        and not p.category
    ]
    if global_caps:
        return min(global_caps)

    return None


def build_analytics_summary(db: Session, current_user: User) -> AnalyticsSummaryResponse:
    """Compute executive analytics metrics directly from SQLAlchemy tables."""
    is_employee = current_user.role == "employee"
    scope = "personal" if is_employee else "global"

    expense_query = db.query(Expense)
    if is_employee:
        expense_query = expense_query.filter(Expense.user_id == current_user.id)
    expenses = expense_query.all()

    active_policies = db.query(SpendPolicy).filter(SpendPolicy.is_active.is_(True)).all()

    # Track expenses that were manually edited in audit_logs (`expense.updated`)
    expense_ids = [str(exp.id) for exp in expenses]
    edited_ids: set[str] = set()
    if expense_ids:
        edited_rows = (
            db.query(AuditLog.entity_id)
            .filter(
                AuditLog.entity_type == "expense",
                AuditLog.action == "expense.updated",
                AuditLog.entity_id.in_(expense_ids),
            )
            .distinct()
            .all()
        )
        edited_ids = {str(row[0]) for row in edited_rows if row[0] is not None}

    currency_acc: Dict[str, dict] = {}
    category_acc: Dict[Tuple[str, str], dict] = {}
    channel_acc: Dict[str, dict] = {}
    month_acc: Dict[Tuple[str, str], dict] = {}

    pending_count = 0
    approved_count = 0
    rejected_count = 0
    blocked_count = 0
    duplicate_count = 0
    tax_mismatch_count = 0

    straight_through_count = 0
    confidence_values: List[float] = []
    anomaly_candidates: List[Tuple[int, float, int, PriorityAnomalyItem]] = []

    for exp in expenses:
        cur = (exp.currency or "XOF").upper()
        ttc = float(exp.amount_ttc or exp.amount or 0.0)
        ht = float(exp.amount_ht or 0.0)
        vat = float(exp.tax_amount or 0.0)
        blocking, warning, blocking_messages = _extract_flags(exp)
        is_blocked = exp.status == "pending" and blocking > 0

        if cur not in currency_acc:
            currency_acc[cur] = {
                "approved_ttc": 0.0,
                "approved_vat": 0.0,
                "approved_count": 0,
                "pending_ttc": 0.0,
                "pending_count": 0,
                "blocked_ttc": 0.0,
                "total_ht": 0.0,
                "total_vat": 0.0,
                "expense_count": 0,
            }
        bucket = currency_acc[cur]
        bucket["expense_count"] += 1

        if exp.status == "approved":
            approved_count += 1
            bucket["approved_ttc"] += ttc
            bucket["approved_vat"] += vat
            bucket["approved_count"] += 1
            bucket["total_ht"] += ht
            bucket["total_vat"] += vat
            if str(exp.id) not in edited_ids:
                straight_through_count += 1
        elif exp.status == "rejected":
            rejected_count += 1
        else:
            pending_count += 1
            bucket["pending_ttc"] += ttc
            bucket["pending_count"] += 1
            bucket["total_ht"] += ht
            bucket["total_vat"] += vat
            if is_blocked:
                blocked_count += 1
                bucket["blocked_ttc"] += ttc

        if exp.duplicate_of_id is not None:
            duplicate_count += 1
        if exp.tax_mismatch_flag:
            tax_mismatch_count += 1
        if exp.confidence_score is not None:
            confidence_values.append(float(exp.confidence_score))

        # Category spend excludes rejected expenses
        if exp.status != "rejected":
            cat_key = ((exp.category or "other").lower(), cur)
            if cat_key not in category_acc:
                category_acc[cat_key] = {"total_ttc": 0.0, "count": 0}
            category_acc[cat_key]["total_ttc"] += ttc
            category_acc[cat_key]["count"] += 1

        # Source channel breakdown across all expenses in scope
        channel = exp.source_channel or "manual_upload"
        if channel not in channel_acc:
            channel_acc[channel] = {"count": 0, "total_ttc": 0.0}
        channel_acc[channel]["count"] += 1
        channel_acc[channel]["total_ttc"] += ttc

        # Monthly trend (exclude rejected to represent actual spend volume)
        if exp.status != "rejected":
            month_key = (_resolve_month(exp), cur)
            if month_key not in month_acc:
                month_acc[month_key] = {"total_ttc": 0.0, "count": 0}
            month_acc[month_key]["total_ttc"] += ttc
            month_acc[month_key]["count"] += 1

        # Priority anomalies: pending expenses needing urgent controller attention
        if exp.status == "pending":
            reasons: List[str] = []
            severity_rank = 0
            if blocking > 0:
                severity_rank += 100
                reasons.extend(blocking_messages[:2])
            if exp.duplicate_of_id is not None:
                severity_rank += 60
                dup_label = f"Potential duplicate of #{exp.duplicate_of_id}"
                if not any("duplicate" in r.lower() for r in reasons):
                    reasons.append(dup_label)
            if exp.tax_mismatch_flag:
                severity_rank += 40
                reasons.append("HT + VAT does not match TTC")
            if exp.confidence_score is not None and float(exp.confidence_score) < LOW_CONFIDENCE_THRESHOLD:
                severity_rank += 20
                reasons.append(f"Low AI confidence ({round(float(exp.confidence_score) * 100)}%)")

            if reasons:
                anomaly_candidates.append(
                    (
                        severity_rank,
                        ttc,
                        exp.id,
                        PriorityAnomalyItem(
                            id=exp.id,
                            merchant=exp.merchant,
                            amount_ttc=round(ttc, 2),
                            currency=cur,
                            category=exp.category,
                            invoice_date=exp.invoice_date,
                            confidence_score=exp.confidence_score,
                            tax_mismatch_flag=bool(exp.tax_mismatch_flag),
                            duplicate_of_id=exp.duplicate_of_id,
                            blocking_count=blocking,
                            warning_count=warning,
                            reasons=reasons,
                        ),
                    )
                )

    totals_by_currency = [
        CurrencyTotals(
            currency=cur,
            approved_ttc=round(data["approved_ttc"], 2),
            approved_vat=round(data["approved_vat"], 2),
            approved_count=data["approved_count"],
            pending_ttc=round(data["pending_ttc"], 2),
            pending_count=data["pending_count"],
            blocked_ttc=round(data["blocked_ttc"], 2),
            total_ht=round(data["total_ht"], 2),
            total_vat=round(data["total_vat"], 2),
            expense_count=data["expense_count"],
        )
        for cur, data in sorted(
            currency_acc.items(),
            key=lambda kv: (CURRENCY_ORDER.get(kv[0], 99), kv[0]),
        )
    ]

    total_reviewed = approved_count + rejected_count
    straight_through_rate_pct = (
        round((straight_through_count / total_reviewed) * 100.0, 1)
        if total_reviewed > 0
        else 0.0
    )
    avg_confidence_pct = (
        round((sum(confidence_values) / len(confidence_values)) * 100.0, 1)
        if confidence_values
        else 0.0
    )

    spend_by_category: List[CategorySpendItem] = []
    for (category, cur), data in category_acc.items():
        total_ttc = round(data["total_ttc"], 2)
        cap = _resolve_policy_cap(active_policies, category=category, currency=cur)
        utilization = round((total_ttc / cap) * 100.0, 1) if cap and cap > 0 else None
        spend_by_category.append(
            CategorySpendItem(
                category=category,
                currency=cur,
                total_ttc=total_ttc,
                count=data["count"],
                policy_cap=round(cap, 2) if cap is not None else None,
                cap_utilization_pct=utilization,
            )
        )
    spend_by_category.sort(key=lambda item: (-item.total_ttc, item.category, item.currency))

    by_source_channel = [
        SourceChannelItem(
            channel=channel,
            count=data["count"],
            total_ttc=round(data["total_ttc"], 2),
        )
        for channel, data in sorted(
            channel_acc.items(),
            key=lambda kv: (-kv[1]["count"], kv[0]),
        )
    ]

    monthly_trend = [
        MonthlyTrendItem(
            month=month,
            currency=cur,
            total_ttc=round(data["total_ttc"], 2),
            count=data["count"],
        )
        for (month, cur), data in sorted(
            month_acc.items(),
            key=lambda kv: (kv[0][0], CURRENCY_ORDER.get(kv[0][1], 99), kv[0][1]),
        )
    ]

    anomaly_candidates.sort(key=lambda item: (-item[0], -item[1], -item[2]))
    priority_anomalies = [item[3] for item in anomaly_candidates[:5]]

    return AnalyticsSummaryResponse(
        scope=scope,
        totals_by_currency=totals_by_currency,
        status_counts=StatusCounts(
            pending=pending_count,
            approved=approved_count,
            rejected=rejected_count,
            blocked_count=blocked_count,
            duplicate_count=duplicate_count,
            tax_mismatch_count=tax_mismatch_count,
        ),
        automation_metrics=AutomationMetrics(
            total_reviewed=total_reviewed,
            straight_through_count=straight_through_count,
            straight_through_rate_pct=straight_through_rate_pct,
            avg_confidence_pct=avg_confidence_pct,
        ),
        spend_by_category=spend_by_category,
        by_source_channel=by_source_channel,
        monthly_trend=monthly_trend,
        priority_anomalies=priority_anomalies,
    )
