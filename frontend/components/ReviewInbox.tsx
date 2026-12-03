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
  MAX_BATCH_FILES,
  MAX_UPLOAD_BYTES,
  PAYMENT_METHOD_OPTIONS,
  PolicyBlockError,
  batchExtractReceipts,
  createExpense,
  deleteExpense,
  extractReceipt,
  fetchAccountingStandards,
  fetchExpenses,
  fetchHealth,
  formatMoney,
  sourceChannelLabel,
  updateExpense,
} from "@/lib/api";
import type {
  AccountDefinition,
  AccountingStandard,
  BatchExtractResponse,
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
  return (
    typeof expense.confidence_score === "number" &&
    expense.confidence_score < LOW_CONFIDENCE_THRESHOLD
  );
}

function hasBlockingFlags(expense: ExpenseRecord): boolean {
  return (expense.policy_flags || []).some((f) => f.severity === "blocking");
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
  onSave: (
    id: number,
    payload: Parameters<typeof updateExpense>[1],
    nextStatus?: ExpenseStatus
  ) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onJumpToExpense: (targetId: number) => void;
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
  onJumpToExpense,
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

  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState(expense.override_reason ?? "");
  const [overrideError, setOverrideError] = useState<string | null>(null);
  const overrideInputRef = useRef<HTMLInputElement>(null);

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

  const policyFlags = expense.policy_flags || [];
  const blockingFlags = policyFlags.filter((f) => f.severity === "blocking");
  const isBlocked = blockingFlags.length > 0;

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
    (statusOverride?: ExpenseStatus, withOverride = false) => {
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
        override_policy_blocks: withOverride,
        override_reason: withOverride ? overrideReason.trim() : undefined,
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
      overrideReason,
    ]
  );

  const attemptApprove = useCallback(async () => {
    if (isBlocked) {
      if (!overrideOpen) {
        setOverrideOpen(true);
        setOverrideError(null);
        setTimeout(() => overrideInputRef.current?.focus(), 0);
        return;
      }
      if (!overrideReason.trim()) {
        setOverrideError("Provide an override reason to approve a policy-blocked expense.");
        overrideInputRef.current?.focus();
        return;
      }
      setOverrideError(null);
      await onSave(expense.id, buildPayload("approved", true), "approved");
      return;
    }

    try {
      await onSave(expense.id, buildPayload("approved", false), "approved");
    } catch (err) {
      if (err instanceof PolicyBlockError) {
        setOverrideOpen(true);
        setOverrideError(err.message);
        setTimeout(() => overrideInputRef.current?.focus(), 0);
      }
    }
  }, [isBlocked, overrideOpen, overrideReason, onSave, expense.id, buildPayload]);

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
        void attemptApprove();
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
  }, [expense.id, saving, hasNext, hasPrev, onNext, onPrev, onSave, buildPayload, attemptApprove]);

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
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-200 bg-slate-50 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-xs font-semibold text-slate-600">#{expense.id}</span>
          <span
            className={`rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${statusPill}`}
          >
            {expense.status}
          </span>
          <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-700">
            {sourceChannelLabel(expense.source_channel)}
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
        {/* Duplicates & Policy Checks Panel */}
        {(policyFlags.length > 0 || expense.duplicate_of_id !== null) && (
          <div
            data-testid="policy-checks-panel"
            className={`rounded-md border p-2.5 ${
              isBlocked
                ? "border-rose-300 bg-rose-50/80"
                : "border-amber-300 bg-amber-50/70"
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p
                className={`text-[10px] font-semibold uppercase tracking-wider ${
                  isBlocked ? "text-rose-900" : "text-amber-900"
                }`}
              >
                Duplicates &amp; Policy Checks ({policyFlags.length})
              </p>
              {expense.duplicate_of_id !== null && (
                <button
                  type="button"
                  onClick={() => onJumpToExpense(expense.duplicate_of_id!)}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-800 hover:bg-slate-100"
                >
                  Open original #{expense.duplicate_of_id}
                </button>
              )}
            </div>
            <ul className="mt-1.5 space-y-1">
              {policyFlags.map((flag, idx) => (
                <li key={`${flag.code}-${idx}`} className="flex items-start gap-1.5 text-[11px]">
                  <span
                    className={`mt-0.5 shrink-0 rounded px-1.5 py-0.25 font-mono text-[10px] font-semibold uppercase ${
                      flag.severity === "blocking"
                        ? "bg-rose-600 text-white"
                        : "bg-amber-200 text-amber-950"
                    }`}
                  >
                    {flag.severity}
                  </span>
                  <span className={flag.severity === "blocking" ? "text-rose-950" : "text-amber-950"}>
                    {flag.message}
                  </span>
                </li>
              ))}
            </ul>
            {expense.override_reason && (
              <p className="mt-1.5 border-t border-slate-200/70 pt-1 text-[11px] text-slate-700">
                <strong className="font-semibold">Recorded override:</strong> {expense.override_reason}
              </p>
            )}
          </div>
        )}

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
        <div className="rounded-md border border-slate-200 bg-white p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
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
            <div className="space-y-1.5">
              {lineItems.map((item, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-12 items-center gap-1.5 rounded border border-slate-100 bg-slate-50/70 p-1.5"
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

        {/* Raw ingested message (SMS / Webhook) */}
        {expense.raw_payload && (
          <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Source Payload
            </p>
            <p className="mt-1 break-words font-mono text-[11px] leading-relaxed text-slate-700">
              {expense.raw_payload}
            </p>
          </div>
        )}

        {/* Reviewer Notes */}
        <div>
          <label className="text-[11px] font-medium text-slate-600">Reviewer Notes</label>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Audit trail comment or exception note..."
            className="mt-0.5 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>
      </div>

      {/* Inline Policy Override Prompt */}
      {overrideOpen && (
        <div
          data-testid="override-prompt"
          className="border-t border-rose-200 bg-rose-50 px-3.5 py-2.5"
        >
          <div className="flex items-center justify-between gap-2">
            <label className="text-[11px] font-semibold text-rose-900">
              Override reason required to approve blocked expense
            </label>
            <button
              type="button"
              onClick={() => {
                setOverrideOpen(false);
                setOverrideError(null);
              }}
              className="text-[11px] text-rose-700 underline"
            >
              Cancel
            </button>
          </div>
          <div className="mt-1.5 flex gap-1.5">
            <input
              ref={overrideInputRef}
              type="text"
              value={overrideReason}
              onChange={(e) => {
                setOverrideReason(e.target.value);
                setOverrideError(null);
              }}
              placeholder="e.g. Verified distinct purchase with fleet manager"
              className="min-w-0 flex-1 rounded border border-rose-300 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-rose-600 focus:outline-none"
            />
            <button
              type="button"
              disabled={saving}
              onClick={() => void attemptApprove()}
              className="shrink-0 rounded bg-rose-700 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800 disabled:opacity-50"
            >
              Override &amp; Approve
            </button>
          </div>
          {overrideError && <p className="mt-1 text-[11px] text-rose-800">{overrideError}</p>}
        </div>
      )}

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
              onClick={() => void attemptApprove()}
              className={`rounded px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                isBlocked ? "bg-rose-700 hover:bg-rose-800" : "bg-slate-900 hover:bg-slate-800"
              }`}
              title={isBlocked ? "Blocked by policy — requires override (A)" : "Approve (A)"}
            >
              {isBlocked ? "Override (A)" : "Approve (A)"}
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
  const [batchSummary, setBatchSummary] = useState<BatchExtractResponse | null>(null);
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

  const processFiles = async (fileList: FileList | File[] | null) => {
    const files = fileList ? Array.from(fileList) : [];
    if (files.length === 0 || uploading) return;

    if (files.length > MAX_BATCH_FILES) {
      setBannerError(`Maximum ${MAX_BATCH_FILES} files per batch.`);
      return;
    }

    setUploading(true);
    setBannerError(null);
    setFeedback(null);

    try {
      if (files.length === 1) {
        const candidate = files[0];
        if (candidate.type && !ALLOWED_MIME_TYPES.has(candidate.type)) {
          setBannerError("Unsupported file type. Upload JPEG, PNG, WebP, or PDF.");
          return;
        }
        if (candidate.size > MAX_UPLOAD_BYTES) {
          setBannerError("File exceeds 10 MB limit.");
          return;
        }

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
          source_channel: "manual_upload",
          status: "pending",
          line_items: extracted.line_items,
        });

        setBatchSummary(null);
        setExpenses((prev) => [saved, ...prev]);
        setSelectedId(saved.id);
        setFeedback(
          extracted.mode === "demo"
            ? `Uploaded & extracted in Demo Mode — ${saved.merchant} ready for review.`
            : `Uploaded & extracted via ${extracted.provider} — ${saved.merchant} ready for review.`
        );
      } else {
        const report = await batchExtractReceipts(files, health?.default_accounting_standard);
        setBatchSummary(report);
        const refreshed = await fetchExpenses();
        setExpenses(refreshed);
        const preferred =
          report.results.find(
            (r) => r.expense_id !== null && r.flags.some((f) => f.severity === "blocking")
          ) ??
          report.results.find((r) => r.outcome === "duplicate_flagged" && r.expense_id) ??
          report.results.find((r) => r.expense_id !== null);
        if (preferred?.expense_id) {
          setSelectedId(preferred.expense_id);
        }
        setFeedback(
          `Batch processed ${report.total} files: ${report.created} created, ${report.duplicate_flagged} duplicate flagged, ${report.rejected} rejected.`
        );
      }

      if (fileInputRef.current) fileInputRef.current.value = "";
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    void processFiles(e.target.files);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void processFiles(e.dataTransfer.files);
  };

  const handleJumpToExpense = (targetId: number) => {
    const existsInPending = expenses.some((e) => e.id === targetId && e.status === "pending");
    if (!existsInPending) {
      setQueueFilter("all");
    }
    setSelectedId(targetId);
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
      if (err instanceof PolicyBlockError) {
        setBannerError(err.message);
        throw err;
      }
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
        {/* Top bar + multi-file batch dropzone */}
        <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h1 className="text-base font-semibold tracking-tight text-slate-900">Review Inbox</h1>
            <p className="text-xs text-slate-500">
              Batch-upload receipts, resolve duplicates and policy alerts, and post to SYSCOHADA or PCG.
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
                  {uploading
                    ? "Processing receipts & policy checks…"
                    : "Drop 1 to 20 receipts or click to batch-upload"}
                </p>
                <p className="text-[11px] text-slate-500">
                  JPEG, PNG, WebP, or PDF · max 10 MB each
                </p>
              </div>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/jpeg,image/png,image/webp,application/pdf"
              onChange={handleFileInput}
              className="sr-only"
              aria-label="Upload receipt files"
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

        {/* Compact Batch Upload Summary */}
        {batchSummary && (
          <div
            data-testid="batch-summary"
            className="rounded-md border border-slate-200 bg-white px-3 py-2 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold text-slate-900">
                  Batch Summary ({batchSummary.total} files)
                </span>
                <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[11px] text-emerald-800">
                  {batchSummary.created} created
                </span>
                <span className="rounded bg-rose-50 px-1.5 py-0.5 font-mono text-[11px] text-rose-800">
                  {batchSummary.duplicate_flagged} duplicate
                </span>
                {batchSummary.rejected > 0 && (
                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-700">
                    {batchSummary.rejected} rejected
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBatchSummary(null)}
                className="text-[11px] text-slate-500 underline hover:text-slate-800"
              >
                Dismiss
              </button>
            </div>
            <div className="mt-1.5 overflow-x-auto">
              <table className="w-full min-w-[500px] text-left text-[11px]">
                <tbody className="divide-y divide-slate-100">
                  {batchSummary.results.map((row, idx) => (
                    <tr key={`${row.filename}-${idx}`}>
                      <td className="py-1 pr-3 font-mono text-slate-800">{row.filename}</td>
                      <td className="py-1 pr-3">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase ${
                            row.outcome === "created"
                              ? "bg-emerald-50 text-emerald-700"
                              : row.outcome === "duplicate_flagged"
                              ? "bg-rose-100 text-rose-800"
                              : "bg-slate-200 text-slate-700"
                          }`}
                        >
                          {row.outcome}
                        </span>
                      </td>
                      <td className="py-1 pr-3 text-slate-600">
                        {row.outcome === "rejected"
                          ? row.reason
                          : row.duplicate_of_id
                          ? `Duplicate of #${row.duplicate_of_id} (${row.merchant})`
                          : `${row.merchant} · ${formatMoney(row.amount_ttc || 0, row.currency || "XOF")}`}
                      </td>
                      <td className="py-1 text-right">
                        {row.expense_id && (
                          <button
                            type="button"
                            onClick={() => handleJumpToExpense(row.expense_id!)}
                            className="font-medium text-slate-900 underline"
                          >
                            Inspect #{row.expense_id}
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
                    const blocked = hasBlockingFlags(item);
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
                            {item.account_code} · {sourceChannelLabel(item.source_channel)}
                          </span>
                          <span className="flex items-center gap-1">
                            {blocked && (
                              <span
                                className="rounded bg-rose-100 px-1 py-0.5 font-mono text-[10px] font-semibold text-rose-800"
                                title="Blocking policy alert"
                              >
                                BLK
                              </span>
                            )}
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
                  key={`${activeExpense.id}-${activeExpense.status}-${activeExpense.amount_ttc}-${activeExpense.account_code}-${activeExpense.policy_flags.length}`}
                  expense={activeExpense}
                  standards={standards}
                  saving={saving}
                  hasPrev={activeIndex > 0}
                  hasNext={activeIndex >= 0 && activeIndex < queueItems.length - 1}
                  onSave={handleSave}
                  onDelete={handleDelete}
                  onJumpToExpense={handleJumpToExpense}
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
                      Select an item from the queue or upload receipts to begin accounting review.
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
