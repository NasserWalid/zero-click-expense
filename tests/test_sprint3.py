import csv
import io
from collections import defaultdict

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from openpyxl import load_workbook
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from core.database import Base, configure_sqlite, get_db, seed_default_records
from main import app
from models.domain import User
from services.auth import hash_password
from services.exports import FEC_HEADERS
from tests.conftest import auth_headers_for


@pytest.fixture()
def env(tmp_path, monkeypatch):
    monkeypatch.setenv("STORAGE_DIR", str(tmp_path / "receipts"))
    monkeypatch.setenv("DEMO_DELAY_SECONDS", "0")
    monkeypatch.setenv("AUTH_ENABLED", "true")
    monkeypatch.setenv("JWT_SECRET_KEY", "test-sprint3-secret-key-at-least-32-chars")

    engine = create_engine(
        "sqlite://",
        connect_args={"check_same_thread": False},
        poolclass=StaticPool,
    )
    event.listen(engine, "connect", configure_sqlite)
    Base.metadata.create_all(bind=engine)
    factory = sessionmaker(autocommit=False, autoflush=False, bind=engine)

    db = factory()
    seed_default_records(db, seed_demo_expenses=True)
    # Also seed a manager account to test all 4 RBAC roles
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
    yield TestClient(app), tmp_path
    app.dependency_overrides.clear()
    Base.metadata.drop_all(bind=engine)
    engine.dispose()


# --------------------------------------------------------------------------- JWT & RBAC


def test_unauthenticated_requests_rejected_401(env):
    client, _ = env
    assert client.get("/health").status_code == 200
    assert client.get("/api/v1/auth/me").status_code == 401
    assert client.get("/api/v1/expenses/").status_code == 401
    assert client.get("/api/v1/exports/history").status_code == 401
    assert client.get("/api/v1/audit-logs").status_code == 401
    assert client.get("/api/v1/policies").status_code == 401


def test_login_and_rbac_matrix(env):
    client, _ = env

    # Invalid password -> 401
    bad = client.post(
        "/api/v1/auth/login",
        json={"email": "admin@zeroclick.local", "password": "wrong-password"},
    )
    assert bad.status_code == 401

    admin_hdr = auth_headers_for(client, "admin@zeroclick.local", "Admin123!")
    acct_hdr = auth_headers_for(client, "accountant@zeroclick.local", "Accountant123!")
    mgr_hdr = auth_headers_for(client, "manager@zeroclick.local", "Manager123!")
    emp_hdr = auth_headers_for(client, "employee@zeroclick.local", "Employee123!")

    # /auth/me returns correct role
    assert client.get("/api/v1/auth/me", headers=emp_hdr).json()["role"] == "employee"
    assert client.get("/api/v1/auth/me", headers=acct_hdr).json()["role"] == "accountant"
    assert client.get("/api/v1/auth/me", headers=admin_hdr).json()["role"] == "admin"

    # Employee RBAC: denied on exports, audit-logs, policies, rules, integration keys, users
    assert client.get("/api/v1/exports/history", headers=emp_hdr).status_code == 403
    assert client.get("/api/v1/audit-logs", headers=emp_hdr).status_code == 403
    assert client.get("/api/v1/policies", headers=emp_hdr).status_code == 403
    assert client.get("/api/v1/accounting-rules", headers=emp_hdr).status_code == 403
    assert client.get("/api/v1/integrations/keys", headers=emp_hdr).status_code == 403
    assert client.get("/api/v1/auth/users", headers=emp_hdr).status_code == 403

    # Employee can create own pending draft, edit it, but CANNOT approve it
    draft_res = client.post(
        "/api/v1/expenses/",
        headers=emp_hdr,
        json={"merchant": "Field Fuel Stop", "amount_ttc": 18000.0, "currency": "XOF", "category": "fuel"},
    )
    assert draft_res.status_code == 201
    draft_id = draft_res.json()["id"]
    assert client.patch(f"/api/v1/expenses/{draft_id}", headers=emp_hdr, json={"merchant": "Field Fuel Stop 2"}).status_code == 200
    assert client.patch(f"/api/v1/expenses/{draft_id}", headers=emp_hdr, json={"status": "approved"}).status_code == 403

    # Manager can approve normal expense, but CANNOT override policy block or access exports
    assert client.patch(f"/api/v1/expenses/{draft_id}", headers=mgr_hdr, json={"status": "approved"}).status_code == 200
    assert client.get("/api/v1/exports/history", headers=mgr_hdr).status_code == 403

    # Accountant: allowed on exports, audit-logs, policies, rules; denied on integrations/keys & auth/users
    assert client.get("/api/v1/exports/history", headers=acct_hdr).status_code == 200
    assert client.get("/api/v1/audit-logs", headers=acct_hdr).status_code == 200
    assert client.get("/api/v1/policies", headers=acct_hdr).status_code == 200
    assert client.get("/api/v1/accounting-rules", headers=acct_hdr).status_code == 200
    assert client.get("/api/v1/integrations/keys", headers=acct_hdr).status_code == 403
    assert client.get("/api/v1/auth/users", headers=acct_hdr).status_code == 403

    # Admin: allowed everywhere
    assert client.get("/api/v1/integrations/keys", headers=admin_hdr).status_code == 200
    assert client.get("/api/v1/auth/users", headers=admin_hdr).status_code == 200
    assert len(client.get("/api/v1/auth/users", headers=admin_hdr).json()) == 4


