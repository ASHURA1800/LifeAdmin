import {
  Check,
  CreditCard,
  History,
  MoreHorizontal,
  Pencil,
  Plus,
  ReceiptText,
  SearchX,
  Trash2,
  Undo2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  Badge,
  Button,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Menu,
  Modal,
  PageHeader,
  Segmented,
  Select,
  Stat,
  Textarea,
} from "../components/ui";
import {
  fromDateInput,
  humanDate,
  isOverdue,
  money,
  parseAmountToCents,
  relativeDay,
  toDateInput,
  uid,
} from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import type { Bill, BillCategory, Recurrence } from "../lib/types";

type Tab = "unpaid" | "paid" | "all";

const CATEGORIES: Array<{ value: BillCategory; label: string }> = [
  { value: "electricity", label: "Electricity" },
  { value: "internet", label: "Internet" },
  { value: "mobile", label: "Mobile" },
  { value: "rent", label: "Rent" },
  { value: "water", label: "Water" },
  { value: "insurance", label: "Insurance" },
  { value: "other", label: "Other" },
];

export function Bills() {
  const state = useLifeAdmin();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("unpaid");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Bill | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);

  useEffect(() => {
    if (params.get("new")) {
      setEditing(null);
      setFormOpen(true);
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  const stats = useMemo(() => {
    const unpaid = state.bills.filter((bill) => !bill.paid);
    const now = new Date();
    const month = now.getMonth();
    const year = now.getFullYear();
    const paidThisMonth = state.bills
      .flatMap((bill) => bill.payments)
      .filter((payment) => {
        const d = new Date(payment.paidAt);
        return d.getMonth() === month && d.getFullYear() === year;
      })
      .reduce((sum, payment) => sum + payment.amountCents, 0);
    return {
      unpaidTotal: unpaid.reduce((sum, bill) => sum + bill.amountCents, 0),
      overdue: unpaid.filter((bill) => isOverdue(bill.dueDate)).length,
      paidThisMonth,
      unpaidCount: unpaid.length,
      paidCount: state.bills.length - unpaid.length,
    };
  }, [state.bills]);

  const filtered = useMemo(() => {
    return [...state.bills]
      .filter((bill) => {
        if (tab === "unpaid") return !bill.paid;
        if (tab === "paid") return bill.paid;
        return true;
      })
      .sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());
  }, [state.bills, tab]);

  const history = state.bills.find((bill) => bill.id === historyId) ?? null;

  return (
    <div>
      <PageHeader
        title="Bills"
        subtitle="Track what is due, record payments and keep a history. LifeAdmin never pays anything for you."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" /> Add bill
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat
          label="Unpaid"
          value={money(stats.unpaidTotal, state.settings.currency)}
          hint={`${stats.unpaidCount} open ${stats.unpaidCount === 1 ? "bill" : "bills"}`}
          icon={<ReceiptText className="size-4" />}
        />
        <Stat
          label="Overdue"
          value={String(stats.overdue)}
          hint={stats.overdue ? "Past the due date" : "Nothing overdue"}
          icon={<CreditCard className="size-4" />}
          tone={stats.overdue ? "danger" : "neutral"}
        />
        <Stat
          label="Paid this month"
          value={money(stats.paidThisMonth, state.settings.currency)}
          hint="From your recorded payments"
          icon={<Check className="size-4" />}
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="Bill filter"
          value={tab}
          onChange={setTab}
          options={[
            { value: "unpaid", label: "Unpaid", count: stats.unpaidCount },
            { value: "paid", label: "Paid", count: stats.paidCount },
            { value: "all", label: "All", count: state.bills.length },
          ]}
        />
        <p className="ml-auto hidden text-2xs text-faint sm:block">
          Recording a payment only updates your records.
        </p>
      </div>

      {state.bills.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<ReceiptText className="size-5" />}
            title="No bills tracked yet"
            description="Add rent, electricity, internet or any recurring payment to see due dates and a payment history in one place."
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="size-4" /> Add your first bill
              </Button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<SearchX className="size-5" />}
            title={tab === "unpaid" ? "No unpaid bills" : "No paid bills yet"}
            description={
              tab === "unpaid"
                ? "Everything is settled. New bills will appear here."
                : "Bills you mark as paid will be listed here."
            }
          />
        </div>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {filtered.map((bill) => {
            const overdue = !bill.paid && isOverdue(bill.dueDate);
            return (
              <li key={bill.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                <span
                  className={`mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md ${
                    bill.paid
                      ? "bg-success-soft text-success"
                      : overdue
                        ? "bg-danger-soft text-danger"
                        : "bg-elevated text-muted"
                  }`}
                >
                  {bill.paid ? <Check className="size-4" /> : <ReceiptText className="size-4" />}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{bill.title}</p>
                    <Badge tone="neutral">{bill.category}</Badge>
                    {bill.recurrence !== "none" || bill.intervalDays ? (
                      <Badge tone="neutral">Recurring</Badge>
                    ) : null}
                    {bill.paid ? <Badge tone="success">Paid</Badge> : null}
                    {overdue ? <Badge tone="danger">Overdue</Badge> : null}
                  </div>
                  <p className="mt-0.5 truncate text-xs text-faint">
                    {bill.provider || "No provider"} ·{" "}
                    {bill.paid
                      ? `paid ${humanDate(bill.paidAt)}`
                      : `due ${relativeDay(bill.dueDate)}`}
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-sm font-medium tabular-nums">
                      {money(bill.amountCents, bill.currency)}
                    </span>
                    {bill.payments.length ? (
                      <button
                        onClick={() => setHistoryId(bill.id)}
                        className="flex items-center gap-1 text-2xs text-brand hover:underline"
                      >
                        <History className="size-3" /> {bill.payments.length} payment
                        {bill.payments.length === 1 ? "" : "s"}
                      </button>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  {!bill.paid ? (
                    <Button size="sm" variant="secondary" onClick={() => void store.markBillPaid(bill.id)}>
                      <Check className="size-3.5" /> <span className="hidden sm:inline">Mark paid</span>
                    </Button>
                  ) : (
                    <Button size="sm" variant="ghost" onClick={() => void store.markBillUnpaid(bill.id)}>
                      <Undo2 className="size-3.5" /> <span className="hidden sm:inline">Undo</span>
                    </Button>
                  )}
                  <Menu
                    trigger={(props) => (
                      <button
                        {...props}
                        aria-label={`Actions for ${bill.title}`}
                        className="rounded-md p-1.5 text-faint hover:bg-elevated hover:text-ink"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    )}
                    items={[
                      {
                        label: "Payment history",
                        icon: <History className="size-4" />,
                        onSelect: () => setHistoryId(bill.id),
                      },
                      {
                        label: "Edit",
                        icon: <Pencil className="size-4" />,
                        onSelect: () => {
                          setEditing(bill);
                          setFormOpen(true);
                        },
                      },
                      {
                        label: "Delete",
                        icon: <Trash2 className="size-4" />,
                        destructive: true,
                        onSelect: () => setDeleteId(bill.id),
                      },
                    ]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <BillForm
        open={formOpen}
        editing={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
      />

      <Modal
        open={Boolean(history)}
        onClose={() => setHistoryId(null)}
        title={history ? `Payment history — ${history.title}` : "Payment history"}
        size="sm"
      >
        {history?.payments.length ? (
          <ul className="divide-y divide-line">
            {[...history.payments].reverse().map((payment) => (
              <li key={payment.id} className="flex items-center justify-between gap-3 py-2.5">
                <div>
                  <p className="text-sm">{humanDate(payment.paidAt)}</p>
                  {payment.note ? <p className="text-xs text-faint">{payment.note}</p> : null}
                </div>
                <span className="text-sm font-medium tabular-nums">
                  {money(payment.amountCents, history.currency)}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="py-4 text-sm text-muted">No payments recorded for this bill yet.</p>
        )}
        {history ? (
          <p className="mt-3 border-t border-line pt-3 text-2xs text-faint">
            Total recorded: {money(
              history.payments.reduce((sum, payment) => sum + payment.amountCents, 0),
              history.currency,
            )}
          </p>
        ) : null}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete this bill?"
        message="The bill and its recorded payment history will be removed from this device."
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void store.deleteBill(deleteId);
          setDeleteId(null);
        }}
      />
    </div>
  );
}

function BillForm({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: Bill | null;
  onClose: () => void;
}) {
  const { settings } = useLifeAdmin();
  const [title, setTitle] = useState("");
  const [provider, setProvider] = useState("");
  const [category, setCategory] = useState<BillCategory>("electricity");
  const [amount, setAmount] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence>("monthly");
  const [intervalDays, setIntervalDays] = useState("");
  const [notes, setNotes] = useState("");
  const [alreadyPaid, setAlreadyPaid] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setTitle(editing.title);
      setProvider(editing.provider);
      setCategory(editing.category);
      setAmount((editing.amountCents / 100).toFixed(2));
      setDueDate(toDateInput(editing.dueDate));
      setRecurrence(editing.recurrence);
      setIntervalDays(editing.intervalDays ? String(editing.intervalDays) : "");
      setNotes(editing.notes);
      setAlreadyPaid(editing.paid);
    } else {
      const next = new Date();
      next.setDate(next.getDate() + 7);
      setTitle("");
      setProvider("");
      setCategory("electricity");
      setAmount("");
      setDueDate(toDateInput(next.toISOString()));
      setRecurrence("monthly");
      setIntervalDays("");
      setNotes("");
      setAlreadyPaid(false);
    }
  }, [open, editing]);

  const save = async () => {
    const cents = parseAmountToCents(amount);
    if (!title.trim()) {
      setError("Give the bill a name.");
      return;
    }
    if (cents === null) {
      setError("Enter a valid amount.");
      return;
    }
    if (!dueDate) {
      setError("Choose a due date.");
      return;
    }
    const custom = intervalDays ? Number(intervalDays) : null;
    const now = new Date().toISOString();
    const wasPaid = editing?.paid ?? false;
    const bill: Bill = {
      id: editing?.id ?? uid(),
      title: title.trim(),
      provider: provider.trim(),
      category,
      amountCents: cents,
      currency: editing?.currency ?? settings.currency,
      dueDate: fromDateInput(dueDate) || new Date().toISOString(),
      paid: alreadyPaid,
      paidAt: alreadyPaid ? editing?.paidAt ?? now : null,
      recurrence,
      intervalDays: custom,
      notes: notes.trim(),
      payments:
        !wasPaid && alreadyPaid
          ? [...(editing?.payments ?? []), { id: uid(), paidAt: now, amountCents: cents, note: "Marked paid when added" }]
          : editing?.payments ?? [],
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveBill(bill);
    store.toast(editing ? "Bill updated." : "Bill added.");
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit bill" : "Add a bill"}
      description="Only your own record keeping — no payment is ever made from LifeAdmin."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            <Check className="size-4" /> {editing ? "Save changes" : "Add bill"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Bill name" htmlFor="bill-title" required className="sm:col-span-2">
          <Input
            id="bill-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Electricity bill"
          />
        </Field>
        <Field label="Provider" htmlFor="bill-provider">
          <Input
            id="bill-provider"
            value={provider}
            onChange={(event) => setProvider(event.target.value)}
            placeholder="e.g. Northwind Power"
          />
        </Field>
        <Field label="Category" htmlFor="bill-category">
          <Select
            id="bill-category"
            value={category}
            onChange={(event) => setCategory(event.target.value as BillCategory)}
          >
            {CATEGORIES.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount" htmlFor="bill-amount" required hint={settings.currency}>
          <Input
            id="bill-amount"
            inputMode="decimal"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            placeholder="0.00"
          />
        </Field>
        <Field label="Due date" htmlFor="bill-due" required>
          <Input
            id="bill-due"
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </Field>
        <Field label="Repeat" htmlFor="bill-repeat">
          <Select
            id="bill-repeat"
            value={recurrence}
            onChange={(event) => setRecurrence(event.target.value as Recurrence)}
          >
            <option value="none">One-time</option>
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="yearly">Yearly</option>
          </Select>
        </Field>
        <Field
          label="Custom interval (days)"
          htmlFor="bill-interval"
          hint="Optional: overrides the repeat option"
        >
          <Input
            id="bill-interval"
            type="number"
            min={1}
            max={3650}
            value={intervalDays}
            onChange={(event) => setIntervalDays(event.target.value)}
            placeholder="e.g. 45"
          />
        </Field>
        <Field label="Notes" htmlFor="bill-notes" className="sm:col-span-2">
          <Textarea
            id="bill-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Account number, payment reference, etc."
          />
        </Field>
      </div>

      {!editing ? (
        <label className="mt-4 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={alreadyPaid}
            onChange={(event) => setAlreadyPaid(event.target.checked)}
            className="size-4 rounded border-line-strong accent-[rgb(var(--brand))]"
          />
          This bill is already paid
        </label>
      ) : null}

      {error ? (
        <p className="mt-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
