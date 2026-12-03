"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";

import { AppShell } from "@/components/AppShell";
import {
  API_BASE,
  createIntegrationKey,
  deleteIntegrationKey,
  fetchIntegrationKeys,
  formatDateTime,
  formatMoney,
  ingestText,
  ingestWebhook,
} from "@/lib/api";
import type {
  AccountingStandard,
  IngestionApiKey,
  IngestionKeyCreated,
  IngestResult,
} from "@/lib/types";

const SMS_SAMPLES: { label: string; standard: AccountingStandard; text: string }[] = [
  {
    label: "Wave (XOF)",
    standard: "SYSCOHADA",
    text: "Wave: Vous avez envoyé 15 000F à Station Total Ouakam. Frais: 150F. Nouveau solde: 84 850F. ID de transaction: T_8KD92LQ1",
  },
  {
    label: "Orange Money (XOF)",
    standard: "SYSCOHADA",
    text: "Orange Money: Paiement marchand de 18 500 FCFA a Sonatel Telecom reussi le 02/12/2026 10:15. Frais: 0 FCFA. Ref: PP261202.1015.A12345",
  },
  {
    label: "Bank SMS (EUR)",
    standard: "PCG",
    text: "Card ending 4821: purchase of EUR 45.90 at SHELL PARIS on 02/12/2026. Ref: CB-884210",
  },
];

const DEFAULT_WEBHOOK_JSON = JSON.stringify(
  {
    from: "receipts@shell-senegal.example",
    subject: "Receipt from Shell Almadies",
    text: "Invoice #: SH-2026-4411\nDate: 2026-12-02\nTotal: 59,000 XOF\nVAT (18%): 9,000 XOF",
  },
  null,
  2
);

