import base64

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import (
    SPRINT2_EXPENSE_COLUMNS,
    Base,
    configure_sqlite,
    ensure_schema_columns,
    get_db,
    seed_default_records,
)
from main import app
from services.policy_engine import merchants_similar, normalize_merchant
from tests.conftest import authenticate_as_admin

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"sprint2-receipt-a"
SHA_A = "a" * 64


@pytest.fixture()
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "receipts"))
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")
    monkeypatch.delenv("AI_PROVIDER", raising=False)
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.delenv("OPENAI_API_KEY", raising=False)
    monkeypatch.delenv("INGESTION_API_KEY", raising=False)
    monkeypatch.delenv("DEFAULT_ACCOUNTING_STANDARD", raising=False)
    monkeypatch.delenv("DEFAULT_CURRENCY", raising=False)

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


def _expense(**overrides):
    payload = {
        "merchant": "Station Alpha",
        "amount_ttc": 20000.0,
        "currency": "XOF",
        "category": "other",
        "invoice_date": "2026-12-02",  # Wednesday
        "receipt_storage_key": "stored-receipt.png",
    }
    payload.update(overrides)
    return payload


def _flag_codes(body):
    return {flag["code"] for flag in body["policy_flags"]}


# --------------------------------------------------------------------------- schema migration


def test_ensure_schema_columns_upgrades_sprint1_database_idempotently():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE expenses (id INTEGER PRIMARY KEY, merchant VARCHAR)"))
        conn.execute(text("INSERT INTO expenses (id, merchant) VALUES (1, 'Legacy Merchant')"))

    added = ensure_schema_columns(engine)
    assert set(added) == set(SPRINT2_EXPENSE_COLUMNS)

    columns = {c["name"] for c in inspect(engine).get_columns("expenses")}
    assert set(SPRINT2_EXPENSE_COLUMNS) <= columns
    with engine.connect() as conn:
        legacy_channel = conn.execute(text("SELECT source_channel FROM expenses WHERE id = 1")).scalar()
    assert legacy_channel == "manual_upload"

    assert ensure_schema_columns(engine) == []  # second run is a no-op
    engine.dispose()


# --------------------------------------------------------------------------- duplicates


def test_normalize_and_merchant_similarity():
    assert normalize_merchant("  Hôtel  des Voyageurs! ") == "hotel des voyageurs"
    assert merchants_similar("TotalEnergies Dakar", "TOTALENERGIES DAKAR — Almadies")
    assert not merchants_similar("Orange Sonatel", "Radisson Blu Hotel")


def test_exact_duplicate_blocks_approval_until_override(client):
    original = client.post("/api/v1/expenses/", json=_expense(file_sha256=SHA_A)).json()
    assert original["duplicate_of_id"] is None
    assert original["source_channel"] == "manual_upload"

    duplicate_res = client.post(
        "/api/v1/expenses/", json=_expense(merchant="Another Name", amount_ttc=99999.0, file_sha256=SHA_A)
    )
    assert duplicate_res.status_code == 201
    duplicate = duplicate_res.json()
    assert duplicate["duplicate_of_id"] == original["id"]
    assert duplicate["duplicate_confidence"] == 1.0
    exact_flag = next(f for f in duplicate["policy_flags"] if f["code"] == "exact_duplicate")
    assert exact_flag["severity"] == "blocking"

    url = f"/api/v1/expenses/{duplicate['id']}"
    blocked = client.patch(url, json={"status": "approved"})
    assert blocked.status_code == 409
    detail = blocked.json()["detail"]
    assert detail["blocking_flags"][0]["code"] == "exact_duplicate"

    # Override flag without a reason is still rejected
    assert client.patch(url, json={"status": "approved", "override_policy_blocks": True}).status_code == 409
    assert (
        client.patch(
            url, json={"status": "approved", "override_policy_blocks": True, "override_reason": "   "}
        ).status_code
        == 409
    )
    assert client.get(url).json()["status"] == "pending"

    approved = client.patch(
        url,
        json={
            "status": "approved",
            "override_policy_blocks": True,
            "override_reason": "Two genuine purchases with identical receipt copy",
        },
    )
    assert approved.status_code == 200
    body = approved.json()
    assert body["status"] == "approved"
    assert body["override_reason"] == "Two genuine purchases with identical receipt copy"
    assert body["duplicate_of_id"] == original["id"]


