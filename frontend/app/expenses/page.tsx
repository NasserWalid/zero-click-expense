"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  CATEGORY_OPTIONS,
  PolicyBlockError,
  categoryLabel,
  deleteExpense,
  fetchExpenses,
  formatDateTime,
  formatMoney,
  updateExpense,
} from "@/lib/api";
import type { AccountingStandard, ExpenseRecord, ExpenseStatus } from "@/lib/types";

export default function ExpensesLedgerPage() {
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [blockedAlert, setBlockedAlert] = useState<{ id: number; message: string } | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<ExpenseStatus | "">("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [standardFilter, setStandardFilter] = useState<AccountingStandard | "">("");
  const [sortBy, setSortBy] = useState<"created_at" | "invoice_date" | "amount_ttc" | "merchant">(
    "created_at"
  );
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  const loadLedger = useCallback(async () => {
    try {
      const data = await fetchExpenses({
        status: statusFilter,
        category: categoryFilter,
        accounting_standard: standardFilter,
        search,
        sort_by: sortBy,
        sort_dir: sortDir,
      });
      setExpenses(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load expense ledger.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, categoryFilter, standardFilter, search, sortBy, sortDir]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLedger();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadLedger]);

  const totalsByCurrency = useMemo(() => {
    const map = new Map<string, { ht: number; tax: number; ttc: number; count: number }>();
    for (const item of expenses) {
      const curr = item.currency || "XOF";
      const existing = map.get(curr) ?? { ht: 0, tax: 0, ttc: 0, count: 0 };
      existing.ht += item.amount_ht;
      existing.tax += item.tax_amount;
      existing.ttc += item.amount_ttc;
      existing.count += 1;
      map.set(curr, existing);
    }
    return Array.from(map.entries());
  }, [expenses]);

  const handleQuickStatus = async (id: number, nextStatus: ExpenseStatus) => {
    setBusyId(id);
    setError(null);
    setBlockedAlert(null);
    try {
      const updated = await updateExpense(id, { status: nextStatus });
      setExpenses((prev) => prev.map((e) => (e.id === id ? updated : e)));
    } catch (err) {
      if (err instanceof PolicyBlockError) {
        setBlockedAlert({ id, message: err.message });
      } else {
        setError(err instanceof Error ? err.message : "Failed to update status.");
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: number) => {
    setBusyId(id);
    try {
      await deleteExpense(id);
      setExpenses((prev) => prev.filter((e) => e.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete expense.");
    } finally {
      setBusyId(null);
    }
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) {
      setSortDir((d) => (d === "desc" ? "asc" : "desc"));
    } else {
      setSortBy(col);
      setSortDir("desc");
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">Expense Ledger</h1>
            <p className="text-xs text-slate-500">
              Complete SQLite accounting register with live HT, VAT, and TTC totals across filters.
            </p>
          </div>
          <Link
            href="/inbox"
            className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            Open Review Inbox
          </Link>
        </div>

        {/* Dynamic HT / VAT / TTC summary strip */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {totalsByCurrency.length === 0 ? (
            <>
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Total HT (Excl. Tax)
                </p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">—</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Total Recoverable VAT
                </p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">—</p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Total TTC (Incl. Tax)
                </p>
                <p className="mt-1 font-mono text-xl font-semibold tabular-nums text-slate-900">—</p>
              </div>
            </>
          ) : (
            <>
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Total HT (Excl. Tax)
                </p>
                <div className="mt-1 space-y-0.5">
                  {totalsByCurrency.map(([curr, t]) => (
                    <p
                      key={curr}
                      className="font-mono text-lg font-semibold tabular-nums text-slate-900"
                    >
                      {formatMoney(t.ht, curr)}
                    </p>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Total VAT
                </p>
                <div className="mt-1 space-y-0.5">
                  {totalsByCurrency.map(([curr, t]) => (
                    <p
                      key={curr}
                      className="font-mono text-lg font-semibold tabular-nums text-slate-900"
                    >
                      {formatMoney(t.tax, curr)}
                    </p>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3">
                <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                  Total TTC ({expenses.length} entries)
                </p>
                <div className="mt-1 space-y-0.5">
                  {totalsByCurrency.map(([curr, t]) => (
                    <p
                      key={curr}
                      className="font-mono text-lg font-semibold tabular-nums text-slate-900"
                    >
                      {formatMoney(t.ttc, curr)}
                    </p>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search merchant, invoice #, account..."
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none lg:col-span-2"
          />

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as ExpenseStatus | "")}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="">All categories</option>
            {CATEGORY_OPTIONS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>

          <select
            value={standardFilter}
            onChange={(e) => setStandardFilter(e.target.value as AccountingStandard | "")}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          >
            <option value="">All standards</option>
            <option value="SYSCOHADA">SYSCOHADA</option>
            <option value="PCG">PCG</option>
          </select>
        </div>

        {blockedAlert && (
          <div
            role="alert"
            data-testid="ledger-policy-block-alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900"
          >
            <span>
              <strong className="font-semibold">Expense #{blockedAlert.id} blocked (HTTP 409):</strong>{" "}
              {blockedAlert.message}
            </span>
            <Link
              href={`/inbox?id=${blockedAlert.id}`}
              className="shrink-0 rounded bg-rose-700 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800"
            >
              Review &amp; Override in Inbox
            </Link>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        {/* Ledger Table */}
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {loading ? (
            <div className="py-16 text-center text-sm text-slate-500">Loading ledger…</div>
          ) : expenses.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">
              No expenses match the active filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2.5 font-medium">
                      <button type="button" onClick={() => toggleSort("invoice_date")}>
                        Date {sortBy === "invoice_date" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                      </button>
                    </th>
                    <th className="px-3 py-2.5 font-medium">
                      <button type="button" onClick={() => toggleSort("merchant")}>
                        Vendor · Invoice {sortBy === "merchant" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                      </button>
                    </th>
                    <th className="px-3 py-2.5 font-medium">Account · Standard</th>
                    <th className="px-3 py-2.5 text-right font-medium">HT</th>
                    <th className="px-3 py-2.5 text-right font-medium">VAT</th>
                    <th className="px-3 py-2.5 text-right font-medium">
                      <button type="button" onClick={() => toggleSort("amount_ttc")}>
                        TTC {sortBy === "amount_ttc" ? (sortDir === "asc" ? "↑" : "↓") : ""}
                      </button>
                    </th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 text-right font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {expenses.map((item) => {
                    const isBusy = busyId === item.id;
                    const badgeCls = {
                      pending: "border-amber-200 bg-amber-50 text-amber-800",
                      approved: "border-emerald-200 bg-emerald-50 text-emerald-700",
                      rejected: "border-rose-200 bg-rose-50 text-rose-700",
                    }[item.status];

                    return (
                      <tr key={item.id} className="hover:bg-slate-50/80">
                        <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                          <p className="font-mono text-slate-900">
                            {item.invoice_date || formatDateTime(item.created_at)}
                          </p>
                          <p className="text-[11px] text-slate-400">#{item.id}</p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-semibold text-slate-900">{item.merchant}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {item.invoice_number || "No invoice #"} · {categoryLabel(item.category)}
                          </p>
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-mono font-medium text-slate-800">
                            {item.account_code}{" "}
                            <span className="rounded bg-slate-100 px-1 py-0.5 text-[10px] text-slate-600">
                              {item.accounting_standard}
                            </span>
                          </p>
                          <p className="truncate text-[11px] text-slate-500">
                            {item.cost_center ? `${item.cost_center} · ` : ""}
                            {item.account_label}
                          </p>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {formatMoney(item.amount_ht, item.currency)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {formatMoney(item.tax_amount, item.currency)}
                          {item.tax_mismatch_flag && (
                            <span className="ml-1 rounded bg-amber-100 px-1 py-0.5 text-[10px] font-semibold text-amber-800">
                              !
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {formatMoney(item.amount_ttc, item.currency)}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold capitalize ${badgeCls}`}
                          >
                            {item.status}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Link
                              href={`/inbox?id=${item.id}`}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                            >
                              Inspect
                            </Link>
                            {item.status === "pending" && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickStatus(item.id, "approved")}
                                className="rounded bg-slate-900 px-2 py-1 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                              >
                                Approve
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDelete(item.id)}
                              className="rounded px-1.5 py-1 text-[11px] text-slate-400 hover:text-rose-600 disabled:opacity-50"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
