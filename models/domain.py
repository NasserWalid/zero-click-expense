from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, ForeignKey, Integer, Numeric, String
from sqlalchemy.orm import mapped_column, relationship

from core.database import Base

CATEGORY_ACCOUNT_CODES: dict[str, str] = {
    "fuel": "6061",
    "toll": "6251",
    "maintenance": "6155",
    "lodging": "6256",
    "meal": "6257",
}
DEFAULT_ACCOUNT_CODE = "6288"


def resolve_account_code(category: str) -> str:
    return CATEGORY_ACCOUNT_CODES.get(category.strip().lower(), DEFAULT_ACCOUNT_CODE)


class User(Base):
    __tablename__ = "users"

    id = mapped_column(Integer, primary_key=True, index=True)
    email = mapped_column(String, unique=True, nullable=False, index=True)
    full_name = mapped_column(String, nullable=False)

    expenses = relationship("Expense", back_populates="user")


class Vehicle(Base):
    __tablename__ = "vehicles"

    id = mapped_column(Integer, primary_key=True, index=True)
    plate_number = mapped_column(String, unique=True, nullable=False, index=True)
    model = mapped_column(String, nullable=False)

    expenses = relationship("Expense", back_populates="vehicle")


class Expense(Base):
    __tablename__ = "expenses"

    id = mapped_column(Integer, primary_key=True, index=True)
    user_id = mapped_column(Integer, ForeignKey("users.id"), nullable=True, index=True)
    vehicle_id = mapped_column(Integer, ForeignKey("vehicles.id"), nullable=True, index=True)
    merchant = mapped_column(String, nullable=False, default="Unknown Merchant")
    amount = mapped_column(Numeric(12, 2, asdecimal=False), nullable=False)
    currency = mapped_column(String(3), nullable=False, default="EUR")
    category = mapped_column(String, nullable=False)
    account_code = mapped_column(String, nullable=False, default=DEFAULT_ACCOUNT_CODE)
    confidence_score = mapped_column(Float, nullable=True)
    receipt_url = mapped_column(String, nullable=True)
    file_name = mapped_column(String, nullable=True)
    status = mapped_column(String, nullable=False, default="pending", index=True)
    extraction_mode = mapped_column(String, nullable=False, default="demo")
    created_at = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )

    user = relationship("User", back_populates="expenses")
    vehicle = relationship("Vehicle", back_populates="expenses")
