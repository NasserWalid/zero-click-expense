"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ReactNode, useCallback, useEffect, useState } from "react";

import { CommandPalette } from "@/components/CommandPalette";
import {
  clearStoredSession,
  fetchExpenses,
  fetchHealth,
  fetchMe,
  getStoredToken,
  getStoredUser,
} from "@/lib/api";
import type { HealthResponse, UserProfile, UserRole } from "@/lib/types";

interface AppShellProps {
  children: ReactNode;
  pendingCountOverride?: number;
  onQuickUploadClick?: () => void;
}

const ALL_ROLES: UserRole[] = ["employee", "manager", "accountant", "admin"];
const ACCOUNTING_ROLES: UserRole[] = ["accountant", "admin"];
const ADMIN_ROLES: UserRole[] = ["admin"];

export function AppShell({
  children,
  pendingCountOverride,
  onQuickUploadClick,
}: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [apiState, setApiState] = useState<"checking" | "online" | "offline">("checking");
  const [fetchedPending, setFetchedPending] = useState<number>(0);
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(null);

  const pollStatus = useCallback(async () => {
    let authRequired = true;
    try {
      const data = await fetchHealth();
      setHealth(data);
      authRequired = data.auth_enabled;
      setApiState(data.status === "ok" && data.database === "ok" ? "online" : "offline");
    } catch {
      setApiState("offline");
    }

    const token = getStoredToken();
    if (authRequired && !token) {
      router.replace("/login");
      return;
    }

    try {
      const me = await fetchMe();
      setCurrentUser(me);
    } catch {
      const cached = getStoredUser();
      if (cached) setCurrentUser(cached);
    }

    if (pendingCountOverride === undefined) {
      try {
        const pending = await fetchExpenses({ status: "pending" });
        setFetchedPending(pending.length);
      } catch {
        // Keep last known count on transient errors
      }
    }
  }, [pendingCountOverride, router]);

  useEffect(() => {
    const onUnauthorized = () => {
      setCurrentUser(null);
      router.replace("/login");
    };
    window.addEventListener("zce:unauthorized", onUnauthorized);
    const initial = setTimeout(() => {
      const cached = getStoredUser();
      if (cached) setCurrentUser(cached);
      void pollStatus();
    }, 0);
    const interval = setInterval(() => {
      void pollStatus();
    }, 20000);
    return () => {
      window.removeEventListener("zce:unauthorized", onUnauthorized);
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [pollStatus, router]);

  const pendingCount = pendingCountOverride ?? fetchedPending;
  const activeRole: UserRole = currentUser?.role ?? "employee";

  const handleSignOut = () => {
    clearStoredSession();
    setCurrentUser(null);
    router.push("/login");
  };

  const navItems: {
    href: string;
    label: string;
    badge: number | null;
    roles: UserRole[];
    icon: ReactNode;
  }[] = [
    {
      href: "/dashboard",
      label: "Executive Dashboard",
      badge: null,
      roles: ALL_ROLES,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <rect x="3" y="3" width="7" height="9" rx="1" />
          <rect x="14" y="3" width="7" height="5" rx="1" />
          <rect x="14" y="12" width="7" height="9" rx="1" />
          <rect x="3" y="16" width="7" height="5" rx="1" />
        </svg>
      ),
    },
    {
      href: "/inbox",
      label: "Review Inbox",
      badge: pendingCount > 0 ? pendingCount : null,
      roles: ALL_ROLES,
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
      roles: ALL_ROLES,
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
      roles: ACCOUNTING_ROLES,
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
      roles: ACCOUNTING_ROLES,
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
      href: "/exports",
      label: "Exports",
      badge: null,
      roles: ACCOUNTING_ROLES,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M12 4v12m0 0l-4-4m4 4l4-4M4 20h16" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
    {
      href: "/audit",
      label: "Audit Trail",
      badge: null,
      roles: ACCOUNTING_ROLES,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M12 8v4l3 2" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="12" cy="12" r="8" />
        </svg>
      ),
    },
    {
      href: "/integrations",
      label: "Integrations",
      badge: null,
      roles: ADMIN_ROLES,
      icon: (
        <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
          <path d="M9 12h6M7 8l-3 4 3 4M17 8l3 4-3 4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      ),
    },
  ];

  const visibleNavItems = navItems.filter((item) => item.roles.includes(activeRole));

  const statusMeta = {
    checking: { dot: "bg-slate-400", label: "Checking API" },
    online: { dot: "bg-emerald-500", label: "API & DB OK" },
    offline: { dot: "bg-rose-500", label: "API Offline" },
  }[apiState];

  const sidebarContent = (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      <div className="flex h-14 items-center justify-between border-b border-slate-800 px-4">
        <Link
          href="/dashboard"
          className="flex items-center gap-2.5"
          onClick={() => setMobileOpen(false)}
        >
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

      <div className="px-3 pt-3">
        <button
          type="button"
          data-testid="command-palette-trigger"
          onClick={() => {
            setMobileOpen(false);
            setPaletteOpen(true);
          }}
          className="flex w-full items-center justify-between rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1.5 text-xs text-slate-400 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-slate-200"
        >
          <span className="flex items-center gap-2">
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <circle cx="11" cy="11" r="7" />
              <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
            </svg>
            Search…
          </span>
          <kbd className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            Ctrl+K
          </kbd>
        </button>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-3" aria-label="Main navigation">
        <p className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          Workspace
        </p>
        {visibleNavItems.map((item) => {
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

      <div className="space-y-2.5 border-t border-slate-800 p-3 text-xs">
        {onQuickUploadClick ? (
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              onQuickUploadClick();
            }}
            className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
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
            className="flex w-full items-center justify-center gap-2 rounded-md border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800"
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 16V4m0 0l-4 4m4-4l4 4M4 20h16" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            Upload Receipt
          </Link>
        )}

        {currentUser && (
          <div
            data-testid="sidebar-user"
            className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-xs font-semibold text-white">{currentUser.full_name}</p>
              <span className="shrink-0 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-200">
                {currentUser.role}
              </span>
            </div>
            <p className="mt-0.5 truncate font-mono text-[10px] text-slate-400">
              {currentUser.email}
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              className="mt-2 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
            >
              Sign out
            </button>
          </div>
        )}

        <div className="space-y-1 rounded-md border border-slate-800 bg-slate-900/60 px-2.5 py-2">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-slate-300">
              <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} />
              {statusMeta.label}
            </span>
            <span
              className={`font-mono text-[11px] font-medium ${
                health?.ai_mode === "live" ? "text-emerald-400" : "text-amber-300"
              }`}
            >
              {health?.ai_mode === "live" ? `Live` : "Demo"}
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
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="rounded border border-slate-200 px-2 py-1 font-mono text-[10px] font-medium text-slate-600 hover:bg-slate-50"
              aria-label="Open command palette"
            >
              Ctrl+K
            </button>
            <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-slate-700">
              {currentUser?.role ?? (health?.ai_mode === "live" ? "Live" : "Demo")}
            </span>
          </div>
        </header>

        <div className="flex-1 min-w-0">{children}</div>
      </div>

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onToggle={() => setPaletteOpen((prev) => !prev)}
        role={activeRole}
        onQuickUploadClick={onQuickUploadClick}
        onSignOut={handleSignOut}
      />
    </div>
  );
}
