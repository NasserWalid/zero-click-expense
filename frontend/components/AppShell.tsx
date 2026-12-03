"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ReactNode, useCallback, useEffect, useState } from "react";

import { fetchExpenses, fetchHealth } from "@/lib/api";
import type { HealthResponse } from "@/lib/types";

interface AppShellProps {
  children: ReactNode;
  pendingCountOverride?: number;
  onQuickUploadClick?: () => void;
}

export function AppShell({
  children,
  pendingCountOverride,
  onQuickUploadClick,
}: AppShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [apiState, setApiState] = useState<"checking" | "online" | "offline">("checking");
  const [fetchedPending, setFetchedPending] = useState<number>(0);

  const pollStatus = useCallback(async () => {
    try {
      const data = await fetchHealth();
      setHealth(data);
      setApiState(data.status === "ok" && data.database === "ok" ? "online" : "offline");
    } catch {
      setApiState("offline");
    }

    if (pendingCountOverride === undefined) {
      try {
        const pending = await fetchExpenses({ status: "pending" });
        setFetchedPending(pending.length);
      } catch {
        // Keep last known count on transient errors
      }
    }
  }, [pendingCountOverride]);

  useEffect(() => {
    const initial = setTimeout(() => {
      void pollStatus();
    }, 0);
    const interval = setInterval(() => {
      void pollStatus();
    }, 20000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [pollStatus]);

  const pendingCount = pendingCountOverride ?? fetchedPending;

  const navItems = [
    {
      href: "/inbox",
      label: "Review Inbox",
      badge: pendingCount > 0 ? pendingCount : null,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M4 5h16v10H4z" strokeLinejoin="round" />
          <path d="M4 15l3 4h10l3-4M9 10h6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      href: "/expenses",
      label: "Expense Ledger",
      badge: null,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M4 6h16M4 12h16M4 18h10" strokeLinecap="round" />
        </svg>
      ),
    },
    {
      href: "/policies",
      label: "Spend Policies",
      badge: null,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6l7-3z" strokeLinejoin="round" />
          <path d="M9.5 12.2l1.8 1.8 3.5-3.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      href: "/rules",
      label: "Accounting Rules",
      badge: null,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12M20 17h0" strokeLinecap="round" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="17" r="2" />
        </svg>
      ),
    },
    {
      href: "/integrations",
      label: "Integrations",
      badge: null,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M9 12h6M7 8l-3 4 3 4M17 8l3 4-3 4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
  ];

  const statusMeta = {
    checking: { dot: "bg-slate-400", label: "Checking API" },
    online: { dot: "bg-emerald-500", label: "API & SQLite OK" },
    offline: { dot: "bg-rose-500", label: "API Offline" },
  }[apiState];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
        <Link href="/inbox" className="flex items-center gap-2.5" onClick={() => setMobileOpen(false)}>
          <span className="flex h-7 w-7 items-center justify-center rounded border border-slate-700 bg-slate-900 font-mono text-xs font-semibold tracking-tight text-white">
            ZC
          </span>
          <div className="leading-tight">
            <p className="text-sm font-semibold tracking-tight text-white">Zero-Click</p>
            <p className="text-[11px] text-slate-400">Accounting Review</p>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden"
          aria-label="Close navigation"
        >
          <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
          </svg>
        </button>
      </div>

      <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Main navigation">
        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Workspace
        </p>
        {navItems.map((item) => {
          const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setMobileOpen(false)}
              className={`flex items-center justify-between rounded-md px-2.5 py-2 text-sm font-medium transition-colors ${
                active
                  ? "bg-slate-800 text-white"
                  : "text-slate-300 hover:bg-slate-900 hover:text-white"
              }`}
            >
              <span className="flex items-center gap-2.5">
                {item.icon}
                {item.label}
              </span>
              {item.badge !== null && (
                <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-amber-300">
                  {item.badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800 p-3 text-xs">
        {onQuickUploadClick ? (
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onQuickUploadClick();
            }}
            className="mb-3 flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Upload Receipt
          </button>
        ) : (
          <Link
            href="/inbox?upload=1"
            onClick={() => setMobileOpen(false)}
            className="mb-3 flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Upload Receipt
          </Link>
        )}

        <div className="space-y-1.5 rounded-md border border-slate-800 bg-slate-900/60 px-2.5 py-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} />
              {statusMeta.label}
            </span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Extraction</span>
            <span
              className={`font-mono font-medium ${
                health?.ai_mode === "live" ? "text-emerald-400" : "text-amber-300"
              }`}
            >
              {health?.ai_mode === "live" ? `Live · ${health.ai_provider}` : "Demo Mode"}
            </span>
          </div>
          {health && (
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Standard</span>
              <span className="font-mono text-slate-200">
                {health.default_accounting_standard} · {health.default_currency}
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#f6f7f9] text-slate-900">
      {/* Desktop fixed sidebar */}
      <aside className="hidden w-60 shrink-0 border-r border-slate-800 bg-slate-950 lg:block">
        <div className="sticky top-0 h-screen">{sidebarContent}</div>
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-950/50"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <div className="relative z-50 w-64 max-w-[80vw]">{sidebarContent}</div>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex h-12 items-center justify-between border-b border-slate-200 bg-white px-4 lg:hidden">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            aria-label="Open navigation"
          >
            Menu
          </button>
          <span className="text-sm font-semibold text-slate-900">Zero-Click Expense</span>
          <span
            className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium ${
              health?.ai_mode === "live"
                ? "bg-emerald-50 text-emerald-700"
                : "bg-amber-50 text-amber-800"
            }`}
          >
            {health?.ai_mode === "live" ? "Live" : "Demo"}
          </span>
        </header>

        <div className="flex-1 min-w-0">{children}</div>
      </div>
    </div>
  );
}
