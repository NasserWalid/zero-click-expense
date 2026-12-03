import re
from dataclasses import dataclass
from datetime import date
from typing import Any, Optional

from schemas.api_schemas import ExpenseLineItemIn, get_default_currency

_NUMBER = r"(?:\d{1,3}(?:[ \u00a0\u202f.,]\d{3})+|\d+)(?:[.,]\d{1,2})?"
_XOF = r"(?:F\.?\s?CFA|FCFA|CFA|XOF|F(?![A-Za-z]))"
_XOF_STRICT = r"(?:F\.?\s?CFA|FCFA|CFA|XOF)"
_EUR = r"(?:€|EUR(?![A-Za-z])|euros?(?![A-Za-z]))"
_USD = r"(?:\$|USD(?![A-Za-z])|dollars?(?![A-Za-z]))"

_AMOUNT_AFTER = re.compile(
    rf"(?P<num>{_NUMBER})\s?(?P<cur>{_XOF}|{_EUR}|{_USD})", re.IGNORECASE
)
_AMOUNT_BEFORE = re.compile(
    rf"(?P<cur>{_XOF_STRICT}|{_EUR}|{_USD})\s?(?P<num>{_NUMBER})", re.IGNORECASE
)

_EXCLUDED_CONTEXT = re.compile(
    r"(frais|fees?|commission|solde|balance|disponible|available|tva|vat|tax|taxe|sub\s?-?total|sous\s?-?total)",
    re.IGNORECASE,
)
_PREFERRED_CONTEXT = re.compile(
    r"(total|montant|amount|ttc|paid|pay[eé]|paiement|payment|purchase|achat|sent|envoy[eé]|transfert|transfer|d[eé]bit)",
    re.IGNORECASE,
)
_TAX_CONTEXT = re.compile(r"(tva|vat|tax|taxe)", re.IGNORECASE)

_STOP = (
    r"(?=\s*(?:[.,;\n]|$)|\s+(?:le|on|ref|id|frais|fees?|solde|balance|via|sur|r[eé]ussi|"
    r"successful|completed|confirm\w*|effectu\w*)\b)"
)
_MERCHANT_STRICT = re.compile(
    r"(?:\b(?:à|chez|at|to|vers|from)\s+|receipt\s+from\s+|re[cç]u\s+de\s+|facture\s+de\s+|"
    r"invoice\s+from\s+|order\s+from\s+|merchant\s*[:\-]\s*|marchand\s*[:\-]\s*)"
    rf"(?P<m>[^.,;\n]{{2,50}}?){_STOP}",
    re.IGNORECASE,
)
_MERCHANT_FRENCH_A = re.compile(rf"\s+a\s+(?P<m>[^.,;\n]{{2,50}}?){_STOP}", re.IGNORECASE)

_REFERENCE = re.compile(
    r"\b(?:ID(?:\s+de\s+transaction)?|Ref(?:erence|[eé]rence)?|Transaction(?:\s+ID)?|"
    r"Invoice(?:\s+(?:No|Number|#))?|Facture(?:\s+N°)?|N°)(?=[\s:#])\s*[:#]?\s*"
    r"(?P<ref>[A-Za-z0-9][A-Za-z0-9._\-]{3,})",
    re.IGNORECASE,
)
_DATE_ISO = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")
_DATE_FULL = re.compile(r"\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b|\b(\d{2})\.(\d{2})\.(\d{4})\b")
_DATE_SHORT = re.compile(r"\b(\d{1,2})/(\d{1,2})\b")
_VAT_RATE = re.compile(r"(?:TVA|VAT|taxe?)[^\d\n]{0,12}(\d{1,2}(?:[.,]\d+)?)\s*%", re.IGNORECASE)

CATEGORY_KEYWORDS: list[tuple[str, tuple[str, ...]]] = [
    ("fuel", ("total", "shell", "station", "carburant", "essence", "gasoil", "gazole", "diesel", "fuel", "petrol", "ola energy", "oilibya", "star oil", "bp ")),
    ("toll", ("peage", "péage", "toll", "autoroute", "autoroutes")),
    ("telecom", ("orange", "sonatel", "expresso", "internet", "recharge", "forfait", "data", "telecom", "free ")),
    ("lodging", ("hotel", "hôtel", "radisson", "pullman", "airbnb", "auberge", "lodge", "resort")),
    ("meal", ("restaurant", "resto", "bistro", "bistrot", "cafe", "café", "pizza", "kfc", "dejeuner", "déjeuner", "repas", "lunch", "dinner")),
    ("office_supplies", ("papeterie", "bureau", "burotic", "staples", "office", "fourniture")),
    ("maintenance", ("garage", "pneu", "vidange", "mecanique", "mécanique", "atelier", "repair", "maintenance")),
]


