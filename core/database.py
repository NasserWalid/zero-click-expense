import os
from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import Session, declarative_base, sessionmaker

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./data/expenses.db")
IS_SQLITE = DATABASE_URL.startswith("sqlite")

# Ensure parent directory exists for file-backed SQLite URLs
if DATABASE_URL.startswith("sqlite:///") and not DATABASE_URL.startswith("sqlite:///:memory:"):
    db_path = DATABASE_URL.replace("sqlite:///", "", 1)
    parent = os.path.dirname(db_path)
    if parent:
        os.makedirs(parent, exist_ok=True)

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False} if IS_SQLITE else {},
    pool_pre_ping=not IS_SQLITE,
)

Base = declarative_base()


def configure_sqlite(dbapi_connection, connection_record=None):
    """Apply performance/durability PRAGMAs on every new SQLite connection."""
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


if IS_SQLITE:
    event.listen(engine, "connect", configure_sqlite)

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

SPRINT2_EXPENSE_COLUMNS: dict[str, str] = {
    "source_channel": "VARCHAR DEFAULT 'manual_upload'",
    "duplicate_of_id": "INTEGER REFERENCES expenses(id) ON DELETE SET NULL",
    "duplicate_confidence": "FLOAT",
    "duplicate_reason": "VARCHAR",
    "policy_flags": "JSON",
    "override_reason": "TEXT",
    "raw_payload": "TEXT",
}

SPRINT3_USER_COLUMNS: dict[str, str] = {
    "password_hash": "VARCHAR",
    "role": "VARCHAR(32) DEFAULT 'employee'",
    "is_active": "BOOLEAN DEFAULT 1",
    "created_at": "DATETIME",
}


def ensure_schema_columns(bind_engine=None) -> list[str]:
    """Idempotently add Sprint 2 & Sprint 3 columns on existing SQLite databases."""
    target = bind_engine or engine
    if target.dialect.name != "sqlite":
        return []
    inspector = inspect(target)
    tables = set(inspector.get_table_names())
    added: list[str] = []

    with target.begin() as conn:
        if "expenses" in tables:
            existing_exp = {col["name"] for col in inspector.get_columns("expenses")}
            for column_name, ddl in SPRINT2_EXPENSE_COLUMNS.items():
                if column_name not in existing_exp:
                    conn.execute(text(f"ALTER TABLE expenses ADD COLUMN {column_name} {ddl}"))
                    added.append(column_name)

        if "users" in tables:
            existing_users = {col["name"] for col in inspector.get_columns("users")}
            for column_name, ddl in SPRINT3_USER_COLUMNS.items():
                if column_name not in existing_users:
                    conn.execute(text(f"ALTER TABLE users ADD COLUMN {column_name} {ddl}"))
                    added.append(f"users.{column_name}")
            # Backfill timestamps on legacy rows
            conn.execute(
                text(
                    "UPDATE users SET created_at = CURRENT_TIMESTAMP WHERE created_at IS NULL"
                )
            )
            conn.execute(text("UPDATE users SET is_active = 1 WHERE is_active IS NULL"))
            conn.execute(text("UPDATE users SET role = 'admin' WHERE role IS NULL"))

    return added


