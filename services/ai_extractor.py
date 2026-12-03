import asyncio
import base64
import json
import os
import re
from datetime import date
from typing import Any, Optional

import httpx
from sqlalchemy.orm import Session

from schemas.api_schemas import (
    AccountingStandard,
    ExpenseLineItemIn,
    ExtractionMode,
    ExtractionResponse,
    PaymentMethod,
    get_default_currency,
)
from services.accounting import (
    compute_tax_breakdown,
    get_default_accounting_standard,
    resolve_imputation,
)
from services.storage import StoredReceipt

ALLOWED_MIME_TYPES: frozenset[str] = frozenset(
    {
        "image/jpeg",
        "image/png",
        "image/webp",
        "application/pdf",
    }
)
MAX_UPLOAD_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB
DEMO_NOTICE = "Demo extraction mode active (no API key configured)"

EXTRACTION_PROMPT = (
    "Extract accounting receipt details and reply with ONLY a valid JSON object containing: "
    '"merchant" (string), '
    '"invoice_number" (string or null), '
    '"invoice_date" (YYYY-MM-DD string or null), '
    '"currency" (3-letter ISO 4217 code: XOF, EUR, or USD), '
    '"amount_ht" (number, subtotal excluding tax), '
    '"tax_rate" (number, VAT percentage e.g. 18 or 20), '
    '"tax_amount" (number, VAT amount), '
    '"amount_ttc" (positive number, grand total including tax), '
    '"category" (one of: fuel, toll, maintenance, telecom, office_supplies, meal, lodging, other), '
    '"payment_method" (one of: card, cash, bank_transfer, mobile_money, other), '
    '"line_items" (array of objects with description, quantity, unit_price, tax_rate, line_total), '
    '"confidence_score" (float 0.0-1.0), '
    '"field_confidences" (object mapping merchant, invoice_number, invoice_date, amount_ht, tax_amount, amount_ttc, category to floats 0.0-1.0). '
    "Return JSON only without markdown."
)


TEXT_EXTRACTION_PROMPT = (
    "The following is a payment notification (Wave, Orange Money, bank/card SMS or an emailed receipt). "
    "Reply with ONLY a valid JSON object containing: "
    '"merchant" (string), "invoice_number" (string or null), "invoice_date" (YYYY-MM-DD or null), '
    '"currency" (XOF, EUR or USD), "amount_ttc" (positive number: the amount actually paid, excluding fees), '
    '"amount_ht" (number or null), "tax_rate" (number or null), "tax_amount" (number or null), '
    '"category" (one of: fuel, toll, maintenance, telecom, office_supplies, meal, lodging, other), '
    '"payment_method" (one of: card, cash, bank_transfer, mobile_money, other), '
    '"confidence_score" (float 0.0-1.0), "field_confidences" (object of floats). No markdown.'
)


def resolve_ai_runtime() -> tuple[str, ExtractionMode]:
    """Return active (provider_name, mode) from environment configuration."""
    provider = os.getenv("AI_PROVIDER", "demo").strip().lower()
    anthropic_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
    openai_key = os.getenv("OPENAI_API_KEY", "").strip()

    if provider == "anthropic" and anthropic_key:
        return "anthropic", ExtractionMode.live
    if provider == "openai" and openai_key:
        return "openai", ExtractionMode.live
    return "demo", ExtractionMode.demo


def _parse_json_object(raw_text: str) -> dict[str, Any]:
    cleaned = raw_text.strip()
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", cleaned, re.DOTALL)
    if fenced:
        cleaned = fenced.group(1)
    else:
        brace_match = re.search(r"\{.*\}", cleaned, re.DOTALL)
        if brace_match:
            cleaned = brace_match.group(0)

    parsed = json.loads(cleaned)
    if not isinstance(parsed, dict):
        raise ValueError("AI provider did not return a JSON object")
    return parsed


def _normalize_payment_method(raw: Any) -> PaymentMethod:
    cleaned = str(raw or "card").strip().lower()
    try:
        return PaymentMethod(cleaned)
    except ValueError:
        return PaymentMethod.other


