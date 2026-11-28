import {
  AlarmClock,
  Bell,
  BellOff,
  Check,
  Clock,
  MoreHorizontal,
  Pencil,
  Plus,
  Repeat,
  SearchX,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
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
  Textarea,
} from "../components/ui";
import {
  addDays,
  effectiveDue,
  fromDateTimeInput,
  nextOccurrenceAfter,
  relativeDay,
  toDateTimeInput,
  uid,
} from "../lib/format";
import { notificationPermission } from "../lib/notify";
import { store, useLifeAdmin } from "../lib/store";
import type { Priority, Recurrence, Reminder } from "../lib/types";

type Tab = "upcoming" | "overdue" | "done" | "all";

const RECURRENCE_LABEL: Record<Recurrence, string> = {
  none: "One-time",
  daily: "Repeats daily",
  weekly: "Repeats weekly",
  monthly: "Repeats monthly",
  yearly: "Repeats yearly",
};

export function Reminders() {
  const state = useLifeAdmin();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<Tab>("upcoming");
  const [query, setQuery] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Reminder | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);

  useEffect(() => {
    if (params.get("new")) {
      setEditing(null);
      setFormOpen(true);
      const next = new URLSearchParams(params);
      next.delete("new");
      setParams(next, { replace: true });
    }
  }, [params, setParams]);

  const counts = useMemo(() => {
    const pending = state.reminders.filter((r) => r.status === "pending");
    return {
      upcoming: pending.filter((r) => effectiveDue(r).getTime() >= Date.now()).length,
      overdue: pending.filter((r) => effectiveDue(r).getTime() < Date.now()).length,
      done: state.reminders.filter((r) => r.status === "done").length,
      all: state.reminders.length,
    };
  }, [state.reminders]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return state.reminders
      .filter((reminder) => {
        const due = effectiveDue(reminder);
        if (tab === "upcoming" && (reminder.status !== "pending" || due.getTime() < Date.now())) return false;
        if (tab === "overdue" && (reminder.status !== "pending" || due.getTime() >= Date.now())) return false;
        if (tab === "done" && reminder.status !== "done") return false;
        if (!q) return true;
        return (
          reminder.title.toLowerCase().includes(q) ||
          reminder.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (tab === "done") {
          return new Date(b.completedAt ?? b.dueAt).getTime() - new Date(a.completedAt ?? a.dueAt).getTime();
        }
        return effectiveDue(a).getTime() - effectiveDue(b).getTime();
      });
  }, [state.reminders, tab, query]);

  const permission = notificationPermission();

  return (
    <div>
      <PageHeader
        title="Reminders"
        subtitle="One-time tasks and repeating obligations, with a nudge before they are due."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" /> New reminder
          </Button>
        }
      />

      {permission !== "granted" && state.reminders.length > 0 ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-surface px-4 py-2.5">
          <p className="flex items-center gap-2 text-xs text-muted">
            <BellOff className="size-4 text-warning" />
            System notifications are {permission === "denied" ? "blocked" : "not enabled"}. Reminders still
            appear in the app.
          </p>
          <Button size="sm" variant="secondary" onClick={() => navigate("/settings")}>
            Enable notifications
          </Button>
        </div>
      ) : null}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="Reminder filter"
          value={tab}
          onChange={setTab}
          options={[
            { value: "upcoming", label: "Upcoming", count: counts.upcoming },
            { value: "overdue", label: "Overdue", count: counts.overdue },
            { value: "done", label: "Completed", count: counts.done },
            { value: "all", label: "All", count: counts.all },
          ]}
        />
        <div className="relative ml-auto min-w-[200px] flex-1 sm:max-w-xs">
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search reminders"
            aria-label="Search reminders"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card">
          {state.reminders.length === 0 ? (
            <EmptyState
              icon={<AlarmClock className="size-5" />}
              title="No reminders yet"
              description="Set a reminder for a renewal, an appointment or a small task. Recurring reminders can repeat weekly or monthly."
              action={
                <Button
                  variant="primary"
                  onClick={() => {
                    setEditing(null);
                    setFormOpen(true);
                  }}
                >
                  <Plus className="size-4" /> Create a reminder
                </Button>
              }
            />
          ) : (
            <EmptyState
              icon={<SearchX className="size-5" />}
              title={query ? "No matching reminders" : "Nothing here"}
              description={
                query
                  ? "Try another word, or switch tabs."
                  : tab === "overdue"
                    ? "No overdue reminders. Nicely done."
                    : tab === "done"
                      ? "Completed reminders will collect here."
                      : "There is nothing waiting in this view."
              }
              action={query ? <Button onClick={() => setQuery("")}>Clear search</Button> : undefined}
            />
          )}
        </div>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {filtered.map((reminder) => {
            const due = effectiveDue(reminder);
            const overdue = reminder.status === "pending" && due.getTime() < Date.now();
            const next = reminder.recurrence !== "none" || reminder.intervalDays
              ? nextOccurrenceAfter(reminder)
              : null;
            return (
              <li key={reminder.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                <button
                  onClick={() => void store.completeReminder(reminder.id)}
                  aria-label={reminder.status === "done" ? `Reopen ${reminder.title}` : `Complete ${reminder.title}`}
                  className={`mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    reminder.status === "done"
                      ? "border-success bg-success text-white"
                      : "border-line-strong bg-surface hover:border-brand hover:text-brand"
                  }`}
                >
                  {reminder.status === "done" ? <Check className="size-3" strokeWidth={3} /> : null}
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <p
                      className={`text-sm font-medium ${
                        reminder.status === "done" ? "text-faint line-through" : "text-ink"
                      }`}
                    >
                      {reminder.title}
                    </p>
                    {reminder.priority === "high" ? <Badge tone="danger">High</Badge> : null}
                    {reminder.status === "done" ? <Badge tone="success">Done</Badge> : null}
                    {overdue ? <Badge tone="danger">Overdue</Badge> : null}
                  </div>
                  {reminder.notes ? (
                    <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted">{reminder.notes}</p>
                  ) : null}
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-faint">
                    <span className={`flex items-center gap-1 ${overdue ? "text-danger" : ""}`}>
                      <Clock className="size-3" />
                      {relativeDay(due.toISOString())}
                      {due.getHours() || due.getMinutes()
                        ? ` · ${due.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })}`
                        : ""}
                    </span>
                    <span className="flex items-center gap-1">
                      <Repeat className="size-3" />
                      {reminder.intervalDays
                        ? `Every ${reminder.intervalDays} days`
                        : RECURRENCE_LABEL[reminder.recurrence]}
                    </span>
                    {reminder.snoozedUntil ? <Badge tone="info">Snoozed</Badge> : null}
                    {next && reminder.status === "pending" ? (
                      <span className="hidden sm:inline">
                        next {next.toLocaleDateString(undefined, { day: "numeric", month: "short" })}
                      </span>
                    ) : null}
                  </div>
                </div>
                <Menu
                  trigger={(props) => (
                    <button
                      {...props}
                      aria-label={`Actions for ${reminder.title}`}
                      className="rounded-md p-1.5 text-faint hover:bg-elevated hover:text-ink"
                    >
                      <MoreHorizontal className="size-4" />
                    </button>
                  )}
                  items={[
                    {
                      label: "Snooze 1 hour",
                      icon: <Clock className="size-4" />,
                      onSelect: () => void store.snoozeReminder(reminder.id, new Date(Date.now() + 3_600_000)),
                    },
                    {
                      label: "Snooze until tomorrow",
                      icon: <Clock className="size-4" />,
                      onSelect: () => {
                        const tomorrow = addDays(new Date(), 1);
                        tomorrow.setHours(9, 0, 0, 0);
                        void store.snoozeReminder(reminder.id, tomorrow);
                      },
                    },
                    {
                      label: "Snooze one week",
                      icon: <Clock className="size-4" />,
                      onSelect: () => {
                        const week = addDays(new Date(), 7);
                        week.setHours(9, 0, 0, 0);
                        void store.snoozeReminder(reminder.id, week);
                      },
                    },
                    {
                      label: "Edit",
                      icon: <Pencil className="size-4" />,
                      onSelect: () => {
                        setEditing(reminder);
                        setFormOpen(true);
                      },
                    },
                    {
                      label: "Delete",
                      icon: <Trash2 className="size-4" />,
                      destructive: true,
                      onSelect: () => setDeleteId(reminder.id),
                    },
                  ]}
                />
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-4 flex items-center gap-1.5 text-2xs text-faint">
        <Bell className="size-3" /> Notifications are sent by this device. LifeAdmin never sends anything to
        a server.
      </p>

      <ReminderForm
        open={formOpen}
        editing={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete this reminder?"
        message="The reminder will be removed from this device."
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void store.deleteReminder(deleteId);
          setDeleteId(null);
        }}
      />
    </div>
  );
}

function ReminderForm({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: Reminder | null;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [notes, setNotes] = useState("");
  const [dueAt, setDueAt] = useState("");
  const [recurrence, setRecurrence] = useState<Recurrence | "custom">("none");
  const [intervalDays, setIntervalDays] = useState("14");
  const [priority, setPriority] = useState<Priority>("normal");
  const [leadDays, setLeadDays] = useState("7");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setTitle(editing.title);
      setNotes(editing.notes);
      setDueAt(toDateTimeInput(editing.dueAt));
      setRecurrence(editing.intervalDays ? "custom" : editing.recurrence);
      setIntervalDays(String(editing.intervalDays ?? 14));
      setPriority(editing.priority);
      setLeadDays(String(editing.leadDays));
    } else {
      const tomorrow = new Date();
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9, 0, 0, 0);
      setTitle("");
      setNotes("");
      setDueAt(toDateTimeInput(tomorrow.toISOString()));
      setRecurrence("none");
      setIntervalDays("14");
      setPriority("normal");
      setLeadDays("7");
    }
  }, [open, editing]);

  const save = async () => {
    if (!title.trim()) {
      setError("Give the reminder a title.");
      return;
    }
    if (!dueAt) {
      setError("Choose a due date.");
      return;
    }
    const custom = recurrence === "custom" ? Number(intervalDays) : null;
    if (recurrence === "custom" && (!custom || custom < 1 || custom > 3650)) {
      setError("Enter a repeat interval between 1 and 3650 days.");
      return;
    }
    const now = new Date().toISOString();
    const record: Reminder = {
      id: editing?.id ?? uid(),
      title: title.trim(),
      notes: notes.trim(),
      dueAt: fromDateTimeInput(dueAt),
      recurrence: recurrence === "custom" ? "none" : recurrence,
      intervalDays: custom,
      status: editing?.status ?? "pending",
      priority,
      leadDays: Math.max(0, Math.min(90, Number(leadDays) || 0)),
      linkType: editing?.linkType ?? null,
      linkId: editing?.linkId ?? null,
      snoozedUntil: editing?.snoozedUntil ?? null,
      completedAt: editing?.completedAt ?? null,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveReminder(record);
    store.toast(editing ? "Reminder updated." : "Reminder created.");
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit reminder" : "New reminder"}
      description="Times use this device’s clock and time zone."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            <Check className="size-4" /> {editing ? "Save changes" : "Create reminder"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Title" htmlFor="rem-title" required className="sm:col-span-2">
          <Input
            id="rem-title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder="e.g. Renew home insurance"
          />
        </Field>
        <Field label="Due" htmlFor="rem-due" required className="sm:col-span-2">
          <Input
            id="rem-due"
            type="datetime-local"
            value={dueAt}
            onChange={(event) => setDueAt(event.target.value)}
          />
        </Field>
        <Field label="Repeat" htmlFor="rem-repeat">
          <Select
            id="rem-repeat"
            value={recurrence}
            onChange={(event) => setRecurrence(event.target.value as Recurrence | "custom")}
          >
            <option value="none">One-time</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
            <option value="monthly">Every month</option>
            <option value="yearly">Every year</option>
            <option value="custom">Every N days…</option>
          </Select>
        </Field>
        {recurrence === "custom" ? (
          <Field label="Repeat every (days)" htmlFor="rem-interval">
            <Input
              id="rem-interval"
              type="number"
              min={1}
              max={3650}
              value={intervalDays}
              onChange={(event) => setIntervalDays(event.target.value)}
            />
          </Field>
        ) : (
          <Field label="Remind me early (days)" htmlFor="rem-lead" hint="For upcoming items">
            <Input
              id="rem-lead"
              type="number"
              min={0}
              max={90}
              value={leadDays}
              onChange={(event) => setLeadDays(event.target.value)}
            />
          </Field>
        )}
        <Field label="Priority" htmlFor="rem-priority">
          <Select
            id="rem-priority"
            value={priority}
            onChange={(event) => setPriority(event.target.value as Priority)}
          >
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </Select>
        </Field>
        <Field label="Notes" htmlFor="rem-notes" className="sm:col-span-2">
          <Textarea
            id="rem-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Optional context, reference numbers or links"
          />
        </Field>
      </div>
      {recurrence === "monthly" ? (
        <p className="mt-3 text-2xs text-faint">
          Monthly reminders use the same day each month; month-end dates are clamped (31 Jan becomes 28 Feb).
          Completed recurring reminders move to their next occurrence.
        </p>
      ) : null}
      {error ? (
        <p className="mt-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
