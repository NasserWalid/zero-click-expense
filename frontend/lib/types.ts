export type ExtractionMode = "demo" | "live";
export type ExpenseStatus = "pending" | "approved" | "rejected";
export type PaymentMethod = "card" | "cash" | "bank_transfer" | "mobile_money" | "other";
export type AccountingStandard = "SYSCOHADA" | "PCG";
export type SupportedCurrency = "XOF" | "EUR" | "USD";
export type SourceChannel = "manual_upload" | "batch_upload" | "webhook" | "sms_text" | "seed";
export type UserRole = "employee" | "manager" | "accountant" | "admin";
export type ExportFormat = "odoo_csv" | "fec" | "excel" | "pdf";

export interface PolicyFlag {
  code: string;
  severity: "warning" | "blocking";
  message: string;
}

export interface HealthResponse {
  status: "ok" | "degraded";
  database: "ok" | "error";
  ai_provider: string;
  ai_mode: ExtractionMode;
  default_currency: string;
  default_accounting_standard: AccountingStandard;
  auth_enabled: boolean;
  auth_demo_shortcuts: boolean;
}

export interface UserProfile {
  id: number;
  email: string;
  full_name: string;
  role: UserRole;
  is_active: boolean;
  created_at: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user: UserProfile;
}

export interface AuditLogEntry {
  id: number;
  actor_id: number | null;
  actor_email: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  diff: Record<string, { old: unknown; new: unknown }> | null;
  metadata_json: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditLogListResponse {
  total: number;
  items: AuditLogEntry[];
}

export interface ExportBatch {
  id: number;
  format: ExportFormat;
  accounting_standard: string | null;
  status_filter: string | null;
  row_count: number;
  total_ttc: number;
  currency_summary: Record<string, number>;
  filename: string;
  generated_by_email: string | null;
  created_at: string;
}

export interface ExpenseLineItem {
  id?: number;
  expense_id?: number;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  line_total: number;
  account_code?: string | null;
}

export interface ExtractionResult {
  merchant: string;
  invoice_number: string | null;
  invoice_date: string | null;
  currency: string;
  amount_ht: number;
  tax_rate: number;
  tax_amount: number;
  amount_ttc: number;
  amount: number;
  tax_mismatch_flag: boolean;
  category: string;
  payment_method: PaymentMethod;
  line_items: ExpenseLineItem[];
  confidence_score: number;
  field_confidences: Record<string, number>;
  account_code: string;
  account_label: string;
  accounting_standard: AccountingStandard;
  cost_center: string | null;
  receipt_storage_key: string;
  receipt_url: string;
  mime_type: string;
  file_size_bytes: number;
  file_sha256: string;
  mode: ExtractionMode;
  provider: string;
  notice: string | null;
}

export interface ExpenseRecord {
  id: number;
  user_id: number | null;
  vehicle_id: number | null;
  merchant: string;
  invoice_number: string | null;
  invoice_date: string | null;
  amount: number;
  amount_ht: number;
  tax_rate: number;
  tax_amount: number;
  amount_ttc: number;
  currency: string;
  category: string;
  account_code: string;
  account_label: string;
  payment_method: PaymentMethod;
  accounting_standard: AccountingStandard;
  cost_center: string | null;
  notes: string | null;
  confidence_score: number | null;
  field_confidences: Record<string, number>;
  tax_mismatch_flag: boolean;
  receipt_url: string | null;
  receipt_storage_key: string | null;
  receipt_mime_type: string | null;
  file_name: string | null;
  file_sha256: string | null;
  status: ExpenseStatus;
  extraction_mode: ExtractionMode;
  created_at: string;
  line_items: ExpenseLineItem[];
  source_channel: SourceChannel;
  duplicate_of_id: number | null;
  duplicate_confidence: number | null;
  duplicate_reason: string | null;
  policy_flags: PolicyFlag[];
  override_reason: string | null;
  raw_payload: string | null;
}

export interface AccountDefinition {
  code: string;
  label: string;
  category: string;
  default_tax_rate: number;
  is_tax_account: boolean;
}

export interface AccountingStandardsResponse {
  default_standard: AccountingStandard;
  standards: Record<AccountingStandard, AccountDefinition[]>;
}

export interface AccountingRule {
  id: number;
  name: string;
  accounting_standard: AccountingStandard;
  merchant_pattern: string | null;
  category: string | null;
  account_code: string;
  account_label: string;
  default_tax_rate: number;
  cost_center: string | null;
  priority: number;
  is_active: boolean;
}

export interface SpendPolicy {
  id: number;
  name: string;
  category: string | null;
  max_amount: number | null;
  currency: string;
  require_receipt: boolean;
  flag_weekend: boolean;
  block_on_violation: boolean;
  is_active: boolean;
  created_at: string;
}

export interface IngestionApiKey {
  id: number;
  name: string;
  key_prefix: string;
  is_active: boolean;
  last_used_at: string | null;
  created_at: string;
}

export interface IngestionKeyCreated extends IngestionApiKey {
  api_key: string;
}

export interface BatchFileResult {
  filename: string;
  outcome: "created" | "duplicate_flagged" | "rejected";
  expense_id: number | null;
  merchant: string | null;
  amount_ttc: number | null;
  currency: string | null;
  duplicate_of_id: number | null;
  duplicate_confidence: number | null;
  flags: PolicyFlag[];
  reason: string | null;
}

export interface BatchExtractResponse {
  total: number;
  created: number;
  duplicate_flagged: number;
  rejected: number;
  results: BatchFileResult[];
}

export interface IngestResult {
  expense: ExpenseRecord;
  parsed_by: "deterministic" | "ai" | "extraction";
  detected_provider: string;
}

export interface ExpenseFilters {
  status?: ExpenseStatus | "";
  category?: string;
  accounting_standard?: AccountingStandard | "";
  search?: string;
  sort_by?: "created_at" | "invoice_date" | "amount_ttc" | "merchant";
  sort_dir?: "asc" | "desc";
}

export interface CurrencyTotals {
  currency: string;
  approved_ttc: number;
  approved_vat: number;
  approved_count: number;
  pending_ttc: number;
  pending_count: number;
  blocked_ttc: number;
  total_ht: number;
  total_vat: number;
  expense_count: number;
}

export interface StatusCounts {
  pending: number;
  approved: number;
  rejected: number;
  blocked_count: number;
  duplicate_count: number;
  tax_mismatch_count: number;
}

export interface AutomationMetrics {
  total_reviewed: number;
  straight_through_count: number;
  straight_through_rate_pct: number;
  avg_confidence_pct: number;
}

export interface CategorySpendItem {
  category: string;
  currency: string;
  total_ttc: number;
  count: number;
  policy_cap: number | null;
  cap_utilization_pct: number | null;
}

export interface SourceChannelItem {
  channel: string;
  count: number;
  total_ttc: number;
}

export interface MonthlyTrendItem {
  month: string;
  currency: string;
  total_ttc: number;
  count: number;
}

export interface PriorityAnomalyItem {
  id: number;
  merchant: string;
  amount_ttc: number;
  currency: string;
  category: string;
  invoice_date: string | null;
  confidence_score: number | null;
  tax_mismatch_flag: boolean;
  duplicate_of_id: number | null;
  blocking_count: number;
  warning_count: number;
  reasons: string[];
}

export interface AnalyticsSummary {
  scope: "global" | "personal";
  totals_by_currency: CurrencyTotals[];
  status_counts: StatusCounts;
  automation_metrics: AutomationMetrics;
  spend_by_category: CategorySpendItem[];
  by_source_channel: SourceChannelItem[];
  monthly_trend: MonthlyTrendItem[];
  priority_anomalies: PriorityAnomalyItem[];
}
