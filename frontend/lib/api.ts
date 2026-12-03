import type {
  AccountingRule,
  AccountingStandard,
  AccountingStandardsResponse,
  ExpenseFilters,
  ExpenseLineItem,
  ExpenseRecord,
  ExpenseStatus,
  ExtractionResult,
  HealthResponse,
  PaymentMethod,
} from "./types";

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

export const LOW_CONFIDENCE_THRESHOLD = 0.8;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

export const CATEGORY_OPTIONS: { value: string; label: string }[] = [
  { value: "fuel", label: "Fuel & Energy" },
  { value: "toll", label: "Travel & Tolls" },
  { value: "maintenance", label: "Vehicle Maintenance" },
  { value: "telecom", label: "Telecommunications" },
  { value: "office_supplies", label: "Office Supplies" },
  { value: "meal", label: "Meals & Reception" },
  { value: "lodging", label: "Lodging & Hotels" },
  { value: "other", label: "Miscellaneous" },
];

export const PAYMENT_METHOD_OPTIONS: { value: PaymentMethod; label: string }[] = [
  { value: "card", label: "Corporate Card" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "mobile_money", label: "Mobile Money" },
  { value: "cash", label: "Cash" },
  { value: "other", label: "Other" },
];

export const CURRENCY_OPTIONS = ["XOF", "EUR", "USD"] as const;

export function categoryLabel(category: string): string {
  const found = CATEGORY_OPTIONS.find((c) => c.value === category.toLowerCase());
  return found ? found.label : category;
}

export function resolveReceiptUrl(receiptUrl: string | null): string | null {
  if (!receiptUrl) return null;
  if (receiptUrl.startsWith("http://") || receiptUrl.startsWith("https://")) {
    return receiptUrl;
  }
  return `${API_BASE}${receiptUrl.startsWith("/") ? "" : "/"}${receiptUrl}`;
}

export function formatMoney(amount: number, currency = "XOF"): string {
  const code = (currency || "XOF").toUpperCase();
  try {
    const decimals = code === "XOF" ? 0 : 2;
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${code}`;
  }
}

export function formatDateTime(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

async function parseError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  if (body && typeof body.detail === "string") {
    return body.detail;
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "API health check failed"));
  }
  return res.json();
}

export async function fetchExpenses(filters: ExpenseFilters = {}): Promise<ExpenseRecord[]> {
  const params = new URLSearchParams();
  if (filters.status) params.set("status", filters.status);
  if (filters.category) params.set("category", filters.category);
  if (filters.accounting_standard) params.set("accounting_standard", filters.accounting_standard);
  if (filters.search && filters.search.trim()) params.set("search", filters.search.trim());
  if (filters.sort_by) params.set("sort_by", filters.sort_by);
  if (filters.sort_dir) params.set("sort_dir", filters.sort_dir);

  const qs = params.toString();
  const res = await fetch(`${API_BASE}/api/v1/expenses/${qs ? `?${qs}` : ""}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load expenses"));
  }
  return res.json();
}

export async function extractReceipt(
  file: File,
  standard?: AccountingStandard
): Promise<ExtractionResult> {
  const formData = new FormData();
  formData.append("receipt", file);
  const qs = standard ? `?accounting_standard=${encodeURIComponent(standard)}` : "";
  const res = await fetch(`${API_BASE}/api/v1/expenses/extract${qs}`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Receipt extraction failed"));
  }
  return res.json();
}

export interface CreateExpensePayload {
  merchant: string;
  invoice_number?: string | null;
  invoice_date?: string | null;
  amount_ht: number;
  tax_rate: number;
  tax_amount: number;
  amount_ttc: number;
  currency: string;
  category: string;
  account_code: string;
  account_label?: string;
  payment_method: PaymentMethod;
  accounting_standard: AccountingStandard;
  cost_center?: string | null;
  notes?: string | null;
  confidence_score?: number | null;
  field_confidences?: Record<string, number>;
  receipt_url?: string | null;
  receipt_storage_key?: string | null;
  receipt_mime_type?: string | null;
  file_name?: string | null;
  file_sha256?: string | null;
  extraction_mode?: "demo" | "live";
  status?: ExpenseStatus;
  line_items?: ExpenseLineItem[];
}

export async function createExpense(payload: CreateExpensePayload): Promise<ExpenseRecord> {
  const res = await fetch(`${API_BASE}/api/v1/expenses/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to save expense"));
  }
  return res.json();
}

export type UpdateExpensePayload = Partial<CreateExpensePayload>;

export async function updateExpense(
  id: number,
  payload: UpdateExpensePayload
): Promise<ExpenseRecord> {
  const res = await fetch(`${API_BASE}/api/v1/expenses/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to update expense"));
  }
  return res.json();
}

export async function deleteExpense(id: number): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/expenses/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to delete expense"));
  }
}

export async function fetchAccountingStandards(): Promise<AccountingStandardsResponse> {
  const res = await fetch(`${API_BASE}/api/v1/accounting/standards`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load accounting standards"));
  }
  return res.json();
}

export async function fetchAccountingRules(
  standard?: AccountingStandard
): Promise<AccountingRule[]> {
  const qs = standard ? `?standard=${encodeURIComponent(standard)}` : "";
  const res = await fetch(`${API_BASE}/api/v1/accounting-rules${qs}`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load accounting rules"));
  }
  return res.json();
}

export type AccountingRulePayload = Omit<AccountingRule, "id">;

export async function createAccountingRule(
  payload: AccountingRulePayload
): Promise<AccountingRule> {
  const res = await fetch(`${API_BASE}/api/v1/accounting-rules`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to create rule"));
  }
  return res.json();
}

export async function updateAccountingRule(
  id: number,
  payload: Partial<AccountingRulePayload>
): Promise<AccountingRule> {
  const res = await fetch(`${API_BASE}/api/v1/accounting-rules/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to update rule"));
  }
  return res.json();
}

export async function deleteAccountingRule(id: number): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/accounting-rules/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to delete rule"));
  }
}