def _normalize_line_items(raw_items: Any, default_account_code: str, default_tax_rate: float) -> list[ExpenseLineItemIn]:
    if not isinstance(raw_items, list):
        return []
    result: list[ExpenseLineItemIn] = []
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        desc = str(item.get("description") or "").strip()
        if not desc:
            continue
        qty = max(0.01, float(item.get("quantity", 1.0) or 1.0))
        unit_price = max(0.0, round(float(item.get("unit_price", 0.0) or 0.0), 2))
        tax_rate = max(0.0, min(100.0, round(float(item.get("tax_rate", default_tax_rate) or 0.0), 2)))
        raw_total = item.get("line_total")
        line_total = round(float(raw_total), 2) if raw_total is not None else round(qty * unit_price, 2)
        result.append(
            ExpenseLineItemIn(
                description=desc,
                quantity=round(qty, 2),
                unit_price=unit_price,
                tax_rate=tax_rate,
                line_total=max(0.0, line_total),
                account_code=str(item.get("account_code") or default_account_code),
            )
        )
    return result


def _normalize_field_confidences(raw_map: Any, fallback: float) -> dict[str, float]:
    keys = (
        "merchant",
        "invoice_number",
        "invoice_date",
        "amount_ht",
        "tax_amount",
        "amount_ttc",
        "category",
    )
    if not isinstance(raw_map, dict):
        return {k: fallback for k in keys}
    cleaned: dict[str, float] = {}
    for key, val in raw_map.items():
        try:
            cleaned[str(key)] = max(0.0, min(1.0, round(float(val), 4)))
        except (TypeError, ValueError):
            continue
    for key in keys:
        cleaned.setdefault(key, fallback)
    return cleaned


def _build_extraction_response(
    payload: dict[str, Any],
    *,
    stored: StoredReceipt,
    provider: str,
    mode: ExtractionMode,
    standard: Optional[str] = None,
    db: Optional[Session] = None,
    notice: Optional[str] = None,
) -> ExtractionResponse:
    default_currency = get_default_currency()
    merchant = str(payload.get("merchant") or "Unknown Merchant").strip() or "Unknown Merchant"
    invoice_number = (
        str(payload["invoice_number"]).strip()
        if payload.get("invoice_number") is not None and str(payload["invoice_number"]).strip()
        else None
    )
    invoice_date = (
        str(payload["invoice_date"]).strip()[:10]
        if payload.get("invoice_date") is not None and str(payload["invoice_date"]).strip()
        else date.today().isoformat()
    )

    raw_currency = str(payload.get("currency") or default_currency).strip().upper()
    currency = raw_currency if len(raw_currency) == 3 and raw_currency.isalpha() else default_currency

    category = str(payload.get("category") or "other").strip().lower() or "other"
    imputation = resolve_imputation(
        merchant=merchant,
        category=category,
        standard=standard or get_default_accounting_standard(),
        db=db,
    )

    raw_ttc = payload.get("amount_ttc", payload.get("amount", 0))
    amount_ttc_in = round(float(raw_ttc), 2)
    if amount_ttc_in <= 0:
        raise ValueError("Extracted total amount must be greater than zero")

    raw_tax_rate = payload.get("tax_rate")
    tax_rate_in = float(raw_tax_rate) if raw_tax_rate is not None else imputation.default_tax_rate
    raw_ht = payload.get("amount_ht")
    raw_tax_amount = payload.get("tax_amount")

    amount_ht, tax_rate, tax_amount, amount_ttc, tax_mismatch = compute_tax_breakdown(
        amount_ttc=amount_ttc_in,
        amount_ht=float(raw_ht) if raw_ht is not None else None,
        tax_rate=tax_rate_in,
        tax_amount=float(raw_tax_amount) if raw_tax_amount is not None else None,
    )

    raw_confidence = payload.get("confidence_score", 0.88)
    confidence = max(0.0, min(1.0, round(float(raw_confidence), 4)))
    field_confidences = _normalize_field_confidences(payload.get("field_confidences"), confidence)
    line_items = _normalize_line_items(payload.get("line_items"), imputation.account_code, tax_rate)
    if not line_items:
        line_items = [
            ExpenseLineItemIn(
                description=f"{merchant} ({category})",
                quantity=1.0,
                unit_price=amount_ht,
                tax_rate=tax_rate,
                line_total=amount_ht,
                account_code=imputation.account_code,
            )
        ]

    return ExtractionResponse(
        merchant=merchant,
        invoice_number=invoice_number,
        invoice_date=invoice_date,
        currency=currency,
        amount_ht=amount_ht,
        tax_rate=tax_rate,
        tax_amount=tax_amount,
        amount_ttc=amount_ttc,
        amount=amount_ttc,
        tax_mismatch_flag=tax_mismatch,
        category=category,
        payment_method=_normalize_payment_method(payload.get("payment_method")),
        line_items=line_items,
        confidence_score=confidence,
        field_confidences=field_confidences,
        account_code=imputation.account_code,
        account_label=imputation.account_label,
        accounting_standard=AccountingStandard(imputation.accounting_standard),
        cost_center=imputation.cost_center,
        receipt_storage_key=stored.storage_key,
        receipt_url=stored.receipt_url,
        mime_type=stored.mime_type,
        file_size_bytes=stored.file_size_bytes,
        file_sha256=stored.file_sha256,
        mode=mode,
        provider=provider,
        notice=notice,
    )


