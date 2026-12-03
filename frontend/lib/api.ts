import type {
  AccountingRule,
  AccountingStandard,
  AccountingStandardsResponse,
  AnalyticsSummary,
  AuditLogListResponse,
  BatchExtractResponse,
  ExpenseFilters,
  ExpenseLineItem,
  ExpenseRecord,
  ExpenseStatus,
  ExportBatch,
  ExportFormat,
  ExtractionResult,
  HealthResponse,
  IngestionApiKey,
  IngestionKeyCreated,
  IngestResult,
  LoginResponse,
  PaymentMethod,
  PolicyFlag,
  SourceChannel,
  SpendPolicy,
  UserProfile,
} from "./types";

export const API_BASE = (
  process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000"
).replace(/\/$/, "");

export const LOW_CONFIDENCE_THRESHOLD = 0.8;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
export const MAX_BATCH_FILES = 20;
export const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const TOKEN_STORAGE_KEY = "zce_access_token";
const USER_STORAGE_KEY = "zce_user_profile";

export function getStoredToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function getStoredUser(): UserProfile | null {
  if (typeof window === "undefined") return null;
  const raw = window.localStorage.getItem(USER_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as UserProfile;
  } catch {
    return null;
  }
}

export function setStoredSession(token: string, user: UserProfile): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(TOKEN_STORAGE_KEY, token);
  window.localStorage.setItem(USER_STORAGE_KEY, JSON.stringify(user));
}

export function clearStoredSession(): void {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(TOKEN_STORAGE_KEY);
  window.localStorage.removeItem(USER_STORAGE_KEY);
}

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

export const SOURCE_CHANNEL_LABELS: Record<SourceChannel, string> = {
  manual_upload: "Manual",
  batch_upload: "Batch",
  sms_text: "SMS / Mobile Money",
  webhook: "Webhook",
  seed: "Seed",
};

export function sourceChannelLabel(channel?: SourceChannel): string {
  return channel ? SOURCE_CHANNEL_LABELS[channel] ?? channel : "Manual";
}

export function categoryLabel(category: string): string {
  const found = CATEGORY_OPTIONS.find((c) => c.value === category.toLowerCase());
  return found ? found.label : category;
}

export function resolveReceiptUrl(receiptUrl: string | null): string | null {
  if (!receiptUrl) return null;
  const full =
    receiptUrl.startsWith("http://") || receiptUrl.startsWith("https://")
      ? receiptUrl
      : `${API_BASE}${receiptUrl.startsWith("/") ? "" : "/"}${receiptUrl}`;
  const token = getStoredToken();
  if (!token || full.includes("token=")) return full;
  const sep = full.includes("?") ? "&" : "?";
  return `${full}${sep}token=${encodeURIComponent(token)}`;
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

export class PolicyBlockError extends Error {
  blockingFlags: PolicyFlag[];
  constructor(message: string, blockingFlags: PolicyFlag[]) {
    super(message);
    this.name = "PolicyBlockError";
    this.blockingFlags = blockingFlags;
  }
}

export class UnauthorizedError extends Error {
  constructor(message = "Authentication required") {
    super(message);
    this.name = "UnauthorizedError";
  }
}

async function parseError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => null);
  if (body && typeof body.detail === "string") {
    return body.detail;
  }
  if (
    body &&
    typeof body.detail === "object" &&
    body.detail &&
    typeof body.detail.message === "string"
  ) {
    return body.detail.message;
  }
  return `${fallback} (HTTP ${res.status})`;
}

async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers || {});
  const token = getStoredToken();
  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(input, { ...init, headers });
  if (res.status === 401) {
    clearStoredSession();
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("zce:unauthorized"));
    }
    throw new UnauthorizedError("Session expired or unauthorized.");
  }
  return res;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "API health check failed"));
  }
  return res.json();
}

// --- Authentication ---

export async function login(email: string, password: string): Promise<LoginResponse> {
  const res = await fetch(`${API_BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Sign in failed"));
  }
  const data: LoginResponse = await res.json();
  setStoredSession(data.access_token, data.user);
  return data;
}

export async function fetchMe(): Promise<UserProfile> {
  const res = await authFetch(`${API_BASE}/api/v1/auth/me`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load user profile"));
  }
  const user: UserProfile = await res.json();
  const token = getStoredToken();
  if (token) setStoredSession(token, user);
  return user;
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
  const res = await authFetch(`${API_BASE}/api/v1/expenses/${qs ? `?${qs}` : ""}`, {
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
  const res = await authFetch(`${API_BASE}/api/v1/expenses/extract${qs}`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Receipt extraction failed"));
  }
  return res.json();
}

export async function batchExtractReceipts(
  files: File[],
  standard?: AccountingStandard
): Promise<BatchExtractResponse> {
  const formData = new FormData();
  for (const file of files) {
    formData.append("receipts", file);
  }
  const qs = standard ? `?accounting_standard=${encodeURIComponent(standard)}` : "";
  const res = await authFetch(`${API_BASE}/api/v1/expenses/batch-extract${qs}`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Batch extraction failed"));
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
  source_channel?: SourceChannel;
  line_items?: ExpenseLineItem[];
  override_policy_blocks?: boolean;
  override_reason?: string | null;
}

export async function createExpense(payload: CreateExpensePayload): Promise<ExpenseRecord> {
  const res = await authFetch(`${API_BASE}/api/v1/expenses/`, {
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
  const res = await authFetch(`${API_BASE}/api/v1/expenses/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (res.status === 409) {
    const body = await res.json().catch(() => null);
    const detail = body?.detail;
    const message =
      typeof detail?.message === "string"
        ? detail.message
        : "Approval blocked by active spend policy.";
    const flags: PolicyFlag[] = Array.isArray(detail?.blocking_flags) ? detail.blocking_flags : [];
    throw new PolicyBlockError(message, flags);
  }
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to update expense"));
  }
  return res.json();
}