export default function IntegrationsPage() {
  const [keys, setKeys] = useState<IngestionApiKey[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [createdKey, setCreatedKey] = useState<IngestionKeyCreated | null>(null);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [creatingKey, setCreatingKey] = useState(false);

  const [tab, setTab] = useState<"sms" | "webhook">("sms");
  const [smsText, setSmsText] = useState(SMS_SAMPLES[0].text);
  const [smsStandard, setSmsStandard] = useState<AccountingStandard>("SYSCOHADA");
  const [smsBusy, setSmsBusy] = useState(false);
  const [smsResult, setSmsResult] = useState<IngestResult | null>(null);

  const [webhookKey, setWebhookKey] = useState("");
  const [webhookBody, setWebhookBody] = useState(DEFAULT_WEBHOOK_JSON);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [webhookResult, setWebhookResult] = useState<IngestResult | null>(null);

  const [copiedCurl, setCopiedCurl] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadKeys = useCallback(async () => {
    try {
      const data = await fetchIntegrationKeys();
      setKeys(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load API keys.");
    } finally {
      setLoadingKeys(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadKeys();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadKeys]);

  const handleCreateKey = async (e: FormEvent) => {
    e.preventDefault();
    if (!newKeyName.trim()) return;
    setCreatingKey(true);
    setError(null);
    try {
      const generated = await createIntegrationKey(newKeyName.trim());
      setCreatedKey(generated);
      setWebhookKey(generated.api_key);
      setKeys((prev) => [generated, ...prev]);
      setNewKeyName("");
      setCopiedKey(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate API key.");
    } finally {
      setCreatingKey(false);
    }
  };

  const handleRevokeKey = async (id: number) => {
    setError(null);
    try {
      await deleteIntegrationKey(id);
      setKeys((prev) => prev.filter((k) => k.id !== id));
      if (createdKey?.id === id) setCreatedKey(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke API key.");
    }
  };

  const handleIngestSms = async (e: FormEvent) => {
    e.preventDefault();
    if (!smsText.trim() || smsBusy) return;
    setSmsBusy(true);
    setError(null);
    setSmsResult(null);
    try {
      const res = await ingestText(smsText, smsStandard);
      setSmsResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to parse SMS message.");
    } finally {
      setSmsBusy(false);
    }
  };

  const handleSendWebhook = async (e: FormEvent) => {
    e.preventDefault();
    if (!webhookKey.trim()) {
      setError("Provide an X-API-Key (generate one on the left first).");
      return;
    }
    setWebhookBusy(true);
    setError(null);
    setWebhookResult(null);
    try {
      const parsed = JSON.parse(webhookBody) as Record<string, unknown>;
      const res = await ingestWebhook(webhookKey.trim(), parsed);
      setWebhookResult(res);
      void loadKeys();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Webhook test failed.");
    } finally {
      setWebhookBusy(false);
    }
  };

  const curlSnippet = `curl -X POST "${API_BASE}/api/v1/ingest/webhook" \\
  -H "Content-Type: application/json" \\
  -H "X-API-Key: ${webhookKey || "zce_your_api_key_here"}" \\
  -d '${webhookBody.replace(/\n/g, " ").replace(/\s+/g, " ")}'`;

  const copyText = async (value: string, setter: (v: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(value);
      setter(true);
      setTimeout(() => setter(false), 2000);
    } catch {
      // Clipboard unavailable in headless or non-HTTPS contexts
    }
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-7xl space-y-5 p-4 sm:p-6">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-slate-900">
            Zero-Click Integrations &amp; Ingestion Simulator
          </h1>
          <p className="text-xs text-slate-500">
            Manage webhook API keys (n8n, Zapier, email forwarders) and ingest Wave, Orange Money,
            or bank SMS directly into the Review Inbox.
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

        <div className="grid grid-cols-1 gap-5 lg:grid-cols-[380px_1fr]">
          {/* API Keys Manager */}
          <div className="space-y-4">
            <form
              onSubmit={handleCreateKey}
              className="space-y-3 rounded-lg border border-slate-200 bg-white p-4"
            >
              <h2 className="border-b border-slate-100 pb-2 text-sm font-semibold text-slate-900">
                Webhook API Keys (<code className="font-mono text-xs">X-API-Key</code>)
              </h2>
              <div>
                <label className="text-xs font-medium text-slate-600">Key Label</label>
                <div className="mt-1 flex gap-2">
                  <input
                    type="text"
                    required
                    value={newKeyName}
                    onChange={(e) => setNewKeyName(e.target.value)}
                    placeholder="e.g. n8n Email Forwarder"
                    className="min-w-0 flex-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={creatingKey}
                    className="shrink-0 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {creatingKey ? "…" : "Generate"}
                  </button>
                </div>
              </div>

              {createdKey && (
                <div
                  data-testid="generated-api-key"
                  className="rounded-md border border-emerald-200 bg-emerald-50 p-2.5 text-xs text-emerald-950"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">Copy now — shown once</span>
                    <button
                      type="button"
                      onClick={() => void copyText(createdKey.api_key, setCopiedKey)}
                      className="rounded border border-emerald-300 bg-white px-2 py-0.5 text-[11px] font-medium text-emerald-800 hover:bg-emerald-100"
                    >
                      {copiedKey ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p className="mt-1 break-all rounded bg-white/80 px-2 py-1 font-mono text-[11px] text-slate-900">
                    {createdKey.api_key}
                  </p>
                </div>
              )}
            </form>

            <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                  Active Keys ({keys.length})
                </h3>
              </div>
              {loadingKeys ? (
                <div className="py-8 text-center text-xs text-slate-500">Loading keys…</div>
              ) : keys.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No API keys generated yet.
                </div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {keys.map((key) => (
                    <li
                      key={key.id}
                      className="flex items-center justify-between gap-2 px-4 py-2.5 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">{key.name}</p>
                        <p className="font-mono text-[11px] text-slate-500">
                          {key.key_prefix}… ·{" "}
                          {key.last_used_at
                            ? `Used ${formatDateTime(key.last_used_at)}`
                            : "Never used"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRevokeKey(key.id)}
                        className="shrink-0 text-xs text-slate-400 hover:text-rose-600"
                      >
                        Revoke
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          {/* Zero-Click Simulator */}
          <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Zero-Click Simulator
              </h2>
              <div className="inline-flex rounded border border-slate-200 bg-white p-0.5 text-xs">
                <button
                  type="button"
                  onClick={() => setTab("sms")}
                  className={`rounded px-2.5 py-1 font-medium ${
                    tab === "sms"
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  SMS / Mobile Money Parser
                </button>
                <button
                  type="button"
                  onClick={() => setTab("webhook")}
                  className={`rounded px-2.5 py-1 font-medium ${
                    tab === "webhook"
                      ? "bg-slate-900 text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Webhook Tester
                </button>
              </div>
            </div>

            {tab === "sms" ? (
              <form onSubmit={handleIngestSms} className="space-y-3 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] font-medium text-slate-500">Sample presets:</span>
                    {SMS_SAMPLES.map((sample) => (
                      <button
                        key={sample.label}
                        type="button"
                        onClick={() => {
                          setSmsText(sample.text);
                          setSmsStandard(sample.standard);
                          setSmsResult(null);
                        }}
                        className="rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {sample.label}
                      </button>
                    ))}
                  </div>

                  <select
                    value={smsStandard}
                    onChange={(e) => setSmsStandard(e.target.value as AccountingStandard)}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
                    aria-label="Accounting standard"
                  >
                    <option value="SYSCOHADA">SYSCOHADA</option>
                    <option value="PCG">PCG</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-600">
                    Raw Payment Notification (Wave, Orange Money, Bank SMS, or Email Text)
                  </label>
                  <textarea
                    rows={4}
                    value={smsText}
                    onChange={(e) => setSmsText(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={smsBusy || !smsText.trim()}
                    className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {smsBusy ? "Parsing & ingesting…" : "Ingest into Inbox"}
                  </button>
                </div>

                {smsResult && (
                  <div
                    data-testid="sms-ingest-result"
                    className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-emerald-950">
                          Ingested #{smsResult.expense.id} — {smsResult.expense.merchant}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-emerald-900">
                          {formatMoney(smsResult.expense.amount_ttc, smsResult.expense.currency)} ·{" "}
                          {smsResult.expense.account_code} ({smsResult.expense.accounting_standard})
                          {" · "}provider: {smsResult.detected_provider} ({smsResult.parsed_by})
                        </p>
                      </div>
                      <Link
                        href={`/inbox?id=${smsResult.expense.id}`}
                        className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Open in Review Inbox
                      </Link>
                    </div>
                  </div>
                )}
              </form>
            ) : (
              <form onSubmit={handleSendWebhook} className="space-y-3 p-4">
                <div>
                  <label className="text-xs font-medium text-slate-600">
                    X-API-Key Header Value
                  </label>
                  <input
                    type="text"
                    value={webhookKey}
                    onChange={(e) => setWebhookKey(e.target.value)}
                    placeholder="Paste a generated zce_... key"
                    className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="text-xs font-medium text-slate-600">
                    Webhook JSON Payload (<code className="font-mono">POST /api/v1/ingest/webhook</code>)
                  </label>
                  <textarea
                    rows={6}
                    value={webhookBody}
                    onChange={(e) => setWebhookBody(e.target.value)}
                    className="mt-1 w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={webhookBusy}
                    className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    {webhookBusy ? "Sending…" : "Test Webhook"}
                  </button>
                </div>

                {webhookResult && (
                  <div className="rounded-md border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-emerald-950">
                          Webhook ingested #{webhookResult.expense.id} —{" "}
                          {webhookResult.expense.merchant}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] text-emerald-900">
                          {formatMoney(
                            webhookResult.expense.amount_ttc,
                            webhookResult.expense.currency
                          )}{" "}
                          · {webhookResult.expense.account_code}
                        </p>
                      </div>
                      <Link
                        href={`/inbox?id=${webhookResult.expense.id}`}
                        className="rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Open in Review Inbox
                      </Link>
                    </div>
                  </div>
                )}

                <div className="rounded-md border border-slate-200 bg-slate-950 p-3 text-slate-100">
                  <div className="mb-1.5 flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                      Ready-to-copy cURL
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyText(curlSnippet, setCopiedCurl)}
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-800"
                    >
                      {copiedCurl ? "Copied" : "Copy cURL"}
                    </button>
                  </div>
                  <pre className="overflow-x-auto whitespace-pre-wrap break-all font-mono text-[11px] leading-relaxed text-slate-200">
                    {curlSnippet}
                  </pre>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </AppShell>
  );
}
