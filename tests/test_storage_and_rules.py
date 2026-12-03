import hashlib

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import Base, configure_sqlite, get_db, seed_default_records
from main import app
from services.accounting import resolve_imputation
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
    db = factory()
    seed_default_records(db, seed_demo_expenses=False)
    db.close()
    yield factory
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


@pytest.fixture()
def client(session_factory, tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "receipts"))
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")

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


def test_receipt_storage_sha256_and_inline_retrieval(client, tmp_path):
    raw_bytes = b"\x89PNG\r\n\x1a\nfake-png-receipt-content"
    expected_sha256 = hashlib.sha256(raw_bytes).hexdigest()

    res = client.post(
        "/api/v1/expenses/extract",
        files={"receipt": ("../../evil_name.png", raw_bytes, "image/png")},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["file_sha256"] == expected_sha256
    assert body["mime_type"] == "image/png"
    assert body["file_size_bytes"] == len(raw_bytes)
    assert body["receipt_storage_key"].endswith(".png")
    assert "evil" not in body["receipt_storage_key"]
    assert body["receipt_url"] == f"/api/v1/receipts/{body['receipt_storage_key']}"

    # Stored on disk under tmp_path/receipts
    stored_file = tmp_path / "receipts" / body["receipt_storage_key"]
    assert stored_file.is_file()
    assert stored_file.read_bytes() == raw_bytes

    # Retrieve securely via GET /api/v1/receipts/{key}
    get_res = client.get(body["receipt_url"])
    assert get_res.status_code == 200
    assert get_res.content == raw_bytes
    assert get_res.headers["content-type"].startswith("image/png")
    assert "inline" in get_res.headers["content-disposition"]


def test_receipt_endpoint_blocks_path_traversal_and_missing_files(client):
    for bad_key in (
        "..%2F..%2Fetc%2Fpasswd",
        "../secret.txt",
        "subdir/abc.png",
        "not-a-valid-key.exe",
    ):
        res = client.get(f"/api/v1/receipts/{bad_key}")
        assert res.status_code in (400, 404)

    # Syntactically valid key that does not exist -> 404
    missing = client.get("/api/v1/receipts/0123456789abcdef0123456789abcdef.png")
    assert missing.status_code == 404


def test_syscohada_vs_pcg_imputation_and_rule_priority(client, session_factory):
    # Built-in charts endpoint
    standards_res = client.get("/api/v1/accounting/standards")
    assert standards_res.status_code == 200
    standards_body = standards_res.json()
    assert "SYSCOHADA" in standards_body["standards"]
    assert "PCG" in standards_body["standards"]

    db = session_factory()
    # Default SYSCOHADA fuel vs PCG fuel
    sys_fuel = resolve_imputation("TotalEnergies Dakar", "fuel", "SYSCOHADA", db)
    pcg_fuel = resolve_imputation("TotalEnergies Paris", "fuel", "PCG", db)
    assert sys_fuel.account_code == "605300"
    assert pcg_fuel.account_code == "606100"
    db.close()

    # Create higher-priority custom rule via API that overrides seeded TotalEnergies rule (priority 100)
    create_res = client.post(
        "/api/v1/accounting-rules",
        json={
            "name": "Executive Fuel Override",
            "accounting_standard": "SYSCOHADA",
            "merchant_pattern": "TotalEnergies",
            "category": "fuel",
            "account_code": "605399",
            "account_label": "Executive Fleet Fuel",
            "default_tax_rate": 18.0,
            "cost_center": "EXEC-FLEET",
            "priority": 250,
            "is_active": True,
        },
    )
    assert create_res.status_code == 201
    created = create_res.json()

    db = session_factory()
    override = resolve_imputation("TotalEnergies Dakar", "fuel", "SYSCOHADA", db)
    assert override.account_code == "605399"
    assert override.cost_center == "EXEC-FLEET"
    assert override.matched_rule_id == created["id"]
    db.close()

    # Pause the override rule -> falls back to priority 100 rule (605300)
    patch_res = client.patch(
        f"/api/v1/accounting-rules/{created['id']}",
        json={"is_active": False},
    )
    assert patch_res.status_code == 200
    assert patch_res.json()["is_active"] is False

    db = session_factory()
    fallback = resolve_imputation("TotalEnergies Dakar", "fuel", "SYSCOHADA", db)
    assert fallback.account_code == "605300"
    db.close()

    # List & Delete rule
    list_res = client.get("/api/v1/accounting-rules", params={"standard": "SYSCOHADA"})
    assert list_res.status_code == 200
    assert any(r["id"] == created["id"] for r in list_res.json())

    del_res = client.delete(f"/api/v1/accounting-rules/{created['id']}")
    assert del_res.status_code == 204
    assert client.delete(f"/api/v1/accounting-rules/{created['id']}").status_code == 404