def test_fuzzy_duplicate_is_a_warning_and_respects_tolerances(client):
    original = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="TotalEnergies Dakar", amount_ttc=45500.0, invoice_date="2026-12-01"),
    ).json()

    fuzzy = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="TOTALENERGIES DAKAR - Almadies", amount_ttc=45650.0, invoice_date="2026-12-02"),
    ).json()
    assert fuzzy["duplicate_of_id"] == original["id"]
    assert fuzzy["duplicate_confidence"] == 0.85
    flag = next(f for f in fuzzy["policy_flags"] if f["code"] == "fuzzy_duplicate")
    assert flag["severity"] == "warning"
    # Warnings never block approval
    assert client.patch(f"/api/v1/expenses/{fuzzy['id']}", json={"status": "approved"}).status_code == 200

    too_expensive = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="TotalEnergies Dakar", amount_ttc=52000.0, invoice_date="2026-12-01"),
    ).json()
    assert too_expensive["duplicate_of_id"] is None

    too_late = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="TotalEnergies Dakar", amount_ttc=45500.0, invoice_date="2026-12-09"),
    ).json()
    assert too_late["duplicate_of_id"] is None

    other_currency = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="TotalEnergies Dakar", amount_ttc=45500.0, currency="EUR", invoice_date="2026-12-01"),
    ).json()
    assert other_currency["duplicate_of_id"] is None


# --------------------------------------------------------------------------- spend policies


def test_seeded_policies_flag_limit_missing_receipt_and_weekend(client):
    over_limit = client.post(
        "/api/v1/expenses/",
        json=_expense(category="fuel", amount_ttc=150000.0, merchant="Big Fuel Co"),
    ).json()
    assert "over_category_limit" in _flag_codes(over_limit)
    limit_flag = next(f for f in over_limit["policy_flags"] if f["code"] == "over_category_limit")
    assert limit_flag["severity"] == "blocking"
    assert client.patch(f"/api/v1/expenses/{over_limit['id']}", json={"status": "approved"}).status_code == 409

    no_receipt = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="No Receipt Ltd", amount_ttc=30000.0, receipt_storage_key=None),
    ).json()
    assert "missing_receipt" in _flag_codes(no_receipt)
    assert next(f for f in no_receipt["policy_flags"] if f["code"] == "missing_receipt")["severity"] == "warning"

    small_no_receipt = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="Tiny Shop", amount_ttc=5000.0, receipt_storage_key=None),
    ).json()
    assert "missing_receipt" not in _flag_codes(small_no_receipt)

    weekend = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="Saturday Cafe", amount_ttc=8000.0, invoice_date="2026-12-05"),
    ).json()
    assert "weekend_spend" in _flag_codes(weekend)

    weekday = client.post(
        "/api/v1/expenses/",
        json=_expense(merchant="Weekday Cafe", amount_ttc=9000.0, invoice_date="2026-12-03"),
    ).json()
    assert "weekend_spend" not in _flag_codes(weekday)


def test_editing_an_expense_reevaluates_policies(client):
    created = client.post(
        "/api/v1/expenses/", json=_expense(category="fuel", amount_ttc=150000.0, merchant="Edit Me")
    ).json()
    assert "over_category_limit" in _flag_codes(created)

    updated = client.patch(f"/api/v1/expenses/{created['id']}", json={"amount_ttc": 60000.0}).json()
    assert "over_category_limit" not in _flag_codes(updated)
    assert client.patch(f"/api/v1/expenses/{created['id']}", json={"status": "approved"}).status_code == 200


