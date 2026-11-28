import {
  BellPlus,
  CalendarClock,
  CreditCard,
  MoreHorizontal,
  Pencil,
  Plus,
  Repeat,
  SearchX,
  Trash2,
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
  cycleLabel,
  daysUntil,
  fromDateInput,
  humanDate,
  money,
  monthlyEquivalent,
  parseAmountToCents,
  toDateInput,
  uid,
  yearlyEquivalent,
} from "../lib/format";
import { store, useLifeAdmin } from "../lib/store";
import type { BillingCycle, Subscription } from "../lib/types";

type Filter = "active" | "all" | "cancelled";

export function Subscriptions() {
  const state = useLifeAdmin();
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState<Filter>("active");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Subscription | null>(null);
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

  const stats = useMemo(() => {
    const active = state.subscriptions.filter((s) => s.status === "active");
    return {
      monthly: active.reduce((sum, s) => sum + monthlyEquivalent(s.priceCents, s.cycle), 0),
      yearly: active.reduce((sum, s) => sum + yearlyEquivalent(s.priceCents, s.cycle), 0),
      active: active.length,
      cancelled: state.subscriptions.filter((s) => s.status === "cancelled").length,
      upcoming: active.filter((s) => (daysUntil(s.nextRenewal) ?? 999) <= 7).length,
    };
  }, [state.subscriptions]);

  const filtered = useMemo(() => {
    return [...state.subscriptions]
      .filter((s) => {
        if (filter === "active") return s.status === "active";
        if (filter === "cancelled") return s.status === "cancelled";
        return true;
      })
      .sort((a, b) => new Date(a.nextRenewal).getTime() - new Date(b.nextRenewal).getTime());
  }, [state.subscriptions, filter]);

  return (
    <div>
      <PageHeader
        title="Subscriptions"
        subtitle="See what you actually spend and when it renews. Nothing is cancelled or charged automatically."
        actions={
          <Button
            variant="primary"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="size-4" /> Add subscription
          </Button>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Stat
          label="Monthly cost"
          value={`${money(stats.monthly, state.settings.currency)}`}
          hint={`${stats.active} active ${stats.active === 1 ? "service" : "services"}`}
          icon={<CreditCard className="size-4" />}
        />
        <Stat
          label="Yearly cost"
          value={money(stats.yearly, state.settings.currency)}
          hint="Active subscriptions only"
          icon={<Repeat className="size-4" />}
        />
        <Stat
          label="Renewing this week"
          value={String(stats.upcoming)}
          hint={stats.upcoming ? "Check before they renew" : "Nothing due this week"}
          icon={<CalendarClock className="size-4" />}
          tone={stats.upcoming ? "warning" : "neutral"}
        />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented
          label="Subscription filter"
          value={filter}
          onChange={setFilter}
          options={[
            { value: "active", label: "Active", count: stats.active },
            { value: "cancelled", label: "Cancelled", count: stats.cancelled },
            { value: "all", label: "All", count: state.subscriptions.length },
          ]}
        />
      </div>

      {state.subscriptions.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<CreditCard className="size-5" />}
            title="No subscriptions listed"
            description="Add streaming, software, memberships or any recurring service to understand your monthly commitments."
            action={
              <Button
                variant="primary"
                onClick={() => {
                  setEditing(null);
                  setFormOpen(true);
                }}
              >
                <Plus className="size-4" /> Add your first subscription
              </Button>
            }
          />
        </div>
      ) : filtered.length === 0 ? (
        <div className="card">
          <EmptyState
            icon={<SearchX className="size-5" />}
            title={filter === "cancelled" ? "No cancelled subscriptions" : "No subscriptions in this view"}
            description="Switch the filter to see everything you have listed."
          />
        </div>
      ) : (
        <ul className="card divide-y divide-line overflow-hidden">
          {filtered.map((sub) => {
            const renewalDays = daysUntil(sub.nextRenewal) ?? 999;
            return (
              <li key={sub.id} className="flex items-start gap-3 px-4 py-3.5 sm:px-5">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-md border border-line bg-canvas text-muted">
                  <CreditCard className="size-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">{sub.service}</p>
                    {sub.status === "active" ? (
                      <Badge tone="success">Active</Badge>
                    ) : sub.status === "cancelled" ? (
                      <Badge tone="neutral">Cancelled</Badge>
                    ) : (
                      <Badge tone="warning">Paused</Badge>
                    )}
                    {sub.status === "active" && renewalDays <= 7 ? (
                      <Badge tone="warning">
                        {renewalDays <= 0 ? "Renews today" : `Renews in ${renewalDays} ${renewalDays === 1 ? "day" : "days"}`}
                      </Badge>
                    ) : null}
                  </div>
                  <p className="mt-0.5 text-xs text-faint">
                    {money(sub.priceCents, sub.currency)} {cycleLabel(sub.cycle).toLowerCase()} ·{" "}
                    {money(monthlyEquivalent(sub.priceCents, sub.cycle), sub.currency)}/mo
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {sub.status === "cancelled" ? "Cancelled" : "Next renewal"}: {humanDate(sub.nextRenewal)}
                  </p>
                  {sub.notes ? <p className="mt-1 line-clamp-2 text-xs text-faint">{sub.notes}</p> : null}
                </div>
                <div className="flex items-center gap-1">
                  <span className="hidden text-sm font-medium tabular-nums sm:block">
                    {money(sub.priceCents, sub.currency)}
                  </span>
                  <Menu
                    trigger={(props) => (
                      <button
                        {...props}
                        aria-label={`Actions for ${sub.service}`}
                        className="rounded-md p-1.5 text-faint hover:bg-elevated hover:text-ink"
                      >
                        <MoreHorizontal className="size-4" />
                      </button>
                    )}
                    items={[
                      {
                        label: "Add renewal reminder",
                        icon: <BellPlus className="size-4" />,
                        onSelect: () => {
                          const due = new Date(sub.nextRenewal);
                          due.setHours(9, 0, 0, 0);
                          const now = new Date().toISOString();
                          void store.saveReminder({
                            id: uid(),
                            title: `${sub.service} renews`,
                            notes: "Review this subscription before it renews. Nothing is charged by LifeAdmin.",
                            dueAt: due.toISOString(),
                            recurrence: sub.status === "active" ? "yearly" : "none",
                            intervalDays: null,
                            status: "pending",
                            priority: "normal",
                            leadDays: 7,
                            linkType: "subscription",
                            linkId: sub.id,
                            snoozedUntil: null,
                            completedAt: null,
                            createdAt: now,
                            updatedAt: now,
                          });
                          store.toast("Renewal reminder added.");
                        },
                      },
                      {
                        label: "Edit",
                        icon: <Pencil className="size-4" />,
                        onSelect: () => {
                          setEditing(sub);
                          setFormOpen(true);
                        },
                      },
                      {
                        label: sub.status === "cancelled" ? "Mark active" : "Mark cancelled",
                        icon: <Repeat className="size-4" />,
                        onSelect: () =>
                          void store.saveSubscription({
                            ...sub,
                            status: sub.status === "cancelled" ? "active" : "cancelled",
                          }),
                      },
                      {
                        label: "Delete",
                        icon: <Trash2 className="size-4" />,
                        destructive: true,
                        onSelect: () => setDeleteId(sub.id),
                      },
                    ]}
                  />
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <p className="mt-4 text-2xs text-faint">
        LifeAdmin never contacts a provider, cancels a plan or charges a card. Use the figures and renewal
        dates to act yourself.
      </p>

      <SubscriptionForm
        open={formOpen}
        editing={editing}
        onClose={() => {
          setFormOpen(false);
          setEditing(null);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteId)}
        title="Delete this subscription?"
        message="The subscription record will be removed from this device."
        onCancel={() => setDeleteId(null)}
        onConfirm={() => {
          if (deleteId) void store.deleteSubscription(deleteId);
          setDeleteId(null);
        }}
      />
    </div>
  );
}

function SubscriptionForm({
  open,
  editing,
  onClose,
}: {
  open: boolean;
  editing: Subscription | null;
  onClose: () => void;
}) {
  const { settings } = useLifeAdmin();
  const [service, setService] = useState("");
  const [price, setPrice] = useState("");
  const [cycle, setCycle] = useState<BillingCycle>("monthly");
  const [nextRenewal, setNextRenewal] = useState("");
  const [status, setStatus] = useState<Subscription["status"]>("active");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    if (editing) {
      setService(editing.service);
      setPrice((editing.priceCents / 100).toFixed(2));
      setCycle(editing.cycle);
      setNextRenewal(toDateInput(editing.nextRenewal));
      setStatus(editing.status);
      setNotes(editing.notes);
    } else {
      const next = new Date();
      next.setMonth(next.getMonth() + 1);
      setService("");
      setPrice("");
      setCycle("monthly");
      setNextRenewal(toDateInput(next.toISOString()));
      setStatus("active");
      setNotes("");
    }
  }, [open, editing]);

  const save = async () => {
    const cents = parseAmountToCents(price);
    if (!service.trim()) {
      setError("Give the subscription a name.");
      return;
    }
    if (cents === null) {
      setError("Enter a valid price.");
      return;
    }
    if (!nextRenewal) {
      setError("Choose the next renewal date.");
      return;
    }
    const now = new Date().toISOString();
    const record: Subscription = {
      id: editing?.id ?? uid(),
      service: service.trim(),
      priceCents: cents,
      currency: editing?.currency ?? settings.currency,
      cycle,
      nextRenewal: fromDateInput(nextRenewal) || new Date().toISOString(),
      status,
      notes: notes.trim(),
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    };
    await store.saveSubscription(record);
    store.toast(editing ? "Subscription updated." : "Subscription added.");
    onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? "Edit subscription" : "Add a subscription"}
      description="Record the price yourself — LifeAdmin does not connect to any account."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={save}>
            {editing ? "Save changes" : "Add subscription"}
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Service" htmlFor="sub-service" required className="sm:col-span-2">
          <Input
            id="sub-service"
            value={service}
            onChange={(event) => setService(event.target.value)}
            placeholder="e.g. Music streaming"
          />
        </Field>
        <Field label="Price" htmlFor="sub-price" required hint={settings.currency}>
          <Input
            id="sub-price"
            inputMode="decimal"
            value={price}
            onChange={(event) => setPrice(event.target.value)}
            placeholder="0.00"
          />
        </Field>
        <Field label="Billing cycle" htmlFor="sub-cycle">
          <Select
            id="sub-cycle"
            value={cycle}
            onChange={(event) => setCycle(event.target.value as BillingCycle)}
          >
            <option value="weekly">Weekly</option>
            <option value="monthly">Monthly</option>
            <option value="quarterly">Quarterly</option>
            <option value="yearly">Yearly</option>
          </Select>
        </Field>
        <Field label="Next renewal" htmlFor="sub-renewal" required>
          <Input
            id="sub-renewal"
            type="date"
            value={nextRenewal}
            onChange={(event) => setNextRenewal(event.target.value)}
          />
        </Field>
        <Field label="Status" htmlFor="sub-status">
          <Select
            id="sub-status"
            value={status}
            onChange={(event) => setStatus(event.target.value as Subscription["status"])}
          >
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="cancelled">Cancelled</option>
          </Select>
        </Field>
        <Field label="Notes" htmlFor="sub-notes" className="sm:col-span-2">
          <Textarea
            id="sub-notes"
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="Plan name, account email reference, cancellation steps…"
          />
        </Field>
      </div>
      {error ? (
        <p className="mt-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          {error}
        </p>
      ) : null}
    </Modal>
  );
}
