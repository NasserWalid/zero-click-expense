import os
from dataclasses import dataclass
from typing import Optional

from sqlalchemy.orm import Session


@dataclass(frozen=True)
class AccountDefinition:
    code: str
    label: str
    category: str
    default_tax_rate: float
    is_tax_account: bool = False


@dataclass(frozen=True)
class ImputationResult:
    accounting_standard: str
    account_code: str
    account_label: str
    default_tax_rate: float
    cost_center: Optional[str] = None
    matched_rule_id: Optional[int] = None
    matched_rule_name: Optional[str] = None


SUPPORTED_STANDARDS: tuple[str, ...] = ("SYSCOHADA", "PCG")

CHARTS_OF_ACCOUNTS: dict[str, list[AccountDefinition]] = {
    "SYSCOHADA": [
        AccountDefinition("605300", "Non-stockable Supplies / Fuel", "fuel", 18.0),
        AccountDefinition("625100", "Travel & Business Transport", "toll", 18.0),
        AccountDefinition("624100", "Vehicle Maintenance & Repairs", "maintenance", 18.0),
        AccountDefinition("628100", "Telecommunications", "telecom", 18.0),
        AccountDefinition("604700", "Office Supplies", "office_supplies", 18.0),
        AccountDefinition("636000", "Meals & Client Reception", "meal", 18.0),
        AccountDefinition("625600", "Lodging & Accommodation", "lodging", 18.0),
        AccountDefinition("658000", "Miscellaneous Operating Expenses", "other", 18.0),
        AccountDefinition("445200", "Recoverable VAT on Purchases", "vat", 0.0, is_tax_account=True),
    ],
    "PCG": [
        AccountDefinition("606100", "Non-stockable Supplies / Fuel", "fuel", 20.0),
        AccountDefinition("625100", "Travel & Tolls", "toll", 20.0),
        AccountDefinition("615500", "Vehicle Maintenance & Repairs", "maintenance", 20.0),
        AccountDefinition("626000", "Postal & Telecommunications", "telecom", 20.0),
        AccountDefinition("606400", "Administrative & Office Supplies", "office_supplies", 20.0),
        AccountDefinition("625600", "Meals, Lodging & Missions", "meal", 10.0),
        AccountDefinition("625700", "Receptions & Client Hospitality", "lodging", 10.0),
        AccountDefinition("628800", "Other External Services", "other", 20.0),
        AccountDefinition("445660", "Deductible VAT on Goods & Services", "vat", 0.0, is_tax_account=True),
    ],
}

TAX_MISMATCH_TOLERANCE = 0.02


def get_default_accounting_standard() -> str:
    raw = os.getenv("DEFAULT_ACCOUNTING_STANDARD", "SYSCOHADA").strip().upper()
    return raw if raw in SUPPORTED_STANDARDS else "SYSCOHADA"


def normalize_standard(standard: Optional[str]) -> str:
    if not standard:
        return get_default_accounting_standard()
    cleaned = standard.strip().upper()
    return cleaned if cleaned in SUPPORTED_STANDARDS else get_default_accounting_standard()


def get_account_label(account_code: str, standard: Optional[str] = None) -> str:
    std = normalize_standard(standard)
    for account in CHARTS_OF_ACCOUNTS[std]:
        if account.code == account_code:
            return account.label
    for other_std, accounts in CHARTS_OF_ACCOUNTS.items():
        if other_std == std:
            continue
        for account in accounts:
            if account.code == account_code:
                return account.label
    return "Custom Expense Account"


def _default_account_for_category(category: str, standard: str) -> AccountDefinition:
    cat = (category or "other").strip().lower()
    chart = CHARTS_OF_ACCOUNTS[standard]
    for account in chart:
        if account.category == cat and not account.is_tax_account:
            return account
    # Fallback to "other" account in the requested standard
    for account in chart:
        if account.category == "other":
            return account
    return chart[0]