@dataclass
class ParsedMessage:
    merchant: str
    invoice_number: Optional[str]
    invoice_date: str
    currency: str
    amount_ttc: float
    tax_rate: Optional[float]
    tax_amount: Optional[float]
    category: str
    payment_method: str
    provider: str
    parsed_by: str
    confidence_score: float
    field_confidences: dict[str, float]
    line_items: list[ExpenseLineItemIn]


def parse_number(raw: str) -> float:
    compact = raw.replace("\u00a0", " ").replace("\u202f", " ").replace(" ", "").strip()
    if "," in compact and "." in compact:
        if compact.rfind(",") > compact.rfind("."):
            compact = compact.replace(".", "").replace(",", ".")
        else:
            compact = compact.replace(",", "")
    elif "," in compact or "." in compact:
        separator = "," if "," in compact else "."
        parts = compact.split(separator)
        if len(parts) > 2:
            compact = "".join(parts)
        elif len(parts[1]) == 3 and 1 <= len(parts[0]) <= 3:
            compact = "".join(parts)
        else:
            compact = f"{parts[0]}.{parts[1]}"
    return float(compact)


def _currency_code(token: str) -> str:
    upper = token.upper().replace(" ", "").replace(".", "")
    if upper in {"€", "EUR", "EURO", "EUROS"}:
        return "EUR"
    if upper in {"$", "USD", "DOLLAR", "DOLLARS"}:
        return "USD"
    return "XOF"


def _sentence_context(text: str, position: int) -> str:
    """Up to 28 chars before `position`, truncated at the last sentence/line boundary."""
    window = text[max(0, position - 28) : position]
    return re.split(r"[.;]\s|\n", window)[-1]


def _find_amounts(text: str) -> list[dict[str, Any]]:
    found: list[dict[str, Any]] = []
    for pattern in (_AMOUNT_AFTER, _AMOUNT_BEFORE):
        for match in pattern.finditer(text):
            try:
                value = parse_number(match.group("num"))
            except ValueError:
                continue
            found.append(
                {
                    "start": match.start(),
                    "end": match.end(),
                    "value": value,
                    "currency": _currency_code(match.group("cur")),
                    "context": _sentence_context(text, match.start()),
                }
            )
    found.sort(key=lambda item: item["start"])
    deduped: list[dict[str, Any]] = []
    for item in found:
        if deduped and item["start"] < deduped[-1]["end"]:
            continue
        deduped.append(item)
    return deduped


def _pick_primary_amount(amounts: list[dict[str, Any]]) -> Optional[dict[str, Any]]:
    candidates = [a for a in amounts if a["value"] > 0 and not _EXCLUDED_CONTEXT.search(a["context"])]
    if not candidates:
        return None
    for item in candidates:
        if _PREFERRED_CONTEXT.search(item["context"]):
            return item
    return candidates[0]


def _detect_provider(text: str) -> str:
    lower = text.lower()
    if re.search(r"\bwave\b", lower):
        return "wave"
    if re.search(r"orange\s*money|\bom\b", lower):
        return "orange_money"
    if re.search(r"\b(card|carte|cb|visa|mastercard|ending|purchase|achat|debit|débit)\b", lower):
        return "bank_sms"
    return "email"


def _extract_merchant(text: str, search_from: int) -> tuple[Optional[str], bool]:
    """Return (merchant, is_confident)."""
    for start in (search_from, 0):
        match = _MERCHANT_STRICT.search(text, start)
        if match:
            return _clean_merchant(match.group("m")), True
    if re.search(r"paiement|vous avez|effectu|r[eé]ussi", text, re.IGNORECASE):
        match = _MERCHANT_FRENCH_A.search(text, search_from)
        if match:
            return _clean_merchant(match.group("m")), True
    return None, False


def _clean_merchant(raw: str) -> str:
    return re.sub(r"\s+", " ", raw).strip(" -:'\"")


def _looks_like_phone(value: str) -> bool:
    digits = re.sub(r"\D", "", value)
    return len(digits) >= 8 and len(digits) / max(1, len(value.replace(" ", ""))) > 0.7


def _extract_date(text: str) -> tuple[str, bool]:
    iso = _DATE_ISO.search(text)
    if iso:
        try:
            return date(int(iso.group(1)), int(iso.group(2)), int(iso.group(3))).isoformat(), True
        except ValueError:
            pass
    for match in _DATE_FULL.finditer(text):
        groups = [g for g in match.groups() if g is not None]
        try:
            return date(int(groups[2]), int(groups[1]), int(groups[0])).isoformat(), True
        except ValueError:
            continue
    for match in _DATE_SHORT.finditer(text):
        try:
            return date(date.today().year, int(match.group(2)), int(match.group(1))).isoformat(), True
        except ValueError:
            continue
    return date.today().isoformat(), False


