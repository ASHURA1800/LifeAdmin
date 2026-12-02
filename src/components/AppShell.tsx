import { clsx } from "clsx";
import {
  Bell,
  BellDot,
  ChevronRight,
  CreditCard,
  FileText,
  FolderOpen,
  HardDrive,
  KeyRound,
  LayoutDashboard,
  Lock,
  LockKeyhole,
  Menu as MenuIcon,
  Monitor,
  Moon,
  ReceiptText,
  Search,
  Settings as SettingsIcon,
  ShieldCheck,
  Sun,
  Unlock,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useLifeAdmin, store } from "../lib/store";
import { effectiveDue, formatBytes, relativeDay } from "../lib/format";
import { searchAll } from "../lib/search";
import { sendNotification } from "../lib/notify";
import { checkForUpdates } from "../lib/updater";
import { Badge, Button, IconButton, Input, Modal, Spinner, ToastViewport } from "./ui";
import { Onboarding } from "./Onboarding";
import type { SearchHit } from "../lib/types";

export interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  end?: boolean;
}

export const NAV_GROUPS: Array<{ label: string; items: NavItem[] }> = [
  {
    label: "Organise",
    items: [
      { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
      { to: "/documents", label: "Documents", icon: FolderOpen },
      { to: "/reminders", label: "Reminders", icon: Bell },
      { to: "/search", label: "Search", icon: Search },
    ],
  },
  {
    label: "Money",
    items: [
      { to: "/subscriptions", label: "Subscriptions", icon: CreditCard },
      { to: "/bills", label: "Bills", icon: ReceiptText },
    ],
  },
  {
    label: "Protection",
    items: [
      { to: "/warranties", label: "Warranties", icon: ShieldCheck },
      { to: "/vault", label: "Personal Vault", icon: KeyRound },
    ],
  },
  {
    label: "System",
    items: [{ to: "/settings", label: "Settings", icon: SettingsIcon }],
  },
];

const ALL_NAV = NAV_GROUPS.flatMap((g) => g.items);
const MOBILE_PRIMARY = ["/", "/documents", "/reminders", "/bills"];

const ENTITY_LABEL: Record<SearchHit["entity"], string> = {
  document: "Documents",
  reminder: "Reminders",
  bill: "Bills",
  subscription: "Subscriptions",
  warranty: "Warranties",
  vault: "Personal vault",
};

const ENTITY_PATH: Record<SearchHit["entity"], string> = {
  document: "/documents",
  reminder: "/reminders",
  bill: "/bills",
  subscription: "/subscriptions",
  warranty: "/warranties",
  vault: "/vault",
};

export function AppShell() {
  const state = useLifeAdmin();
  const navigate = useNavigate();
  const location = useLocation();
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const overdueCount = state.reminders.filter(
    (r) => r.status === "pending" && effectiveDue(r).getTime() < Date.now(),
  ).length;
  const unpaidDue = state.bills.filter((b) => !b.paid && new Date(b.dueDate).getTime() < Date.now()).length;

  const counts: Record<string, number> = {
    "/reminders": overdueCount,
    "/bills": unpaidDue,
  };

  /* Theme ---------------------------------------------------------------- */
  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = state.settings.theme === "dark" || (state.settings.theme === "system" && media.matches);
      document.documentElement.classList.toggle("dark", dark);
      document.documentElement.classList.toggle("light", !dark);
      document.documentElement.style.colorScheme = dark ? "dark" : "light";
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute("content", dark ? "#141416" : "#fafaf9");
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [state.settings.theme]);

  /* Keyboard shortcuts ---------------------------------------------------- */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  /* Close the mobile sheet on navigation ---------------------------------- */
  useEffect(() => {
    setMoreOpen(false);
    setPaletteOpen(false);
    // Scroll to top on route change for keyboard/screen reader users.
    window.scrollTo(0, 0);
  }, [location.pathname]);

  /* Due reminder notifications ------------------------------------------- */
  useEffect(() => {
    if (!state.settings.notificationsEnabled || !state.ready) return;
    let cancelled = false;

    const check = async () => {
      if (cancelled) return;
      const raw = localStorage.getItem("lifeadmin.notified");
      const notified: Record<string, string> = raw ? JSON.parse(raw) : {};
      let changed = false;
      for (const reminder of state.reminders) {
        if (reminder.status === "done") continue;
        const due = effectiveDue(reminder);
        const key = due.toISOString();
        if (due.getTime() > Date.now() || notified[reminder.id] === key) continue;
        const sent = await sendNotification("LifeAdmin reminder", reminder.title, reminder.id);
        if (sent) {
          notified[reminder.id] = key;
          changed = true;
        }
      }
      if (changed) localStorage.setItem("lifeadmin.notified", JSON.stringify(notified));
    };

    void check();
    const timer = window.setInterval(check, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [state.reminders, state.settings.notificationsEnabled, state.ready]);

  /* Auto-lock ------------------------------------------------------------ */
  useEffect(() => {
    if (!state.encryptionEnabled || !state.vaultUnlocked) return;
    const timeout = Math.max(1, state.settings.lockTimeoutMinutes) * 60_000;
    let timer = window.setTimeout(() => store.lock(), timeout);
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => store.lock(), timeout);
    };
    const events: Array<keyof WindowEventMap> = ["pointerdown", "keydown", "focus"];
    for (const event of events) window.addEventListener(event, reset);
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, reset);
    };
  }, [state.encryptionEnabled, state.vaultUnlocked, state.settings.lockTimeoutMinutes]);

  const themeIcon =
    state.settings.theme === "dark" ? Moon : state.settings.theme === "light" ? Sun : Monitor;
  const ThemeIcon = themeIcon;

  const cycleTheme = () => {
    const order = ["system", "light", "dark"] as const;
    const next = order[(order.indexOf(state.settings.theme) + 1) % order.length];
    void store.saveSettings({ theme: next });
  };

  return (
    <div className="min-h-dvh bg-canvas">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-surface focus:px-4 focus:py-2 focus:shadow-pop"
      >
        Skip to content
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[248px] flex-col border-r border-line bg-canvas md:flex">
        <div className="flex h-16 items-center gap-2.5 px-5">
          <BrandMark />
          <div className="leading-tight">
            <p className="text-[0.9375rem] font-semibold tracking-[-0.01em]">LifeAdmin</p>
            <p className="text-2xs text-faint">Personal life, organised</p>
          </div>
        </div>

        <div className="px-3 pb-2">
          <button
            onClick={() => setPaletteOpen(true)}
            className="flex w-full items-center gap-2 rounded-md border border-line bg-surface px-2.5 py-2 text-left text-sm text-faint shadow-xs transition-colors hover:border-line-strong"
          >
            <Search className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 truncate">Search everything</span>
            <kbd className="rounded border border-line bg-canvas px-1.5 py-0.5 text-2xs text-faint">
              {navigator.userAgent.includes("Mac") ? "⌘K" : "Ctrl K"}
            </kbd>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-2 no-scrollbar" aria-label="Main navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="mb-4">
              <p className="px-2.5 pb-1.5 text-2xs font-semibold uppercase tracking-[0.08em] text-faint">
                {group.label}
              </p>
              <ul className="space-y-0.5">
                {group.items.map((item) => (
                  <NavItemLink key={item.to} item={item} count={counts[item.to]} />
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <div className="border-t border-line px-3 py-3">
          <div className="mb-2 flex items-center justify-between gap-2 rounded-md px-2 py-1">
            <span className="flex items-center gap-1.5 text-2xs text-faint">
              <HardDrive className="size-3.5" />
              {state.storage.usage > 0 ? formatBytes(state.storage.usage) : "Local storage"} used
            </span>
            <Badge tone="success" dot>On device</Badge>
          </div>
          <div className="flex items-center gap-1">
            <Button variant="ghost" size="sm" className="flex-1 justify-start px-2" onClick={cycleTheme}>
              <ThemeIcon className="size-4" aria-hidden />
              <span>{state.settings.theme === "system" ? "System theme" : state.settings.theme === "light" ? "Light theme" : "Dark theme"}</span>
            </Button>
            {state.encryptionEnabled ? (
              <IconButton
                label={state.vaultUnlocked ? "Lock vault" : "Unlock vault"}
                onClick={() => {
                  if (state.vaultUnlocked) store.lock();
                  else {
                    navigate("/vault");
                  }
                }}
              >
                {state.vaultUnlocked ? <Unlock className="size-4" /> : <Lock className="size-4" />}
              </IconButton>
            ) : null}
          </div>
          <div className="mt-1">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 justify-start px-2 text-faint"
              loading={checkingUpdates}
              onClick={async () => {
                if (checkingUpdates) return;
                setCheckingUpdates(true);
                try {
                  const result = await checkForUpdates();
                  switch (result.kind) {
                    case "unavailable":
                      store.toast(
                        "Update checks are only available in the desktop app. Download new releases from GitHub.",
                        "info",
                      );
                      break;
                    case "up-to-date":
                      store.toast(
                        result.currentVersion
                          ? `You're on the latest version (${result.currentVersion}).`
                          : "You're on the latest version.",
                      );
                      break;
                    case "available":
                      store.toast(
                        `Version ${result.version} is available. Download it from GitHub Releases.`,
                        "info",
                      );
                      break;
                    case "error":
                      store.toast(result.message, "error");
                      break;
                  }
                } finally {
                  setCheckingUpdates(false);
                }
              }}
            >
              <span className="text-2xs">{checkingUpdates ? "Checking for updates…" : "Check for updates"}</span>
            </Button>
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-line bg-canvas/95 px-3 backdrop-blur safe-t md:hidden">
        <div className="flex flex-1 items-center gap-2">
          <BrandMark size="sm" />
          <span className="text-[0.9375rem] font-semibold">LifeAdmin</span>
        </div>
        <IconButton label="Search" onClick={() => setPaletteOpen(true)}>
          <Search className="size-[18px]" />
        </IconButton>
        <IconButton label="Switch theme" onClick={cycleTheme}>
          <ThemeIcon className="size-[18px]" />
        </IconButton>
        {state.encryptionEnabled ? (
          <IconButton
            label={state.vaultUnlocked ? "Lock vault" : "Unlock vault"}
            onClick={() => (state.vaultUnlocked ? store.lock() : navigate("/vault"))}
          >
            {state.vaultUnlocked ? <Unlock className="size-[18px]" /> : <Lock className="size-[18px]" />}
          </IconButton>
        ) : null}
      </header>

      <main id="main" className="md:pl-[248px]">
        <div className="mx-auto w-full max-w-[1180px] px-4 pb-28 pt-5 sm:px-6 sm:pt-7 md:pb-14 lg:px-8">
          {state.loadError ? (
            <div className="mb-4 flex items-start gap-3 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm text-danger">
              <LockKeyhole className="mt-0.5 size-4 shrink-0" />
              <div>
                <p className="font-medium">Local storage is unavailable</p>
                <p className="mt-0.5 opacity-90">{state.loadError}</p>
                <p className="mt-1 opacity-90">
                  Private browsing windows and disabled site data can block it. Your data is never uploaded.
                </p>
              </div>
            </div>
          ) : null}
          {state.ready ? <Outlet /> : <div className="flex justify-center py-24"><Spinner label="Opening your workspace" /></div>}
        </div>
      </main>

      {/* Mobile bottom navigation */}
      <nav
        aria-label="Primary"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 backdrop-blur safe-b md:hidden"
      >
        <ul className="grid grid-cols-5">
          {MOBILE_PRIMARY.map((path) => {
            const item = ALL_NAV.find((n) => n.to === path);
            if (!item) return null;
            const Icon = item.icon;
            return (
              <li key={path}>
                <NavLink
                  to={path}
                  end={item.end}
                  className={({ isActive }) =>
                    clsx(
                      "relative flex h-14 flex-col items-center justify-center gap-1 text-2xs font-medium",
                      isActive ? "text-brand" : "text-muted",
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon className="size-[19px]" strokeWidth={isActive ? 2.2 : 1.8} aria-hidden />
                      <span>{item.label}</span>
                      {counts[path] ? (
                        <span className="absolute right-[22%] top-2 size-1.5 rounded-full bg-danger" aria-hidden />
                      ) : null}
                    </>
                  )}
                </NavLink>
              </li>
            );
          })}
          <li>
            <button
              onClick={() => setMoreOpen(true)}
              className="flex h-14 w-full flex-col items-center justify-center gap-1 text-2xs font-medium text-muted"
              aria-haspopup="dialog"
            >
              <MenuIcon className="size-[19px]" aria-hidden />
              <span>More</span>
            </button>
          </li>
        </ul>
      </nav>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} inputRef={searchInputRef} />

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="All sections" size="sm">
        <div className="grid grid-cols-2 gap-2">
          {ALL_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.to}
                onClick={() => {
                  setMoreOpen(false);
                  navigate(item.to);
                }}
                className="flex items-center gap-2.5 rounded-md border border-line bg-surface px-3 py-3 text-left text-sm hover:bg-elevated"
              >
                <Icon className="size-[18px] text-muted" aria-hidden />
                {item.label}
              </button>
            );
          })}
        </div>
        <div className="mt-4 flex items-center justify-between border-t border-line pt-3 text-sm">
          <span className="text-muted">Appearance</span>
          <Button variant="secondary" size="sm" onClick={cycleTheme}>
            <ThemeIcon className="size-4" />
            <span className="capitalize">{state.settings.theme}</span>
          </Button>
        </div>
      </Modal>

      {state.ready && !state.settings.onboarded ? <Onboarding /> : null}
      <ToastViewport />
    </div>
  );
}