class ReceiptAIParser:
    """Multi-provider AI receipt extractor with explicit demo fallback."""

    def __init__(self, timeout: float = 30.0) -> None:
        self.timeout = timeout

    async def extract_data_from_image(
        self,
        file_bytes: bytes,
        *,
        stored: StoredReceipt,
        content_type: str = "image/jpeg",
        filename: str = "receipt.jpg",
        accounting_standard: Optional[str] = None,
        db: Optional[Session] = None,
    ) -> ExtractionResponse:
        provider, mode = resolve_ai_runtime()

        if mode == ExtractionMode.live and provider == "anthropic":
            raw = await self._call_anthropic(file_bytes, content_type)
            return _build_extraction_response(
                raw,
                stored=stored,
                provider="anthropic",
                mode=ExtractionMode.live,
                standard=accounting_standard,
                db=db,
            )

        if mode == ExtractionMode.live and provider == "openai":
            raw = await self._call_openai(file_bytes, content_type, filename)
            return _build_extraction_response(
                raw,
                stored=stored,
                provider="openai",
                mode=ExtractionMode.live,
                standard=accounting_standard,
                db=db,
            )

        raw = await self._extract_demo(filename, stored.file_sha256)
        return _build_extraction_response(
            raw,
            stored=stored,
            provider="demo",
            mode=ExtractionMode.demo,
            standard=accounting_standard,
            db=db,
            notice=DEMO_NOTICE,
        )

    async def _extract_demo(self, filename: str, file_sha256: str) -> dict[str, Any]:
        delay = float(os.getenv("DEMO_DELAY_SECONDS", "0.1"))
        if delay > 0:
            await asyncio.sleep(delay)

        today = date.today().isoformat()
        short_ref = file_sha256[:6].upper()
        lower_name = filename.lower()

        scenarios: dict[str, dict[str, Any]] = {
            "fuel": {
                "merchant": "TotalEnergies Dakar",
                "invoice_number": f"TE-{short_ref}",
                "invoice_date": today,
                "currency": get_default_currency(),
                "amount_ht": 38559.32 if get_default_currency() == "XOF" else 38.56,
                "tax_rate": 18.0,
                "tax_amount": 6940.68 if get_default_currency() == "XOF" else 6.94,
                "amount_ttc": 45500.00 if get_default_currency() == "XOF" else 45.50,
                "category": "fuel",
                "payment_method": "card",
                "line_items": [
                    {
                        "description": "Diesel Excellium (50.0 L)",
                        "quantity": 50.0,
                        "unit_price": 771.19 if get_default_currency() == "XOF" else 0.77,
                        "tax_rate": 18.0,
                        "line_total": 38559.32 if get_default_currency() == "XOF" else 38.56,
                    }
                ],
                "confidence_score": 0.87,
                "field_confidences": {
                    "merchant": 0.98,
                    "invoice_number": 0.76,
                    "invoice_date": 0.93,
                    "amount_ht": 0.91,
                    "tax_amount": 0.73,
                    "amount_ttc": 0.98,
                    "category": 0.96,
                },
            },
            "office": {
                "merchant": "Papeterie Centrale Burotic",
                "invoice_number": f"BUR-{short_ref}",
                "invoice_date": today,
                "currency": get_default_currency(),
                "amount_ht": 62000.00 if get_default_currency() == "XOF" else 95.00,
                "tax_rate": 18.0,
                "tax_amount": 11160.00 if get_default_currency() == "XOF" else 17.10,
                "amount_ttc": 73160.00 if get_default_currency() == "XOF" else 112.10,
                "category": "office_supplies",
                "payment_method": "bank_transfer",
                "line_items": [
                    {
                        "description": "A4 Copy Paper Box (5 reams)",
                        "quantity": 4.0,
                        "unit_price": 12000.00 if get_default_currency() == "XOF" else 18.00,
                        "tax_rate": 18.0,
                        "line_total": 48000.00 if get_default_currency() == "XOF" else 72.00,
                    },
                    {
                        "description": "Laser Toner Cartridge Black",
                        "quantity": 1.0,
                        "unit_price": 14000.00 if get_default_currency() == "XOF" else 23.00,
                        "tax_rate": 18.0,
                        "line_total": 14000.00 if get_default_currency() == "XOF" else 23.00,
                    },
                ],
                "confidence_score": 0.85,
                "field_confidences": {
                    "merchant": 0.95,
                    "invoice_number": 0.72,
                    "invoice_date": 0.89,
                    "amount_ht": 0.92,
                    "tax_amount": 0.88,
                    "amount_ttc": 0.97,
                    "category": 0.77,
                },
            },
            "meal": {
                "merchant": "Le Lagon Client Bistro",
                "invoice_number": f"LAG-{short_ref}",
                "invoice_date": today,
                "currency": get_default_currency(),
                "amount_ht": 24500.00 if get_default_currency() == "XOF" else 42.00,
                "tax_rate": 18.0,
                "tax_amount": 4410.00 if get_default_currency() == "XOF" else 7.56,
                "amount_ttc": 28910.00 if get_default_currency() == "XOF" else 49.56,
                "category": "meal",
                "payment_method": "mobile_money",
                "line_items": [
                    {
                        "description": "Executive Client Lunch Menu",
                        "quantity": 2.0,
                        "unit_price": 10500.00 if get_default_currency() == "XOF" else 18.00,
                        "tax_rate": 18.0,
                        "line_total": 21000.00 if get_default_currency() == "XOF" else 36.00,
                    },
                    {
                        "description": "Mineral Water & Coffee Service",
                        "quantity": 2.0,
                        "unit_price": 1750.00 if get_default_currency() == "XOF" else 3.00,
                        "tax_rate": 18.0,
                        "line_total": 3500.00 if get_default_currency() == "XOF" else 6.00,
                    },
                ],
                "confidence_score": 0.83,
                "field_confidences": {
                    "merchant": 0.91,
                    "invoice_number": 0.68,
                    "invoice_date": 0.79,
                    "amount_ht": 0.87,
                    "tax_amount": 0.74,
                    "amount_ttc": 0.96,
                    "category": 0.89,
                },
            },
            "telecom": {
                "merchant": "Orange Sonatel Enterprise",
                "invoice_number": f"ORG-{short_ref}",
                "invoice_date": today,
                "currency": get_default_currency(),
                "amount_ht": 50000.00 if get_default_currency() == "XOF" else 75.00,
                "tax_rate": 18.0,
                "tax_amount": 9000.00 if get_default_currency() == "XOF" else 13.50,
                "amount_ttc": 59000.00 if get_default_currency() == "XOF" else 88.50,
                "category": "telecom",
                "payment_method": "bank_transfer",
                "line_items": [
                    {
                        "description": "Corporate 4G Fleet Telemetry Plan",
                        "quantity": 1.0,
                        "unit_price": 50000.00 if get_default_currency() == "XOF" else 75.00,
                        "tax_rate": 18.0,
                        "line_total": 50000.00 if get_default_currency() == "XOF" else 75.00,
                    }
                ],
                "confidence_score": 0.86,
                "field_confidences": {
                    "merchant": 0.97,
                    "invoice_number": 0.92,
                    "invoice_date": 0.88,
                    "amount_ht": 0.93,
                    "tax_amount": 0.75,
                    "amount_ttc": 0.98,
                    "category": 0.95,
                },
            },
        }

        if any(k in lower_name for k in ("office", "paper", "buro", "papet", "supply", "toner")):
            return scenarios["office"]
        if any(k in lower_name for k in ("meal", "lunch", "resto", "bistro", "dinner", "repas")):
            return scenarios["meal"]
        if any(k in lower_name for k in ("orange", "sonatel", "telecom", "fiber", "internet")):
            return scenarios["telecom"]
        if any(k in lower_name for k in ("fuel", "diesel", "total", "shell", "receipt")):
            return scenarios["fuel"]

        # Deterministic selection based on SHA-256 hash when filename is generic
        order = ("fuel", "office", "meal", "telecom")
        chosen_key = order[int(file_sha256[:2], 16) % len(order)]
        return scenarios[chosen_key]

    async def _call_anthropic(self, file_bytes: bytes, content_type: str) -> dict[str, Any]:
        api_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
        model = os.getenv("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest")
        encoded = base64.b64encode(file_bytes).decode("ascii")

        block_type = "document" if content_type == "application/pdf" else "image"
        body = {
            "model": model,
            "max_tokens": 1024,
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {
                            "type": block_type,
                            "source": {
                                "type": "base64",
                                "media_type": content_type,
                                "data": encoded,
                            },
                        },
                        {"type": "text", "text": EXTRACTION_PROMPT},
                    ],
                }
            ],
        }

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            response = await client.post(
                "https://api.anthropic.com/v1/messages",
                headers={
                    "x-api-key": api_key,
                    "anthropic-version": "2023-06-01",
                    "content-type": "application/json",
                },
                json=body,
            )
            response.raise_for_status()
            data = response.json()

        text_chunks = [
            block.get("text", "")
            for block in data.get("content", [])
            if isinstance(block, dict) and block.get("type") == "text"
        ]
        return _parse_json_object("\n".join(text_chunks))

    async def _call_openai(
        self,
        file_bytes: bytes,
        content_type: str,
        filename: str,
    ) -> dict[str, Any]:
        api_key = os.getenv("OPENAI_API_KEY", "").strip()
        model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
        encoded = base64.b64encode(file_bytes).decode("ascii")
        data_uri = f"data:{content_type};base64,{encoded}"

        if content_type == "application/pdf":
            media_block: dict[str, Any] = {
                "type": "file",
                "file": {"filename": filename, "file_data": data_uri},
            }
        else:
            media_block = {"type": "image_url", "image_url": {"url": data_uri}}

        body = {
            "model": model,
            "response_format": {"type": "json_object"},
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": EXTRACTION_PROMPT},
                        media_block,
                    ],
                }
            ],
        }

        async with httpx.AsyncClient(timeout=self.timeout) as client:
            response = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {api_key}",
                    "Content-Type": "application/json",
                },
                json=body,
            )
            response.raise_for_status()
            data = response.json()

        choices = data.get("choices", [])
        if not choices:
            raise ValueError("OpenAI response contained no choices")
        content = choices[0].get("message", {}).get("content", "")
        return _parse_json_object(content)

    async def extract_text_payload(self, text: str) -> Optional[dict[str, Any]]:
        """Live-mode fallback: structure a free-text message (SMS / email) with the AI provider.

        Returns None in demo mode so callers can report a clean parsing failure.
        """
        provider, mode = resolve_ai_runtime()
        if mode != ExtractionMode.live:
            return None

        prompt = (
            f"{TEXT_EXTRACTION_PROMPT}\n\nMessage:\n\"\"\"\n{text}\n\"\"\""
        )
        async with httpx.AsyncClient(timeout=self.timeout) as client:
            if provider == "anthropic":
                response = await client.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": os.getenv("ANTHROPIC_API_KEY", "").strip(),
                        "anthropic-version": "2023-06-01",
                        "content-type": "application/json",
                    },
                    json={
                        "model": os.getenv("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest"),
                        "max_tokens": 1024,
                        "messages": [{"role": "user", "content": prompt}],
                    },
                )
                response.raise_for_status()
                chunks = [
                    block.get("text", "")
                    for block in response.json().get("content", [])
                    if isinstance(block, dict) and block.get("type") == "text"
                ]
                return _parse_json_object("\n".join(chunks))

            response = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={
                    "Authorization": f"Bearer {os.getenv('OPENAI_API_KEY', '').strip()}",
                    "Content-Type": "application/json",
                },
                json={
                    "model": os.getenv("OPENAI_MODEL", "gpt-4o-mini"),
                    "response_format": {"type": "json_object"},
                    "messages": [{"role": "user", "content": prompt}],
                },
            )
            response.raise_for_status()
            choices = response.json().get("choices", [])
            if not choices:
                raise ValueError("OpenAI response contained no choices")
            return _parse_json_object(choices[0].get("message", {}).get("content", ""))
