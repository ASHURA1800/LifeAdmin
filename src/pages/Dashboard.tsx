import {
  ArrowRight,
  Bell,
  CalendarClock,
  Check,
  ChevronRight,
  CreditCard,
  FileText,
  FolderOpen,
  Plus,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Badge, Button, Card, EmptyState, PageHeader, Section, Stat } from "../components/ui";
import { store, useLifeAdmin } from "../lib/store";
import {
  addDays,
  daysUntil,
  effectiveDue,
  humanDate,
  money,
  monthlyEquivalent,
  relativeDay,
  startOfDay,
} from "../lib/format";
import type { Bill, DocumentRecord, Reminder, Subscription, VaultItem, Warranty } from "../lib/types";

type Attention = {
  key: string;
  title: string;
  meta: string;
  date: string;
  kind: "reminder" | "bill";
  id: string;
  actionLabel: string;
  onAction: () => void;
};

interface Payment {
  key: string;
  title: string;
  meta: string;
  amount: number;
  currency: string;
  date: string;
  overdue: boolean;
  path: string;
}

interface Expiring {
  key: string;
  title: string;
  meta: string;
  date: string;
  path: string;
  tone: "warning" | "danger";
}

export function Dashboard() {
  const state = useLifeAdmin();
  const navigate = useNavigate();
  const now = new Date();
  const today = startOfDay(now);

  const derived = useMemo(() => {
    const activeReminders = state.reminders.filter((r) => r.status === "pending");
    const dueToday = activeReminders.filter((r) => startOfDay(effectiveDue(r)).getTime() === today.getTime());
    const overdue = activeReminders
      .filter((r) => effectiveDue(r).getTime() < now.getTime())
      .sort((a, b) => effectiveDue(a).getTime() - effectiveDue(b).getTime());
    const unpaid = state.bills.filter((b) => !b.paid);
    const overdueBills = unpaid.filter((b) => new Date(b.dueDate).getTime() < today.getTime());

    const attention: Attention[] = [
      ...overdue.map((r: Reminder) => ({
        key: `r-${r.id}`,
        title: r.title,
        meta: `${relativeDay(effectiveDue(r).toISOString())} · reminder`,
        date: effectiveDue(r).toISOString(),
        kind: "reminder" as const,
        id: r.id,
        actionLabel: "Complete",
        onAction: () => void store.completeReminder(r.id),
      })),
      ...dueToday.map((r: Reminder) => ({
        key: `r-${r.id}`,
        title: r.title,
        meta: "Due today · reminder",
        date: effectiveDue(r).toISOString(),
        kind: "reminder" as const,
        id: r.id,
        actionLabel: "Complete",
        onAction: () => void store.completeReminder(r.id),
      })),
      ...overdueBills.map((b: Bill) => ({
        key: `b-${b.id}`,
        title: b.title,
        meta: `${b.provider || "Bill"} · ${relativeDay(b.dueDate)}`,
        date: b.dueDate,
        kind: "bill" as const,
        id: b.id,
        actionLabel: "Mark paid",
        onAction: () => void store.markBillPaid(b.id),
      })),
    ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const payments: Payment[] = [
      ...unpaid
        .filter((b) => (daysUntil(b.dueDate) ?? 99) <= 21)
        .map((b: Bill) => ({
          key: `b-${b.id}`,
          title: b.title,
          meta: b.provider || "Bill",
          amount: b.amountCents,
          currency: b.currency,
          date: b.dueDate,
          overdue: new Date(b.dueDate).getTime() < today.getTime(),
          path: "/bills",
        })),
      ...state.subscriptions
        .filter((s: Subscription) => s.status === "active" && (daysUntil(s.nextRenewal) ?? 99) <= 21)
        .map((s: Subscription) => ({
          key: `s-${s.id}`,
          title: s.service,
          meta: "Subscription renewal",
          amount: s.priceCents,
          currency: s.currency,
          date: s.nextRenewal,
          overdue: false,
          path: "/subscriptions",
        })),
    ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const expiring: Expiring[] = [
      ...state.documents
        .filter((d: DocumentRecord) => d.expiresOn && (daysUntil(d.expiresOn) ?? 999) <= 60)
        .map((d: DocumentRecord) => ({
          key: `d-${d.id}`,
          title: d.title,
          meta: "Document",
          date: d.expiresOn as string,
          path: "/documents",
          tone: ((daysUntil(d.expiresOn) ?? 0) < 0 ? "danger" : "warning") as "danger" | "warning",
        })),
      ...state.warranties
        .filter((w: Warranty) => (daysUntil(w.warrantyEnd) ?? 999) <= 60)
        .map((w: Warranty) => ({
          key: `w-${w.id}`,
          title: w.product,
          meta: "Warranty",
          date: w.warrantyEnd,
          path: "/warranties",
          tone: ((daysUntil(w.warrantyEnd) ?? 0) < 0 ? "danger" : "warning") as "danger" | "warning",
        })),
      ...state.vault
        .filter((v: VaultItem) => v.expiresOn && (daysUntil(v.expiresOn) ?? 999) <= 60)
        .map((v: VaultItem) => ({
          key: `v-${v.id}`,
          title: v.title,
          meta: "Personal record",
          date: v.expiresOn as string,
          path: "/vault",
          tone: ((daysUntil(v.expiresOn) ?? 0) < 0 ? "danger" : "warning") as "danger" | "warning",
        })),
    ].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());

    const monthlySubs = state.subscriptions
      .filter((s) => s.status === "active")
      .reduce((sum, s) => sum + monthlyEquivalent(s.priceCents, s.cycle), 0);

    const unpaidTotal = unpaid.reduce((sum, b) => sum + b.amountCents, 0);

    const recent = [...state.documents]
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 4);

    const completedThisWeek = state.reminders.filter(
      (r) => r.completedAt && new Date(r.completedAt).getTime() > addDays(now, -7).getTime(),
    ).length;

    return {
      dueToday,
      overdue,
      overdueBills,
      attention,
      payments,
      expiring,
      monthlySubs,
      unpaidTotal,
      unpaidCount: unpaid.length,
      recent,
      completedThisWeek,
    };
  }, [state, now, today]);

  const dateLabel = now.toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  const firstName = state.settings.displayName.trim().split(/\s+/)[0];
  const greeting =
    now.getHours() < 12 ? "Good morning" : now.getHours() < 18 ? "Good afternoon" : "Good evening";
  const hasAnything =
    state.documents.length +
      state.reminders.length +
      state.bills.length +
      state.subscriptions.length +
      state.warranties.length +
      state.vault.length >
    0;

  return (
    <div>
      <PageHeader
        eyebrow={dateLabel}
        title={`${greeting}${firstName ? `, ${firstName}` : ""}`}
        subtitle="Here is what needs your attention today."
        actions={
          <>
            <Button onClick={() => navigate("/documents?new=1")}>
              <Plus className="size-4" /> Document
            </Button>
            <Button variant="primary" onClick={() => navigate("/reminders?new=1")}>
              <Plus className="size-4" /> Reminder
            </Button>
          </>
        }
      />

      {!hasAnything ? (
        <Card className="overflow-hidden">
          <div className="grid gap-0 md:grid-cols-[1.2fr_1fr]">
            <div className="px-6 py-10 sm:px-8">
              <Badge tone="brand">
                <Sparkles className="size-3" /> Start here
              </Badge>
              <h2 className="mt-4 text-2xl leading-tight">Your life admin, in one quiet place</h2>
              <p className="mt-2 max-w-md text-sm leading-6 text-muted">
                Add a document, note a bill, or set a reminder. Everything stays on this device, works
                offline, and is searchable in plain language.
              </p>
              <div className="mt-6 flex flex-wrap gap-2">
                <Button variant="primary" onClick={() => navigate("/documents?new=1")}>
                  <FolderOpen className="size-4" /> Add a document
                </Button>
                <Button onClick={() => navigate("/reminders?new=1")}>
                  <Bell className="size-4" /> Set a reminder
                </Button>
              </div>
              <button
                onClick={() => void store.loadDemoData()}
                className="mt-4 text-xs text-faint underline decoration-line-strong underline-offset-2 hover:text-ink"
              >
                Or explore with clearly-labelled example data
              </button>
            </div>
            <div className="border-t border-line bg-canvas px-6 py-8 md:border-l md:border-t-0">
              <p className="text-2xs font-semibold uppercase tracking-[0.08em] text-faint">How it works</p>
              <ol className="mt-4 space-y-4">
                {[
                  ["Add", "Drop in a receipt, policy or bill. Text is read on-device."],
                  ["Review", "Check the suggested category, dates and amount before saving."],
                  ["Relax", "Expiry and payment reminders appear before they matter."],
                ].map(([title, text], index) => (
                  <li key={title} className="flex gap-3">
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-2xs font-semibold text-muted">
                      {index + 1}
                    </span>
                    <div>
                      <p className="text-sm font-medium">{title}</p>
                      <p className="mt-0.5 text-xs leading-5 text-muted">{text}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Due today"
              value={String(derived.dueToday.length)}
              hint={derived.dueToday.length ? "Reminders and tasks" : "Nothing due today"}
              icon={<CalendarClock className="size-4" />}
            />
            <Stat
              label="Overdue"
              value={String(derived.overdue.length + derived.overdueBills.length)}
              hint={derived.overdue.length + derived.overdueBills.length ? "Needs a decision" : "All clear"}
              icon={<TriangleAlert className="size-4" />}
              tone={derived.overdue.length + derived.overdueBills.length ? "danger" : "neutral"}
            />
            <Stat
              label="Unpaid bills"
              value={money(derived.unpaidTotal, state.settings.currency)}
              hint={`${derived.unpaidCount} open ${derived.unpaidCount === 1 ? "bill" : "bills"}`}
              icon={<ReceiptText className="size-4" />}
            />
            <Stat
              label="Subscriptions"
              value={`${money(derived.monthlySubs, state.settings.currency)}/mo`}
              hint="Active recurring services"
              icon={<CreditCard className="size-4" />}
            />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-7">
              <Section
                title="Needs attention"
                description="Overdue and due-today items"
                padded={false}
                action={
                  derived.attention.length ? (
                    <Badge tone="danger">{derived.attention.length} open</Badge>
                  ) : (
                    <Badge tone="success">All clear</Badge>
                  )
                }
              >
                {derived.attention.length ? (
                  <ul className="divide-y divide-line">
                    {derived.attention.slice(0, 6).map((item) => (
                      <li key={item.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                        <span
                          className={`flex size-8 shrink-0 items-center justify-center rounded-md ${
                            item.kind === "bill" ? "bg-warning-soft text-warning" : "bg-danger-soft text-danger"
                          }`}
                        >
                          {item.kind === "bill" ? (
                            <ReceiptText className="size-4" />
                          ) : (
                            <Bell className="size-4" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{item.title}</p>
                          <p className="truncate text-xs text-faint">{item.meta}</p>
                        </div>
                        <Button size="sm" variant="secondary" onClick={item.onAction}>
                          <Check className="size-3.5" />
                          <span className="hidden sm:inline">{item.actionLabel}</span>
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="flex items-center gap-3 px-4 py-6 sm:px-5">
                    <span className="flex size-9 items-center justify-center rounded-full bg-success-soft text-success">
                      <Check className="size-4" />
                    </span>
                    <div>
                      <p className="text-sm font-medium">You are up to date</p>
                      <p className="text-xs text-faint">Nothing overdue or due today.</p>
                    </div>
                  </div>
                )}
              </Section>

              <Section
                title="Upcoming payments"
                description="Bills and renewals in the next three weeks"
                padded={false}
                action={
                  <button
                    onClick={() => navigate("/bills")}
                    className="flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                  >
                    All bills <ChevronRight className="size-3.5" />
                  </button>
                }
              >
                {derived.payments.length ? (
                  <ul className="divide-y divide-line">
                    {derived.payments.slice(0, 6).map((payment) => (
                      <li key={payment.key} className="flex items-center gap-3 px-4 py-3 sm:px-5">
                        <button
                          onClick={() => navigate(payment.path)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <p className="truncate text-sm font-medium">{payment.title}</p>
                          <p className="truncate text-xs text-faint">
                            {payment.meta} · {humanDate(payment.date)}
                          </p>
                        </button>
                        <div className="text-right">
                          <p className="text-sm font-medium tabular-nums">
                            {money(payment.amount, payment.currency)}
                          </p>
                          <p className={`text-2xs ${payment.overdue ? "text-danger" : "text-faint"}`}>
                            {payment.overdue ? "Overdue" : relativeDay(payment.date)}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <EmptyState
                    icon={<ReceiptText className="size-5" />}
                    title="No payments coming up"
                    description="Bills and subscription renewals due in the next three weeks will appear here."
                    action={
                      <Button size="sm" onClick={() => navigate("/bills?new=1")}>
                        Add a bill
                      </Button>
                    }
                  />
                )}
              </Section>
            </div>

            <div className="space-y-4 lg:col-span-5">
              <Section
                title="Expiring soon"
                description="Documents, warranties and records"
                padded={false}
              >
                {derived.expiring.length ? (
                  <ul className="divide-y divide-line">
                    {derived.expiring.slice(0, 5).map((item) => (
                      <li key={item.key}>
                        <button
                          onClick={() => navigate(item.path)}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-canvas sm:px-5"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{item.title}</span>
                            <span className="block truncate text-xs text-faint">{item.meta}</span>
                          </span>
                          <Badge tone={item.tone === "danger" ? "danger" : "warning"}>
                            {relativeDay(item.date)}
                          </Badge>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="px-4 py-6 sm:px-5">
                    <p className="text-sm font-medium">Nothing expiring soon</p>
                    <p className="mt-0.5 text-xs text-faint">
                      Expiry dates you add to documents and warranties show up here.
                    </p>
                  </div>
                )}
              </Section>

              <Section
                title="Recently added"
                padded={false}
                action={
                  <button
                    onClick={() => navigate("/documents")}
                    className="flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                  >
                    All documents <ChevronRight className="size-3.5" />
                  </button>
                }
              >
                {derived.recent.length ? (
                  <ul className="divide-y divide-line">
                    {derived.recent.map((doc) => (
                      <li key={doc.id}>
                        <button
                          onClick={() => navigate("/documents")}
                          className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-canvas sm:px-5"
                        >
                          <span className="flex size-8 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-faint">
                            <FileText className="size-4" />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">{doc.title}</span>
                            <span className="block truncate text-xs text-faint">
                              {doc.category} · {humanDate(doc.createdAt)}
                            </span>
                          </span>
                          <ChevronRight className="size-4 text-faint" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <div className="px-4 py-6 sm:px-5">
                    <p className="text-sm font-medium">No documents yet</p>
                    <p className="mt-0.5 text-xs text-faint">Add a receipt or policy to get started.</p>
                  </div>
                )}
              </Section>

              {(state.warranties.length > 0 || state.vault.length > 0) && (
                <Card className="px-4 py-4 sm:px-5">
                  <div className="flex items-center gap-3">
                    <span className="flex size-9 items-center justify-center rounded-md bg-brand-soft text-brand">
                      <ShieldCheck className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">Cover and records</p>
                      <p className="text-xs text-faint">
                        {state.warranties.length} warranties · {state.vault.length} vault{" "}
                        {state.vault.length === 1 ? "record" : "records"}
                      </p>
                    </div>
                    <button
                      onClick={() => navigate("/vault")}
                      className="text-xs font-medium text-brand hover:underline"
                    >
                      Open
                    </button>
                  </div>
                  {derived.completedThisWeek > 0 ? (
                    <p className="mt-3 flex items-center gap-1.5 border-t border-line pt-3 text-xs text-success">
                      <Check className="size-3.5" /> {derived.completedThisWeek} reminder
                      {derived.completedThisWeek === 1 ? "" : "s"} completed this week
                    </p>
                  ) : null}
                </Card>
              )}
            </div>
          </div>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-2 text-xs text-faint">
            <span>
              <ArrowRight className="mr-1 inline size-3.5" />
              Tip: press {navigator.userAgent.includes("Mac") ? "⌘" : "Ctrl"} K to search anything, offline.
            </span>
            <span>Data stays on this device.</span>
          </div>
        </>
      )}
    </div>
  );
}
