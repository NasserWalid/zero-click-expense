"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { categoryLabel, fetchExpenses, formatMoney } from "@/lib/api";
import type { ExpenseRecord, UserRole } from "@/lib/types";

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  onToggle: () => void;
  role: UserRole;
  onQuickUploadClick?: () => void;
  onSignOut: () => void;
}

interface PaletteItem {
  id: string;
  section: "Pages" | "Recent Expenses" | "Quick Actions";
  title: string;
  subtitle: string;
  badge?: string;
  keywords: string;
  run: () => void;
}

const ALL_ROLES: UserRole[] = ["employee", "manager", "accountant", "admin"];
const ACCOUNTING_ROLES: UserRole[] = ["accountant", "admin"];
const ADMIN_ROLES: UserRole[] = ["admin"];

interface PageEntry {
  href: string;
  title: string;
  subtitle: string;
  roles: UserRole[];
  keywords: string;
}

const PAGE_ENTRIES: PageEntry[] = [
  {
    href: "/dashboard",
    title: "Executive Dashboard",
    subtitle: "Multi-currency KPIs, policy utilization & priority anomalies",
    roles: ALL_ROLES,
    keywords: "dashboard analytics kpi summary overview executive",
  },
  {
    href: "/inbox",
    title: "Review Inbox",
    subtitle: "Split-screen receipt review, VAT verification & batch upload",
    roles: ALL_ROLES,
    keywords: "inbox review receipts split screen approve triage",
  },
  {
    href: "/expenses",
    title: "Expense Ledger",
    subtitle: "Full searchable ledger with status filters and quick triage",
    roles: ALL_ROLES,
    keywords: "expenses ledger table list search",
  },
  {
    href: "/policies",
    title: "Spend Policies",
    subtitle: "Category caps, mandatory receipts & blocking compliance rules",
    roles: ACCOUNTING_ROLES,
    keywords: "policies caps compliance blocking limits",
  },
  {
    href: "/rules",
    title: "Accounting Rules",
    subtitle: "SYSCOHADA & PCG chart of accounts and priority imputation rules",
    roles: ACCOUNTING_ROLES,
    keywords: "accounting rules syscohada pcg accounts imputation",
  },
  {
    href: "/exports",
    title: "Accounting & ERP Exports",
    subtitle: "Generate Odoo Balanced CSV, FEC, 3-sheet Excel & sign-off PDF",
    roles: ACCOUNTING_ROLES,
    keywords: "exports odoo fec excel pdf csv accounting erp",
  },
  {
    href: "/audit",
    title: "Immutable Audit Trail",
    subtitle: "Append-only log of mutations, overrides, exports & sign-ins",
    roles: ACCOUNTING_ROLES,
    keywords: "audit trail logs history diffs governance compliance",
  },
  {
    href: "/integrations",
    title: "Integrations & Zero-Click Ingestion",
    subtitle: "SMS / Mobile Money parser, API keys & n8n/Zapier webhooks",
    roles: ADMIN_ROLES,
    keywords: "integrations sms wave orange money webhook api keys",
  },
];