def _classify_category(merchant: str, text: str) -> tuple[str, bool]:
    def match(haystack: str) -> Optional[str]:
        padded = haystack.lower() + " "
        for category, keywords in CATEGORY_KEYWORDS:
            if any(keyword in padded for keyword in keywords):
                return category
        return None

    by_merchant = match(merchant)
    if by_merchant:
        return by_merchant, True
    stripped = re.sub(r"orange\s*money|\btotal\b", " ", text, flags=re.IGNORECASE)
    by_text = match(stripped)
    if by_text:
        return by_text, True
    return "other", False


PROVIDER_LABELS = {
    "wave": "Wave Payment",
    "orange_money": "Orange Money Transfer",
    "bank_sms": "Card Purchase",
    "email": "Email Receipt",
}


def parse_message_deterministic(text: str) -> Optional[ParsedMessage]:
    """Regex-based parser for Wave, Orange Money, bank/card SMS and emailed receipt text."""
    cleaned = text.strip()
    if not cleaned:
        return None

    amounts = _find_amounts(cleaned)
    primary = _pick_primary_amount(amounts)
    if primary is None:
        return None

    provider = _detect_provider(cleaned)
    merchant, merchant_confident = _extract_merchant(cleaned, primary["end"])
    if not merchant or _looks_like_phone(merchant):
        merchant_confident = False
        merchant = PROVIDER_LABELS.get(provider, "Message Payment")

    invoice_date, date_found = _extract_date(cleaned)
    reference = _REFERENCE.search(cleaned)
    invoice_number = reference.group("ref").rstrip(".") if reference else None

    tax_amount: Optional[float] = None
    for item in amounts:
        if item is not primary and _TAX_CONTEXT.search(item["context"]) and 0 < item["value"] < primary["value"]:
            tax_amount = item["value"]
            break
    rate_match = _VAT_RATE.search(cleaned)
    tax_rate = parse_number(rate_match.group(1)) if rate_match else None

    category, category_found = _classify_category(merchant, cleaned)
    payment_method = {"wave": "mobile_money", "orange_money": "mobile_money", "bank_sms": "card"}.get(
        provider, "other"
    )

    confidences = {
        "merchant": 0.9 if merchant_confident else 0.6,
        "invoice_number": 0.9 if invoice_number else 0.5,
        "invoice_date": 0.92 if date_found else 0.65,
        "amount_ht": 0.9 if tax_amount is not None else 0.7,
        "tax_amount": 0.9 if tax_amount is not None else 0.65,
        "amount_ttc": 0.96,
        "category": 0.84 if category_found else 0.6,
    }
    overall = round(sum(confidences.values()) / len(confidences), 4)

    return ParsedMessage(
        merchant=merchant,
        invoice_number=invoice_number,
        invoice_date=invoice_date,
        currency=primary["currency"],
        amount_ttc=round(primary["value"], 2),
        tax_rate=tax_rate,
        tax_amount=tax_amount,
        category=category,
        payment_method=payment_method,
        provider=provider,
        parsed_by="deterministic",
        confidence_score=overall,
        field_confidences=confidences,
        line_items=[],
    )


def parsed_from_ai_payload(payload: dict[str, Any], original_text: str) -> Optional[ParsedMessage]:
    """Convert a validated AI JSON payload into a ParsedMessage (live-mode fallback)."""
    from services.ai_extractor import _normalize_field_confidences, _normalize_line_items, _normalize_payment_method

    try:
        amount = round(float(payload.get("amount_ttc", payload.get("amount", 0))), 2)
    except (TypeError, ValueError):
        return None
    if amount <= 0:
        return None

    default_currency = get_default_currency()
    raw_currency = str(payload.get("currency") or default_currency).strip().upper()
    currency = raw_currency if len(raw_currency) == 3 and raw_currency.isalpha() else default_currency
    category = str(payload.get("category") or "other").strip().lower() or "other"
    merchant = str(payload.get("merchant") or "").strip() or PROVIDER_LABELS["email"]
    confidence = max(0.0, min(1.0, float(payload.get("confidence_score", 0.85) or 0.85)))
    invoice_date = str(payload.get("invoice_date") or "").strip()[:10] or date.today().isoformat()
    tax_rate = payload.get("tax_rate")
    tax_amount = payload.get("tax_amount")
    return ParsedMessage(
        merchant=merchant,
        invoice_number=(str(payload["invoice_number"]).strip() or None) if payload.get("invoice_number") else None,
        invoice_date=invoice_date,
        currency=currency,
        amount_ttc=amount,
        tax_rate=float(tax_rate) if tax_rate is not None else None,
        tax_amount=float(tax_amount) if tax_amount is not None else None,
        category=category,
        payment_method=_normalize_payment_method(payload.get("payment_method")).value,
        provider="ai",
        parsed_by="ai",
        confidence_score=confidence,
        field_confidences=_normalize_field_confidences(payload.get("field_confidences"), confidence),
        line_items=_normalize_line_items(payload.get("line_items"), "", 0.0),
    )
