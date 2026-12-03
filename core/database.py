import os
from datetime import datetime, timedelta, timezone

from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.orm import Session, declarative_base, sessionmaker

DATABASE_URL = os.getenv("DATABASE_URL", "sqlite:///./data/expenses.db")

# Ensure parent directory exists for file-backed SQLite URLs
if DATABASE_URL.startswith("sqlite:///") and not DATABASE_URL.startswith("sqlite:///:memory:"):
    db_path = DATABASE_URL.replace("sqlite:///", "", 1)
    parent = os.path.dirname(db_path)
    if parent:
        os.makedirs(parent, exist_ok=True)

engine = create_engine(
    DATABASE_URL,
    connect_args={"check_same_thread": False},
)

Base = declarative_base()


def configure_sqlite(dbapi_connection, connection_record=None):
    """Apply performance/durability PRAGMAs on every new SQLite connection."""
    cursor = dbapi_connection.cursor()
    cursor.execute("PRAGMA journal_mode=WAL")
    cursor.execute("PRAGMA synchronous=NORMAL")
    cursor.execute("PRAGMA foreign_keys=ON")
    cursor.close()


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


def ensure_schema_columns(bind_engine=None) -> list[str]:
    """Idempotently add Sprint 2 columns to an existing SQLite `expenses` table.

    `Base.metadata.create_all` creates missing tables but never alters existing ones,
    so databases created by Sprint 1 need these `ALTER TABLE` statements.
    Returns the list of columns that were added.
    """
    target = bind_engine or engine
    inspector = inspect(target)
    if "expenses" not in inspector.get_table_names():
        return []
    existing = {col["name"] for col in inspector.get_columns("expenses")}
    added: list[str] = []
    with target.begin() as conn:
        for column_name, ddl in SPRINT2_EXPENSE_COLUMNS.items():
            if column_name not in existing:
                conn.execute(text(f"ALTER TABLE expenses ADD COLUMN {column_name} {ddl}"))
                added.append(column_name)
    return added


def seed_default_records(db: Session, *, seed_demo_expenses: bool = True) -> None:
    """Seed baseline user, vehicle, accounting rules, spend policies and optional demo expenses."""
    from models.domain import (
        AccountingRule,
        Expense,
        ExpenseLineItem,
        SpendPolicy,
        User,
        Vehicle,
    )
    from services.policy_engine import apply_policy_evaluation

    user = db.query(User).first()
    if user is None:
        user = User(email="controller@zero-click.local", full_name="Lead Accounting Reviewer")
        db.add(user)
        db.flush()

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
                user_id=user.id,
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
                user_id=user.id,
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
                user_id=user.id,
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
        for demo in demo_expenses:
            demo.source_channel = "seed"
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