function BrandMark({ size = "md" }: { size?: "sm" | "md" }) {
  return (
    <span
      className={clsx(
        "flex shrink-0 items-center justify-center rounded-[10px] bg-brand text-white shadow-xs dark:text-[#14141a]",
        size === "sm" ? "size-7" : "size-9",
      )}
      aria-hidden
    >
      <svg viewBox="0 0 24 24" className={size === "sm" ? "size-4" : "size-5"} fill="none">
        <path d="M7 17V7.5h2.6v7.4H16V17H7z" fill="currentColor" />
        <circle cx="16.4" cy="8.6" r="1.9" fill="currentColor" opacity="0.8" />
      </svg>
    </span>
  );
}

function NavItemLink({ item, count }: { item: NavItem; count?: number }) {
  const Icon = item.icon;
  return (
    <li>
      <NavLink
        to={item.to}
        end={item.end}
        className={({ isActive }) =>
          clsx(
            "group flex h-9 items-center gap-2.5 rounded-md px-2.5 text-sm transition-colors",
            isActive
              ? "bg-brand-soft font-medium text-brand"
              : "text-muted hover:bg-elevated hover:text-ink",
          )
        }
      >
        {({ isActive }) => (
          <>
            <Icon
              className={clsx("size-[17px] shrink-0", isActive ? "text-brand" : "text-faint group-hover:text-ink")}
              strokeWidth={isActive ? 2.1 : 1.8}
              aria-hidden
            />
            <span className="flex-1 truncate">{item.label}</span>
            {count ? (
              <span className="rounded-full bg-danger-soft px-1.5 text-2xs font-semibold tabular-nums text-danger">
                {count}
              </span>
            ) : null}
          </>
        )}
      </NavLink>
    </li>
  );
}

