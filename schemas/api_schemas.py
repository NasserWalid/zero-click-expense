import os
from datetime import datetime
from enum import Enum
from typing import Literal, Optional

from pydantic import BaseModel, ConfigDict, Field


def get_default_currency() -> str:
    raw = os.getenv("DEFAULT_CURRENCY", "EUR").strip().upper()
    return raw if len(raw) == 3 and raw.isalpha() else "EUR"


class ExpenseStatus(str, Enum):
    pending = "pending"
    approved = "approved"
    rejected = "rejected"


class ExtractionMode(str, Enum):
    demo = "demo"
    live = "live"


class UserBase(BaseModel):
    email: str
    full_name: str


class UserCreate(UserBase):
    pass


class UserRead(UserBase):
    model_config = ConfigDict(from_attributes=True)
    id: int


class VehicleBase(BaseModel):
    plate_number: str
    model: str


class VehicleCreate(VehicleBase):
    pass


class VehicleRead(VehicleBase):
    model_config = ConfigDict(from_attributes=True)
    id: int


class ExtractionResponse(BaseModel):
    merchant: str = Field(min_length=1)
    amount: float = Field(gt=0)
    currency: str = Field(min_length=3, max_length=3)
    category: str = Field(min_length=1)
    account_code: str = Field(min_length=1)
    confidence_score: float = Field(ge=0.0, le=1.0)
    mode: ExtractionMode
    provider: str = Field(min_length=1)
    notice: Optional[str] = None


class ExpenseBase(BaseModel):
    user_id: Optional[int] = None
    vehicle_id: Optional[int] = None
    merchant: str = Field(default="Unknown Merchant", min_length=1)
    amount: float = Field(gt=0)
    currency: Optional[str] = Field(default=None, min_length=3, max_length=3)
    category: str = Field(min_length=1)
    account_code: Optional[str] = None
    confidence_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    receipt_url: Optional[str] = None
    file_name: Optional[str] = None
    extraction_mode: ExtractionMode = ExtractionMode.demo


class ExpenseCreate(ExpenseBase):
    status: ExpenseStatus = ExpenseStatus.pending


class ExpenseUpdate(BaseModel):
    merchant: Optional[str] = Field(default=None, min_length=1)
    amount: Optional[float] = Field(default=None, gt=0)
    currency: Optional[str] = Field(default=None, min_length=3, max_length=3)
    category: Optional[str] = Field(default=None, min_length=1)
    account_code: Optional[str] = Field(default=None, min_length=1)
    confidence_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    receipt_url: Optional[str] = None
    file_name: Optional[str] = None
    status: Optional[ExpenseStatus] = None
    extraction_mode: Optional[ExtractionMode] = None


class ExpenseRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: Optional[int] = None
    vehicle_id: Optional[int] = None
    merchant: str
    amount: float
    currency: str
    category: str
    account_code: str
    confidence_score: Optional[float] = None
    receipt_url: Optional[str] = None
    file_name: Optional[str] = None
    status: ExpenseStatus
    extraction_mode: ExtractionMode
    created_at: datetime


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "error"]
    ai_provider: str
    ai_mode: ExtractionMode
    default_currency: str