def test_spend_policy_crud_and_effect(client):
    listing = client.get("/api/v1/policies")
    assert listing.status_code == 200
    assert len(listing.json()) == 3

    created = client.post(
        "/api/v1/policies",
        json={
            "name": "Meal cap",
            "category": "Meal",
            "max_amount": 10000,
            "currency": "xof",
            "block_on_violation": True,
        },
    )
    assert created.status_code == 201
    policy = created.json()
    assert policy["category"] == "meal"
    assert policy["currency"] == "XOF"
    assert policy["block_on_violation"] is True

    meal = client.post(
        "/api/v1/expenses/", json=_expense(category="meal", amount_ttc=15000.0, merchant="Fancy Dinner")
    ).json()
    assert "over_category_limit" in _flag_codes(meal)

    patched = client.patch(f"/api/v1/policies/{policy['id']}", json={"is_active": False, "max_amount": 20000})
    assert patched.status_code == 200
    assert patched.json()["is_active"] is False
    assert patched.json()["max_amount"] == 20000

    meal_two = client.post(
        "/api/v1/expenses/", json=_expense(category="meal", amount_ttc=15000.0, merchant="Other Dinner Place")
    ).json()
    assert "over_category_limit" not in _flag_codes(meal_two)

    assert client.get(f"/api/v1/policies/{policy['id']}").status_code == 200
    assert client.delete(f"/api/v1/policies/{policy['id']}").status_code == 204
    assert client.get(f"/api/v1/policies/{policy['id']}").status_code == 404
    assert client.patch("/api/v1/policies/9999", json={"name": "x"}).status_code == 404
    assert client.delete("/api/v1/policies/9999").status_code == 404


# --------------------------------------------------------------------------- batch extract


def test_batch_extract_mixed_files(client):
    files = [
        ("receipts", ("fuel_one.png", PNG_BYTES, "image/png")),
        ("receipts", ("fuel_one_copy.png", PNG_BYTES, "image/png")),
        ("receipts", ("notes.txt", b"not a receipt", "text/plain")),
        ("receipts", ("empty.jpg", b"", "image/jpeg")),
    ]
    response = client.post("/api/v1/expenses/batch-extract", files=files)
    assert response.status_code == 200
    body = response.json()
    assert (body["total"], body["created"], body["duplicate_flagged"], body["rejected"]) == (4, 1, 1, 2)

    first, second, third, fourth = body["results"]
    assert first["outcome"] == "created" and first["expense_id"] is not None
    assert second["outcome"] == "duplicate_flagged"
    assert second["duplicate_of_id"] == first["expense_id"]
    assert second["duplicate_confidence"] == 1.0
    assert any(f["code"] == "exact_duplicate" and f["severity"] == "blocking" for f in second["flags"])
    assert third["outcome"] == "rejected" and "Unsupported file type" in third["reason"]
    assert fourth["outcome"] == "rejected" and "empty" in fourth["reason"]

    stored = client.get(f"/api/v1/expenses/{second['expense_id']}").json()
    assert stored["source_channel"] == "batch_upload"
    assert stored["receipt_storage_key"]
    assert stored["file_name"] == "fuel_one_copy.png"


def test_batch_extract_rejects_more_than_twenty_files(client):
    files = [("receipts", (f"r{i}.png", PNG_BYTES + bytes([i]), "image/png")) for i in range(21)]
    response = client.post("/api/v1/expenses/batch-extract", files=files)
    assert response.status_code == 400
    assert "at most 20" in response.json()["detail"]


# --------------------------------------------------------------------------- text ingestion


