import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import Base, configure_sqlite, get_db, seed_default_records
from main import app, parse_cors_origins
from models.domain import User, Vehicle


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
    def override_get_db():
        db = session_factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override_get_db
    yield TestClient(app)
    app.dependency_overrides.clear()


@pytest.fixture()
def seeded(session_factory):
    db = session_factory()
    seed_default_records(db)
    user = db.query(User).first()
    vehicle = db.query(Vehicle).first()
    ids = {"user_id": user.id, "vehicle_id": vehicle.id}
    db.close()
    return ids


def test_health_reports_db_and_demo_mode(client, monkeypatch):
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("DEFAULT_CURRENCY", raising=False)

    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "database": "ok",
        "ai_provider": "demo",
        "ai_mode": "demo",
        "default_currency": "EUR",
    }


def test_health_reports_live_mode_when_provider_configured(client, monkeypatch):
    monkeypatch.setenv("AI_PROVIDER", "openai")
    monkeypatch.setenv("OPENAI_API_KEY", "test-openai-key")
    monkeypatch.setenv("DEFAULT_CURRENCY", "XOF")

    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "database": "ok",
        "ai_provider": "openai",
        "ai_mode": "live",
        "default_currency": "XOF",
    }


def test_create_expense_works_with_seeded_defaults(client, seeded):
    payload = {
        "merchant": "TotalEnergies Dakar",
        "amount": 64.25,
        "category": "fuel",
        "confidence_score": 0.96,
        "file_name": "ticket.jpg",
    }
    response = client.post("/api/v1/expenses/", json=payload)
    assert response.status_code == 201
    body = response.json()
    assert body["user_id"] == seeded["user_id"]
    assert body["vehicle_id"] == seeded["vehicle_id"]
    assert body["merchant"] == "TotalEnergies Dakar"
    assert body["amount"] == 64.25
    assert body["currency"] == "EUR"
    assert body["category"] == "fuel"
    assert body["account_code"] == "6061"
    assert body["status"] == "pending"
    assert body["extraction_mode"] == "demo"
    assert body["created_at"] is not None


def test_full_crud_lifecycle(client, seeded):
    first_res = client.post(
        "/api/v1/expenses/",
        json={
            **seeded,
            "merchant": "Station A",
            "amount": 82.5,
            "category": "fuel",
            "receipt_url": "https://example.com/receipts/1.jpg",
        },
    )
    assert first_res.status_code == 201
    first = first_res.json()

    second_res = client.post(
        "/api/v1/expenses/",
        json={
            **seeded,
            "merchant": "Autoroute Nord",
            "amount": 15.0,
            "category": "toll",
        },
    )
    assert second_res.status_code == 201
    second = second_res.json()

    # Listed newest first (descending by created_at, id)
    listing = client.get("/api/v1/expenses/")
    assert listing.status_code == 200
    items = listing.json()
    assert [item["id"] for item in items] == [second["id"], first["id"]]

    # Single read
    single = client.get(f"/api/v1/expenses/{first['id']}")
    assert single.status_code == 200
    assert single.json() == first

    # PATCH status + fields (recomputes account_code when category changes)
    patched = client.patch(
        f"/api/v1/expenses/{first['id']}",
        json={"status": "approved", "category": "maintenance", "amount": 120.0},
    )
    assert patched.status_code == 200
    updated = patched.json()
    assert updated["status"] == "approved"
    assert updated["category"] == "maintenance"
    assert updated["account_code"] == "6155"
    assert updated["amount"] == 120.0

    # Status filter
    approved = client.get("/api/v1/expenses/", params={"status": "approved"})
    assert approved.status_code == 200
    assert [item["id"] for item in approved.json()] == [first["id"]]

    # Reject second expense
    rejected = client.patch(
        f"/api/v1/expenses/{second['id']}",
        json={"status": "rejected"},
    )
    assert rejected.status_code == 200
    assert rejected.json()["status"] == "rejected"

    # Delete first expense
    deleted = client.delete(f"/api/v1/expenses/{first['id']}")
    assert deleted.status_code == 204
    assert client.get(f"/api/v1/expenses/{first['id']}").status_code == 404


def test_create_expense_unknown_user(client, seeded):
    payload = {
        "user_id": 999,
        "vehicle_id": seeded["vehicle_id"],
        "amount": 10,
        "category": "toll",
    }
    assert client.post("/api/v1/expenses/", json=payload).status_code == 404


def test_create_expense_invalid_amount(client, seeded):
    payload = {**seeded, "amount": -5, "category": "toll"}
    assert client.post("/api/v1/expenses/", json=payload).status_code == 422


def test_missing_expense_returns_404(client):
    assert client.get("/api/v1/expenses/42").status_code == 404
    assert client.patch("/api/v1/expenses/42", json={"status": "approved"}).status_code == 404
    assert client.delete("/api/v1/expenses/42").status_code == 404


def test_parse_cors_origins(monkeypatch):
    monkeypatch.setenv("CORS_ORIGINS", "https://app.example.com, http://localhost:3000 ")
    assert parse_cors_origins() == ["https://app.example.com", "http://localhost:3000"]

    monkeypatch.delenv("CORS_ORIGINS", raising=False)
    assert parse_cors_origins() == ["http://localhost:3000"]