export function CommandPalette({
  open,
  onClose,
  onToggle,
  role,
  onQuickUploadClick,
  onSignOut,
}: CommandPaletteProps) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [query, setQuery] = useState("");
  const [expenses, setExpenses] = useState<ExpenseRecord[]>([]);
  const [loadingExpenses, setLoadingExpenses] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);

  // Global Ctrl+K / Cmd+K shortcut (works even inside form inputs) and Esc to close
  useEffect(() => {
    const handleGlobalKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onToggle();
        return;
      }
      if (open && event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleGlobalKey);
    return () => window.removeEventListener("keydown", handleGlobalKey);
  }, [open, onClose, onToggle]);

  // Reset search & refresh recent expenses whenever palette opens
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      setQuery("");
      setActiveIndex(0);
      inputRef.current?.focus();
      setLoadingExpenses(true);
      void fetchExpenses({ sort_by: "created_at", sort_dir: "desc" })
        .then((rows) => {
          if (!cancelled) setExpenses(rows.slice(0, 40));
        })
        .catch(() => {
          if (!cancelled) setExpenses([]);
        })
        .finally(() => {
          if (!cancelled) setLoadingExpenses(false);
        });
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open]);

  const navigate = useCallback(
    (href: string) => {
      onClose();
      router.push(href);
    },
    [onClose, router]
  );

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const matches = (haystack: string) => !q || haystack.toLowerCase().includes(q);

    const pageItems: PaletteItem[] = PAGE_ENTRIES.filter((entry) => entry.roles.includes(role))
      .filter((entry) => matches(`${entry.title} ${entry.subtitle} ${entry.href} ${entry.keywords}`))
      .map((entry) => ({
        id: `page:${entry.href}`,
        section: "Pages",
        title: entry.title,
        subtitle: entry.subtitle,
        badge: entry.href,
        keywords: entry.keywords,
        run: () => navigate(entry.href),
      }));

    const expenseItems: PaletteItem[] = expenses
      .filter((exp) =>
        matches(
          `#${exp.id} ${exp.merchant} ${exp.invoice_number ?? ""} ${exp.account_code} ${exp.category} ${exp.currency} ${exp.status}`
        )
      )
      .slice(0, 8)
      .map((exp) => ({
        id: `expense:${exp.id}`,
        section: "Recent Expenses",
        title: `#${exp.id} · ${exp.merchant}`,
        subtitle: `${exp.account_code} · ${categoryLabel(exp.category)}${
          exp.invoice_number ? ` · ${exp.invoice_number}` : ""
        }`,
        badge: formatMoney(exp.amount_ttc, exp.currency),
        keywords: `${exp.merchant} ${exp.account_code}`,
        run: () => navigate(`/inbox?id=${exp.id}`),
      }));

    const rawActionItems: PaletteItem[] = [
      {
        id: "action:upload",
        section: "Quick Actions",
        title: "Upload Receipt",
        subtitle: "Open receipt extraction & batch dropzone in Review Inbox",
        badge: "Action",
        keywords: "upload receipt extract dropzone scan",
        run: () => {
          onClose();
          if (onQuickUploadClick) {
            onQuickUploadClick();
          } else {
            router.push("/inbox?upload=1");
          }
        },
      },
      ...(ACCOUNTING_ROLES.includes(role)
        ? [
            {
              id: "action:exports",
              section: "Quick Actions" as const,
              title: "Open Accounting Exports",
              subtitle: "Download Odoo CSV, FEC, Analytical Excel or Sign-Off PDF",
              badge: "Action",
              keywords: "export odoo fec excel pdf download",
              run: () => navigate("/exports"),
            },
          ]
        : []),
      {
        id: "action:signout",
        section: "Quick Actions",
        title: "Sign Out",
        subtitle: "Clear JWT session and return to sign-in screen",
        badge: "Session",
        keywords: "sign out logout exit switch user",
        run: () => {
          onClose();
          onSignOut();
        },
      },
    ];
    const actionItems = rawActionItems.filter((item) =>
      matches(`${item.title} ${item.subtitle} ${item.keywords}`)
    );

    return [...pageItems, ...expenseItems, ...actionItems];
  }, [expenses, navigate, onClose, onQuickUploadClick, onSignOut, query, role, router]);

  const clampedIndex = items.length === 0 ? 0 : Math.min(activeIndex, items.length - 1);

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev + 1) % items.length);
      }
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (items.length > 0) {
        setActiveIndex((prev) => (prev - 1 + items.length) % items.length);
      }
    } else if (event.key === "Enter") {
      event.preventDefault();
      const selected = items[clampedIndex];
      if (selected) selected.run();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  if (!open) return null;

  const sections: ("Pages" | "Recent Expenses" | "Quick Actions")[] = [
    "Pages",
    "Recent Expenses",
    "Quick Actions",
  ];

  let runningIndex = 0;

  return (
    <div
      data-testid="command-palette"
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/55 px-4 pt-[10vh] backdrop-blur-[1px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        className="w-full max-w-xl overflow-hidden rounded-lg border border-slate-300 bg-white shadow-2xl"
      >
        {/* Search header */}
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-3.5 py-2.5">
          <svg
            className="h-4 w-4 shrink-0 text-slate-400"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" strokeLinecap="round" />
          </svg>
          <input
            ref={inputRef}
            data-testid="command-palette-input"
            type="text"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={handleInputKeyDown}
            placeholder="Jump to page, search merchant, invoice #, or account code…"
            className="w-full bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <kbd className="hidden rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-slate-500 sm:inline-block">
            ESC
          </kbd>
        </div>

        {/* Results */}
        <div className="max-h-[60vh] overflow-y-auto py-2">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center text-xs text-slate-500">
              No matching pages, expenses, or actions for &ldquo;{query}&rdquo;.
            </div>
          ) : (
            sections.map((sectionName) => {
              const group = items.filter((item) => item.section === sectionName);
              if (group.length === 0) return null;
              return (
                <div key={sectionName} className="mb-1.5 last:mb-0">
                  <div className="flex items-center justify-between px-3.5 py-1">
                    <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                      {sectionName}
                    </p>
                    {sectionName === "Recent Expenses" && loadingExpenses && (
                      <span className="text-[10px] text-slate-400">Refreshing…</span>
                    )}
                  </div>
                  <ul>
                    {group.map((item) => {
                      const idx = runningIndex++;
                      const isActive = idx === clampedIndex;
                      return (
                        <li key={item.id}>
                          <button
                            type="button"
                            data-testid="command-palette-item"
                            onMouseEnter={() => setActiveIndex(idx)}
                            onClick={() => item.run()}
                            className={`flex w-full items-center justify-between gap-3 px-3.5 py-2 text-left transition-colors ${
                              isActive ? "bg-slate-900 text-white" : "text-slate-800 hover:bg-slate-50"
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <p
                                className={`truncate text-xs font-semibold ${
                                  isActive ? "text-white" : "text-slate-900"
                                }`}
                              >
                                {item.title}
                              </p>
                              <p
                                className={`truncate text-[11px] ${
                                  isActive ? "text-slate-300" : "text-slate-500"
                                }`}
                              >
                                {item.subtitle}
                              </p>
                            </div>
                            {item.badge && (
                              <span
                                className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums ${
                                  isActive
                                    ? "bg-slate-800 text-slate-200"
                                    : "border border-slate-200 bg-slate-50 text-slate-600"
                                }`}
                              >
                                {item.badge}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })
          )}
        </div>

        {/* Footer keyboard hints */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3.5 py-2 text-[10px] text-slate-500">
          <div className="flex items-center gap-3">
            <span className="flex items-center gap-1">
              <kbd className="rounded border border-slate-300 bg-white px-1 font-mono text-[10px]">
                ↑↓
              </kbd>
              Navigate
            </span>
            <span className="flex items-center gap-1">
              <kbd className="rounded border border-slate-300 bg-white px-1 font-mono text-[10px]">
                ↵
              </kbd>
              Open
            </span>
            <span className="flex items-center gap-1">
              <kbd className="rounded border border-slate-300 bg-white px-1 font-mono text-[10px]">
                ESC
              </kbd>
              Close
            </span>
          </div>
          <span className="font-mono uppercase text-slate-400">Role: {role}</span>
        </div>
      </div>
    </div>
  );
}
