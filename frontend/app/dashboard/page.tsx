"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  categoryLabel,
  fetchAnalyticsSummary,
  formatMoney,
  getStoredUser,
  sourceChannelLabel,
} from "@/lib/api";
import type { AnalyticsSummary, SourceChannel } from "@/lib/types";

function formatCompactMoney(amount: number, currency: string): string {
  const code = currency.toUpperCase();
  if (amount >= 1_000_000) return `${(amount / 1_000_000).toFixed(1)}M ${code}`;
  if (amount >= 10_000) return `${Math.round(amount / 1_000)}k ${code}`;
  return formatMoney(amount, code);
}

export default function DashboardPage() {
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTrendCurrency, setSelectedTrendCurrency] = useState<string | null>(null);
  const [canExport, setCanExport] = useState(false);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAnalyticsSummary();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load executive analytics.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      const role = getStoredUser()?.role;
      setCanExport(role === "accountant" || role === "admin");
      void loadSummary();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadSummary]);

  const trendCurrencies = useMemo(() => {
    if (!summary) return [];
    const seen = new Set<string>();
    const list: string[] = [];
    for (const row of summary.monthly_trend) {
      if (!seen.has(row.currency)) {
        seen.add(row.currency);
        list.push(row.currency);
      }
    }
    return list;
  }, [summary]);

  const activeTrendCurrency =
    selectedTrendCurrency && trendCurrencies.includes(selectedTrendCurrency)
      ? selectedTrendCurrency
      : trendCurrencies[0] ?? "XOF";

  const trendSeries = useMemo(() => {
    if (!summary) return [];
    return summary.monthly_trend.filter((row) => row.currency === activeTrendCurrency);
  }, [summary, activeTrendCurrency]);

  const maxTrendValue = useMemo(
    () => Math.max(1, ...trendSeries.map((row) => row.total_ttc)),
    [trendSeries]
  );

  const totalChannelCount = useMemo(() => {
    if (!summary) return 0;
    return summary.by_source_channel.reduce((acc, item) => acc + item.count, 0);
  }, [summary]);

  const approvedCurrencyRows = useMemo(() => {
    if (!summary) return [];
    const nonZero = summary.totals_by_currency.filter((row) => row.approved_count > 0);
    return nonZero.length > 0 ? nonZero : summary.totals_by_currency;
  }, [summary]);

  const pendingCurrencyRows = useMemo(() => {
    if (!summary) return [];
    const nonZero = summary.totals_by_currency.filter((row) => row.pending_count > 0);
    return nonZero.length > 0 ? nonZero : summary.totals_by_currency;
  }, [summary]);

  const duplicateCount = summary?.status_counts.duplicate_count ?? 0;
  const taxMismatchCount = summary?.status_counts.tax_mismatch_count ?? 0;

  return (
    <AppShell pendingCountOverride={summary?.status_counts.pending}>
      <div className="mx-auto max-w-[1400px] space-y-5 px-4 py-5 sm:px-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg font-semibold tracking-tight text-slate-900">
                Executive Dashboard
              </h1>
              {summary && (
                <span className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-600">
                  {summary.scope === "global" ? "Global Workspace" : "Personal Scope"}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-slate-500">
              Real-time spend telemetry, policy cap utilization, AI straight-through automation, and priority anomalies.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadSummary()}
              disabled={loading}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {loading ? "Refreshing…" : "Refresh"}
            </button>
            <Link
              href="/inbox"
              className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Open Review Inbox
            </Link>
            {canExport && (
              <Link
                href="/exports"
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                ERP Exports
              </Link>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        {/* Row 1: 4 Executive Multi-Currency KPI Cards */}
        <section
          aria-label="Executive KPIs"
          className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4"
        >
          {/* KPI 1: Approved Spend */}
          <div
            data-testid="kpi-approved-spend"
            className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Approved Spend
              </p>
              <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-emerald-700">
                {summary?.status_counts.approved ?? 0} posted
              </span>
            </div>
            <div className="mt-2.5 space-y-1">
              {approvedCurrencyRows.length === 0 ? (
                <p className="font-mono text-xl font-semibold tabular-nums text-slate-900">—</p>
              ) : (
                approvedCurrencyRows.map((row) => (
                  <div key={`app-${row.currency}`} className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {formatMoney(row.approved_ttc, row.currency)}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      VAT {formatMoney(row.approved_vat, row.currency)}
                    </span>
                  </div>
                ))
              )}
            </div>
            <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
              Verified TTC ready for Odoo / FEC export
            </p>
          </div>

          {/* KPI 2: Pending Review */}
          <div
            data-testid="kpi-pending-review"
            className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Pending Review
              </p>
              <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-amber-800">
                {summary?.status_counts.pending ?? 0} dossiers
              </span>
            </div>
            <div className="mt-2.5 space-y-1">
              {pendingCurrencyRows.length === 0 ? (
                <p className="font-mono text-xl font-semibold tabular-nums text-slate-900">—</p>
              ) : (
                pendingCurrencyRows.map((row) => (
                  <div key={`pend-${row.currency}`} className="flex items-baseline justify-between gap-2">
                    <span className="font-mono text-lg font-semibold tabular-nums text-slate-900">
                      {formatMoney(row.pending_ttc, row.currency)}
                    </span>
                    <span className="font-mono text-[10px] tabular-nums text-slate-400">
                      {row.pending_count} pending
                    </span>
                  </div>
                ))
              )}
            </div>
            <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2 text-[11px]">
              <span className="text-slate-500">Awaiting controller sign-off</span>
              <Link href="/inbox" className="font-medium text-slate-900 hover:underline">
                Triage →
              </Link>
            </div>
          </div>

          {/* KPI 3: Blocked / Anomalies */}
          <div
            data-testid="kpi-blocked-anomalies"
            className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Blocked / Anomalies
              </p>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                  (summary?.status_counts.blocked_count ?? 0) > 0
                    ? "bg-rose-50 text-rose-700"
                    : "bg-slate-100 text-slate-600"
                }`}
              >
                {summary?.status_counts.blocked_count ?? 0} blocking
              </span>
            </div>
            <div className="mt-2.5 space-y-1">
              <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900">
                {summary?.priority_anomalies.length ?? 0}
                <span className="ml-1.5 text-xs font-normal text-slate-500">
                  priority alerts
                </span>
              </p>
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-600">
                  {duplicateCount} {duplicateCount === 1 ? "duplicate" : "duplicates"}
                </span>
                <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-600">
                  {taxMismatchCount} {taxMismatchCount === 1 ? "VAT mismatch" : "VAT mismatches"}
                </span>
              </div>
            </div>
            <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
              {summary?.totals_by_currency.some((r) => r.blocked_ttc > 0)
                ? `Blocked volume: ${summary.totals_by_currency
                    .filter((r) => r.blocked_ttc > 0)
                    .map((r) => formatMoney(r.blocked_ttc, r.currency))
                    .join(" · ")}`
                : "No policy-blocked spend currently pending"}
            </p>
          </div>

          {/* KPI 4: AI Straight-Through Rate */}
          <div
            data-testid="kpi-stp-rate"
            className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                AI Straight-Through Rate
              </p>
              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-slate-700">
                {summary?.automation_metrics.avg_confidence_pct.toFixed(1) ?? "0.0"}% AI conf
              </span>
            </div>
            <div className="mt-2.5">
              <div className="flex items-baseline justify-between">
                <p className="font-mono text-2xl font-semibold tabular-nums text-slate-900">
                  {summary?.automation_metrics.straight_through_rate_pct.toFixed(1) ?? "0.0"}%
                </p>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {summary?.automation_metrics.straight_through_count ?? 0} /{" "}
                  {summary?.automation_metrics.total_reviewed ?? 0} reviewed
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <div
                  className="h-full rounded-full bg-slate-900 transition-all"
                  style={{
                    width: `${Math.min(100, summary?.automation_metrics.straight_through_rate_pct ?? 0)}%`,
                  }}
                />
              </div>
            </div>
            <p className="mt-3 border-t border-slate-100 pt-2 text-[11px] text-slate-500">
              Approved directly with zero manual field edits
            </p>
          </div>
        </section>

        {/* Row 2: Spend by Category vs Policy Cap + Monthly Volume & Ingestion Channels */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Spend by Category vs Policy Cap */}
          <section className="rounded-lg border border-slate-200 bg-white p-4 lg:col-span-7">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  Spend by Category vs Policy Cap
                </h2>
                <p className="text-[11px] text-slate-500">
                  Active non-rejected spend compared against configured SpendPolicy limits.
                </p>
              </div>
              <Link
                href="/policies"
                className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                Policies →
              </Link>
            </div>

            {!summary || summary.spend_by_category.length === 0 ? (
              <div className="py-10 text-center text-xs text-slate-500">
                No spend recorded yet. Upload a receipt or ingest an SMS to populate analytics.
              </div>
            ) : (
              <div className="mt-3.5 space-y-3.5">
                {summary.spend_by_category.map((row) => {
                  const maxForCurrency = Math.max(
                    1,
                    ...summary.spend_by_category
                      .filter((c) => c.currency === row.currency)
                      .map((c) => c.total_ttc)
                  );
                  const pct =
                    row.cap_utilization_pct !== null
                      ? row.cap_utilization_pct
                      : Math.round((row.total_ttc / maxForCurrency) * 100);

                  const isOverCap =
                    row.cap_utilization_pct !== null && row.cap_utilization_pct > 100;
                  const isNearCap =
                    row.cap_utilization_pct !== null &&
                    row.cap_utilization_pct >= 75 &&
                    row.cap_utilization_pct <= 100;

                  const barColor =
                    row.cap_utilization_pct === null
                      ? "bg-slate-700"
                      : isOverCap
                        ? "bg-rose-600"
                        : isNearCap
                          ? "bg-amber-500"
                          : "bg-emerald-600";

                  const badgeStyle =
                    row.cap_utilization_pct === null
                      ? "bg-slate-100 text-slate-600"
                      : isOverCap
                        ? "bg-rose-50 text-rose-700 border border-rose-200"
                        : isNearCap
                          ? "bg-amber-50 text-amber-800 border border-amber-200"
                          : "bg-emerald-50 text-emerald-700 border border-emerald-200";

                  return (
                    <div key={`${row.category}-${row.currency}`} className="space-y-1.5">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                        <div className="flex items-center gap-2">
                          <span className="font-medium text-slate-900">
                            {categoryLabel(row.category)}
                          </span>
                          <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-600">
                            {row.currency}
                          </span>
                          <span className="text-[11px] text-slate-400 tabular-nums">
                            {row.count} {row.count === 1 ? "item" : "items"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {formatMoney(row.total_ttc, row.currency)}
                          </span>
                          {row.policy_cap !== null && (
                            <span className="font-mono text-[11px] tabular-nums text-slate-500">
                              / {formatMoney(row.policy_cap, row.currency)}
                            </span>
                          )}
                          {row.cap_utilization_pct !== null && (
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${badgeStyle}`}
                            >
                              {row.cap_utilization_pct.toFixed(0)}%
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className={`h-full rounded-full transition-all ${barColor}`}
                          style={{ width: `${Math.min(100, Math.max(4, pct))}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Right Column: Monthly Volume SVG Chart + Zero-Click Channels */}
          <div className="space-y-4 lg:col-span-5">
            {/* Monthly Volume SVG Bar Chart */}
            <section className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Monthly Spend Volume</h2>
                  <p className="text-[11px] text-slate-500">
                    Chronological TTC totals by billing month
                  </p>
                </div>
                {trendCurrencies.length > 0 && (
                  <div className="flex items-center gap-1">
                    {trendCurrencies.map((cur) => (
                      <button
                        key={cur}
                        type="button"
                        onClick={() => setSelectedTrendCurrency(cur)}
                        className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold transition-colors ${
                          activeTrendCurrency === cur
                            ? "bg-slate-900 text-white"
                            : "border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                        }`}
                      >
                        {cur}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {trendSeries.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No monthly volume data available yet.
                </div>
              ) : (
                <div className="mt-3">
                  <svg
                    viewBox="0 0 420 156"
                    className="h-40 w-full"
                    role="img"
                    aria-label={`Monthly spend volume chart in ${activeTrendCurrency}`}
                  >
                    {/* Horizontal reference lines */}
                    {[24, 68, 112].map((y) => (
                      <line
                        key={y}
                        x1="8"
                        y1={y}
                        x2="412"
                        y2={y}
                        stroke="#e2e8f0"
                        strokeWidth="1"
                        strokeDasharray="3 3"
                      />
                    ))}
                    <line x1="8" y1="126" x2="412" y2="126" stroke="#cbd5e1" strokeWidth="1" />

                    {trendSeries.map((point, idx) => {
                      const slotWidth = 396 / Math.max(trendSeries.length, 1);
                      const barWidth = Math.min(52, Math.max(18, slotWidth * 0.52));
                      const x = 12 + idx * slotWidth + (slotWidth - barWidth) / 2;
                      const height = Math.max(6, (point.total_ttc / maxTrendValue) * 94);
                      const y = 126 - height;
                      return (
                        <g key={`${point.month}-${point.currency}`}>
                          <rect
                            x={x}
                            y={y}
                            width={barWidth}
                            height={height}
                            rx="2"
                            fill="#0f172a"
                          />
                          <text
                            x={x + barWidth / 2}
                            y={y - 5}
                            textAnchor="middle"
                            fontSize="9"
                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            fill="#334155"
                          >
                            {formatCompactMoney(point.total_ttc, point.currency)}
                          </text>
                          <text
                            x={x + barWidth / 2}
                            y="142"
                            textAnchor="middle"
                            fontSize="10"
                            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                            fill="#64748b"
                          >
                            {point.month}
                          </text>
                        </g>
                      );
                    })}
                  </svg>
                </div>
              )}
            </section>

            {/* Zero-Click Ingestion Channels */}
            <section className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="flex items-center justify-between border-b border-slate-100 pb-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">Ingestion Channels</h2>
                  <p className="text-[11px] text-slate-500">
                    Manual, batch, SMS / Mobile Money, and webhook intake
                  </p>
                </div>
                <span className="font-mono text-[11px] tabular-nums text-slate-500">
                  {totalChannelCount} total
                </span>
              </div>

              {!summary || summary.by_source_channel.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">
                  No ingestion channels recorded.
                </div>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {summary.by_source_channel.map((row) => {
                    const share =
                      totalChannelCount > 0
                        ? Math.round((row.count / totalChannelCount) * 100)
                        : 0;
                    return (
                      <div key={row.channel} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="font-medium text-slate-800">
                            {sourceChannelLabel(row.channel as SourceChannel)}
                          </span>
                          <span className="font-mono text-[11px] tabular-nums text-slate-600">
                            {row.count} ({share}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-slate-700"
                            style={{ width: `${Math.max(4, share)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>

        {/* Row 3: Priority Anomalies Queue */}
        <section
          data-testid="priority-anomalies-queue"
          className="rounded-lg border border-slate-200 bg-white"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Priority Anomalies Queue</h2>
              <p className="text-[11px] text-slate-500">
                Top 5 pending dossiers with blocking policy flags, duplicate matches, VAT mismatches, or low AI confidence.
              </p>
            </div>
            <Link
              href="/inbox"
              className="text-xs font-medium text-slate-700 hover:text-slate-900 hover:underline"
            >
              View full inbox →
            </Link>
          </div>

          {!summary || summary.priority_anomalies.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500">
              All pending dossiers are clear of blocking anomalies.
            </div>
          ) : (
            <ul className="divide-y divide-slate-100">
              {summary.priority_anomalies.map((item) => (
                <li key={item.id}>
                  <Link
                    href={`/inbox?id=${item.id}`}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-slate-50"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono text-xs font-semibold text-slate-400">
                          #{item.id}
                        </span>
                        <span className="truncate text-sm font-semibold text-slate-900">
                          {item.merchant}
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                          {categoryLabel(item.category)}
                        </span>
                        {item.blocking_count > 0 && (
                          <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-rose-700">
                            Blocking ({item.blocking_count})
                          </span>
                        )}
                        {item.duplicate_of_id !== null && (
                          <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                            Duplicate #{item.duplicate_of_id}
                          </span>
                        )}
                        {item.tax_mismatch_flag && (
                          <span className="rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-800">
                            VAT Mismatch
                          </span>
                        )}
                        {item.confidence_score !== null && item.confidence_score < 0.8 && (
                          <span className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-slate-700">
                            AI {Math.round(item.confidence_score * 100)}%
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-500">
                        {item.reasons.join(" · ")}
                      </p>
                    </div>

                    <div className="flex shrink-0 items-center gap-4">
                      <div className="text-right">
                        <p className="font-mono text-sm font-semibold tabular-nums text-slate-900">
                          {formatMoney(item.amount_ttc, item.currency)}
                        </p>
                        <p className="font-mono text-[10px] text-slate-400">
                          {item.invoice_date ?? "No date"}
                        </p>
                      </div>
                      <span className="rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700">
                        Review →
                      </span>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppShell>
  );
}
