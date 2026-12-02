"use client";

import { ChangeEvent, DragEvent, useCallback, useEffect, useRef, useState } from "react";

type ExtractionMode = "demo" | "live";
type ExpenseStatus = "pending" | "approved" | "rejected";
type ApiState = "checking" | "online" | "offline";
type StatusFilter = "all" | ExpenseStatus;

interface HealthResponse {
  status: "ok" | "degraded";
  database: "ok" | "error";
  ai_provider: string;
  ai_mode: ExtractionMode;
  default_currency: string;
}

interface ExtractionResult {
  merchant: string;
  amount: number;
  currency: string;
  category: string;
  account_code: string;
  confidence_score: number;
  mode: ExtractionMode;
  provider: string;
  notice: string | null;
}

interface ExpenseRecord {
  id: number;
  user_id: number | null;
  vehicle_id: number | null;
  merchant: string;
  amount: number;
  currency: string;
  category: string;
  account_code: string;
  confidence_score: number | null;
  receipt_url: string | null;
  file_name: string | null;
  status: ExpenseStatus;
  extraction_mode: ExtractionMode;
  created_at: string;
}

const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/$/, "");
const CONFIDENCE_THRESHOLD = 0.9;
const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

const CATEGORIES: Record<string, { label: string; account: string }> = {
  fuel: { label: "Carburant", account: "6061" },
  toll: { label: "Péages", account: "6251" },
  maintenance: { label: "Entretien véhicule", account: "6155" },
  lodging: { label: "Hébergement", account: "6256" },
  meal: { label: "Frais de mission", account: "6257" },
  other: { label: "Autres frais", account: "6288" },
};

const dateTime = new Intl.DateTimeFormat("fr-FR", {
  day: "2-digit",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function formatCurrency(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat("fr-FR", {
      style: "currency",
      currency: currency || "EUR",
    }).format(amount);
  } catch {
    return `${amount.toFixed(2)} ${currency || "EUR"}`;
  }
}

function formatDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return dateTime.format(parsed);
}

function describeCategory(raw: string, backendAccountCode?: string) {
  const match = CATEGORIES[raw.toLowerCase()];
  return {
    label: match?.label ?? raw,
    account: backendAccountCode || match?.account || "6288",
  };
}

function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg className={`animate-spin ${className}`} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

