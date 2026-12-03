import os
from datetime import datetime
from enum import Enum
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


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


class SourceChannel(str, Enum):
    manual_upload = "manual_upload"
    batch_upload = "batch_upload"
    webhook = "webhook"
    sms_text = "sms_text"
    seed = "seed"


class UserRole(str, Enum):
    employee = "employee"
    manager = "manager"
    accountant = "accountant"
    admin = "admin"


class ExportFormat(str, Enum):
    odoo_csv = "odoo_csv"
    fec = "fec"
    excel = "excel"
    pdf = "pdf"


class PolicyFlag(BaseModel):
    code: str
    severity: Literal["warning", "blocking"]
    message: str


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
    source_channel: SourceChannel = SourceChannel.manual_upload
    raw_payload: Optional[str] = None
    override_policy_blocks: bool = False
    override_reason: Optional[str] = None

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
    override_policy_blocks: bool = False
    override_reason: Optional[str] = None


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
    source_channel: SourceChannel = SourceChannel.manual_upload
    duplicate_of_id: Optional[int] = None
    duplicate_confidence: Optional[float] = None
    duplicate_reason: Optional[str] = None
    policy_flags: List[PolicyFlag] = Field(default_factory=list)
    override_reason: Optional[str] = None
    raw_payload: Optional[str] = None

    @field_validator("policy_flags", mode="before")
    @classmethod
    def _none_flags_to_empty(cls, value):
        return value or []

    @field_validator("source_channel", mode="before")
    @classmethod
    def _none_channel_to_default(cls, value):
        return value or "manual_upload"


class SpendPolicyCreate(BaseModel):
    name: str = Field(min_length=1)
    category: Optional[str] = None
    max_amount: Optional[float] = Field(default=None, ge=0)
    currency: str = Field(default="XOF", min_length=3, max_length=3)
    require_receipt: bool = False
    flag_weekend: bool = False
    block_on_violation: bool = False
    is_active: bool = True


class SpendPolicyUpdate(BaseModel):
    name: Optional[str] = Field(default=None, min_length=1)
    category: Optional[str] = None
    max_amount: Optional[float] = Field(default=None, ge=0)
    currency: Optional[str] = Field(default=None, min_length=3, max_length=3)
    require_receipt: Optional[bool] = None
    flag_weekend: Optional[bool] = None
    block_on_violation: Optional[bool] = None
    is_active: Optional[bool] = None


class SpendPolicyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    category: Optional[str] = None
    max_amount: Optional[float] = None
    currency: str
    require_receipt: bool
    flag_weekend: bool
    block_on_violation: bool
    is_active: bool
    created_at: datetime


class IngestionKeyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=80)


class IngestionKeyRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    key_prefix: str
    is_active: bool
    last_used_at: Optional[datetime] = None
    created_at: datetime


class IngestionKeyCreated(IngestionKeyRead):
    api_key: str


class BatchFileResult(BaseModel):
    filename: str
    outcome: Literal["created", "duplicate_flagged", "rejected"]
    expense_id: Optional[int] = None
    merchant: Optional[str] = None
    amount_ttc: Optional[float] = None
    currency: Optional[str] = None
    duplicate_of_id: Optional[int] = None
    duplicate_confidence: Optional[float] = None
    flags: List[PolicyFlag] = Field(default_factory=list)
    reason: Optional[str] = None


class BatchExtractResponse(BaseModel):
    total: int
    created: int
    duplicate_flagged: int
    rejected: int
    results: List[BatchFileResult]


class IngestTextRequest(BaseModel):
    text: str = Field(min_length=5, max_length=4000)
    accounting_standard: Optional[AccountingStandard] = None


class WebhookAttachment(BaseModel):
    filename: str = Field(default="attachment", max_length=200)
    content_type: str
    content_base64: str


class IngestWebhookRequest(BaseModel):
    subject: Optional[str] = None
    sender: Optional[str] = Field(default=None, alias="from")
    text: Optional[str] = Field(default=None, max_length=8000)
    body: Optional[str] = Field(default=None, max_length=8000)
    attachment: Optional[WebhookAttachment] = None
    accounting_standard: Optional[AccountingStandard] = None

    model_config = ConfigDict(populate_by_name=True, extra="allow")


class IngestResult(BaseModel):
    expense: ExpenseRead
    parsed_by: Literal["deterministic", "ai", "extraction"]
    detected_provider: str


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
    auth_enabled: bool = True
    auth_demo_shortcuts: bool = True


class UserProfile(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    role: UserRole
    is_active: bool
    created_at: datetime


class LoginRequest(BaseModel):
    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


class LoginResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserProfile


class AuditLogRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    actor_id: Optional[int] = None
    actor_email: Optional[str] = None
    actor_role: Optional[str] = None
    action: str
    entity_type: str
    entity_id: Optional[str] = None
    before_state: Optional[Dict[str, object]] = None
    after_state: Optional[Dict[str, object]] = None
    diff: Optional[Dict[str, object]] = None
    metadata_json: Optional[Dict[str, object]] = None
    created_at: datetime


class AuditLogListResponse(BaseModel):
    total: int
    items: List[AuditLogRead]


class ExportGenerateRequest(BaseModel):
    format: ExportFormat
    status: Optional[str] = Field(default="approved")
    accounting_standard: Optional[AccountingStandard] = None
    date_from: Optional[str] = None
    date_to: Optional[str] = None


class ExportBatchRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    format: ExportFormat
    accounting_standard: Optional[str] = None
    status_filter: Optional[str] = None
    row_count: int
    total_ttc: float
    currency_summary: Dict[str, float] = Field(default_factory=dict)
    filename: str
    generated_by_email: Optional[str] = None
    created_at: datetime


class CurrencyTotals(BaseModel):
    currency: str
    approved_ttc: float
    approved_vat: float
    approved_count: int
    pending_ttc: float
    pending_count: int
    blocked_ttc: float
    total_ht: float
    total_vat: float
    expense_count: int


class StatusCounts(BaseModel):
    pending: int
    approved: int
    rejected: int
    blocked_count: int
    duplicate_count: int
    tax_mismatch_count: int


class AutomationMetrics(BaseModel):
    total_reviewed: int
    straight_through_count: int
    straight_through_rate_pct: float
    avg_confidence_pct: float


class CategorySpendItem(BaseModel):
    category: str
    currency: str
    total_ttc: float
    count: int
    policy_cap: Optional[float] = None
    cap_utilization_pct: Optional[float] = None


class SourceChannelItem(BaseModel):
    channel: str
    count: int
    total_ttc: float


class MonthlyTrendItem(BaseModel):
    month: str
    currency: str
    total_ttc: float
    count: int


class PriorityAnomalyItem(BaseModel):
    id: int
    merchant: str
    amount_ttc: float
    currency: str
    category: str
    invoice_date: Optional[str] = None
    confidence_score: Optional[float] = None
    tax_mismatch_flag: bool = False
    duplicate_of_id: Optional[int] = None
    blocking_count: int = 0
    warning_count: int = 0
    reasons: List[str] = Field(default_factory=list)


class AnalyticsSummaryResponse(BaseModel):
    scope: Literal["global", "personal"]
    totals_by_currency: List[CurrencyTotals]
    status_counts: StatusCounts
    automation_metrics: AutomationMetrics
    spend_by_category: List[CategorySpendItem]
    by_source_channel: List[SourceChannelItem]
    monthly_trend: List[MonthlyTrendItem]
    priority_anomalies: List[PriorityAnomalyItem]