function CommandPalette({
  open,
  onClose,
  inputRef,
}: {
  open: boolean;
  onClose: () => void;
  inputRef: React.RefObject<HTMLInputElement>;
}) {
  const state = useLifeAdmin();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  const results = useMemo(() => searchAll(state, query).slice(0, 12), [state, query]);
  const navMatches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_NAV;
    return ALL_NAV.filter((item) => item.label.toLowerCase().includes(q));
  }, [query]);

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  return (
    <Modal open={open} onClose={onClose} title="Search LifeAdmin" size="md">
      <div className="-mx-5 -mt-4 border-b border-line px-5 pb-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. when does my insurance expire"
            className="pl-9"
            aria-label="Search everything"
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                if (results[0]) go(ENTITY_PATH[results[0].entity]);
                else if (navMatches[0]) go(navMatches[0].to);
              }
            }}
          />
        </div>
        <p className="mt-2 text-2xs text-faint">
          Searches your device only. Try “payments due this week” or “laptop invoice”.
        </p>
      </div>

      <div className="space-y-4">
        {navMatches.length ? (
          <div>
            <p className="mb-1 text-2xs font-semibold uppercase tracking-[0.08em] text-faint">Go to</p>
            <div className="grid grid-cols-2 gap-1">
              {navMatches.slice(0, 6).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.to}
                    onClick={() => go(item.to)}
                    className="flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm text-ink hover:bg-elevated"
                  >
                    <Icon className="size-4 text-faint" />
                    {item.label}
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {query.trim() ? (
          results.length ? (
            <div>
              <p className="mb-1 text-2xs font-semibold uppercase tracking-[0.08em] text-faint">Matches</p>
              <ul className="space-y-0.5">
                {results.map((hit) => (
                  <li key={`${hit.entity}-${hit.id}`}>
                    <button
                      onClick={() => go(ENTITY_PATH[hit.entity])}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left hover:bg-elevated"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded border border-line bg-canvas text-faint">
                        {hit.entity === "document" ? (
                          <FileText className="size-3.5" />
                        ) : hit.entity === "bill" ? (
                          <ReceiptText className="size-3.5" />
                        ) : (
                          <Bell className="size-3.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-ink">{hit.title}</span>
                        <span className="block truncate text-2xs text-faint">
                          {ENTITY_LABEL[hit.entity]} · {hit.subtitle}
                        </span>
                      </span>
                      {hit.date ? (
                        <span className="shrink-0 text-2xs text-faint">{relativeDay(hit.date)}</span>
                      ) : null}
                      <ChevronRight className="size-3.5 shrink-0 text-faint" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-1 py-8 text-center">
              <BellDot className="size-5 text-faint" />
              <p className="text-sm text-ink">No matches on this device</p>
              <p className="text-xs text-faint">Try a document name, a provider, or a date like “next month”.</p>
            </div>
          )
        ) : null}
      </div>
    </Modal>
  );
}