# --------------------------------------------------------------------------- Immutable Audit Trail


def test_audit_trail_captures_diffs_overrides_and_is_immutable(env):
    client, _ = env
    acct_hdr = auth_headers_for(client, "accountant@zeroclick.local", "Accountant123!")

    # Create a fuel expense over the 100,000 XOF blocking cap
    created = client.post(
        "/api/v1/expenses/",
        headers=acct_hdr,
        json={
            "merchant": "TotalEnergies Fleet Depot",
            "amount_ht": 127118.64,
            "tax_rate": 18.0,
            "tax_amount": 22881.36,
            "amount_ttc": 150000.0,
            "currency": "XOF",
            "category": "fuel",
            "invoice_date": "2026-12-02",
        },
    ).json()
    exp_id = created["id"]

    # Edit merchant + amount -> audit diff captured
    edit_res = client.patch(
        f"/api/v1/expenses/{exp_id}",
        headers=acct_hdr,
        json={"merchant": "TotalEnergies Depot Verified", "amount_ttc": 145000.0},
    )
    assert edit_res.status_code == 200

    # Approve with override -> expense.approved_override recorded
    override_res = client.patch(
        f"/api/v1/expenses/{exp_id}",
        headers=acct_hdr,
        json={
            "status": "approved",
            "override_policy_blocks": True,
            "override_reason": "Director signed bulk refueling order",
        },
    )
    assert override_res.status_code == 200

    logs_res = client.get(
        "/api/v1/audit-logs",
        headers=acct_hdr,
        params={"entity_type": "expense", "entity_id": str(exp_id)},
    )
    assert logs_res.status_code == 200
    items = logs_res.json()["items"]
    actions = [i["action"] for i in items]
    assert "expense.created" in actions
    assert "expense.updated" in actions
    assert "expense.approved_override" in actions

    updated_log = next(i for i in items if i["action"] == "expense.updated")
    assert updated_log["diff"]["merchant"] == {
        "old": "TotalEnergies Fleet Depot",
        "new": "TotalEnergies Depot Verified",
    }
    assert updated_log["diff"]["amount_ttc"] == {"old": 150000.0, "new": 145000.0}

    override_log = next(i for i in items if i["action"] == "expense.approved_override")
    assert override_log["diff"]["status"] == {"old": "pending", "new": "approved"}
    assert override_log["diff"]["override_reason"]["new"] == "Director signed bulk refueling order"
    assert override_log["actor_email"] == "accountant@zeroclick.local"

    # Immutability: no PUT/PATCH/DELETE endpoints exist on /api/v1/audit-logs
    log_id = override_log["id"]
    assert client.delete(f"/api/v1/audit-logs/{log_id}", headers=acct_hdr).status_code in (404, 405)
    assert client.patch(f"/api/v1/audit-logs/{log_id}", headers=acct_hdr, json={"action": "tampered"}).status_code in (404, 405)


# --------------------------------------------------------------------------- ERP Exports


