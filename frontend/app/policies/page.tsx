"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  CATEGORY_OPTIONS,
  CURRENCY_OPTIONS,
  categoryLabel,
  createPolicy,
  deletePolicy,
  fetchPolicies,
  formatMoney,
  updatePolicy,
} from "@/lib/api";
import type { SpendPolicy } from "@/lib/types";

interface PolicyDraft {
  name: string;
  category: string;
  max_amount: string;
  currency: string;
  require_receipt: boolean;
  flag_weekend: boolean;
  block_on_violation: boolean;
  is_active: boolean;
}

const EMPTY_DRAFT: PolicyDraft = {
  name: "",
  category: "",
  max_amount: "",
  currency: "XOF",
  require_receipt: false,
  flag_weekend: false,
  block_on_violation: false,
  is_active: true,
};

export default function SpendPoliciesPage() {
  const [policies, setPolicies] = useState<SpendPolicy[]>([]);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<PolicyDraft>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadPolicies = useCallback(async () => {
    try {
      const data = await fetchPolicies();
      setPolicies(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load spend policies.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadPolicies();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadPolicies]);

  const startEdit = (policy: SpendPolicy) => {
    setEditingId(policy.id);
    setDraft({
      name: policy.name,
      category: policy.category ?? "",
      max_amount: policy.max_amount !== null ? String(policy.max_amount) : "",
      currency: policy.currency,
      require_receipt: policy.require_receipt,
      flag_weekend: policy.flag_weekend,
      block_on_violation: policy.block_on_violation,
      is_active: policy.is_active,
    });
    setError(null);
    setFeedback(null);
  };

  const resetForm = () => {
    setEditingId(null);
    setDraft(EMPTY_DRAFT);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim()) {
      setError("Policy name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    setFeedback(null);

    const parsedAmount = draft.max_amount.trim() ? Number.parseFloat(draft.max_amount) : null;
    const payload = {
      name: draft.name.trim(),
      category: draft.category.trim() || null,
      max_amount: parsedAmount !== null && !Number.isNaN(parsedAmount) ? parsedAmount : null,
      currency: draft.currency,
      require_receipt: draft.require_receipt,
      flag_weekend: draft.flag_weekend,
      block_on_violation: draft.block_on_violation,
      is_active: draft.is_active,
    };

    try {
      if (editingId !== null) {
        const updated = await updatePolicy(editingId, payload);
        setPolicies((prev) => prev.map((p) => (p.id === editingId ? updated : p)));
        setFeedback(`Updated policy "${updated.name}".`);
      } else {
        const created = await createPolicy(payload);
        setPolicies((prev) => [...prev, created]);
        setFeedback(`Created policy "${created.name}".`);
      }
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save spend policy.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (policy: SpendPolicy) => {
    try {
      const updated = await updatePolicy(policy.id, { is_active: !policy.is_active });
      setPolicies((prev) => prev.map((p) => (p.id === policy.id ? updated : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update policy.");
    }
  };

  const handleDelete = async (policy: SpendPolicy) => {
    try {
      await deletePolicy(policy.id);
      setPolicies((prev) => prev.filter((p) => p.id !== policy.id));
      if (editingId === policy.id) resetForm();
      setFeedback(`Deleted policy "${policy.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete policy.");
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">Spend Policies</h1>
          <p className="text-xs text-slate-500">
            Enforce category caps, mandatory receipts, weekend alerts, and blocking approval guards.
          </p>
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
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[360px_1fr]">
          {/* Policy Form */}
          <form
            onSubmit={handleSubmit}
            className="h-fit space-y-3 rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId !== null ? `Edit Policy #${editingId}` : "New Spend Policy"}
              </h2>
              {editingId !== null && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-slate-500 underline"
                >
                  Cancel
                </button>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600">Policy Name</label>
              <input
                type="text"
                required
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="e.g. Fuel cap 100,000 XOF"
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-medium text-slate-600">Category</label>
                <select
                  value={draft.category}
                  onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">All categories</option>
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c.value} value={c.value}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Currency</label>
                <select
                  value={draft.currency}
                  onChange={(e) => setDraft((d) => ({ ...d, currency: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
                >
                  {CURRENCY_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600">
                Amount Threshold (optional)
              </label>
              <input
                type="number"
                min={0}
                step="0.01"
                value={draft.max_amount}
                onChange={(e) => setDraft((d) => ({ ...d, max_amount: e.target.value }))}
                placeholder="e.g. 100000"
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
              />
            </div>

            <div className="space-y-2 rounded-md border border-slate-200 bg-slate-50/70 p-2.5 text-xs text-slate-700">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.require_receipt}
                  onChange={(e) => setDraft((d) => ({ ...d, require_receipt: e.target.checked }))}
                />
                Require attached receipt above threshold
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.flag_weekend}
                  onChange={(e) => setDraft((d) => ({ ...d, flag_weekend: e.target.checked }))}
                />
                Flag weekend expenses (Saturday / Sunday)
              </label>
              <label className="flex items-center gap-2 font-medium text-rose-900">
                <input
                  type="checkbox"
                  checked={draft.block_on_violation}
                  onChange={(e) => setDraft((d) => ({ ...d, block_on_violation: e.target.checked }))}
                />
                Block approval on violation (HTTP 409 unless overridden)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={(e) => setDraft((d) => ({ ...d, is_active: e.target.checked }))}
                />
                Policy active
              </label>
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? "Saving…" : editingId !== null ? "Update Policy" : "Create Policy"}
            </button>
          </form>

          {/* Policies Table */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Configured Policies ({policies.length})
              </h2>
            </div>

            {loading ? (
              <div className="py-12 text-center text-xs text-slate-500">Loading policies…</div>
            ) : policies.length === 0 ? (
              <div className="py-12 text-center text-xs text-slate-500">
                No spend policies configured yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="px-4 py-2 font-medium">Policy · Scope</th>
                      <th className="px-3 py-2 font-medium">Rules Triggered</th>
                      <th className="px-3 py-2 font-medium">Severity</th>
                      <th className="px-3 py-2 font-medium">State</th>
                      <th className="px-4 py-2 text-right font-medium">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {policies.map((policy) => (
                      <tr key={policy.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <p className="font-semibold text-slate-900">{policy.name}</p>
                          <p className="font-mono text-[11px] text-slate-500">
                            {policy.category ? categoryLabel(policy.category) : "All categories"} ·{" "}
                            {policy.currency}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-[11px] text-slate-700">
                          <div className="flex flex-wrap gap-1">
                            {policy.max_amount !== null && !policy.require_receipt && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">
                                Cap: {formatMoney(policy.max_amount, policy.currency)}
                              </span>
                            )}
                            {policy.require_receipt && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">
                                Receipt &gt;{" "}
                                {policy.max_amount !== null
                                  ? formatMoney(policy.max_amount, policy.currency)
                                  : "0"}
                              </span>
                            )}
                            {policy.flag_weekend && (
                              <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono">
                                Weekend check
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-2.5">
                          <span
                            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              policy.block_on_violation
                                ? "border-rose-200 bg-rose-50 text-rose-800"
                                : "border-amber-200 bg-amber-50 text-amber-800"
                            }`}
                          >
                            {policy.block_on_violation ? "Blocking" : "Warning"}
                          </span>
                        </td>
                        <td className="px-3 py-2.5">
                          <button
                            type="button"
                            onClick={() => void handleToggle(policy)}
                            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              policy.is_active
                                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                : "border-slate-200 bg-slate-100 text-slate-500"
                            }`}
                          >
                            {policy.is_active ? "Active" : "Paused"}
                          </button>
                        </td>
                        <td className="whitespace-nowrap px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => startEdit(policy)}
                              className="text-xs font-medium text-slate-700 underline hover:text-slate-900"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDelete(policy)}
                              className="text-xs text-slate-400 hover:text-rose-600"
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
