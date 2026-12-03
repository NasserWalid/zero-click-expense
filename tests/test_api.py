import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import Base, configure_sqlite, get_db, seed_default_records
from main import app, parse_cors_origins
from models.domain import AccountingRule, Expense, User, Vehicle
from tests.conftest import authenticate_as_admin


@pytest.fixture()
def session_factory():
    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    event.listen(engine, "connect", configure_sqlite)
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)
    yield factory
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture()
def client(session_factory):
    db = session_factory()
    seed_default_records(db, seed_demo_expenses=False)
    db.close()

    def override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    test_client = TestClient(app)
    authenticate_as_admin(test_client)
    yield test_client
    app.dependency_overrides.clear()


@pytest.fixture()
def seeded(session_factory):
    db = session_factory()
    seed_default_records(db, seed_demo_expenses=False)
    user = db.query(User).first()
    vehicle = db.query(Vehicle).first()
    ids = {"user_id": user.id, "vehicle_id": vehicle.id}
    db.close()
    return ids


def test_health_reports_db_demo_mode_and_accounting_standard(client, monkeypatch):
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DEFAULT_CURRENCY", raising=False)
    monkeypatch.delenv("DEFAULT_ACCOUNTING_STANDARD", raising=False)

    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "database": "ok",
        "ai_provider": "demo",
        "ai_mode": "demo",
        "default_currency": "XOF",
        "default_accounting_standard": "SYSCOHADA",
        "auth_enabled": True,
        "auth_demo_shortcuts": True,
    }


def test_health_reports_live_mode_when_provider_configured(client, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "test-openai-key")
    monkeypatch.setenv("DEFAULT_CURRENCY", "EUR")
    monkeypatch.setenv("DEFAULT_ACCOUNTING_STANDARD", "PCG")

    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "database": "ok",
        "ai_provider": "openai",
        "ai_mode": "live",
        "default_currency": "EUR",
        "default_accounting_standard": "PCG",
        "auth_enabled": True,
        "auth_demo_shortcuts": False,
    }


def test_seed_default_records_populates_rules_and_demo_expenses(session_factory):
    db = session_factory()
    seed_default_records(db, seed_demo_expenses=True)
    rules = db.query(AccountingRule).all()
    expenses = db.query(Expense).all()
    assert len(rules) >= 4
    assert len(expenses) == 3
    assert any(e.status == "pending" for e in expenses)
    assert any(e.status == "approved" for e in expenses)
    assert any(any(v < 0.80 for v in (e.field_confidences or {}).values()) for e in expenses)
    assert any(e.tax_mismatch_flag for e in expenses)
    db.close()


def test_create_expense_with_line_items_and_tax_mismatch_detection(client, seeded):
    payload = {
        "merchant": "TotalEnergies Dakar",
        "invoice_number": "INV-2026-101",
        "invoice_date": "2026-11-30",
        "amount_ht": 38559.32,
        "tax_rate": 18.0,
        "tax_amount": 5000.00,  # Intentional mismatch against 45500.00
        "amount_ttc": 45500.00,
        "currency": "XOF",
        "category": "fuel",
        "payment_method": "card",
        "accounting_standard": "SYSCOHADA",
        "field_confidences": {"merchant": 0.97, "tax_amount": 0.71},
        "line_items": [
            {
                "description": "Diesel Excellium 50L",
                "quantity": 50.0,
                "unit_price": 771.19,
                "tax_rate": 18.0,
                "line_total": 38559.32,
            }
        ],
    }
    res = client.post("/api/v1/expenses/", json=payload)
    assert res.status_code == 201
    body = res.json()
    assert body["user_id"] == seeded["user_id"]
    assert body["vehicle_id"] == seeded["vehicle_id"]
    assert body["account_code"] == "605300"
    assert body["cost_center"] == "FLEET-OPS"
    assert body["tax_mismatch_flag"] is True
    assert len(body["line_items"]) == 1
    assert body["line_items"][0]["description"] == "Diesel Excellium 50L"

    # Fix VAT via PATCH -> tax_mismatch_flag becomes False and line items replace cleanly
    patch_res = client.patch(
        f"/api/v1/expenses/{body['id']}",
        json={
            "tax_amount": 6940.68,
            "status": "approved",
            "line_items": [
                {
                    "description": "Diesel Excellium 50L (Verified)",
                    "quantity": 50.0,
                    "unit_price": 771.19,
                    "tax_rate": 18.0,
                    "line_total": 38559.32,
                },
                {
                    "description": "Windshield Washer Fluid",
                    "quantity": 1.0,
                    "unit_price": 0.0,
                    "tax_rate": 18.0,
                    "line_total": 0.0,
                },
            ],
        },
    )
    assert patch_res.status_code == 200
    updated = patch_res.json()
    assert updated["tax_mismatch_flag"] is False
    assert updated["status"] == "approved"
    assert len(updated["line_items"]) == 2


def test_full_crud_search_filter_and_delete(client, seeded):
    first = client.post(
        "/api/v1/expenses/",
        json={
            **seeded,
            "merchant": "Orange Business Senegal",
            "invoice_number": "ORG-9001",
            "amount_ht": 50000.0,
            "tax_rate": 18.0,
            "tax_amount": 9000.0,
            "amount_ttc": 59000.0,
            "currency": "XOF",
            "category": "telecom",
            "accounting_standard": "SYSCOHADA",
        },
    ).json()

    second = client.post(
        "/api/v1/expenses/",
        json={
            **seeded,
            "merchant": "Hotel Sofitel Paris",
            "invoice_number": "SOF-441",
            "amount_ht": 200.0,
            "tax_rate": 10.0,
            "tax_amount": 20.0,
            "amount_ttc": 220.0,
            "currency": "EUR",
            "category": "lodging",
            "accounting_standard": "PCG",
        },
    ).json()

    # Default descending order
    all_items = client.get("/api/v1/expenses/").json()
    assert [i["id"] for i in all_items] == [second["id"], first["id"]]

    # Search by invoice number
    searched = client.get("/api/v1/expenses/", params={"search": "ORG-9001"}).json()
    assert [i["id"] for i in searched] == [first["id"]]

    # Filter by accounting standard
    pcg_only = client.get("/api/v1/expenses/", params={"accounting_standard": "PCG"}).json()
    assert [i["id"] for i in pcg_only] == [second["id"]]

    # Delete cascades cleanly
    del_res = client.delete(f"/api/v1/expenses/{first['id']}")
    assert del_res.status_code == 204
    assert client.get(f"/api/v1/expenses/{first['id']}").status_code == 404


def test_create_expense_unknown_user_and_invalid_amount(client, seeded):
    assert (
        client.post(
            "/api/v1/expenses/",
            json={"user_id": 999, "vehicle_id": seeded["vehicle_id"], "amount": 10, "category": "toll"},
        ).status_code
        == 404
    )
    assert (
        client.post(
            "/api/v1/expenses/",
            json={**seeded, "amount": -5, "category": "toll"},
        ).status_code
        == 422
    )


def test_missing_expense_returns_404(client):
    assert client.get("/api/v1/expenses/999").status_code == 404
    assert client.patch("/api/v1/expenses/999", json={"status": "approved"}).status_code == 404
    assert client.delete("/api/v1/expenses/999").status_code == 404


def test_parse_cors_origins(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com, http://localhost:3000 ")
    assert parse_cors_origins() == ["https://app.example.com", "http://localhost:3000"]

    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    assert parse_cors_origins() == ["http://localhost:3000"]
