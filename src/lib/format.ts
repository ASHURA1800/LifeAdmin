import type { BillingCycle, Recurrence, Reminder } from "./types";

export const CURRENCY_SYMBOLS: Record<string, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  INR: "₹",
  AUD: "A$",
  CAD: "C$",
  JPY: "¥",
  SGD: "S$",
  AED: "AED ",
};

export const CURRENCIES = ["USD", "EUR", "GBP", "INR", "AUD", "CAD", "JPY", "SGD", "AED"];

export function money(cents: number, currency = "USD"): string {
  const symbol = CURRENCY_SYMBOLS[currency] ?? "";
  const amount = (cents / 100).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${symbol}${amount}`;
}

export function parseAmountToCents(input: string): number | null {
  const cleaned = input.replace(/[^0-9.,-]/g, "");
  if (!cleaned) return null;
  // A trailing separator with 1-2 digits is the decimal point; any earlier one groups thousands.
  const decimal = cleaned.match(/^(.*)[.,](\d{1,2})$/);
  const normalized = decimal
    ? `${decimal[1].replace(/[.,]/g, "")}.${decimal[2]}`
    : cleaned.replace(/[.,]/g, "");
  const value = Number.parseFloat(normalized);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

export function monthlyEquivalent(cents: number, cycle: BillingCycle): number {
  switch (cycle) {
    case "weekly":
      return Math.round((cents * 52) / 12);
    case "monthly":
      return cents;
    case "quarterly":
      return Math.round(cents / 3);
    case "yearly":
      return Math.round(cents / 12);
  }
}

export function yearlyEquivalent(cents: number, cycle: BillingCycle): number {
  switch (cycle) {
    case "weekly":
      return cents * 52;
    case "monthly":
      return cents * 12;
    case "quarterly":
      return cents * 4;
    case "yearly":
      return cents;
  }
}

export function cycleLabel(cycle: BillingCycle): string {
  return { weekly: "Weekly", monthly: "Monthly", quarterly: "Quarterly", yearly: "Yearly" }[cycle];
}

/** Add a recurrence step, clamping month-end (31 Jan -> 28 Feb). */
export function stepDate(date: Date, recurrence: Recurrence): Date {
  const d = new Date(date);
  if (recurrence === "none") return d;
  if (recurrence === "daily" || recurrence === "weekly") {
    d.setDate(d.getDate() + (recurrence === "daily" ? 1 : 7));
    return d;
  }
  if (recurrence === "monthly") return addMonthsClamped(d, 1);
  if (recurrence === "yearly") return addMonthsClamped(d, 12);
  return d;
}

/** Custom "every N days" schedules take precedence over the standard recurrence. */
export function stepReminderDate(date: Date, reminder: Reminder): Date {
  const interval = reminder.intervalDays;
  if (interval && interval > 0) {
    const d = new Date(date);
    d.setDate(d.getDate() + interval);
    return d;
  }
  return stepDate(date, reminder.recurrence);
}

function addMonthsClamped(date: Date, months: number): Date {
  const d = new Date(date);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const lastDay = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, lastDay));
  return d;
}

export function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function endOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(23, 59, 59, 999);
  return x;
}

export function addDays(d: Date, days: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + days);
  return x;
}

export function addMonths(d: Date, months: number): Date {
  return addMonthsClamped(d, months);
}

export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86_400_000);
}

export function daysUntil(iso: string | null | undefined, from = new Date()): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return daysBetween(from, d);
}

export function effectiveDue(reminder: Reminder): Date {
  return new Date(reminder.snoozedUntil ?? reminder.dueAt);
}

export function isOverdue(iso: string | null | undefined): boolean {
  if (!iso) return false;
  return new Date(iso).getTime() < Date.now();
}

export function humanDate(iso: string | null | undefined, withTime = false): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const opts: Intl.DateTimeFormatOptions = withTime
    ? { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }
    : { day: "numeric", month: "short", year: "numeric" };
  return d.toLocaleDateString(undefined, opts);
}

export function relativeDay(iso: string | null | undefined): string {
  if (!iso) return "—";
  const target = startOfDay(new Date(iso));
  const today = startOfDay(new Date());
  const diff = daysBetween(today, target);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  if (diff < 0) return `${Math.abs(diff)} ${Math.abs(diff) === 1 ? "day" : "days"} overdue`;
  if (diff <= 7) return `In ${diff} days`;
  return humanDate(iso);
}

export function timeLabel(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

export function toDateInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return isoDate(d);
}

export function toDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function isoDate(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fromDateInput(value: string, fallbackTime = "09:00"): string {
  if (!value) return "";
  const d = new Date(`${value}T${fallbackTime}:00`);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export function fromDateTimeInput(value: string): string {
  if (!value) return "";
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : d.toISOString();
}

export function nextOccurrenceAfter(reminder: Reminder, now = new Date()): Date {
  let next = effectiveDue(reminder);
  let guard = 0;
  while (next.getTime() <= now.getTime() && guard < 500) {
    next = stepReminderDate(next, reminder);
    if (reminder.recurrence === "none" && !reminder.intervalDays) break;
    guard++;
  }
  return next;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function initials(name: string, fallback = "LA"): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return fallback;
  return parts.slice(0, 2).map((p) => p[0]?.toUpperCase() ?? "").join("");
}

export function titleCase(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase());
}

export function monthKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function monthLabel(date: Date): string {
  return date.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