def _matches_merchant_pattern(merchant: str, pattern: Optional[str]) -> bool:
    if not pattern or not merchant:
        return False
    merchant_lower = merchant.strip().lower()
    tokens = [token.strip().lower() for token in pattern.split("|") if token.strip()]
    return any(token in merchant_lower for token in tokens)


def resolve_imputation(
    merchant: str,
    category: str,
    standard: Optional[str] = None,
    db: Optional[Session] = None,
) -> ImputationResult:
    """
    Resolve accounting code, label, default VAT rate, and cost center:
    1. Active AccountingRule matching merchant_pattern (ordered by priority DESC, id ASC)
    2. Active AccountingRule matching category with empty merchant_pattern (priority DESC, id ASC)
    3. Built-in SYSCOHADA / PCG chart mapping
    """
    std = normalize_standard(standard)
    cat = (category or "other").strip().lower()

    if db is not None:
        from models.domain import AccountingRule

        active_rules = (
            db.query(AccountingRule)
            .filter(
                AccountingRule.accounting_standard == std,
                AccountingRule.is_active.is_(True),
            )
            .order_by(AccountingRule.priority.desc(), AccountingRule.id.asc())
            .all()
        )

        # First pass: merchant pattern match
        for rule in active_rules:
            if rule.merchant_pattern and _matches_merchant_pattern(merchant, rule.merchant_pattern):
                return ImputationResult(
                    accounting_standard=std,
                    account_code=rule.account_code,
                    account_label=rule.account_label,
                    default_tax_rate=float(rule.default_tax_rate or 0.0),
                    cost_center=rule.cost_center,
                    matched_rule_id=rule.id,
                    matched_rule_name=rule.name,
                )

        # Second pass: category-only fallback rule
        for rule in active_rules:
            if not rule.merchant_pattern and rule.category and rule.category.strip().lower() == cat:
                return ImputationResult(
                    accounting_standard=std,
                    account_code=rule.account_code,
                    account_label=rule.account_label,
                    default_tax_rate=float(rule.default_tax_rate or 0.0),
                    cost_center=rule.cost_center,
                    matched_rule_id=rule.id,
                    matched_rule_name=rule.name,
                )

    account = _default_account_for_category(cat, std)
    return ImputationResult(
        accounting_standard=std,
        account_code=account.code,
        account_label=account.label,
        default_tax_rate=account.default_tax_rate,
    )


def compute_tax_check(
    amount_ht: Optional[float],
    tax_amount: Optional[float],
    amount_ttc: Optional[float],
) -> bool:
    """Return True if HT + VAT differs from TTC by more than 0.02."""
    if amount_ht is None or tax_amount is None or amount_ttc is None:
        return False
    return abs((float(amount_ht) + float(tax_amount)) - float(amount_ttc)) > TAX_MISMATCH_TOLERANCE


def compute_tax_breakdown(
    *,
    amount_ttc: float,
    amount_ht: Optional[float] = None,
    tax_rate: Optional[float] = None,
    tax_amount: Optional[float] = None,
) -> tuple[float, float, float, float, bool]:
    """
    Normalize (amount_ht, tax_rate, tax_amount, amount_ttc, tax_mismatch_flag).
    Preserves explicitly supplied values so intentional mismatches are flagged rather than hidden.
    """
    ttc = round(float(amount_ttc), 2)
    rate = round(float(tax_rate), 2) if tax_rate is not None else 0.0

    if amount_ht is not None and tax_amount is not None:
        ht = round(float(amount_ht), 2)
        tax = round(float(tax_amount), 2)
    elif amount_ht is not None:
        ht = round(float(amount_ht), 2)
        tax = round(ttc - ht, 2)
    elif tax_amount is not None:
        tax = round(float(tax_amount), 2)
        ht = round(ttc - tax, 2)
    elif rate > 0:
        ht = round(ttc / (1.0 + rate / 100.0), 2)
        tax = round(ttc - ht, 2)
    else:
        ht = ttc
        tax = 0.0

    mismatch = compute_tax_check(ht, tax, ttc)
    return ht, rate, tax, ttc, mismatch
