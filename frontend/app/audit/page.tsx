"use client";

import { useCallback, useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import { fetchAuditLogs, formatDateTime } from "@/lib/api";
import type { AuditLogEntry } from "@/lib/types";

const ACTION_OPTIONS = [
  "",
  "expense.created",
  "expense.updated",
  "expense.approved",
  "expense.approved_override",
  "expense.rejected",
  "expense.deleted",
  "policy.created",
  "policy.updated",
  "policy.deleted",
  "rule.created",
  "rule.updated",
  "rule.deleted",
  "export.generated",
  "auth.login",
];

const ENTITY_OPTIONS = ["", "expense", "policy", "rule", "export_batch", "user"];

function formatDiffVal(val: unknown): string {
  if (val === null || val === undefined) return "null";
  if (typeof val === "object") return JSON.stringify(val);
  return String(val);
}

export default function AuditTrailPage() {
  const [items, setItems] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [actorFilter, setActorFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const limit = 30;

  const loadLogs = useCallback(async () => {
    try {
      const data = await fetchAuditLogs({
        action: actionFilter || undefined,
        entity_type: entityFilter || undefined,
        actor_email: actorFilter.trim() || undefined,
        limit,
        offset,
      });
      setItems(data.items);
      setTotal(data.total);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load audit trail.");
    } finally {
      setLoading(false);
    }
  }, [actionFilter, entityFilter, actorFilter, offset]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLogs();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadLogs]);

  const badgeTone = (action: string) => {
    if (action.includes("override") || action.includes("deleted") || action.includes("rejected")) {
      return "border-rose-200 bg-rose-50 text-rose-800";
    }
    if (action.includes("approved") || action.includes("export")) {
      return "border-emerald-200 bg-emerald-50 text-emerald-800";
    }
    if (action.includes("updated")) {
      return "border-amber-200 bg-amber-50 text-amber-900";
    }
    return "border-slate-200 bg-slate-100 text-slate-700";
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">
              Immutable Audit Trail
            </h1>
            <p className="text-xs text-slate-500">
              Append-only compliance ledger recording every expense edit, policy override, ERP
              export, and sign-in with field-level diffs.
            </p>
          </div>
          <span className="rounded border border-slate-200 bg-white px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-slate-700">
            {total} recorded event{total === 1 ? "" : "s"}
          </span>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-3">
          <select
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setOffset(0);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900"
          >
            <option value="">All actions</option>
            {ACTION_OPTIONS.filter(Boolean).map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>

          <select
            value={entityFilter}
            onChange={(e) => {
              setEntityFilter(e.target.value);
              setOffset(0);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
          >
            <option value="">All entity types</option>
            {ENTITY_OPTIONS.filter(Boolean).map((ent) => (
              <option key={ent} value={ent}>
                {ent}
              </option>
            ))}
          </select>

          <input
            type="search"
            value={actorFilter}
            onChange={(e) => {
              setActorFilter(e.target.value);
              setOffset(0);
            }}
            placeholder="Filter by actor email..."
            className="rounded-md border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
          >
            {error}
          </div>
        )}

        <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
          {loading ? (
            <div className="py-14 text-center text-xs text-slate-500">Loading audit events…</div>
          ) : items.length === 0 ? (
            <div className="py-14 text-center text-xs text-slate-500">
              No audit events match the selected filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="px-4 py-2.5 font-medium">Timestamp</th>
                    <th className="px-3 py-2.5 font-medium">Actor · Role</th>
                    <th className="px-3 py-2.5 font-medium">Action</th>
                    <th className="px-3 py-2.5 font-medium">Entity</th>
                    <th className="px-4 py-2.5 font-medium">Field Diff / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((entry) => {
                    const diffEntries = Object.entries(entry.diff || {});
                    return (
                      <tr key={entry.id} className="align-top hover:bg-slate-50/70">
                        <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600">
                          {formatDateTime(entry.created_at)}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-mono text-slate-900">
                            {entry.actor_email || "system"}
                          </p>
                          {entry.actor_role && (
                            <span className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] uppercase text-slate-600">
                              {entry.actor_role}
                            </span>
                          )}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${badgeTone(
                              entry.action
                            )}`}
                          >
                            {entry.action}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-700">
                          {entry.entity_type}
                          {entry.entity_id ? ` #${entry.entity_id}` : ""}
                        </td>
                        <td className="px-4 py-2.5">
                          {diffEntries.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5" data-testid="audit-diff">
                              {diffEntries.map(([field, change]) => (
                                <span
                                  key={field}
                                  className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px]"
                                >
                                  <strong className="text-slate-700">{field}:</strong>
                                  <span className="text-rose-700 line-through">
                                    {formatDiffVal(change.old)}
                                  </span>
                                  <span className="text-slate-400">→</span>
                                  <span className="font-semibold text-emerald-700">
                                    {formatDiffVal(change.new)}
                                  </span>
                                </span>
                              ))}
                            </div>
                          ) : entry.metadata_json ? (
                            <span className="font-mono text-[11px] text-slate-500">
                              {JSON.stringify(entry.metadata_json)}
                            </span>
                          ) : entry.after_state ? (
                            <span className="font-mono text-[11px] text-slate-500">
                              {entry.after_state.merchant
                                ? `${String(entry.after_state.merchant)} · ${String(
                                    entry.after_state.amount_ttc ?? ""
                                  )} ${String(entry.after_state.currency ?? "")}`
                                : JSON.stringify(entry.after_state).slice(0, 90)}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {total > limit && (
            <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2 text-xs">
              <span className="text-slate-500">
                Showing {offset + 1}–{Math.min(offset + limit, total)} of {total}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={offset === 0}
                  onClick={() => setOffset((o) => Math.max(0, o - limit))}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={offset + limit >= total}
                  onClick={() => setOffset((o) => o + limit)}
                  className="rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </AppShell>
  );
}
