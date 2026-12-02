import asyncio
import base64
import json
import os
import re
from typing import Any, Optional

import httpx

from models.domain import resolve_account_code
from schemas.api_schemas import ExtractionMode, ExtractionResponse, get_default_currency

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
    "Extract receipt details and reply with ONLY a valid JSON object containing these keys: "
    '"merchant" (string), '
    '"amount" (positive number, total TTC), '
    '"currency" (3-letter ISO 4217 code such as EUR or XOF), '
    '"category" (one of: fuel, toll, maintenance, lodging, meal, other), '
    '"confidence_score" (float between 0.0 and 1.0). '
    "Do not include any markdown or explanation."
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


def _build_response(
    payload: dict[str, Any],
    *,
    provider: str,
    mode: ExtractionMode,
    notice: Optional[str] = None,
) -> ExtractionResponse:
    default_currency = get_default_currency()
    merchant = str(payload.get("merchant") or "Unknown Merchant").strip() or "Unknown Merchant"

    raw_amount = payload.get("amount", 0)
    amount = round(float(raw_amount), 2)
    if amount <= 0:
        raise ValueError("Extracted amount must be greater than zero")

    raw_currency = str(payload.get("currency") or default_currency).strip().upper()
    currency = raw_currency if len(raw_currency) == 3 and raw_currency.isalpha() else default_currency

    category = str(payload.get("category") or "other").strip().lower() or "other"
    account_code = resolve_account_code(category)

    raw_confidence = payload.get("confidence_score", 0.85)
    confidence = max(0.0, min(1.0, round(float(raw_confidence), 4)))

    return ExtractionResponse(
        merchant=merchant,
        amount=amount,
        currency=currency,
        category=category,
        account_code=account_code,
        confidence_score=confidence,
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
        content_type: str = "image/jpeg",
        filename: str = "receipt.jpg",
    ) -> ExtractionResponse:
        provider, mode = resolve_ai_runtime()

        if mode == ExtractionMode.live and provider == "anthropic":
            return await self._extract_with_anthropic(file_bytes, content_type)
        if mode == ExtractionMode.live and provider == "openai":
            return await self._extract_with_openai(file_bytes, content_type, filename)
        return await self._extract_demo(filename)

    async def _extract_demo(self, filename: str) -> ExtractionResponse:
        delay = float(os.getenv("DEMO_DELAY_SECONDS", "0.15"))
        if delay > 0:
            await asyncio.sleep(delay)

        lower_name = filename.lower()
        if any(k in lower_name for k in ("peage", "péage", "toll", "autoroute")):
            sample = {
                "merchant": "Autoroutes du Sud",
                "amount": 18.40,
                "category": "toll",
                "confidence_score": 0.95,
            }
        elif any(k in lower_name for k in ("atelier", "garage", "maint", "pneu", "repar")):
            sample = {
                "merchant": "Garage Central Flotte",
                "amount": 249.00,
                "category": "maintenance",
                "confidence_score": 0.92,
            }
        elif any(k in lower_name for k in ("hotel", "hôtel", "lodg", "heberg")):
            sample = {
                "merchant": "Hôtel des Voyageurs",
                "amount": 112.00,
                "category": "lodging",
                "confidence_score": 0.94,
            }
        elif any(k in lower_name for k in ("resto", "repas", "meal", "dejeuner", "lunch")):
            sample = {
                "merchant": "Bistrot de la Gare",
                "amount": 28.90,
                "category": "meal",
                "confidence_score": 0.86,
            }
        else:
            sample = {
                "merchant": "TotalEnergies Dakar",
                "amount": 45.50,
                "category": "fuel",
                "confidence_score": 0.98,
            }

        return _build_response(
            sample,
            provider="demo",
            mode=ExtractionMode.demo,
            notice=DEMO_NOTICE,
        )

    async def _extract_with_anthropic(
        self,
        file_bytes: bytes,
        content_type: str,
    ) -> ExtractionResponse:
        api_key = os.getenv("ANTHROPIC_API_KEY", "").strip()
        model = os.getenv("ANTHROPIC_MODEL", "claude-3-5-sonnet-latest")
        encoded = base64.b64encode(file_bytes).decode("ascii")

        block_type = "document" if content_type == "application/pdf" else "image"
        body = {
            "model": model,
            "max_tokens": 512,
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
        parsed = _parse_json_object("\n".join(text_chunks))
        return _build_response(parsed, provider="anthropic", mode=ExtractionMode.live)

    async def _extract_with_openai(
        self,
        file_bytes: bytes,
        content_type: str,
        filename: str,
    ) -> ExtractionResponse:
        api_key = os.getenv("OPENAI_API_KEY", "").strip()
        model = os.getenv("OPENAI_MODEL", "gpt-4o-mini")
        encoded = base64.b64encode(file_bytes).decode("ascii")
        data_uri = f"data:{content_type};base64,{encoded}"

        if content_type == "application/pdf":
            media_block: dict[str, Any] = {
                "type": "file",
                "file": {
                    "filename": filename,
                    "file_data": data_uri,
                },
            }
        else:
            media_block = {
                "type": "image_url",
                "image_url": {"url": data_uri},
            }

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
        parsed = _parse_json_object(content)
        return _build_response(parsed, provider="openai", mode=ExtractionMode.live)