def test_all_four_accounting_exports_and_double_entry_balance(env):
    client, _ = env
    acct_hdr = auth_headers_for(client, "accountant@zeroclick.local", "Accountant123!")

    # Approve one SYSCOHADA XOF expense as well so we have both SYSCOHADA (XOF) and PCG (EUR) approved
    pending_list = client.get("/api/v1/expenses/", headers=acct_hdr, params={"status": "pending"}).json()
    first_pending = next(e for e in pending_list if not e["tax_mismatch_flag"])
    assert (
        client.patch(
            f"/api/v1/expenses/{first_pending['id']}",
            headers=acct_hdr,
            json={"status": "approved"},
        ).status_code
        == 200
    )

    # 1. Odoo CSV: balanced double-entry Debit == Credit per move and total
    odoo_res = client.post(
        "/api/v1/exports/generate",
        headers=acct_hdr,
        json={"format": "odoo_csv", "status": "approved"},
    )
    assert odoo_res.status_code == 200
    assert "attachment" in odoo_res.headers["content-disposition"]
    rows = list(csv.DictReader(io.StringIO(odoo_res.content.decode("utf-8"))))
    assert len(rows) >= 6  # at least 2 approved expenses x 3 lines each
    total_debit = round(sum(float(r["line_ids/debit"]) for r in rows), 2)
    total_credit = round(sum(float(r["line_ids/credit"]) for r in rows), 2)
    assert total_debit > 0
    assert total_debit == total_credit

    # Check per-move balance
    current_move = None
    move_totals: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])
    for r in rows:
        if r["id"]:
            current_move = r["id"]
        move_totals[current_move][0] = round(move_totals[current_move][0] + float(r["line_ids/debit"]), 2)
        move_totals[current_move][1] = round(move_totals[current_move][1] + float(r["line_ids/credit"]), 2)
    for move_id, (deb, cred) in move_totals.items():
        assert deb == cred, f"Unbalanced Odoo move {move_id}: debit={deb} credit={cred}"

    # 2. FEC: exact 18 columns, tab-separated, balanced per EcritureNum
    fec_res = client.post(
        "/api/v1/exports/generate",
        headers=acct_hdr,
        json={"format": "fec", "status": "approved"},
    )
    assert fec_res.status_code == 200
    fec_lines = fec_res.content.decode("utf-8").strip().splitlines()
    assert fec_lines[0].split("\t") == FEC_HEADERS
    assert len(FEC_HEADERS) == 18

    fec_balance: dict[str, list[float]] = defaultdict(lambda: [0.0, 0.0])
    for line in fec_lines[1:]:
        parts = line.split("\t")
        assert len(parts) == 18
        ecriture_num = parts[2]
        deb = float(parts[11].replace(",", "."))
        cred = float(parts[12].replace(",", "."))
        fec_balance[ecriture_num][0] = round(fec_balance[ecriture_num][0] + deb, 2)
        fec_balance[ecriture_num][1] = round(fec_balance[ecriture_num][1] + cred, 2)
    assert len(fec_balance) >= 2
    for ec, (deb, cred) in fec_balance.items():
        assert deb == cred, f"Unbalanced FEC {ec}: debit={deb} credit={cred}"

    # 3. Excel (.xlsx): valid workbook with exact 3 sheets
    xlsx_res = client.post(
        "/api/v1/exports/generate",
        headers=acct_hdr,
        json={"format": "excel", "status": "all"},
    )
    assert xlsx_res.status_code == 200
    wb = load_workbook(io.BytesIO(xlsx_res.content))
    assert wb.sheetnames == ["Summary by Category", "Expense Ledger", "Flags & Anomalies"]
    assert wb["Expense Ledger"].max_row >= 4  # header + >=3 expenses
    assert wb["Flags & Anomalies"].max_row >= 2  # header + at least 1 flagged expense

    # 4. PDF: valid %PDF- header
    pdf_res = client.post(
        "/api/v1/exports/generate",
        headers=acct_hdr,
        json={"format": "pdf", "status": "approved"},
    )
    assert pdf_res.status_code == 200
    assert pdf_res.content.startswith(b"%PDF-")
    assert len(pdf_res.content) > 1000

    # Export history records all 4 batches + audit log recorded export.generated
    history = client.get("/api/v1/exports/history", headers=acct_hdr).json()
    assert len(history) == 4
    assert {b["format"] for b in history} == {"odoo_csv", "fec", "excel", "pdf"}
    export_audits = client.get(
        "/api/v1/audit-logs", headers=acct_hdr, params={"action": "export.generated"}
    ).json()
    assert export_audits["total"] == 4


# --------------------------------------------------------------------------- Alembic Migration


def test_alembic_upgrade_head_on_blank_sqlite(tmp_path, monkeypatch):
    db_file = tmp_path / "alembic_test.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    monkeypatch.setenv("DATABASE_URL", db_url)

    cfg = Config("alembic.ini")
    cfg.set_main_option("sqlalchemy.url", db_url)
    command.upgrade(cfg, "head")

    engine = create_engine(db_url)
    tables = set(inspect(engine).get_table_names())
    engine.dispose()

    expected = {
        "users",
        "vehicles",
        "expenses",
        "expense_line_items",
        "accounting_rules",
        "spend_policies",
        "ingestion_api_keys",
        "audit_logs",
        "export_batches",
        "alembic_version",
    }
    assert expected <= tables
