import os
from datetime import datetime
from enum import Enum
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, model_validator


def get_default_currency() -> str:
    raw = os.getenv("DEFAULT_CURRENCY", "XOF").strip().upper()
    return raw if len(raw) == 3 and raw.isalpha() else "XOF"


class ExpenseStatus(str, Enum):
    pending = "pending"
    approved = "approved"
    rejected = "rejected"


class ExtractionMode(str, Enum):
    demo = "demo"
    live = "live"


class PaymentMethod(str, Enum):
    card = "card"
    cash = "cash"
    bank_transfer = "bank_transfer"
    mobile_money = "mobile_money"
    other = "other"


class AccountingStandard(str, Enum):
    SYSCOHADA = "SYSCOHADA"
    PCG = "PCG"


class ExpenseLineItemIn(BaseModel):
    description: str = Field(min_length=1)
    quantity: float = Field(default=1.0, gt=0)
    unit_price: float = Field(ge=0)
    tax_rate: float = Field(default=0.0, ge=0, le=100)
    line_total: Optional[float] = Field(default=None, ge=0)
    account_code: Optional[str] = None

    @model_validator(mode="after")
    def ensure_line_total(self) -> "ExpenseLineItemIn":
        if self.line_total is None:
            self.line_total = round(self.quantity * self.unit_price, 2)
        return self


class ExpenseLineItemRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    expense_id: int
    description: str
    quantity: float
    unit_price: float
    tax_rate: float
    line_total: float
    account_code: Optional[str] = None


class ExtractionResponse(BaseModel):
    merchant: str = Field(min_length=1)
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    currency: str = Field(min_length=3, max_length=3)
    amount_ht: float = Field(ge=0)
    tax_rate: float = Field(ge=0, le=100)
    tax_amount: float = Field(ge=0)
    amount_ttc: float = Field(gt=0)
    amount: float = Field(gt=0)
    tax_mismatch_flag: bool = False
    category: str = Field(min_length=1)
    payment_method: PaymentMethod = PaymentMethod.card
    line_items: List[ExpenseLineItemIn] = Field(default_factory=list)
    confidence_score: float = Field(ge=0.0, le=1.0)
    field_confidences: Dict[str, float] = Field(default_factory=dict)
    account_code: str = Field(min_length=1)
    account_label: str = Field(min_length=1)
    accounting_standard: AccountingStandard = AccountingStandard.SYSCOHADA
    cost_center: Optional[str] = None
    receipt_storage_key: str
    receipt_url: str
    mime_type: str
    file_size_bytes: int
    file_sha256: str
    mode: ExtractionMode
    provider: str = Field(min_length=1)
    notice: Optional[str] = None


class ExpenseCreate(BaseModel):
    user_id: Optional[int] = None
    vehicle_id: Optional[int] = None
    merchant: str = Field(default="Unknown Merchant", min_length=1)
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    amount: Optional[float] = Field(default=None, gt=0)
    amount_ht: Optional[float] = Field(default=None, ge=0)
    tax_rate: Optional[float] = Field(default=None, ge=0, le=100)
    tax_amount: Optional[float] = Field(default=None, ge=0)
    amount_ttc: Optional[float] = Field(default=None, gt=0)
    currency: Optional[str] = Field(default=None, min_length=3, max_length=3)
    category: str = Field(min_length=1)
    account_code: Optional[str] = None
    account_label: Optional[str] = None
    payment_method: PaymentMethod = PaymentMethod.card
    accounting_standard: Optional[AccountingStandard] = None
    cost_center: Optional[str] = None
    notes: Optional[str] = None
    confidence_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    field_confidences: Dict[str, float] = Field(default_factory=dict)
    receipt_url: Optional[str] = None
    receipt_storage_key: Optional[str] = None
    receipt_mime_type: Optional[str] = None
    file_name: Optional[str] = None
    file_sha256: Optional[str] = None
    extraction_mode: ExtractionMode = ExtractionMode.demo
    status: ExpenseStatus = ExpenseStatus.pending
    line_items: List[ExpenseLineItemIn] = Field(default_factory=list)

    @model_validator(mode="after")
    def sync_amounts(self) -> "ExpenseCreate":
        if self.amount_ttc is None and self.amount is None:
            raise ValueError("Either amount or amount_ttc must be provided")
        if self.amount_ttc is None:
            self.amount_ttc = self.amount
        if self.amount is None:
            self.amount = self.amount_ttc
        return self


