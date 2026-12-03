export type ExtractionMode = "demo" | "live";
export type ExpenseStatus = "pending" | "approved" | "rejected";
export type PaymentMethod = "card" | "cash" | "bank_transfer" | "mobile_money" | "other";
export type AccountingStandard = "SYSCOHADA" | "PCG";
export type SupportedCurrency = "XOF" | "EUR" | "USD";

export interface HealthResponse {
  status: "ok" | "degraded";
  database: "ok" | "error";
  ai_provider: string;
  ai_mode: ExtractionMode;
  default_currency: string;
  default_accounting_standard: AccountingStandard;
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

export interface ExpenseFilters {
  status?: ExpenseStatus | "";
  category?: string;
  accounting_standard?: AccountingStandard | "";
  search?: string;
  sort_by?: "created_at" | "invoice_date" | "amount_ttc" | "merchant";
  sort_dir?: "asc" | "desc";
}
