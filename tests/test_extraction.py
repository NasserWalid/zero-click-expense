import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import Base, configure_sqlite, get_db, seed_default_records
from main import app
from services.ai_extractor import DEMO_NOTICE, MAX_UPLOAD_SIZE_BYTES
from tests.conftest import authenticate_as_admin


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "receipts"))
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    event.listen(engine, "connect", configure_sqlite)
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    db = factory()
    seed_default_records(db, seed_demo_expenses=False)
    db.close()

    def override_get_db():
        session = factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    test_client = TestClient(app)
    authenticate_as_admin(test_client)
    yield test_client
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


def test_extract_receipt_demo_fallback_without_api_key(client, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "anthropic")
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("DEFAULT_CURRENCY", raising=False)
    monkeypatch.delenv("DEFAULT_ACCOUNTING_STANDARD", raising=False)

    files = {"receipt": ("fuel_receipt.jpg", b"fake-jpeg-bytes", "image/jpeg")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 200
    body = response.json()
    assert body["merchant"] == "TotalEnergies Dakar"
    assert body["currency"] == "XOF"
    assert body["amount_ttc"] == 45500.0
    assert body["amount_ht"] == 38559.32
    assert body["tax_amount"] == 6940.68
    assert body["tax_mismatch_flag"] is False
    assert body["account_code"] == "605300"
    assert body["accounting_standard"] == "SYSCOHADA"
    assert body["mode"] == "demo"
    assert body["provider"] == "demo"
    assert body["notice"] == DEMO_NOTICE
    assert len(body["line_items"]) >= 1
    assert any(score < 0.80 for score in body["field_confidences"].values())
    assert body["receipt_url"].startswith("/api/v1/receipts/")


def test_extract_receipt_accepts_pdf_and_webp_with_varied_scenarios(client, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "demo")

    pdf_res = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("office_paper_invoice.pdf", b"%PDF-1.4 fake", "application/pdf")},
    )
    assert pdf_res.status_code == 200
    pdf_body = pdf_res.json()
    assert pdf_body["category"] == "office_supplies"
    assert pdf_body["account_code"] == "604700"
    assert pdf_body["mime_type"] == "application/pdf"
    assert len(pdf_body["line_items"]) == 2

    webp_res = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("client_meal.webp", b"RIFF....WEBP", "image/webp")},
    )
    assert webp_res.status_code == 200
    webp_body = webp_res.json()
    assert webp_body["category"] == "meal"
    assert webp_body["account_code"] == "636000"
    assert webp_body["payment_method"] == "mobile_money"


def test_extract_receipt_rejects_unsupported_mime_type(client):
    files = {"receipt": ("notes.txt", b"hello world", "text/plain")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 415


def test_extract_receipt_rejects_empty_file(client):
    files = {"receipt": ("empty.png", b"", "image/png")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 400


def test_extract_receipt_rejects_oversized_file(client):
    oversized = b"x" * (MAX_UPLOAD_SIZE_BYTES + 1)
    files = {"receipt": ("huge.jpg", oversized, "image/jpeg")}
    response = client.post("/api/v1/expenses/extract", files=files)
    assert response.status_code == 413


def test_extract_receipt_live_openai_provider(client, monkeypatch):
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
                                '{"merchant":"Shell Express","invoice_number":"SH-882",'
                                '"invoice_date":"2026-11-29","currency":"EUR",'
                                '"amount_ht":60.00,"tax_rate":20.0,"tax_amount":12.00,'
                                '"amount_ttc":72.00,"category":"fuel","payment_method":"card",'
                                '"confidence_score":0.94,'
                                '"field_confidences":{"merchant":0.97,"amount_ttc":0.98,"tax_amount":0.91},'
                                '"line_items":[{"description":"Unleaded 95","quantity":40,"unit_price":1.5,"tax_rate":20,"line_total":60.0}]}'
                            )
                        }
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    response = client.post(
        "/api/v1/expenses/extract?accounting_standard=PCG",
        files={"receipt": ("shell.png", b"png-bytes", "image/png")},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["merchant"] == "Shell Express"
    assert body["invoice_number"] == "SH-882"
    assert body["amount_ht"] == 60.0
    assert body["tax_amount"] == 12.0
    assert body["amount_ttc"] == 72.0
    assert body["account_code"] == "606100"
    assert body["accounting_standard"] == "PCG"
    assert body["mode"] == "live"
    assert body["provider"] == "openai"
    assert body["notice"] is None
    assert len(body["line_items"]) == 1


def test_extract_receipt_live_anthropic_provider(client, monkeypatch):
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
                            '```json\n{"merchant":"Sonatel Orange Business","invoice_number":"SN-42",'
                            '"invoice_date":"2026-11-28","currency":"XOF",'
                            '"amount_ht":50000,"tax_rate":18,"tax_amount":9000,"amount_ttc":59000,'
                            '"category":"telecom","payment_method":"bank_transfer","confidence_score":0.95}\n```'
                        ),
                    }
                ]
            },
        )

    monkeypatch.setattr(httpx.AsyncClient, "post", fake_post)

    response = client.post(
        "/api/v1/expenses/extract?accounting_standard=SYSCOHADA",
        files={"receipt": ("sonatel.pdf", b"%PDF-1.4", "application/pdf")},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["merchant"] == "Sonatel Orange Business"
    assert body["account_code"] == "628100"
    assert body["cost_center"] == "ADMIN-IT"
    assert body["accounting_standard"] == "SYSCOHADA"
    assert body["mode"] == "live"
    assert body["provider"] == "anthropic"
    assert body["notice"] is None