def test_ingest_wave_sms(client):
    message = (
        "Wave: Vous avez envoyé 15 000F à Station Total Ouakam. Frais: 150F. "
        "Nouveau solde: 84 850F. ID de transaction: T_8KD92LQ1"
    )
    response = client.post("/api/v1/ingest/text", json={"text": message})
    assert response.status_code == 201
    body = response.json()
    assert body["detected_provider"] == "wave"
    assert body["parsed_by"] == "deterministic"
    expense = body["expense"]
    assert expense["merchant"] == "Station Total Ouakam"
    assert expense["amount_ttc"] == 15000.0
    assert expense["currency"] == "XOF"
    assert expense["category"] == "fuel"
    assert expense["account_code"] == "605300"
    assert expense["accounting_standard"] == "SYSCOHADA"
    assert expense["payment_method"] == "mobile_money"
    assert expense["invoice_number"] == "T_8KD92LQ1"
    assert expense["source_channel"] == "sms_text"
    assert expense["raw_payload"] == message
    assert expense["field_confidences"]["amount_ttc"] >= 0.9
    assert expense["status"] == "pending"


def test_ingest_orange_money_sms(client):
    message = (
        "Orange Money: Paiement marchand de 5 000 FCFA a SENELEC reussi le 02/12/2026 10:15. "
        "Frais: 0 FCFA. Solde: 12 400 FCFA. Ref: PP241202.1015.A12345"
    )
    response = client.post("/api/v1/ingest/text", json={"text": message})
    assert response.status_code == 201
    body = response.json()
    assert body["detected_provider"] == "orange_money"
    expense = body["expense"]
    assert expense["merchant"] == "SENELEC"
    assert expense["amount_ttc"] == 5000.0
    assert expense["currency"] == "XOF"
    assert expense["invoice_date"] == "2026-12-02"
    assert expense["invoice_number"] == "PP241202.1015.A12345"
    assert expense["payment_method"] == "mobile_money"


def test_ingest_orange_money_transfer_to_phone_number_uses_provider_label(client):
    response = client.post(
        "/api/v1/ingest/text",
        json={"text": "Orange Money: Transfert de 10 000 FCFA vers 77 123 45 67 reussi. Frais: 100 FCFA."},
    )
    assert response.status_code == 201
    expense = response.json()["expense"]
    assert expense["merchant"] == "Orange Money Transfer"
    assert expense["amount_ttc"] == 10000.0
    assert expense["field_confidences"]["merchant"] < 0.8


def test_ingest_bank_sms_in_eur_with_pcg(client):
    message = "Card ending 4821: purchase of EUR 45.90 at SHELL PARIS on 02/12/2026."
    response = client.post(
        "/api/v1/ingest/text", json={"text": message, "accounting_standard": "PCG"}
    )
    assert response.status_code == 201
    body = response.json()
    assert body["detected_provider"] == "bank_sms"
    expense = body["expense"]
    assert expense["merchant"] == "SHELL PARIS"
    assert expense["amount_ttc"] == 45.9
    assert expense["currency"] == "EUR"
    assert expense["category"] == "fuel"
    assert expense["accounting_standard"] == "PCG"
    assert expense["account_code"] == "606100"
    assert expense["payment_method"] == "card"
    assert expense["invoice_date"] == "2026-12-02"


def test_ingest_usd_card_sms(client):
    response = client.post(
        "/api/v1/ingest/text",
        json={"text": "Purchase of $1,250.50 at Radisson Blu Hotel on 2026-12-01 Ref: TXN99887"},
    )
    assert response.status_code == 201
    expense = response.json()["expense"]
    assert expense["currency"] == "USD"
    assert expense["amount_ttc"] == 1250.5
    assert expense["category"] == "lodging"
    assert expense["invoice_number"] == "TXN99887"


def test_ingest_text_without_amount_is_rejected_in_demo_mode(client):
    response = client.post("/api/v1/ingest/text", json={"text": "hello there, nothing payable here"})
    assert response.status_code == 422
    assert "amount" in response.json()["detail"]
    assert client.post("/api/v1/ingest/text", json={"text": "x"}).status_code == 422


# --------------------------------------------------------------------------- webhook & API keys


WEBHOOK_TEXT = {
    "subject": "Receipt from Shell Almadies",
    "text": "Invoice #: SH-2026-4411\nDate: 2026-12-01\nTotal: 59,000 XOF\nVAT (18%): 9,000 XOF",
}