function Kpi({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="rounded-lg border border-slate-200/80 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(16,24,40,0.04)] transition-shadow duration-200 hover:shadow-[0_4px_12px_rgba(16,24,40,0.08)]">
      <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums text-slate-900">{value}</p>
      <p className="mt-0.5 text-xs text-slate-500">{hint}</p>
    </div>
  );
}

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [result, setResult] = useState<ExtractionResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [entries, setEntries] = useState<ExpenseRecord[]>([]);
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [dragging, setDragging] = useState(false);
  const [apiState, setApiState] = useState<ApiState>("checking");
  const [aiMode, setAiMode] = useState<ExtractionMode | null>(null);
  const [aiProvider, setAiProvider] = useState<string>("demo");
  const [demoNotice, setDemoNotice] = useState<string | null>(null);
  const [defaultCurrency, setDefaultCurrency] = useState<string>("EUR");
  const inputRef = useRef<HTMLInputElement>(null);

  const loadExpenses = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/v1/expenses/`, { cache: "no-store" });
      if (!res.ok) {
        throw new Error(`Impossible de charger les dépenses (code ${res.status}).`);
      }
      const data: ExpenseRecord[] = await res.json();
      setEntries(data);
      setListError(null);
    } catch (err) {
      if (err instanceof TypeError) {
        setListError("API injoignable. Vérifiez que le backend FastAPI répond.");
      } else {
        setListError(err instanceof Error ? err.message : "Erreur de chargement du journal.");
      }
    } finally {
      setLoadingList(false);
    }
  }, []);

  const checkApi = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/health`, { cache: "no-store" });
      if (!res.ok) {
        setApiState("offline");
        return;
      }
      const data: HealthResponse = await res.json();
      setApiState(data.status === "ok" && data.database === "ok" ? "online" : "offline");
      setAiMode(data.ai_mode);
      setAiProvider(data.ai_provider);
      if (data.default_currency) {
        setDefaultCurrency(data.default_currency);
      }
    } catch {
      setApiState("offline");
    }
  }, []);

  useEffect(() => {
    const first = setTimeout(() => {
      void checkApi();
      void loadExpenses();
    }, 0);
    const timer = setInterval(() => {
      void checkApi();
    }, 15000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [checkApi, loadExpenses]);

  const pickFile = (candidate: File | null) => {
    if (!candidate) {
      setFile(null);
      return;
    }
    if (candidate.type && !ALLOWED_MIME_TYPES.has(candidate.type)) {
      setError("Format non pris en charge. Utilisez JPEG, PNG, WebP ou PDF.");
      setFile(null);
      return;
    }
    if (candidate.size > MAX_UPLOAD_BYTES) {
      setError("Fichier trop volumineux (limite : 10 Mo).");
      setFile(null);
      return;
    }
    setFile(candidate);
    setError(null);
  };

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) =>
    pickFile(e.target.files?.[0] ?? null);

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    pickFile(dropped);
  };

  const handleUpload = async () => {
    if (!file || uploading) return;
    setUploading(true);
    setError(null);
    try {
      const formData = new FormData();
      formData.append("receipt", file);

      const extractRes = await fetch(`${API_BASE}/api/v1/expenses/extract`, {
        method: "POST",
        body: formData,
      });
      if (!extractRes.ok) {
        const errBody = await extractRes.json().catch(() => null);
        const detail =
          errBody && typeof errBody.detail === "string"
            ? errBody.detail
            : `Le serveur a refusé le justificatif (code ${extractRes.status}).`;
        throw new Error(detail);
      }

      const extracted: ExtractionResult = await extractRes.json();
      setResult(extracted);
      setAiMode(extracted.mode);
      setAiProvider(extracted.provider);
      setDemoNotice(extracted.notice);

      const createRes = await fetch(`${API_BASE}/api/v1/expenses/`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchant: extracted.merchant,
          amount: extracted.amount,
          currency: extracted.currency,
          category: extracted.category,
          account_code: extracted.account_code,
          confidence_score: extracted.confidence_score,
          file_name: file.name,
          extraction_mode: extracted.mode,
          status: "pending",
        }),
      });
      if (!createRes.ok) {
        const errBody = await createRes.json().catch(() => null);
        const detail =
          errBody && typeof errBody.detail === "string"
            ? errBody.detail
            : `Échec de l'enregistrement en base (code ${createRes.status}).`;
        throw new Error(detail);
      }

      const saved: ExpenseRecord = await createRes.json();
      setEntries((prev) => [saved, ...prev]);
      setListError(null);
      setFile(null);
      if (inputRef.current) inputRef.current.value = "";
      setApiState("online");
    } catch (err) {
      if (err instanceof TypeError) {
        setApiState("offline");
        setError(`Passerelle injoignable. Vérifiez que l'API répond sur ${API_BASE}.`);
      } else {
        setError(err instanceof Error ? err.message : "Échec de la saisie du justificatif.");
      }
    } finally {
      setUploading(false);
    }
  };

  const updateStatus = async (id: number, nextStatus: ExpenseStatus) => {
    setBusyId(id);
    setListError(null);
    try {
      const res = await fetch(`${API_BASE}/api/v1/expenses/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!res.ok) {
        throw new Error(`Impossible de mettre à jour la pièce #${id} (code ${res.status}).`);
      }
      const updated: ExpenseRecord = await res.json();
      setEntries((prev) => prev.map((e) => (e.id === id ? updated : e)));
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Erreur lors de la mise à jour.");
    } finally {
      setBusyId(null);
    }
  };

  const removeExpense = async (id: number) => {
    setBusyId(id);
    setListError(null);
    try {
      const res = await fetch(`${API_BASE}/api/v1/expenses/${id}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        throw new Error(`Impossible de supprimer la pièce #${id} (code ${res.status}).`);
      }
      setEntries((prev) => prev.filter((e) => e.id !== id));
    } catch (err) {
      setListError(err instanceof Error ? err.message : "Erreur lors de la suppression.");
    } finally {
      setBusyId(null);
    }
  };

  const pending = entries.filter((e) => e.status === "pending");
  const approved = entries.filter((e) => e.status === "approved");
  const pendingTotal = pending.reduce((sum, e) => sum + e.amount, 0);
  const approvedTotal = approved.reduce((sum, e) => sum + e.amount, 0);
  const kpiCurrency = entries[0]?.currency ?? defaultCurrency;

  const visibleEntries = filter === "all" ? entries : entries.filter((e) => e.status === filter);

  const apiBadge = {
    checking: { dot: "bg-slate-400", text: "Vérification…", cls: "text-slate-600" },
    online: { dot: "bg-emerald-500", text: "API & SQLite connectées", cls: "text-emerald-700" },
    offline: { dot: "bg-rose-500", text: "API hors ligne", cls: "text-rose-700" },
  }[apiState];

  return (
    <div className="min-h-screen bg-[#f4f5f7] text-slate-900">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-8 w-8 items-center justify-center rounded-md bg-slate-900 text-xs font-bold tracking-tight text-white">
              ZC
            </div>
            <div className="leading-tight">
              <p className="text-sm font-semibold">Zero-Click Expense</p>
              <p className="text-[11px] text-slate-500">Frais de flotte · Comptabilité fournisseurs</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {aiMode && (
              <span
                className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium sm:inline-flex ${
                  aiMode === "demo"
                    ? "border-amber-200 bg-amber-50 text-amber-800"
                    : "border-emerald-200 bg-emerald-50 text-emerald-800"
                }`}
              >
                {aiMode === "demo" ? "Mode démo" : `IA live · ${aiProvider}`}
              </span>
            )}
            <div
              className={`flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 text-xs font-medium ${apiBadge.cls}`}
            >
              <span
                className={`h-2 w-2 rounded-full ${apiBadge.dot} ${
                  apiState === "online" ? "shadow-[0_0_0_3px_rgba(16,185,129,0.18)]" : ""
                }`}
              />
              {apiBadge.text}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8">
        {aiMode === "demo" && (
          <div
            role="status"
            className="mb-6 flex items-start gap-3 rounded-lg border border-amber-200/90 bg-amber-50/80 px-4 py-3 text-xs text-amber-900"
          >
            <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-amber-200 text-[10px] font-bold text-amber-900">
              i
            </span>
            <p className="leading-relaxed">
              <span className="font-semibold">Mode démonstration actif :</span> l&apos;extraction des
              justificatifs utilise des données simulées tant qu&apos;aucune clé API (
              <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[11px]">
                ANTHROPIC_API_KEY
              </code>{" "}
              ou{" "}
              <code className="rounded bg-amber-100/80 px-1 py-0.5 font-mono text-[11px]">
                OPENAI_API_KEY
              </code>
              ) n&apos;est configurée dans <code className="font-mono">.env</code>. Toutes les dépenses
              sont néanmoins persistées dans SQLite.
              {demoNotice ? ` (${demoNotice})` : ""}
            </p>
          </div>
        )}

        <div className="mb-6">
          <h1 className="text-xl font-semibold tracking-tight">Notes de frais véhicules</h1>
          <p className="mt-1 text-sm text-slate-500">
            Numérisez un justificatif : le fournisseur, la nature de la charge et le montant TTC sont
            extraits, enregistrés dans SQLite puis soumis au contrôle comptable.
          </p>
        </div>

        <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Kpi label="Pièces à valider" value={String(pending.length)} hint="En attente de contrôle" />
          <Kpi
            label="Montant à engager"
            value={pending.length ? formatCurrency(pendingTotal, kpiCurrency) : "—"}
            hint="Total TTC des pièces en attente"
          />
          <Kpi
            label="Approuvé"
            value={approved.length ? formatCurrency(approvedTotal, kpiCurrency) : "—"}
            hint={`${approved.length} pièce${approved.length > 1 ? "s" : ""} validée${approved.length > 1 ? "s" : ""} en base`}
          />
          <Kpi
            label="Seuil de lecture"
            value={`${CONFIDENCE_THRESHOLD * 100} %`}
            hint="Contrôle manuel en dessous"
          />
        </section>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[360px_1fr]">
          {/* Saisie */}
          <section className="h-fit rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_3px_rgba(16,24,40,0.06),0_8px_24px_-12px_rgba(16,24,40,0.12)]">
            <h2 className="text-sm font-semibold">Saisie d&apos;un justificatif</h2>
            <p className="mt-0.5 text-xs text-slate-500">Ticket carburant, facture atelier, reçu de péage.</p>

            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              onClick={() => !uploading && inputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if ((e.key === "Enter" || e.key === " ") && !uploading) inputRef.current?.click();
              }}
              className={`mt-4 flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-8 text-center transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/30 ${
                dragging
                  ? "border-slate-900 bg-slate-50"
                  : "border-slate-300 hover:border-slate-400 hover:bg-slate-50/70"
              } ${uploading ? "pointer-events-none opacity-60" : ""}`}
            >
              <svg
                className="h-8 w-8 text-slate-400"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M7 3h7l5 5v13H7z" strokeLinejoin="round" />
                <path d="M14 3v5h5M10 13h6M10 17h6" strokeLinecap="round" />
              </svg>
              {file ? (
                <>
                  <p className="mt-3 max-w-full truncate text-sm font-medium text-slate-900">
                    {file.name}
                  </p>
                  <p className="text-xs text-slate-500">
                    {(file.size / 1024).toFixed(0)} Ko · prêt à être transmis
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-3 text-sm font-medium text-slate-800">Déposez le justificatif ici</p>
                  <p className="text-xs text-slate-500">JPEG, PNG, WebP ou PDF · 10 Mo max</p>
                </>
              )}
              <input
                ref={inputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                onChange={onInputChange}
                className="sr-only"
                aria-label="Sélectionner un justificatif"
              />
            </div>

            <button
              onClick={handleUpload}
              disabled={!file || uploading}
              className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-all duration-150 hover:bg-slate-800 hover:shadow-md active:scale-[0.99] disabled:cursor-not-allowed disabled:bg-slate-300 disabled:shadow-none"
            >
              {uploading ? (
                <>
                  <Spinner />
                  Lecture et enregistrement…
                </>
              ) : (
                "Transmettre pour imputation"
              )}
            </button>

            {error && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                {error}
              </div>
            )}

            {result && !uploading && (
              <dl className="mt-5 space-y-2 border-t border-slate-100 pt-4 text-sm">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-medium uppercase tracking-wider text-slate-500">
                    Dernière extraction
                  </p>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                      result.mode === "demo"
                        ? "bg-amber-100 text-amber-800"
                        : "bg-emerald-100 text-emerald-800"
                    }`}
                  >
                    {result.mode}
                  </span>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Fournisseur</dt>
                  <dd className="font-medium">{result.merchant}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Montant TTC</dt>
                  <dd className="font-medium tabular-nums">
                    {formatCurrency(result.amount, result.currency)}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-slate-500">Compte</dt>
                  <dd className="font-mono text-xs text-slate-700">Cpt {result.account_code}</dd>
                </div>
              </dl>
            )}
          </section>

          {/* Journal */}
          <section className="overflow-hidden rounded-xl border border-slate-200/80 bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06),0_8px_24px_-12px_rgba(16,24,40,0.12)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div>
                <h2 className="text-sm font-semibold">Journal des justificatifs</h2>
                <p className="mt-0.5 text-xs text-slate-500">
                  Données persistées dans SQLite · triées du plus récent au plus ancien
                </p>
              </div>
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-xs">
                  {(
                    [
                      ["all", "Tous"],
                      ["pending", "À valider"],
                      ["approved", "Approuvés"],
                      ["rejected", "Rejetés"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilter(key)}
                      className={`rounded-md px-2 py-1 font-medium transition-colors ${
                        filter === key
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-500 hover:text-slate-800"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <span className="rounded-md bg-slate-100 px-2 py-1 text-xs font-medium tabular-nums text-slate-600">
                  {visibleEntries.length} pièce{visibleEntries.length > 1 ? "s" : ""}
                </span>
              </div>
            </div>

            {listError && (
              <div
                role="alert"
                className="mx-5 mt-4 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800"
              >
                <span>{listError}</span>
                <button
                  type="button"
                  onClick={() => {
                    setLoadingList(true);
                    void loadExpenses();
                  }}
                  className="ml-3 font-semibold underline hover:text-rose-950"
                >
                  Réessayer
                </button>
              </div>
            )}

            {loadingList ? (
              <div className="flex items-center justify-center gap-2 px-6 py-20 text-sm text-slate-500">
                <Spinner />
                Chargement du journal…
              </div>
            ) : visibleEntries.length === 0 ? (
              <div className="flex flex-col items-center px-6 py-20 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-400">
                  <svg
                    className="h-6 w-6"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="1.5"
                    aria-hidden="true"
                  >
                    <path
                      d="M5 4h14v16l-3-2-2 2-2-2-2 2-2-2-3 2z"
                      strokeLinejoin="round"
                    />
                    <path d="M9 9h6M9 13h4" strokeLinecap="round" />
                  </svg>
                </div>
                <p className="mt-4 text-sm font-medium text-slate-800">Aucun justificatif à afficher</p>
                <p className="mt-1 max-w-xs text-xs leading-relaxed text-slate-500">
                  Les pièces transmises depuis le poste de saisie sont enregistrées en base et
                  apparaîtront ici pour validation comptable.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[780px] text-left text-sm">
                  <thead>
                    <tr className="bg-slate-50/80 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="px-5 py-2.5 font-medium">Reçu le</th>
                      <th className="px-3 py-2.5 font-medium">Fournisseur</th>
                      <th className="px-3 py-2.5 font-medium">Nature · Compte</th>
                      <th className="px-3 py-2.5 text-right font-medium">Montant TTC</th>
                      <th className="px-3 py-2.5 font-medium">Fiabilité</th>
                      <th className="px-5 py-2.5 text-right font-medium">Statut · Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleEntries.map((entry) => {
                      const cat = describeCategory(entry.category, entry.account_code);
                      const hasConfidence = typeof entry.confidence_score === "number";
                      const pct = hasConfidence ? Math.round((entry.confidence_score ?? 0) * 100) : null;
                      const low = hasConfidence && (entry.confidence_score ?? 0) < CONFIDENCE_THRESHOLD;
                      const isBusy = busyId === entry.id;

                      return (
                        <tr
                          key={entry.id}
                          className="row-in transition-colors duration-150 hover:bg-slate-50"
                        >
                          <td className="whitespace-nowrap px-5 py-3 text-slate-500">
                            <p>{formatDate(entry.created_at)}</p>
                            <span
                              className={`mt-0.5 inline-block rounded px-1 py-0.5 text-[10px] font-medium uppercase ${
                                entry.extraction_mode === "demo"
                                  ? "bg-amber-50 text-amber-700"
                                  : "bg-emerald-50 text-emerald-700"
                              }`}
                            >
                              {entry.extraction_mode}
                            </span>
                          </td>
                          <td className="px-3 py-3">
                            <p className="font-medium text-slate-900">{entry.merchant}</p>
                            {entry.file_name && (
                              <p className="max-w-[180px] truncate text-xs text-slate-400">
                                {entry.file_name}
                              </p>
                            )}
                          </td>
                          <td className="px-3 py-3">
                            <p>{cat.label}</p>
                            <p className="font-mono text-xs text-slate-400">Cpt {cat.account}</p>
                          </td>
                          <td className="whitespace-nowrap px-3 py-3 text-right font-medium tabular-nums">
                            {formatCurrency(entry.amount, entry.currency)}
                          </td>
                          <td className="px-3 py-3">
                            {pct !== null ? (
                              <div className="flex items-center gap-2">
                                <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-100">
                                  <div
                                    className={`h-full rounded-full transition-all duration-500 ${
                                      low ? "bg-amber-500" : "bg-emerald-500"
                                    }`}
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                                <span className="text-xs tabular-nums text-slate-600">{pct} %</span>
                              </div>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap px-5 py-3 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {entry.status === "approved" && (
                                <span className="inline-flex items-center rounded-md bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 ring-1 ring-inset ring-emerald-600/20">
                                  Approuvé
                                </span>
                              )}
                              {entry.status === "rejected" && (
                                <span className="inline-flex items-center rounded-md bg-rose-50 px-2 py-1 text-xs font-medium text-rose-700 ring-1 ring-inset ring-rose-600/20">
                                  Rejeté
                                </span>
                              )}
                              {entry.status === "pending" && (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void updateStatus(entry.id, "approved")}
                                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm transition-all duration-150 hover:border-slate-900 hover:bg-slate-900 hover:text-white active:scale-95 disabled:opacity-50"
                                  >
                                    Valider
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void updateStatus(entry.id, "rejected")}
                                    className="rounded-md border border-rose-200 bg-white px-2 py-1 text-xs font-medium text-rose-700 transition-colors hover:bg-rose-50 disabled:opacity-50"
                                  >
                                    Rejeter
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void removeExpense(entry.id)}
                                title="Supprimer la dépense"
                                aria-label={`Supprimer ${entry.merchant}`}
                                className="rounded-md px-2 py-1 text-xs text-slate-400 transition-colors hover:bg-slate-100 hover:text-rose-600 disabled:opacity-50"
                              >
                                Suppr.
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
          </section>
        </div>
      </main>
    </div>
  );
}
