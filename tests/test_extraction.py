import httpx
from fastapi.testclient import TestClient

from main import app
from services.ai_extractor import DEMO_NOTICE, MAX_UPLOAD_SIZE_BYTES


def test_extract_receipt_demo_fallback_without_api_key(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "anthropic")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")
    monkeypatch.delenv("DEFAULT_CURRENCY", raising=False)

    client = TestClient(app)
    files = {"receipt": ("receipt.jpg", b"fake-image-bytes", "image/jpeg")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 200
    assert response.json() == {
        "merchant": "TotalEnergies Dakar",
        "amount": 45.5,
        "currency": "EUR",
        "category": "fuel",
        "account_code": "6061",
        "confidence_score": 0.98,
        "mode": "demo",
        "provider": "demo",
        "notice": DEMO_NOTICE,
    }


def test_extract_receipt_accepts_pdf_and_webp(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "demo")
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")

    client = TestClient(app)
    pdf_res = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("peage_a1.pdf", b"%PDF-1.4 fake", "application/pdf")},
    )
    assert pdf_res.status_code == 200
    assert pdf_res.json()["category"] == "toll"
    assert pdf_res.json()["account_code"] == "6251"
    assert pdf_res.json()["mode"] == "demo"

    webp_res = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("garage_facture.webp", b"RIFF....WEBP", "image/webp")},
    )
    assert webp_res.status_code == 200
    assert webp_res.json()["category"] == "maintenance"
    assert webp_res.json()["account_code"] == "6155"


def test_extract_receipt_rejects_unsupported_mime_type():
    client = TestClient(app)
    files = {"receipt": ("notes.txt", b"hello world", "text/plain")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 415


def test_extract_receipt_rejects_empty_file():
    client = TestClient(app)
    files = {"receipt": ("empty.png", b"", "image/png")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 400


def test_extract_receipt_rejects_oversized_file():
    client = TestClient(app)
    oversized = b"x" * (MAX_UPLOAD_SIZE_BYTES + 1)
    files = {"receipt": ("huge.jpg", oversized, "image/jpeg")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 413


def test_extract_receipt_live_openai_provider(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-openai")

    async def fake_post(self, url, headers=None, json=None):
        assert url == "https://api.openai.com/v1/chat/completions"
        assert headers["Authorization"] == "Bearer sk-test-openai"
        request = httpx.Request("POST", url)
        return httpx.Response(
            200,
            request=request,
            json={
                "choices": [
                    {
                        "message": {
                            "content": (
                                '{"merchant":"Shell Express","amount":72.80,'
                                '"currency":"EUR","category":"fuel","confidence_score":0.94}'
                            )
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    client = TestClient(app)
    response = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("shell.png", b"png-bytes", "image/png")},
    )
    assert response.status_code == 200
    assert response.json() == {
        "merchant": "Shell Express",
        "amount": 72.8,
        "currency": "EUR",
        "category": "fuel",
        "account_code": "6061",
        "confidence_score": 0.94,
        "mode": "live",
        "provider": "openai",
        "notice": None,
    }


def test_extract_receipt_live_anthropic_provider(monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "anthropic")
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")

    async def fake_post(self, url, headers=None, json=None):
        assert url == "https://api.anthropic.com/v1/messages"
        assert headers["x-api-key"] == "sk-ant-test"
        request = httpx.Request("POST", url)
        return httpx.Response(
            200,
            request=request,
            json={
                "content": [
                    {
                        "type": "text",
                        "text": (
                            '```json\n{"merchant":"Vinci Autoroutes","amount":19.30,'
                            '"currency":"EUR","category":"toll","confidence_score":0.97}\n```'
                        ),
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    client = TestClient(app)
    response = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("vinci.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert response.status_code == 200
    assert response.json() == {
        "merchant": "Vinci Autoroutes",
        "amount": 19.3,
        "currency": "EUR",
        "category": "toll",
        "account_code": "6251",
        "confidence_score": 0.97,
        "mode": "live",
        "provider": "anthropic",
        "notice": None,
    }