def test_webhook_requires_api_key(client):
    assert client.post("/api/v1/ingest/webhook", json=WEBHOOK_TEXT).status_code == 401
    assert (
        client.post(
            "/api/v1/ingest/webhook", json=WEBHOOK_TEXT, headers={"X-API-Key": "zce_wrong"}
        ).status_code
        == 401
    )


def test_api_key_lifecycle_and_webhook_text_ingestion(client):
    created = client.post("/api/v1/integrations/keys", json={"name": "n8n workflow"})
    assert created.status_code == 201
    key = created.json()
    assert key["api_key"].startswith("zce_")
    assert key["key_prefix"] == key["api_key"][:12]

    listing = client.get("/api/v1/integrations/keys").json()
    assert len(listing) == 1
    assert "api_key" not in listing[0] and "key_hash" not in listing[0]
    assert listing[0]["last_used_at"] is None

    response = client.post(
        "/api/v1/ingest/webhook", json=WEBHOOK_TEXT, headers={"X-API-Key": key["api_key"]}
    )
    assert response.status_code == 201
    expense = response.json()["expense"]
    assert expense["source_channel"] == "webhook"
    assert expense["merchant"] == "Shell Almadies"
    assert expense["amount_ttc"] == 59000.0
    assert expense["tax_amount"] == 9000.0
    assert expense["amount_ht"] == 50000.0
    assert expense["tax_mismatch_flag"] is False
    assert expense["invoice_number"] == "SH-2026-4411"
    assert expense["invoice_date"] == "2026-12-01"

    assert client.get("/api/v1/integrations/keys").json()[0]["last_used_at"] is not None

    assert client.delete(f"/api/v1/integrations/keys/{key['id']}").status_code == 204
    assert (
        client.post(
            "/api/v1/ingest/webhook", json=WEBHOOK_TEXT, headers={"X-API-Key": key["api_key"]}
        ).status_code
        == 401
    )
    assert client.delete(f"/api/v1/integrations/keys/{key['id']}").status_code == 404


def test_webhook_accepts_environment_api_key(client, monkeypatch):
    monkeypatch.setenv("INGESTION_API_KEY", "env-secret-key")
    response = client.post(
        "/api/v1/ingest/webhook", json=WEBHOOK_TEXT, headers={"X-API-Key": "env-secret-key"}
    )
    assert response.status_code == 201


def test_webhook_with_base64_attachment(client):
    monkey_key = client.post("/api/v1/integrations/keys", json={"name": "zapier"}).json()["api_key"]
    payload = {
        "from": "billing@vendor.example",
        "subject": "Your invoice",
        "attachment": {
            "filename": "fuel_invoice.png",
            "content_type": "image/png",
            "content_base64": base64.b64encode(PNG_BYTES + b"-webhook").decode(),
        },
    }
    response = client.post("/api/v1/ingest/webhook", json=payload, headers={"X-API-Key": monkey_key})
    assert response.status_code == 201
    body = response.json()
    assert body["parsed_by"] == "extraction"
    expense = body["expense"]
    assert expense["source_channel"] == "webhook"
    assert expense["receipt_storage_key"].endswith(".png")
    assert expense["file_sha256"]
    assert "billing@vendor.example" in expense["raw_payload"]

    bad_base64 = {**payload, "attachment": {**payload["attachment"], "content_base64": "%%%not-base64%%%"}}
    assert (
        client.post("/api/v1/ingest/webhook", json=bad_base64, headers={"X-API-Key": monkey_key}).status_code == 422
    )
    bad_mime = {**payload, "attachment": {**payload["attachment"], "content_type": "text/plain"}}
    assert (
        client.post("/api/v1/ingest/webhook", json=bad_mime, headers={"X-API-Key": monkey_key}).status_code == 415
    )
    empty = {"subject": "x"}
    assert (
        client.post("/api/v1/ingest/webhook", json=empty, headers={"X-API-Key": monkey_key}).status_code == 422
    )