def seed_default_records(db: Session, *, seed_demo_expenses: bool = True) -> None:
    """Seed RBAC demo users, baseline vehicle, accounting rules, spend policies and optional demo expenses."""
    from models.domain import (
        AccountingRule,
        Expense,
        ExpenseLineItem,
        SpendPolicy,
        User,
        Vehicle,
    )
    from services.auth import hash_password
    from services.policy_engine import apply_policy_evaluation

    demo_accounts = [
        (
            "admin@zeroclick.local",
            "Nasser Admin",
            "admin",
            os.getenv("DEMO_ADMIN_PASSWORD", "Admin123!"),
        ),
        (
            "accountant@zeroclick.local",
            "Amina Controller",
            "accountant",
            os.getenv("DEMO_ACCOUNTANT_PASSWORD", "Accountant123!"),
        ),
        (
            "employee@zeroclick.local",
            "Moussa Field Driver",
            "employee",
            os.getenv("DEMO_EMPLOYEE_PASSWORD", "Employee123!"),
        ),
    ]

    seeded_users: dict[str, User] = {}
    for email, full_name, role, password in demo_accounts:
        existing = db.query(User).filter(User.email == email).first()
        if existing is None:
            existing = User(
                email=email,
                full_name=full_name,
                password_hash=hash_password(password),
                role=role,
                is_active=True,
            )
            db.add(existing)
            db.flush()
        elif not existing.password_hash:
            existing.password_hash = hash_password(password)
            existing.role = role
            existing.is_active = True
        seeded_users[role] = existing

    employee_user = seeded_users["employee"]

    vehicle = db.query(Vehicle).first()
    if vehicle is None:
        vehicle = Vehicle(plate_number="DK-001-ZC", model="Renault Master Fleet")
        db.add(vehicle)
        db.flush()

    if db.query(AccountingRule).first() is None:
        default_rules = [
            AccountingRule(
                name="Fuel Stations (SYSCOHADA)",
                accounting_standard="SYSCOHADA",
                merchant_pattern="TotalEnergies|Shell|Ola Energy|Elton",
                category="fuel",
                account_code="605300",
                account_label="Non-stockable Supplies / Fuel",
                default_tax_rate=18.0,
                cost_center="FLEET-OPS",
                priority=100,
                is_active=True,
            ),
            AccountingRule(
                name="Telecom Operators (SYSCOHADA)",
                accounting_standard="SYSCOHADA",
                merchant_pattern="Orange|Sonatel|Free|Expresso",
                category="telecom",
                account_code="628100",
                account_label="Telecommunications",
                default_tax_rate=18.0,
                cost_center="ADMIN-IT",
                priority=90,
                is_active=True,
            ),
            AccountingRule(
                name="Airlines & Hotels (SYSCOHADA)",
                accounting_standard="SYSCOHADA",
                merchant_pattern="Air France|Air Senegal|Radisson|Pullman|Terrou-Bi",
                category="lodging",
                account_code="625100",
                account_label="Travel & Business Transport",
                default_tax_rate=18.0,
                cost_center="CORP-TRAVEL",
                priority=85,
                is_active=True,
            ),
            AccountingRule(
                name="Office Supplies (SYSCOHADA)",
                accounting_standard="SYSCOHADA",
                merchant_pattern="Papeterie|Burotic|Bureau Vallee",
                category="office_supplies",
                account_code="604700",
                account_label="Office Supplies",
                default_tax_rate=18.0,
                cost_center="ADMIN-HQ",
                priority=80,
                is_active=True,
            ),
            AccountingRule(
                name="Fuel Stations (PCG)",
                accounting_standard="PCG",
                merchant_pattern="TotalEnergies|Shell|BP|Esso",
                category="fuel",
                account_code="606100",
                account_label="Non-stockable Supplies / Fuel",
                default_tax_rate=20.0,
                cost_center="FLEET-OPS",
                priority=100,
                is_active=True,
            ),
            AccountingRule(
                name="Telecom Operators (PCG)",
                accounting_standard="PCG",
                merchant_pattern="Orange|SFR|Bouygues|Free",
                category="telecom",
                account_code="626000",
                account_label="Postal & Telecommunications",
                default_tax_rate=20.0,
                cost_center="ADMIN-IT",
                priority=90,
                is_active=True,
            ),
        ]
        db.add_all(default_rules)

    if db.query(SpendPolicy).first() is None:
        db.add_all(
            [
                SpendPolicy(
                    name="Fuel purchase cap",
                    category="fuel",
                    max_amount=100000.0,
                    currency="XOF",
                    require_receipt=False,
                    flag_weekend=False,
                    block_on_violation=True,
                    is_active=True,
                ),
                SpendPolicy(
                    name="Receipt required above 25,000 XOF",
                    category=None,
                    max_amount=25000.0,
                    currency="XOF",
                    require_receipt=True,
                    flag_weekend=False,
                    block_on_violation=False,
                    is_active=True,
                ),
                SpendPolicy(
                    name="Weekend spend alert",
                    category=None,
                    max_amount=None,
                    currency="XOF",
                    require_receipt=False,
                    flag_weekend=True,
                    block_on_violation=False,
                    is_active=True,
                ),
            ]
        )
        db.flush()

    if seed_demo_expenses and db.query(Expense).first() is None:
        now = datetime.now(timezone.utc)
        demo_expenses = [
            Expense(
                user_id=employee_user.id,
                vehicle_id=vehicle.id,
                merchant="TotalEnergies Dakar — Almadies",
                invoice_number="INV-TE-2026-0418",
                invoice_date=(now - timedelta(days=1)).strftime("%Y-%m-%d"),
                amount=45500.00,
                amount_ht=38559.32,
                tax_rate=18.0,
                tax_amount=6940.68,
                amount_ttc=45500.00,
                currency="XOF",
                category="fuel",
                account_code="605300",
                account_label="Non-stockable Supplies / Fuel",
                payment_method="card",
                accounting_standard="SYSCOHADA",
                cost_center="FLEET-OPS",
                notes="Fleet diesel refill — verify VAT line before posting.",
                confidence_score=0.84,
                field_confidences={
                    "merchant": 0.97,
                    "invoice_number": 0.74,
                    "invoice_date": 0.91,
                    "amount_ht": 0.89,
                    "tax_amount": 0.72,
                    "amount_ttc": 0.98,
                    "category": 0.95,
                },
                tax_mismatch_flag=False,
                status="pending",
                extraction_mode="demo",
                source_channel="seed",
                created_at=now - timedelta(hours=2),
                line_items=[
                    ExpenseLineItem(
                        description="Diesel Excellium (50.0 L)",
                        quantity=50.0,
                        unit_price=771.19,
                        tax_rate=18.0,
                        line_total=38559.32,
                        account_code="605300",
                    )
                ],
            ),
            Expense(
                user_id=employee_user.id,
                vehicle_id=vehicle.id,
                merchant="Sonatel Orange Business",
                invoice_number="SNT-2026-88210",
                invoice_date=(now - timedelta(days=3)).strftime("%Y-%m-%d"),
                amount=100000.00,
                amount_ht=84745.76,
                tax_rate=18.0,
                tax_amount=14000.00,
                amount_ttc=100000.00,
                currency="XOF",
                category="telecom",
                account_code="628100",
                account_label="Telecommunications",
                payment_method="bank_transfer",
                accounting_standard="SYSCOHADA",
                cost_center="ADMIN-IT",
                notes="Monthly fleet telemetry & fiber invoice — VAT rounding requires review.",
                confidence_score=0.81,
                field_confidences={
                    "merchant": 0.96,
                    "invoice_number": 0.93,
                    "invoice_date": 0.88,
                    "amount_ht": 0.78,
                    "tax_amount": 0.69,
                    "amount_ttc": 0.95,
                    "category": 0.94,
                },
                tax_mismatch_flag=True,
                status="pending",
                extraction_mode="demo",
                source_channel="seed",
                created_at=now - timedelta(hours=8),
                line_items=[
                    ExpenseLineItem(
                        description="Business Fiber Pro 200 Mbps",
                        quantity=1.0,
                        unit_price=55000.00,
                        tax_rate=18.0,
                        line_total=55000.00,
                        account_code="628100",
                    ),
                    ExpenseLineItem(
                        description="Fleet GPS SIM Pack (10 lines)",
                        quantity=10.0,
                        unit_price=2974.58,
                        tax_rate=18.0,
                        line_total=29745.76,
                        account_code="628100",
                    ),
                ],
            ),
            Expense(
                user_id=employee_user.id,
                vehicle_id=vehicle.id,
                merchant="Radisson Blu Hotel",
                invoice_number="RB-PAR-90412",
                invoice_date=(now - timedelta(days=5)).strftime("%Y-%m-%d"),
                amount=231.00,
                amount_ht=210.00,
                tax_rate=10.0,
                tax_amount=21.00,
                amount_ttc=231.00,
                currency="EUR",
                category="lodging",
                account_code="625700",
                account_label="Receptions & Client Hospitality",
                payment_method="card",
                accounting_standard="PCG",
                cost_center="CORP-TRAVEL",
                notes="Quarterly regional audit overnight stay.",
                confidence_score=0.95,
                field_confidences={
                    "merchant": 0.98,
                    "invoice_number": 0.94,
                    "invoice_date": 0.96,
                    "amount_ht": 0.95,
                    "tax_amount": 0.93,
                    "amount_ttc": 0.99,
                    "category": 0.92,
                },
                tax_mismatch_flag=False,
                status="approved",
                extraction_mode="demo",
                source_channel="seed",
                created_at=now - timedelta(days=2),
                line_items=[
                    ExpenseLineItem(
                        description="Standard Business Room (1 night)",
                        quantity=1.0,
                        unit_price=185.00,
                        tax_rate=10.0,
                        line_total=185.00,
                        account_code="625700",
                    ),
                    ExpenseLineItem(
                        description="Breakfast Buffet",
                        quantity=1.0,
                        unit_price=25.00,
                        tax_rate=10.0,
                        line_total=25.00,
                        account_code="625700",
                    ),
                ],
            ),
        ]
        db.add_all(demo_expenses)
        db.flush()
        for demo in demo_expenses:
            apply_policy_evaluation(db, demo)

    db.commit()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
