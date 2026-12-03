"use client";

import { useSearchParams } from "next/navigation";
import {
  ChangeEvent,
  DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { AppShell } from "@/components/AppShell";
import { ReceiptViewer } from "@/components/ReceiptViewer";
import {
  ALLOWED_MIME_TYPES,
  CATEGORY_OPTIONS,
  CURRENCY_OPTIONS,
  LOW_CONFIDENCE_THRESHOLD,
  MAX_UPLOAD_BYTES,
  PAYMENT_METHOD_OPTIONS,
  createExpense,
  deleteExpense,
  extractReceipt,
  fetchAccountingStandards,
  fetchExpenses,
  fetchHealth,
  formatMoney,
  updateExpense,
} from "@/lib/api";
import type {
  AccountDefinition,
  AccountingStandard,
  ExpenseLineItem,
  ExpenseRecord,
  ExpenseStatus,
  HealthResponse,
  PaymentMethod,
} from "@/lib/types";

function hasLowConfidence(expense: ExpenseRecord): boolean {
  const values = Object.values(expense.field_confidences || {});
  if (values.length > 0) {
    return values.some((v) => v < LOW_CONFIDENCE_THRESHOLD);
  }
  return typeof expense.confidence_score === "number" && expense.confidence_score < LOW_CONFIDENCE_THRESHOLD;
}

function ConfidenceTag({ score }: { score?: number }) {
  if (typeof score !== "number") return null;
  const pct = Math.round(score * 100);
  const low = score < LOW_CONFIDENCE_THRESHOLD;
  return (
    <span
      className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
        low
          ? "border border-amber-300 bg-amber-50 text-amber-800"
          : "bg-slate-100 text-slate-600"
      }`}
    >
      {pct}%{low ? " review" : ""}
    </span>
  );
}

interface ReviewFormProps {
  expense: ExpenseRecord;
  standards: Record<AccountingStandard, AccountDefinition[]>;
  saving: boolean;
  hasPrev: boolean;
  hasNext: boolean;
  onSave: (id: number, payload: Parameters<typeof updateExpense>[1], nextStatus?: ExpenseStatus) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onPrev: () => void;
  onNext: () => void;
}

function ExpenseReviewForm({
  expense,
  standards,
  saving,
  hasPrev,
  hasNext,
  onSave,
  onDelete,
  onPrev,
  onNext,
}: ReviewFormProps) {
  const [merchant, setMerchant] = useState(expense.merchant);
  const [invoiceNumber, setInvoiceNumber] = useState(expense.invoice_number ?? "");
  const [invoiceDate, setInvoiceDate] = useState(expense.invoice_date ?? "");
  const [currency, setCurrency] = useState(expense.currency || "XOF");
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(expense.payment_method);
  const [accountingStandard, setAccountingStandard] = useState<AccountingStandard>(
    expense.accounting_standard
  );
  const [category, setCategory] = useState(expense.category);
  const [accountCode, setAccountCode] = useState(expense.account_code);
  const [costCenter, setCostCenter] = useState(expense.cost_center ?? "");
  const [notes, setNotes] = useState(expense.notes ?? "");

  const [amountHt, setAmountHt] = useState(String(expense.amount_ht));
  const [taxRate, setTaxRate] = useState(String(expense.tax_rate));
  const [taxAmount, setTaxAmount] = useState(String(expense.tax_amount));
  const [amountTtc, setAmountTtc] = useState(String(expense.amount_ttc));
  const [lineItems, setLineItems] = useState<ExpenseLineItem[]>(
    expense.line_items.length > 0 ? expense.line_items : []
  );

  const availableAccounts = useMemo(
    () => (standards[accountingStandard] || []).filter((a) => !a.is_tax_account),
    [standards, accountingStandard]
  );

  const numHt = Number.parseFloat(amountHt) || 0;
  const numTax = Number.parseFloat(taxAmount) || 0;
  const numTtc = Number.parseFloat(amountTtc) || 0;
  const numRate = Number.parseFloat(taxRate) || 0;
  const taxDelta = Math.round((numHt + numTax - numTtc) * 100) / 100;
  const isTaxMismatch = Math.abs(taxDelta) > 0.02;

  const conf = expense.field_confidences || {};
  const fieldCls = (fieldName: string) => {
    const score = conf[fieldName];
    const isLow = typeof score === "number" && score < LOW_CONFIDENCE_THRESHOLD;
    return `mt-0.5 w-full rounded-md border px-2.5 py-1 text-xs text-slate-900 focus:outline-none focus:ring-2 ${
      isLow
        ? "border-amber-400 bg-amber-50/40 focus:border-amber-500 focus:ring-amber-200"
        : "border-slate-300 bg-white focus:border-slate-900 focus:ring-slate-200"
    }`;
  };

  const buildPayload = useCallback(
    (statusOverride?: ExpenseStatus) => {
      const selectedAccount = availableAccounts.find((a) => a.code === accountCode);
      return {
        merchant: merchant.trim() || "Unknown Merchant",
        invoice_number: invoiceNumber.trim() || null,
        invoice_date: invoiceDate.trim() || null,
        currency,
        payment_method: paymentMethod,
        accounting_standard: accountingStandard,
        category,
        account_code: accountCode,
        account_label: selectedAccount?.label,
        cost_center: costCenter.trim() || null,
        notes: notes.trim() || null,
        amount_ht: numHt,
        tax_rate: numRate,
        tax_amount: numTax,
        amount_ttc: numTtc > 0 ? numTtc : 0.01,
        status: statusOverride,
        line_items: lineItems
          .filter((item) => item.description.trim().length > 0)
          .map((item) => ({
            description: item.description.trim(),
            quantity: Number(item.quantity) > 0 ? Number(item.quantity) : 1,
            unit_price: Number(item.unit_price) >= 0 ? Number(item.unit_price) : 0,
            tax_rate: Number(item.tax_rate) >= 0 ? Number(item.tax_rate) : 0,
            line_total: Number(item.line_total) >= 0 ? Number(item.line_total) : 0,
            account_code: item.account_code || accountCode,
          })),
      };
    },
    [
      availableAccounts,
      accountCode,
      merchant,
      invoiceNumber,
      invoiceDate,
      currency,
      paymentMethod,
      accountingStandard,
      category,
      costCenter,
      notes,
      numHt,
      numRate,
      numTax,
      numTtc,
      lineItems,
    ]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || saving) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toLowerCase();
      if (key === "a") {
        e.preventDefault();
        void onSave(expense.id, buildPayload("approved"), "approved");
      } else if (key === "r") {
        e.preventDefault();
        void onSave(expense.id, buildPayload("rejected"), "rejected");
      } else if (key === "j" && hasNext) {
        e.preventDefault();
        onNext();
      } else if (key === "k" && hasPrev) {
        e.preventDefault();
        onPrev();
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [expense.id, saving, hasNext, hasPrev, onNext, onPrev, onSave, buildPayload]);

  const handleStandardChange = (nextStd: AccountingStandard) => {
    setAccountingStandard(nextStd);
    const stdAccounts = (standards[nextStd] || []).filter((a) => !a.is_tax_account);
    const matched = stdAccounts.find((a) => a.category === category) || stdAccounts[0];
    if (matched) {
      setAccountCode(matched.code);
    }
  };

  const handleCategoryChange = (nextCat: string) => {
    setCategory(nextCat);
    const matched = availableAccounts.find((a) => a.category === nextCat);
    if (matched) {
      setAccountCode(matched.code);
    }
  };

  const handleRecalculateTax = () => {
    const computedTax = Math.round(numHt * (numRate / 100) * 100) / 100;
    const computedTtc = Math.round((numHt + computedTax) * 100) / 100;
    setTaxAmount(String(computedTax));
    setAmountTtc(String(computedTtc));
  };

  const updateLine = (index: number, patch: Partial<ExpenseLineItem>) => {
    setLineItems((prev) =>
      prev.map((row, i) => {
        if (i !== index) return row;
        const merged = { ...row, ...patch };
        if (patch.quantity !== undefined || patch.unit_price !== undefined) {
          merged.line_total = Math.round(merged.quantity * merged.unit_price * 100) / 100;
        }
        return merged;
      })
    );
  };

  const addLine = () => {
    setLineItems((prev) => [
      ...prev,
      {
        description: "",
        quantity: 1,
        unit_price: 0,
        tax_rate: numRate,
        line_total: 0,
        account_code: accountCode,
      },
    ]);
  };

  const removeLine = (index: number) => {
    setLineItems((prev) => prev.filter((_, i) => i !== index));
  };

  const statusPill = {
    pending: "border-amber-200 bg-amber-50 text-amber-800",
    approved: "border-emerald-200 bg-emerald-50 text-emerald-800",
    rejected: "border-rose-200 bg-rose-50 text-rose-800",
  }[expense.status];

  return (
    <div className="flex h-full flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3.5 py-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-xs font-semibold text-slate-600">#{expense.id}</span>
          <span
            className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${statusPill}`}
          >
            {expense.status}
          </span>
          <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-700">
            {expense.extraction_mode}
          </span>
        </div>
        <button
          type="button"
          disabled={saving}
          onClick={() => void onDelete(expense.id)}
          className="text-xs font-medium text-slate-400 hover:text-rose-600 disabled:opacity-50"
        >
          Delete
        </button>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {/* Core vendor & document fields */}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-slate-600">Merchant / Vendor</label>
              <ConfidenceTag score={conf.merchant} />
            </div>
            <input
              type="text"
              value={merchant}
              onChange={(e) => setMerchant(e.target.value)}
              className={fieldCls("merchant")}
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-slate-600">Invoice Number</label>
              <ConfidenceTag score={conf.invoice_number} />
            </div>
            <input
              type="text"
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="INV-2026-0001"
              className={`${fieldCls("invoice_number")} font-mono`}
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-medium text-slate-600">Invoice Date</label>
              <ConfidenceTag score={conf.invoice_date} />
            </div>
            <input
              type="date"
              value={invoiceDate}
              onChange={(e) => setInvoiceDate(e.target.value)}
              className={`${fieldCls("invoice_date")} font-mono`}
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600">Currency</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600">Payment Method</label>
            <select
              value={paymentMethod}
              onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
              className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
            >
              {PAYMENT_METHOD_OPTIONS.map((pm) => (
                <option key={pm.value} value={pm.value}>
                  {pm.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Accounting imputation */}
        <div className="rounded-md border border-slate-200 bg-slate-50/70 p-2.5">
          <p className="mb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Accounting Imputation
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-6">
            <div className="sm:col-span-3">
              <label className="text-[11px] font-medium text-slate-600">Standard</label>
              <select
                value={accountingStandard}
                onChange={(e) => handleStandardChange(e.target.value as AccountingStandard)}
                className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                <option value="SYSCOHADA">SYSCOHADA</option>
                <option value="PCG">PCG (France)</option>
              </select>
            </div>

            <div className="sm:col-span-3">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600">Category</label>
                <ConfidenceTag score={conf.category} />
              </div>
              <select
                value={category}
                onChange={(e) => handleCategoryChange(e.target.value)}
                className={fieldCls("category")}
              >
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-4">
              <label className="text-[11px] font-medium text-slate-600">GL Account Code</label>
              <select
                value={accountCode}
                onChange={(e) => setAccountCode(e.target.value)}
                className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              >
                {!availableAccounts.some((a) => a.code === accountCode) && (
                  <option value={accountCode}>
                    {accountCode} — {expense.account_label}
                  </option>
                )}
                {availableAccounts.map((acct) => (
                  <option key={acct.code} value={acct.code}>
                    {acct.code} — {acct.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label className="text-[11px] font-medium text-slate-600">Cost Center</label>
              <input
                type="text"
                value={costCenter}
                onChange={(e) => setCostCenter(e.target.value)}
                placeholder="FLEET-OPS"
                className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>
          </div>
        </div>

        {/* Tax Breakdown */}
        <div
          className={`rounded-md border p-2.5 ${
            isTaxMismatch
              ? "border-amber-300 bg-amber-50/60"
              : "border-slate-200 bg-slate-50/70"
          }`}
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-600">
              Tax Breakdown
            </p>
            <div className="flex items-center gap-2">
              {isTaxMismatch ? (
                <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  Mismatch ({taxDelta > 0 ? "+" : ""}
                  {taxDelta.toFixed(2)})
                </span>
              ) : (
                <span className="inline-flex items-center rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                  Balanced
                </span>
              )}
              <button
                type="button"
                onClick={handleRecalculateTax}
                className="text-[11px] font-medium text-slate-600 underline hover:text-slate-900"
              >
                Auto-calc
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600">Amount HT</label>
                <ConfidenceTag score={conf.amount_ht} />
              </div>
              <input
                type="number"
                step="0.01"
                value={amountHt}
                onChange={(e) => setAmountHt(e.target.value)}
                className={`${fieldCls("amount_ht")} font-mono tabular-nums`}
              />
            </div>

            <div>
              <label className="text-[11px] font-medium text-slate-600">VAT Rate (%)</label>
              <input
                type="number"
                step="0.1"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600">VAT Amount</label>
                <ConfidenceTag score={conf.tax_amount} />
              </div>
              <input
                type="number"
                step="0.01"
                value={taxAmount}
                onChange={(e) => setTaxAmount(e.target.value)}
                className={`${fieldCls("tax_amount")} font-mono tabular-nums`}
              />
            </div>

            <div>
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600">Total TTC</label>
                <ConfidenceTag score={conf.amount_ttc} />
              </div>
              <input
                type="number"
                step="0.01"
                value={amountTtc}
                onChange={(e) => setAmountTtc(e.target.value)}
                className={`${fieldCls("amount_ttc")} font-mono font-semibold tabular-nums`}
              />
            </div>
          </div>
        </div>

        {/* Editable Line Items */}
        <div className="rounded-md border border-slate-200 bg-white p-3">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Line Items ({lineItems.length})
            </p>
            <button
              type="button"
              onClick={addLine}
              className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              + Add line
            </button>
          </div>

          {lineItems.length === 0 ? (
            <p className="text-xs text-slate-400">No itemized lines recorded.</p>
          ) : (
            <div className="space-y-2">
              {lineItems.map((item, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 items-center gap-1.5 rounded border border-slate-100 bg-slate-50/70 p-2"
                >
                  <input
                    type="text"
                    value={item.description}
                    onChange={(e) => updateLine(idx, { description: e.target.value })}
                    placeholder="Item description"
                    className="col-span-12 rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 sm:col-span-5"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={item.quantity}
                    onChange={(e) =>
                      updateLine(idx, { quantity: Number.parseFloat(e.target.value) || 0 })
                    }
                    title="Quantity"
                    className="col-span-3 rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums sm:col-span-2"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={item.unit_price}
                    onChange={(e) =>
                      updateLine(idx, { unit_price: Number.parseFloat(e.target.value) || 0 })
                    }
                    title="Unit price"
                    className="col-span-4 rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs tabular-nums sm:col-span-2"
                  />
                  <input
                    type="number"
                    step="0.01"
                    value={item.line_total}
                    onChange={(e) =>
                      updateLine(idx, { line_total: Number.parseFloat(e.target.value) || 0 })
                    }
                    title="Line total"
                    className="col-span-4 rounded border border-slate-300 bg-white px-1.5 py-1 font-mono text-xs font-medium tabular-nums sm:col-span-2"
                  />
                  <button
                    type="button"
                    onClick={() => removeLine(idx)}
                    className="col-span-1 text-center text-xs font-bold text-slate-400 hover:text-rose-600"
                    aria-label="Remove line"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Reviewer Notes */}
        <div>
          <label className="text-xs font-medium text-slate-600">Reviewer Notes</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Audit trail comment or exception note..."
            className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Sticky action footer */}
      <div className="border-t border-slate-200 bg-slate-50 px-3.5 py-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!hasPrev || saving}
              onClick={onPrev}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              title="Previous receipt (K)"
            >
              Prev (K)
            </button>
            <button
              type="button"
              disabled={!hasNext || saving}
              onClick={onNext}
              className="rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              title="Next receipt (J)"
            >
              Next (J)
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSave(expense.id, buildPayload())}
              className="rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
            >
              Save
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSave(expense.id, buildPayload("rejected"), "rejected")}
              className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
              title="Reject (R)"
            >
              Reject (R)
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void onSave(expense.id, buildPayload("approved"), "approved")}
              className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              title="Approve (A)"
            >
              Approve (A)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function ReviewInbox() {
  const searchParams = useSearchParams();
  const requestedIdParam = searchParams.get("id");
  const requestedId = requestedIdParam ? Number.parseInt(requestedIdParam, 10) : null;

  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [standards, setStandards] = useState<Record<AccountingStandard, AccountDefinition[]>>({
    SYSCOHADA: [],
    PCG: [],
  });
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [queueFilter, setQueueFilter] = useState<"pending" | "all">(
    requestedId ? "all" : "pending"
  );
  const [selectedId, setSelectedId] = useState<number | null>(requestedId);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadWorkspace = useCallback(async () => {
    try {
      const [expData, stdData, healthData] = await Promise.all([
        fetchExpenses(),
        fetchAccountingStandards(),
        fetchHealth().catch(() => null),
      ]);
      setExpenses(expData);
      setStandards(stdData.standards);
      if (healthData) setHealth(healthData);
      setBannerError(null);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to load review workspace.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadWorkspace();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadWorkspace]);

  const pendingCount = useMemo(
    () => expenses.filter((e) => e.status === "pending").length,
    [expenses]
  );

  const queueItems = useMemo(
    () => (queueFilter === "pending" ? expenses.filter((e) => e.status === "pending") : expenses),
    [expenses, queueFilter]
  );

  const activeExpense = useMemo(() => {
    if (selectedId !== null) {
      const match = queueItems.find((e) => e.id === selectedId);
      if (match) return match;
      const anyMatch = expenses.find((e) => e.id === selectedId);
      if (anyMatch && queueFilter === "all") return anyMatch;
    }
    return queueItems[0] ?? null;
  }, [queueItems, expenses, selectedId, queueFilter]);

  const activeIndex = activeExpense
    ? queueItems.findIndex((e) => e.id === activeExpense.id)
    : -1;

  const processUpload = async (candidate: File | null) => {
    if (!candidate || uploading) return;
    if (candidate.type && !ALLOWED_MIME_TYPES.has(candidate.type)) {
      setBannerError("Unsupported file type. Upload JPEG, PNG, WebP, or PDF.");
      return;
    }
    if (candidate.size > MAX_UPLOAD_BYTES) {
      setBannerError("File exceeds 10 MB limit.");
      return;
    }

    setUploading(true);
    setBannerError(null);
    setFeedback(null);
    try {
      const extracted = await extractReceipt(candidate, health?.default_accounting_standard);
      const saved = await createExpense({
        merchant: extracted.merchant,
        invoice_number: extracted.invoice_number,
        invoice_date: extracted.invoice_date,
        amount_ht: extracted.amount_ht,
        tax_rate: extracted.tax_rate,
        tax_amount: extracted.tax_amount,
        amount_ttc: extracted.amount_ttc,
        currency: extracted.currency,
        category: extracted.category,
        account_code: extracted.account_code,
        account_label: extracted.account_label,
        payment_method: extracted.payment_method,
        accounting_standard: extracted.accounting_standard,
        cost_center: extracted.cost_center,
        confidence_score: extracted.confidence_score,
        field_confidences: extracted.field_confidences,
        receipt_url: extracted.receipt_url,
        receipt_storage_key: extracted.receipt_storage_key,
        receipt_mime_type: extracted.mime_type,
        file_name: candidate.name,
        file_sha256: extracted.file_sha256,
        extraction_mode: extracted.mode,
        status: "pending",
        line_items: extracted.line_items,
      });

      setExpenses((prev) => [saved, ...prev]);
      setSelectedId(saved.id);
      setFeedback(
        extracted.mode === "demo"
          ? `Uploaded & extracted in Demo Mode — ${saved.merchant} ready for review.`
          : `Uploaded & extracted via ${extracted.provider} — ${saved.merchant} ready for review.`
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    void processUpload(e.target.files?.[0] ?? null);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void processUpload(e.dataTransfer.files?.[0] ?? null);
  };

  const handleSave = async (
    id: number,
    payload: Parameters<typeof updateExpense>[1],
    nextStatus?: ExpenseStatus
  ) => {
    setSaving(true);
    setBannerError(null);
    setFeedback(null);
    try {
      const updated = await updateExpense(id, payload);
      setExpenses((prev) => prev.map((e) => (e.id === id ? updated : e)));

      if (nextStatus && queueFilter === "pending") {
        const remaining = queueItems.filter((e) => e.id !== id);
        setSelectedId(remaining[0]?.id ?? null);
      } else {
        setSelectedId(updated.id);
      }

      setFeedback(
        nextStatus
          ? `Expense #${id} marked as ${nextStatus}.`
          : `Saved changes to expense #${id}.`
      );
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to save expense.");
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: number) => {
    setSaving(true);
    setBannerError(null);
    setFeedback(null);
    try {
      await deleteExpense(id);
      setExpenses((prev) => prev.filter((e) => e.id !== id));
      const remaining = queueItems.filter((e) => e.id !== id);
      setSelectedId(remaining[0]?.id ?? null);
      setFeedback(`Deleted expense #${id}.`);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Failed to delete expense.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell
      pendingCountOverride={pendingCount}
      onQuickUploadClick={() => fileInputRef.current?.click()}
    >
      <div className="mx-auto flex h-full max-w-[1600px] flex-col gap-2.5 p-3">
        {/* Top bar + quick upload dropzone */}
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-base font-semibold tracking-tight text-slate-900">Review Inbox</h1>
            <p className="text-xs text-slate-500">
              Inspect stored receipts side-by-side, verify tax math, and post to SYSCOHADA or PCG.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => !uploading && fileInputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !uploading) {
                fileInputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-dashed px-3.5 py-1.5 text-xs transition-colors ${
              dragging
                ? "border-slate-900 bg-slate-100"
                : "border-slate-300 bg-white hover:border-slate-500"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded border border-slate-200 bg-slate-50 font-mono text-xs font-semibold text-slate-700">
                +
              </span>
              <div>
                <p className="font-medium text-slate-800">
                  {uploading ? "Extracting & storing receipt…" : "Drop a receipt or click to upload"}
                </p>
                <p className="text-[11px] text-slate-500">JPEG, PNG, WebP, or PDF · max 10 MB</p>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFileInput}
              className="sr-only"
              aria-label="Upload receipt file"
            />
          </div>
        </div>

        {/* Discreet demo mode banner */}
        {health?.ai_mode === "demo" && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-1.5 text-xs text-amber-900"
          >
            <span>
              <strong className="font-semibold">Demo Mode active:</strong> receipt parsing uses
              realistic structured samples until <code className="font-mono">ANTHROPIC_API_KEY</code>{" "}
              or <code className="font-mono">OPENAI_API_KEY</code> is configured in{" "}
              <code className="font-mono">.env</code>. All uploads and edits persist to SQLite.
            </span>
          </div>
        )}

        {bannerError && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {bannerError}
          </div>
        )}

        {feedback && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {feedback}
          </div>
        )}

        {/* 3-zone Split-Screen Workspace */}
        {loading ? (
          <div className="flex flex-1 items-center justify-center rounded-lg border border-slate-200 bg-white py-24 text-sm text-slate-500">
            Loading review queue…
          </div>
        ) : (
          <div className="grid flex-1 grid-cols-1 gap-3 lg:grid-cols-[260px_minmax(0,1fr)_430px]">
            {/* Zone 1: Narrow Queue Column */}
            <aside className="flex max-h-[calc(100vh-148px)] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
                <div className="flex rounded border border-slate-200 bg-white p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setQueueFilter("pending")}
                    className={`rounded px-2 py-0.5 font-medium ${
                      queueFilter === "pending"
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    Pending ({pendingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setQueueFilter("all")}
                    className={`rounded px-2 py-0.5 font-medium ${
                      queueFilter === "all"
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    All ({expenses.length})
                  </button>
                </div>
              </div>

              <div className="flex-1 divide-y divide-slate-100 overflow-y-auto">
                {queueItems.length === 0 ? (
                  <div className="px-4 py-12 text-center">
                    <p className="text-xs font-medium text-slate-700">Queue is clear</p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      Upload a receipt or switch to All to review processed items.
                    </p>
                  </div>
                ) : (
                  queueItems.map((item) => {
                    const isSelected = activeExpense?.id === item.id;
                    const lowConf = hasLowConfidence(item);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setSelectedId(item.id)}
                        className={`block w-full px-3 py-2.5 text-left transition-colors ${
                          isSelected
                            ? "border-l-2 border-l-slate-900 bg-slate-100/90"
                            : "hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <p className="truncate text-xs font-semibold text-slate-900">
                            {item.merchant}
                          </p>
                          <p className="shrink-0 font-mono text-xs font-semibold tabular-nums text-slate-900">
                            {formatMoney(item.amount_ttc, item.currency)}
                          </p>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                          <span className="truncate font-mono">
                            {item.account_code} · {item.invoice_date || "No date"}
                          </span>
                          <span className="flex items-center gap-1">
                            {item.tax_mismatch_flag && (
                              <span
                                className="rounded bg-amber-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-amber-800"
                                title="Tax mismatch detected"
                              >
                                TAX
                              </span>
                            )}
                            {lowConf && (
                              <span
                                className="h-2 w-2 rounded-full bg-amber-500"
                                title="Low-confidence field (<80%)"
                              />
                            )}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Zone 2: Receipt Document Viewer */}
            <section className="min-h-[380px] lg:max-h-[calc(100vh-148px)]">
              <ReceiptViewer
                key={activeExpense?.id ?? "empty"}
                receiptUrl={activeExpense?.receipt_url ?? null}
                mimeType={activeExpense?.receipt_mime_type ?? null}
                fileName={activeExpense?.file_name ?? null}
                fileSha256={activeExpense?.file_sha256 ?? null}
              />
            </section>

            {/* Zone 3: Accounting Verification Panel */}
            <section className="lg:max-h-[calc(100vh-148px)]">
              {activeExpense ? (
                <ExpenseReviewForm
                  key={`${activeExpense.id}-${activeExpense.status}-${activeExpense.amount_ttc}-${activeExpense.account_code}`}
                  expense={activeExpense}
                  standards={standards}
                  saving={saving}
                  hasPrev={activeIndex > 0}
                  hasNext={activeIndex >= 0 && activeIndex < queueItems.length - 1}
                  onSave={handleSave}
                  onDelete={handleDelete}
                  onPrev={() => {
                    if (activeIndex > 0) setSelectedId(queueItems[activeIndex - 1].id);
                  }}
                  onNext={() => {
                    if (activeIndex >= 0 && activeIndex < queueItems.length - 1) {
                      setSelectedId(queueItems[activeIndex + 1].id);
                    }
                  }}
                />
              ) : (
                <div className="flex h-full min-h-[300px] items-center justify-center rounded-lg border border-slate-200 bg-white p-6 text-center">
                  <div>
                    <p className="text-sm font-semibold text-slate-800">No receipt selected</p>
                    <p className="mt-1 text-xs text-slate-500">
                      Select an item from the queue or upload a new receipt to begin accounting review.
                    </p>
                  </div>
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
