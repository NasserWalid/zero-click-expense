"use client";

import { useRouter } from "next/navigation";
import { FormEvent, useEffect, useState } from "react";

import { fetchHealth, login } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";

const DEMO_ACCOUNTS = [
  {
    role: "Admin",
    email: "admin@zeroclick.local",
    password: "Admin123!",
    scope: "Full access · API keys · Exports · Audit",
  },
  {
    role: "Accountant",
    email: "accountant@zeroclick.local",
    password: "Accountant123!",
    scope: "Rules · Policies · Overrides · Exports · Audit",
  },
  {
    role: "Employee",
    email: "employee@zeroclick.local",
    password: "Employee123!",
    scope: "Own drafts · Receipt upload · SMS ingest",
  },
];

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchHealth()
        .then(setHealth)
        .catch(() => null);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const performLogin = async (targetEmail: string, targetPassword: string) => {
    setSubmitting(true);
    setError(null);
    try {
      const session = await login(targetEmail.trim(), targetPassword);
      const destination = session.user.role === "employee" ? "/inbox" : "/dashboard";
      router.push(destination);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void performLogin(email, password);
  };

  const showDemoShortcuts = Boolean(health?.auth_demo_shortcuts || health?.ai_mode === "demo");

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f6f7f9] px-4 py-10">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-slate-800 bg-slate-950 font-mono text-sm font-bold text-white">
            ZC
          </div>
          <h1 className="mt-3 text-xl font-semibold tracking-tight text-slate-900">
            Zero-Click Expense
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            Accounting Review, Policy Governance &amp; ERP Export Platform
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
        >
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Sign in to workspace</h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Use your organization email and password.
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

          <div>
            <label htmlFor="email" className="text-xs font-medium text-slate-700">
              Email Address
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="accountant@zeroclick.local"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
            />
          </div>

          <div>
            <label htmlFor="password" className="text-xs font-medium text-slate-700">
              Password
            </label>
            <input
              id="password"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
              className="mt-1 w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-200"
            />
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-50"
          >
            {submitting ? "Signing in…" : "Sign in"}
          </button>
        </form>

        {showDemoShortcuts && (
          <div
            data-testid="demo-quick-signin"
            className="rounded-lg border border-slate-200 bg-white p-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Demo Quick-Sign-In
              </p>
              <span className="rounded bg-amber-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-800">
                Demo Mode
              </span>
            </div>
            <div className="mt-2.5 space-y-2">
              {DEMO_ACCOUNTS.map((acct) => (
                <button
                  key={acct.role}
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setEmail(acct.email);
                    setPassword(acct.password);
                    void performLogin(acct.email, acct.password);
                  }}
                  className="flex w-full items-start justify-between gap-3 rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2.5 text-left transition-colors hover:border-slate-400 hover:bg-slate-100 disabled:opacity-50"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <p className="text-xs font-semibold text-slate-900">
                        Sign in as {acct.role}
                      </p>
                      <span className="font-mono text-[10px] text-slate-500 break-all">
                        {acct.email}
                      </span>
                    </div>
                    <p className="text-[11px] leading-snug text-slate-600">
                      {acct.scope}
                    </p>
                  </div>
                  <span className="mt-0.5 shrink-0 font-mono text-[11px] font-semibold text-slate-700">
                    →
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