class ExpenseUpdate(BaseModel):
    merchant: Optional[str] = Field(default=None, min_length=1)
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    amount: Optional[float] = Field(default=None, gt=0)
    amount_ht: Optional[float] = Field(default=None, ge=0)
    tax_rate: Optional[float] = Field(default=None, ge=0, le=100)
    tax_amount: Optional[float] = Field(default=None, ge=0)
    amount_ttc: Optional[float] = Field(default=None, gt=0)
    currency: Optional[str] = Field(default=None, min_length=3, max_length=3)
    category: Optional[str] = Field(default=None, min_length=1)
    account_code: Optional[str] = Field(default=None, min_length=1)
    account_label: Optional[str] = None
    payment_method: Optional[PaymentMethod] = None
    accounting_standard: Optional[AccountingStandard] = None
    cost_center: Optional[str] = None
    notes: Optional[str] = None
    confidence_score: Optional[float] = Field(default=None, ge=0.0, le=1.0)
    field_confidences: Optional[Dict[str, float]] = None
    receipt_url: Optional[str] = None
    receipt_storage_key: Optional[str] = None
    receipt_mime_type: Optional[str] = None
    file_name: Optional[str] = None
    file_sha256: Optional[str] = None
    status: Optional[ExpenseStatus] = None
    extraction_mode: Optional[ExtractionMode] = None
    line_items: Optional[List[ExpenseLineItemIn]] = None


class ExpenseRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    user_id: Optional[int] = None
    vehicle_id: Optional[int] = None
    merchant: str
    invoice_number: Optional[str] = None
    invoice_date: Optional[str] = None
    amount: float
    amount_ht: float
    tax_rate: float
    tax_amount: float
    amount_ttc: float
    currency: str
    category: str
    account_code: str
    account_label: str
    payment_method: PaymentMethod
    accounting_standard: AccountingStandard
    cost_center: Optional[str] = None
    notes: Optional[str] = None
    confidence_score: Optional[float] = None
    field_confidences: Dict[str, float] = Field(default_factory=dict)
    tax_mismatch_flag: bool
    receipt_url: Optional[str] = None
    receipt_storage_key: Optional[str] = None
    receipt_mime_type: Optional[str] = None
    file_name: Optional[str] = None
    file_sha256: Optional[str] = None
    status: ExpenseStatus
    extraction_mode: ExtractionMode
    created_at: datetime
    line_items: List[ExpenseLineItemRead] = Field(default_factory=list)


class AccountingRuleCreate(BaseModel):
    name: str = Field(min_length=1)
    accounting_standard: AccountingStandard = AccountingStandard.SYSCOHADA
    merchant_pattern: Optional[str] = None
    category: Optional[str] = None
    account_code: str = Field(min_length=1)
    account_label: str = Field(min_length=1)
    default_tax_rate: float = Field(default=18.0, ge=0, le=100)
    cost_center: Optional[str] = None
    priority: int = Field(default=50, ge=0, le=1000)
    is_active: bool = True


class AccountingRuleUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1)
    accounting_standard: Optional[AccountingStandard] = None
    merchant_pattern: Optional[str] = None
    category: Optional[str] = None
    account_code: Optional[str] = Field(default=None, min_length=1)
    account_label: Optional[str] = Field(default=None, min_length=1)
    default_tax_rate: Optional[float] = Field(default=None, ge=0, le=100)
    cost_center: Optional[str] = None
    priority: Optional[int] = Field(default=None, ge=0, le=1000)
    is_active: Optional[bool] = None


class AccountingRuleRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    accounting_standard: AccountingStandard
    merchant_pattern: Optional[str] = None
    category: Optional[str] = None
    account_code: str
    account_label: str
    default_tax_rate: float
    cost_center: Optional[str] = None
    priority: int
    is_active: bool


class AccountSchema(BaseModel):
    code: str
    label: str
    category: str
    default_tax_rate: float
    is_tax_account: bool = False


class AccountingStandardsResponse(BaseModel):
    default_standard: AccountingStandard
    standards: Dict[str, List[AccountSchema]]


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    database: Literal["ok", "error"]
    ai_provider: str
    ai_mode: ExtractionMode
    default_currency: str
    default_accounting_standard: AccountingStandard
