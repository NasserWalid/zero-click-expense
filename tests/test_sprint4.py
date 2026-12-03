import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import Base, configure_sqlite, get_db, seed_default_records
from main import app
from models.domain import User
from services.auth import hash_password
from tests.conftest import auth_headers_for


@pytest.fixture()
def analytics_env(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "receipts"))
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("JWT_SECRET_KEY", "test-sprint4-secret-key-at-least-32-chars")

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
    db.add(
        User(
            email="manager@zeroclick.local",
            full_name="Omar Manager",
            password_hash=hash_password("Manager123!"),
            role="manager",
            is_active=True,
        )
    )
    db.commit()
    db.close()

    def override_get_db():
        session = factory()
        try:
            yield session
        finally:
            session.close()

    app.dependency_overrides[get_db] = override_get_db
    with TestClient(app) as client:
        yield client
    app.dependency_overrides.clear()


def test_analytics_requires_authentication(analytics_env: TestClient):
    res = analytics_env.get("/api/v1/analytics/summary")
    assert res.status_code == 401


def test_analytics_multi_currency_stp_caps_and_anomalies(analytics_env: TestClient):
    admin = auth_headers_for(analytics_env, "admin@zeroclick.local", "Admin123!")

    # 1. Straight-through approved XOF fuel expense (within 100,000 XOF fuel cap)
    e1 = analytics_env.post(
        "/api/v1/expenses/",
        headers=admin,
        json={
            "merchant": "TotalEnergies Almadies",
            "invoice_date": "2026-10-12",
            "amount_ht": 40000,
            "tax_rate": 18,
            "tax_amount": 7200,
            "amount_ttc": 47200,
            "currency": "XOF",
            "category": "fuel",
            "confidence_score": 0.94,
            "source_channel": "manual_upload",
        },
    )
    assert e1.status_code == 201
    e1_id = e1.json()["id"]
    # Approve directly with no manual field edits -> straight-through
    r_approve_1 = analytics_env.patch(
        f"/api/v1/expenses/{e1_id}",
        headers=admin,
        json={"status": "approved"},
    )
    assert r_approve_1.status_code == 200

    # 2. Manually edited then approved EUR lodging expense (NOT straight-through)
    e2 = analytics_env.post(
        "/api/v1/expenses/",
        headers=admin,
        json={
            "merchant": "Hotel Novotel Paris",
            "invoice_date": "2026-11-05",
            "amount_ht": 200,
            "tax_rate": 10,
            "tax_amount": 20,
            "amount_ttc": 220,
            "currency": "EUR",
            "category": "lodging",
            "accounting_standard": "PCG",
            "confidence_score": 0.90,
            "source_channel": "batch_upload",
        },
    )
    assert e2.status_code == 201
    e2_id = e2.json()["id"]
    # Edit merchant first -> records expense.updated in audit_logs
    r_edit = analytics_env.patch(
        f"/api/v1/expenses/{e2_id}",
        headers=admin,
        json={"merchant": "Novotel Paris Centre"},
    )
    assert r_edit.status_code == 200
    r_approve_2 = analytics_env.patch(
        f"/api/v1/expenses/{e2_id}",
        headers=admin,
        json={"status": "approved"},
    )
    assert r_approve_2.status_code == 200

    # 3. Blocked pending XOF fuel expense (120,000 > 100,000 fuel cap -> blocking policy flag)
    e3 = analytics_env.post(
        "/api/v1/expenses/",
        headers=admin,
        json={
            "merchant": "Shell Dakar Plateau",
            "invoice_date": "2026-11-18",
            "amount_ht": 101694.92,
            "tax_rate": 18,
            "tax_amount": 18305.08,
            "amount_ttc": 120000,
            "currency": "XOF",
            "category": "fuel",
            "confidence_score": 0.72,
            "source_channel": "sms_text",
        },
    )
    assert e3.status_code == 201
    e3_id = e3.json()["id"]

    # 4. Pending USD expense with tax mismatch (HT + VAT != TTC)
    e4 = analytics_env.post(
        "/api/v1/expenses/",
        headers=admin,
        json={
            "merchant": "AWS Cloud Services",
            "invoice_date": "2026-11-20",
            "amount_ht": 100,
            "tax_rate": 10,
            "tax_amount": 5,
            "amount_ttc": 120,
            "currency": "USD",
            "category": "telecom",
            "confidence_score": 0.88,
            "source_channel": "webhook",
        },
    )
    assert e4.status_code == 201
    assert e4.json()["tax_mismatch_flag"] is True

    # 5. Rejected expense (excluded from category spend & monthly trend, counted in total_reviewed)
    e5 = analytics_env.post(
        "/api/v1/expenses/",
        headers=admin,
        json={
            "merchant": "Personal Cafe",
            "invoice_date": "2026-11-21",
            "amount_ht": 5000,
            "tax_rate": 0,
            "tax_amount": 0,
            "amount_ttc": 5000,
            "currency": "XOF",
            "category": "meal",
            "confidence_score": 0.85,
            "source_channel": "manual_upload",
        },
    )
    assert e5.status_code == 201
    analytics_env.patch(
        f"/api/v1/expenses/{e5.json()['id']}",
        headers=admin,
        json={"status": "rejected"},
    )

    res = analytics_env.get("/api/v1/analytics/summary", headers=admin)
    assert res.status_code == 200
    body = res.json()

    assert body["scope"] == "global"

    # Multi-currency breakdown
    by_cur = {item["currency"]: item for item in body["totals_by_currency"]}
    assert set(by_cur.keys()) == {"XOF", "EUR", "USD"}
    assert by_cur["XOF"]["approved_ttc"] == pytest.approx(47200.0)
    assert by_cur["XOF"]["approved_vat"] == pytest.approx(7200.0)
    assert by_cur["XOF"]["approved_vat"] <= by_cur["XOF"]["approved_ttc"]
    assert by_cur["XOF"]["approved_count"] == 1
    assert by_cur["XOF"]["pending_ttc"] == pytest.approx(120000.0)
    assert by_cur["XOF"]["pending_count"] == 1
    assert by_cur["XOF"]["blocked_ttc"] == pytest.approx(120000.0)
    assert by_cur["XOF"]["expense_count"] == 3
    assert by_cur["EUR"]["approved_ttc"] == pytest.approx(220.0)
    assert by_cur["EUR"]["approved_vat"] == pytest.approx(20.0)
    assert by_cur["EUR"]["approved_vat"] <= by_cur["EUR"]["approved_ttc"]
    assert by_cur["EUR"]["approved_count"] == 1
    assert by_cur["EUR"]["pending_count"] == 0
    assert by_cur["USD"]["approved_vat"] == pytest.approx(0.0)
    assert by_cur["USD"]["approved_count"] == 0
    assert by_cur["USD"]["pending_ttc"] == pytest.approx(120.0)
    assert by_cur["USD"]["pending_count"] == 1

    # Status counts
    counts = body["status_counts"]
    assert counts["approved"] == 2
    assert counts["pending"] == 2
    assert counts["rejected"] == 1
    assert counts["blocked_count"] == 1
    assert counts["tax_mismatch_count"] == 1

    # Automation metrics: 3 reviewed (2 approved + 1 rejected), 1 straight-through (e1 only)
    auto = body["automation_metrics"]
    assert auto["total_reviewed"] == 3
    assert auto["straight_through_count"] == 1
    assert auto["straight_through_rate_pct"] == pytest.approx(33.3, abs=0.1)
    assert auto["avg_confidence_pct"] == pytest.approx(85.8, abs=0.2)

    # Spend by category + fuel policy cap (100,000 XOF -> 167,200 / 100,000 = 167.2%)
    fuel_xof = next(
        item
        for item in body["spend_by_category"]
        if item["category"] == "fuel" and item["currency"] == "XOF"
    )
    assert fuel_xof["total_ttc"] == pytest.approx(167200.0)
    assert fuel_xof["count"] == 2
    assert fuel_xof["policy_cap"] == pytest.approx(100000.0)
    assert fuel_xof["cap_utilization_pct"] == pytest.approx(167.2, abs=0.1)
    # Rejected meal category should not appear in spend_by_category
    assert not any(item["category"] == "meal" for item in body["spend_by_category"])

    # Source channels
    channels = {item["channel"]: item["count"] for item in body["by_source_channel"]}
    assert channels == {
        "manual_upload": 2,
        "batch_upload": 1,
        "sms_text": 1,
        "webhook": 1,
    }

    # Monthly trend chronological
    months = [(item["month"], item["currency"]) for item in body["monthly_trend"]]
    assert ("2026-10", "XOF") in months
    assert ("2026-11", "XOF") in months
    assert ("2026-11", "EUR") in months
    assert ("2026-11", "USD") in months

    # Priority anomalies: e3 (blocking + low confidence) should rank first, followed by e4 (tax mismatch)
    anomalies = body["priority_anomalies"]
    assert len(anomalies) == 2
    assert anomalies[0]["id"] == e3_id
    assert anomalies[0]["blocking_count"] >= 1
    assert anomalies[1]["tax_mismatch_flag"] is True