export async function deleteExpense(id: number): Promise<void> {
  const res = await authFetch(`${API_BASE}/api/v1/expenses/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to delete expense"));
  }
}

export async function fetchAccountingStandards(): Promise<AccountingStandardsResponse> {
  const res = await authFetch(`${API_BASE}/api/v1/accounting/standards`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load accounting standards"));
  }
  return res.json();
}

export async function fetchAccountingRules(
  standard?: AccountingStandard
): Promise<AccountingRule[]> {
  const qs = standard ? `?standard=${encodeURIComponent(standard)}` : "";
  const res = await authFetch(`${API_BASE}/api/v1/accounting-rules${qs}`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load accounting rules"));
  }
  return res.json();
}

export type AccountingRulePayload = Omit<AccountingRule, "id">;

export async function createAccountingRule(
  payload: AccountingRulePayload
): Promise<AccountingRule> {
  const res = await authFetch(`${API_BASE}/api/v1/accounting-rules`, {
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
  const res = await authFetch(`${API_BASE}/api/v1/accounting-rules/${id}`, {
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
  const res = await authFetch(`${API_BASE}/api/v1/accounting-rules/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to delete rule"));
  }
}

// --- Spend Policies ---

export type SpendPolicyPayload = Omit<SpendPolicy, "id" | "created_at">;

export async function fetchPolicies(): Promise<SpendPolicy[]> {
  const res = await authFetch(`${API_BASE}/api/v1/policies`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load spend policies"));
  }
  return res.json();
}

export async function createPolicy(payload: SpendPolicyPayload): Promise<SpendPolicy> {
  const res = await authFetch(`${API_BASE}/api/v1/policies`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to create spend policy"));
  }
  return res.json();
}

export async function updatePolicy(
  id: number,
  payload: Partial<SpendPolicyPayload>
): Promise<SpendPolicy> {
  const res = await authFetch(`${API_BASE}/api/v1/policies/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to update spend policy"));
  }
  return res.json();
}

export async function deletePolicy(id: number): Promise<void> {
  const res = await authFetch(`${API_BASE}/api/v1/policies/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to delete spend policy"));
  }
}

// --- Integrations & Zero-Click Ingestion ---

export async function fetchIntegrationKeys(): Promise<IngestionApiKey[]> {
  const res = await authFetch(`${API_BASE}/api/v1/integrations/keys`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load API keys"));
  }
  return res.json();
}

export async function createIntegrationKey(name: string): Promise<IngestionKeyCreated> {
  const res = await authFetch(`${API_BASE}/api/v1/integrations/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to create API key"));
  }
  return res.json();
}

export async function deleteIntegrationKey(id: number): Promise<void> {
  const res = await authFetch(`${API_BASE}/api/v1/integrations/keys/${id}`, {
    method: "DELETE",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to revoke API key"));
  }
}

export async function ingestText(
  text: string,
  accounting_standard?: AccountingStandard
): Promise<IngestResult> {
  const res = await authFetch(`${API_BASE}/api/v1/ingest/text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, accounting_standard }),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to ingest message"));
  }
  return res.json();
}

export async function ingestWebhook(
  apiKey: string,
  payload: Record<string, unknown>
): Promise<IngestResult> {
  const res = await fetch(`${API_BASE}/api/v1/ingest/webhook`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Webhook ingestion failed"));
  }
  return res.json();
}

// --- Accounting & ERP Exports ---

export interface ExportGeneratePayload {
  format: ExportFormat;
  status?: string;
  accounting_standard?: AccountingStandard | null;
  date_from?: string | null;
  date_to?: string | null;
}

export async function generateExportFile(
  payload: ExportGeneratePayload
): Promise<{ blob: Blob; filename: string }> {
  const res = await authFetch(`${API_BASE}/api/v1/exports/generate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to generate accounting export"));
  }
  const disposition = res.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="([^"]+)"/);
  const filename = match ? match[1] : `export_${payload.format}`;
  const blob = await res.blob();
  return { blob, filename };
}

export async function fetchExportHistory(): Promise<ExportBatch[]> {
  const res = await authFetch(`${API_BASE}/api/v1/exports/history`, { cache: "no-store" });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load export history"));
  }
  return res.json();
}

// --- Immutable Audit Trail ---

export interface AuditLogFilters {
  entity_type?: string;
  entity_id?: string;
  action?: string;
  actor_email?: string;
  limit?: number;
  offset?: number;
}

export async function fetchAuditLogs(filters: AuditLogFilters = {}): Promise<AuditLogListResponse> {
  const params = new URLSearchParams();
  if (filters.entity_type) params.set("entity_type", filters.entity_type);
  if (filters.entity_id) params.set("entity_id", filters.entity_id);
  if (filters.action) params.set("action", filters.action);
  if (filters.actor_email) params.set("actor_email", filters.actor_email);
  if (filters.limit) params.set("limit", String(filters.limit));
  if (filters.offset) params.set("offset", String(filters.offset));
  const qs = params.toString();
  const res = await authFetch(`${API_BASE}/api/v1/audit-logs${qs ? `?${qs}` : ""}`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load audit logs"));
  }
  return res.json();
}

// --- Executive Analytics ---

export async function fetchAnalyticsSummary(): Promise<AnalyticsSummary> {
  const res = await authFetch(`${API_BASE}/api/v1/analytics/summary`, {
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(await parseError(res, "Failed to load executive analytics"));
  }
  return res.json();
}
