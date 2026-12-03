"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  CATEGORY_OPTIONS,
  createAccountingRule,
  deleteAccountingRule,
  fetchAccountingRules,
  fetchAccountingStandards,
  updateAccountingRule,
} from "@/lib/api";
import type { AccountDefinition, AccountingRule, AccountingStandard } from "@/lib/types";

interface RuleDraft {
  name: string;
  accounting_standard: AccountingStandard;
  merchant_pattern: string;
  category: string;
  account_code: string;
  account_label: string;
  default_tax_rate: string;
  cost_center: string;
  priority: string;
  is_active: boolean;
}

const EMPTY_DRAFT: RuleDraft = {
  name: "",
  accounting_standard: "SYSCOHADA",
  merchant_pattern: "",
  category: "fuel",
  account_code: "605300",
  account_label: "Non-stockable Supplies / Fuel",
  default_tax_rate: "18",
  cost_center: "",
  priority: "80",
  is_active: true,
};

export default function AccountingRulesPage() {
  const [rules, setRules] = useState<AccountingRule[]>([]);
  const [standards, setStandards] = useState<Record<AccountingStandard, AccountDefinition[]>>({
    SYSCOHADA: [],
    PCG: [],
  });
  const [activeStandard, setActiveStandard] = useState<AccountingStandard>("SYSCOHADA");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState<RuleDraft>(EMPTY_DRAFT);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [rulesData, stdData] = await Promise.all([
        fetchAccountingRules(),
        fetchAccountingStandards(),
      ]);
      setRules(rulesData);
      setStandards(stdData.standards);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load accounting rules.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadData]);

  const filteredRules = useMemo(
    () => rules.filter((r) => r.accounting_standard === activeStandard),
    [rules, activeStandard]
  );

  const chartAccounts = useMemo(
    () => standards[activeStandard] || [],
    [standards, activeStandard]
  );

  const draftAccounts = useMemo(
    () => (standards[draft.accounting_standard] || []).filter((a) => !a.is_tax_account),
    [standards, draft.accounting_standard]
  );

  const startCreateForStandard = (std: AccountingStandard) => {
    setActiveStandard(std);
    setEditingId(null);
    const firstAcct = (standards[std] || []).find((a) => !a.is_tax_account);
    setDraft({
      ...EMPTY_DRAFT,
      accounting_standard: std,
      account_code: firstAcct?.code ?? (std === "SYSCOHADA" ? "605300" : "606100"),
      account_label: firstAcct?.label ?? "Non-stockable Supplies / Fuel",
      default_tax_rate: String(firstAcct?.default_tax_rate ?? (std === "SYSCOHADA" ? 18 : 20)),
    });
  };

  const startEdit = (rule: AccountingRule) => {
    setEditingId(rule.id);
    setDraft({
      name: rule.name,
      accounting_standard: rule.accounting_standard,
      merchant_pattern: rule.merchant_pattern ?? "",
      category: rule.category ?? "",
      account_code: rule.account_code,
      account_label: rule.account_label,
      default_tax_rate: String(rule.default_tax_rate),
      cost_center: rule.cost_center ?? "",
      priority: String(rule.priority),
      is_active: rule.is_active,
    });
    setFeedback(null);
    setError(null);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft.name.trim() || !draft.account_code.trim() || !draft.account_label.trim()) {
      setError("Rule name, account code, and account label are required.");
      return;
    }

    setSaving(true);
    setError(null);
    setFeedback(null);
    const payload = {
      name: draft.name.trim(),
      accounting_standard: draft.accounting_standard,
      merchant_pattern: draft.merchant_pattern.trim() || null,
      category: draft.category.trim() || null,
      account_code: draft.account_code.trim(),
      account_label: draft.account_label.trim(),
      default_tax_rate: Number.parseFloat(draft.default_tax_rate) || 0,
      cost_center: draft.cost_center.trim() || null,
      priority: Number.parseInt(draft.priority, 10) || 50,
      is_active: draft.is_active,
    };

    try {
      if (editingId !== null) {
        const updated = await updateAccountingRule(editingId, payload);
        setRules((prev) =>
          prev
            .map((r) => (r.id === editingId ? updated : r))
            .sort((a, b) => b.priority - a.priority || a.id - b.id)
        );
        setFeedback(`Updated rule "${updated.name}".`);
        setEditingId(null);
      } else {
        const created = await createAccountingRule(payload);
        setRules((prev) =>
          [...prev, created].sort((a, b) => b.priority - a.priority || a.id - b.id)
        );
        setFeedback(`Created rule "${created.name}".`);
      }
      startCreateForStandard(payload.accounting_standard);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save rule.");
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (rule: AccountingRule) => {
    try {
      const updated = await updateAccountingRule(rule.id, { is_active: !rule.is_active });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to toggle rule.");
    }
  };

  const handleDelete = async (rule: AccountingRule) => {
    try {
      await deleteAccountingRule(rule.id);
      setRules((prev) => prev.filter((r) => r.id !== rule.id));
      if (editingId === rule.id) setEditingId(null);
      setFeedback(`Deleted rule "${rule.name}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete rule.");
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-slate-900">
              Accounting Rules & Charts of Accounts
            </h1>
            <p className="text-xs text-slate-500">
              Configure automatic vendor-to-GL imputation rules by priority for SYSCOHADA and PCG.
            </p>
          </div>

          <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5 text-xs">
            {(["SYSCOHADA", "PCG"] as const).map((std) => (
              <button
                key={std}
                type="button"
                onClick={() => startCreateForStandard(std)}
                className={`rounded px-3 py-1.5 font-semibold transition-colors ${
                  activeStandard === std
                    ? "bg-slate-900 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {std}
              </button>
            ))}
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
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {feedback}
          </div>
        )}

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[380px_1fr]">
          {/* Rule Editor Form */}
          <form
            onSubmit={handleSubmit}
            className="h-fit space-y-3 rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId !== null ? `Edit Rule #${editingId}` : "New Imputation Rule"}
              </h2>
              {editingId !== null && (
                <button
                  type="button"
                  onClick={() => startCreateForStandard(activeStandard)}
                  className="text-xs text-slate-500 underline"
                >
                  Cancel
                </button>
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600">Rule Name</label>
              <input
                type="text"
                required
                value={draft.name}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                placeholder="e.g. Fuel Stations (SYSCOHADA)"
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-medium text-slate-600">Standard</label>
                <select
                  value={draft.accounting_standard}
                  onChange={(e) => {
                    const std = e.target.value as AccountingStandard;
                    const first = (standards[std] || []).find((a) => !a.is_tax_account);
                    setDraft((d) => ({
                      ...d,
                      accounting_standard: std,
                      account_code: first?.code ?? d.account_code,
                      account_label: first?.label ?? d.account_label,
                    }));
                  }}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  <option value="SYSCOHADA">SYSCOHADA</option>
                  <option value="PCG">PCG</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Priority (higher wins)</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={draft.priority}
                  onChange={(e) => setDraft((d) => ({ ...d, priority: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600">
                Merchant Pattern (pipe-separated keywords)
              </label>
              <input
                type="text"
                value={draft.merchant_pattern}
                onChange={(e) => setDraft((d) => ({ ...d, merchant_pattern: e.target.value }))}
                placeholder="TotalEnergies|Shell|Ola Energy"
                className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600">Category</label>
              <select
                value={draft.category}
                onChange={(e) => setDraft((d) => ({ ...d, category: e.target.value }))}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="">Any category</option>
                {CATEGORY_OPTIONS.map((c) => (
                  <option key={c.value} value={c.value}>
                    {c.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-600">Target GL Account</label>
              <select
                value={draft.account_code}
                onChange={(e) => {
                  const found = draftAccounts.find((a) => a.code === e.target.value);
                  setDraft((d) => ({
                    ...d,
                    account_code: e.target.value,
                    account_label: found?.label ?? d.account_label,
                  }));
                }}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs"
              >
                {!draftAccounts.some((a) => a.code === draft.account_code) && (
                  <option value={draft.account_code}>
                    {draft.account_code} — {draft.account_label}
                  </option>
                )}
                {draftAccounts.map((a) => (
                  <option key={a.code} value={a.code}>
                    {a.code} — {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="text-xs font-medium text-slate-600">Default VAT %</label>
                <input
                  type="number"
                  step="0.1"
                  value={draft.default_tax_rate}
                  onChange={(e) => setDraft((d) => ({ ...d, default_tax_rate: e.target.value }))}
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs tabular-nums"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-600">Cost Center</label>
                <input
                  type="text"
                  value={draft.cost_center}
                  onChange={(e) => setDraft((d) => ({ ...d, cost_center: e.target.value }))}
                  placeholder="FLEET-OPS"
                  className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs"
                />
              </div>
            </div>

            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={draft.is_active}
                onChange={(e) => setDraft((d) => ({ ...d, is_active: e.target.checked }))}
                className="rounded border-slate-300"
              />
              Rule is active during automatic extraction
            </label>

            <button
              type="submit"
              disabled={saving}
              className="w-full rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              {saving ? "Saving…" : editingId !== null ? "Update Rule" : "Create Rule"}
            </button>
          </form>

          {/* Rules List + Chart Reference */}
          <div className="space-y-4">
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  {activeStandard} Imputation Rules ({filteredRules.length})
                </h2>
              </div>

              {loading ? (
                <div className="py-12 text-center text-xs text-slate-500">Loading rules…</div>
              ) : filteredRules.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  No custom rules defined for {activeStandard} yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[640px] text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="px-4 py-2 font-medium">Priority</th>
                        <th className="px-3 py-2 font-medium">Rule · Pattern</th>
                        <th className="px-3 py-2 font-medium">Account · VAT</th>
                        <th className="px-3 py-2 font-medium">State</th>
                        <th className="px-4 py-2 text-right font-medium">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredRules.map((rule) => (
                        <tr key={rule.id} className="hover:bg-slate-50">
                          <td className="px-4 py-2.5 font-mono font-semibold tabular-nums text-slate-700">
                            P{rule.priority}
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-semibold text-slate-900">{rule.name}</p>
                            <p className="font-mono text-[11px] text-slate-500">
                              {rule.merchant_pattern || "(category fallback)"}
                              {rule.cost_center ? ` · ${rule.cost_center}` : ""}
                            </p>
                          </td>
                          <td className="px-3 py-2.5">
                            <p className="font-mono font-medium text-slate-800">
                              {rule.account_code} · {rule.default_tax_rate}%
                            </p>
                            <p className="text-[11px] text-slate-500">{rule.account_label}</p>
                          </td>
                          <td className="px-3 py-2.5">
                            <button
                              type="button"
                              onClick={() => void handleToggle(rule)}
                              className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                rule.is_active
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                                  : "border-slate-200 bg-slate-100 text-slate-500"
                              }`}
                            >
                              {rule.is_active ? "Active" : "Paused"}
                            </button>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right">
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => startEdit(rule)}
                                className="text-xs font-medium text-slate-700 underline hover:text-slate-900"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(rule)}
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

            {/* Built-in Chart of Accounts Reference */}
            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Built-in {activeStandard} Chart of Accounts
                </h2>
              </div>
              <div className="grid grid-cols-1 divide-y divide-slate-100 sm:grid-cols-2 sm:divide-y-0">
                {chartAccounts.map((acct) => (
                  <div
                    key={acct.code}
                    className="flex items-center justify-between border-b border-slate-100 px-4 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-slate-900">{acct.code}</span>
                      <span className="ml-2 text-slate-600">{acct.label}</span>
                    </div>
                    <span className="font-mono text-[11px] text-slate-400">
                      {acct.is_tax_account ? "VAT" : `${acct.default_tax_rate}%`}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