def test_analytics_rbac_isolation_for_employee(analytics_env: TestClient):
    admin = auth_headers_for(analytics_env, "admin@zeroclick.local", "Admin123!")
    manager = auth_headers_for(analytics_env, "manager@zeroclick.local", "Manager123!")
    employee = auth_headers_for(analytics_env, "employee@zeroclick.local", "Employee123!")

    # Admin creates an expense belonging to admin
    r_admin = analytics_env.post(
        "/api/v1/expenses/",
        headers=admin,
        json={
            "merchant": "Admin Executive Flight",
            "invoice_date": "2026-11-10",
            "amount_ht": 500,
            "tax_rate": 0,
            "tax_amount": 0,
            "amount_ttc": 500,
            "currency": "EUR",
            "category": "lodging",
        },
    )
    assert r_admin.status_code == 201

    # Employee creates their own expense
    r_emp = analytics_env.post(
        "/api/v1/expenses/",
        headers=employee,
        json={
            "merchant": "Employee Fuel Stop",
            "invoice_date": "2026-11-11",
            "amount_ht": 20000,
            "tax_rate": 18,
            "tax_amount": 3600,
            "amount_ttc": 23600,
            "currency": "XOF",
            "category": "fuel",
        },
    )
    assert r_emp.status_code == 201

    emp_summary = analytics_env.get("/api/v1/analytics/summary", headers=employee).json()
    assert emp_summary["scope"] == "personal"
    emp_currencies = {row["currency"]: row["expense_count"] for row in emp_summary["totals_by_currency"]}
    assert emp_currencies == {"XOF": 1}

    mgr_summary = analytics_env.get("/api/v1/analytics/summary", headers=manager).json()
    assert mgr_summary["scope"] == "global"
    mgr_currencies = {row["currency"]: row["expense_count"] for row in mgr_summary["totals_by_currency"]}
    assert mgr_currencies == {"XOF": 1, "EUR": 1}
