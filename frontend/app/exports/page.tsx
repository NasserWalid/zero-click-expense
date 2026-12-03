"use client";

import { useCallback, useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  fetchExportHistory,
  formatDateTime,
  formatMoney,
  generateExportFile,
} from "@/lib/api";
import type { AccountingStandard, ExportBatch, ExportFormat } from "@/lib/types";

const EXPORT_CARDS: {
  format: ExportFormat;
  title: string;
  badge: string;
  description: string;
  extension: string;
}[] = [
  {
    format: "odoo_csv",
    title: "Odoo Balanced CSV",
    badge: "Double-Entry",
    description:
      "Balanced Debit = Credit import journal (charge 6xxxxx + recoverable VAT 445200/445660 vs supplier/bank 401100/521000) with analytic distribution.",
    extension: ".csv",
  },
  {
    format: "fec",
    title: "FEC Accounting File",
    badge: "18 Columns",
    description:
      "Tab-separated French/OHADA statutory FEC format with balanced EcritureNum entries, YYYYMMDD dates, and comma-formatted Debit/Credit amounts.",
    extension: ".txt",
  },
  {
    format: "excel",
    title: "Analytical Excel Workbook",
    badge: "3 Sheets",
    description:
      "Formatted .xlsx workbook containing Summary by Category, complete Expense Ledger, and Flags & Anomalies review sheet.",
    extension: ".xlsx",
  },
  {
    format: "pdf",
    title: "Consolidated Expense Report",
    badge: "Sign-Off PDF",
    description:
      "Institutional A4 landscape report with multi-currency HT/VAT/TTC summary, itemized approved entries, and controller signature block.",
    extension: ".pdf",
  },
];

export default function ExportsPage() {
  const [statusFilter, setStatusFilter] = useState("approved");
  const [standardFilter, setStandardFilter] = useState<AccountingStandard | "">("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [history, setHistory] = useState<ExportBatch[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [runningFormat, setRunningFormat] = useState<ExportFormat | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadHistory = useCallback(async () => {
    try {
      const data = await fetchExportHistory();
      setHistory(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load export history.");
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadHistory();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadHistory]);

  const handleExport = async (format: ExportFormat) => {
    setRunningFormat(format);
    setError(null);
    setFeedback(null);
    try {
      const { blob, filename } = await generateExportFile({
        format,
        status: statusFilter,
        accounting_standard: standardFilter || null,
        date_from: dateFrom || null,
        date_to: dateTo || null,
      });

      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setFeedback(`Generated and downloaded ${filename}.`);
      await loadHistory();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Export failed.");
    } finally {
      setRunningFormat(null);
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">
            Accounting &amp; ERP Exports
          </h1>
          <p className="text-xs text-slate-500">
            Generate balanced double-entry journals for Odoo and FEC, multi-sheet Excel workbooks,
            and sign-off PDF reports.
          </p>
        </div>

        {/* Scope Filters */}
        <div className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="text-[11px] font-medium text-slate-600">Status Scope</label>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="approved">Approved only (Recommended)</option>
              <option value="all">All statuses</option>
              <option value="pending">Pending only</option>
              <option value="rejected">Rejected only</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600">Accounting Standard</label>
            <select
              value={standardFilter}
              onChange={(e) => setStandardFilter(e.target.value as AccountingStandard | "")}
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
            >
              <option value="">All standards (SYSCOHADA &amp; PCG)</option>
              <option value="SYSCOHADA">SYSCOHADA only</option>
              <option value="PCG">PCG only</option>
            </select>
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600">Invoice Date From</label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
            />
          </div>

          <div>
            <label className="text-[11px] font-medium text-slate-600">Invoice Date To</label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900"
            />
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {error}
          </div>
        )}
        {feedback && (
          <div
            data-testid="export-feedback"
            className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
          >
            {feedback}
          </div>
        )}

        {/* 4 Export Format Cards */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {EXPORT_CARDS.map((card) => {
            const busy = runningFormat === card.format;
            return (
              <div
                key={card.format}
                className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-sm font-semibold text-slate-900">{card.title}</h2>
                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
                      {card.badge}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-500">
                    {card.description}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                  <span className="font-mono text-[11px] text-slate-400">
                    Format: {card.format} ({card.extension})
                  </span>
                  <button
                    type="button"
                    data-testid={`export-btn-${card.format}`}
                    disabled={runningFormat !== null}
                    onClick={() => void handleExport(card.format)}
                    className="rounded-md bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {busy ? "Generating…" : `Download ${card.extension.toUpperCase()}`}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {/* Export Batch History */}
        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
              Export History ({history.length})
            </h2>
          </div>

          {loadingHistory ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading history…</div>
          ) : history.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              No accounting exports generated yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[700px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2 font-medium">Generated At</th>
                    <th className="px-3 py-2 font-medium">Format · File</th>
                    <th className="px-3 py-2 font-medium">Scope</th>
                    <th className="px-3 py-2 text-right font-medium">Entries</th>
                    <th className="px-3 py-2 text-right font-medium">Totals</th>
                    <th className="px-4 py-2 text-right font-medium">Actor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {history.map((batch) => {
                    const currEntries = Object.entries(batch.currency_summary || {});
                    return (
                      <tr key={batch.id} className="hover:bg-slate-50">
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600">
                          {formatDateTime(batch.created_at)}
                        </td>
                        <td className="px-3 py-2.5">
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-800">
                            {batch.format}
                          </span>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-600">
                            {batch.filename}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600">
                          {batch.status_filter || "all"} · {batch.accounting_standard || "ALL"}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {batch.row_count}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right font-mono tabular-nums text-slate-900">
                          {currEntries.length > 0
                            ? currEntries
                                .map(([c, amt]) => formatMoney(amt, c))
                                .join(" · ")
                            : "—"}
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-[11px] text-slate-500">
                          {batch.generated_by_email || "system"}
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
