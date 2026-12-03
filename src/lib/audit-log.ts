/**
 * Local audit log (paid-tier "Audit & compliance reports" feature).
 *
 * Append-only record of security-relevant events: encryption enabled/disabled,
 * tier changes, sync runs, auth attempts, device linking. Stays on the device
 * and can be exported as JSON or CSV.
 *
 * Privacy: never pass secrets, passphrases, file contents or free-text document
 * data in `detail`. Keep it to short, non-identifying operation labels.
 */

import { randomId } from "./random";

export type AuditCategory = "encryption" | "tier" | "sync" | "auth" | "device" | "settings";

export interface AuditEntry {
  id: string;
  at: string;
  category: AuditCategory;
  action: string;
  detail?: string;
  deviceId?: string;
}

export interface AuditRecordOptions {
  detail?: string;
  deviceId?: string;
}

const STORAGE_KEY = "lifeadmin-audit-log";
const MAX_ENTRIES = 500;

export class AuditLog {
  private entries: AuditEntry[] = [];

  constructor() {
    this.load();
  }

  /** Append an entry. Returns the stored record. */
  record(category: AuditCategory, action: string, options: AuditRecordOptions = {}): AuditEntry {
    const entry: AuditEntry = {
      id: randomId(8),
      at: new Date().toISOString(),
      category,
      action: String(action).slice(0, 120),
      ...(options.detail ? { detail: String(options.detail).slice(0, 240) } : {}),
      ...(options.deviceId ? { deviceId: String(options.deviceId).slice(0, 128) } : {}),
    };
    this.entries.push(entry);
    if (this.entries.length > MAX_ENTRIES) {
      this.entries = this.entries.slice(this.entries.length - MAX_ENTRIES);
    }
    this.persist();
    return entry;
  }

  /** Newest-first copy of every retained entry. */
  list(): AuditEntry[] {
    return this.entries.map((e) => ({ ...e })).reverse();
  }

  /** Count of entries by category. */
  counts(): Record<AuditCategory, number> {
    const result: Record<AuditCategory, number> = {
      encryption: 0,
      tier: 0,
      sync: 0,
      auth: 0,
      device: 0,
      settings: 0,
    };
    for (const entry of this.entries) result[entry.category]++;
    return result;
  }

  exportJSON(): string {
    return JSON.stringify({ exportedAt: new Date().toISOString(), entries: this.list() }, null, 2);
  }

  exportCSV(): string {
    const header = ["at", "category", "action", "detail", "deviceId"];
    const rows = this.list().map((e) => [
      csvCell(e.at),
      csvCell(e.category),
      csvCell(e.action),
      csvCell(e.detail ?? ""),
      csvCell(e.deviceId ?? ""),
    ]);
    return [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
  }

  clear(): void {
    this.entries = [];
    this.persist();
  }

  private load(): void {
    const raw = storageGet(STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      this.entries = parsed.filter(isAuditEntry).slice(-MAX_ENTRIES);
    } catch {
      this.entries = [];
    }
  }

  private persist(): void {
    storageSet(STORAGE_KEY, JSON.stringify(this.entries));
  }
}

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

function isAuditEntry(value: unknown): value is AuditEntry {
  if (!value || typeof value !== "object") return false;
  const e = value as Record<string, unknown>;
  const categories = ["encryption", "tier", "sync", "auth", "device", "settings"];
  return (
    typeof e.id === "string" &&
    typeof e.at === "string" &&
    typeof e.category === "string" && categories.includes(e.category) &&
    typeof e.action === "string" &&
    (e.detail === undefined || typeof e.detail === "string") &&
    (e.deviceId === undefined || typeof e.deviceId === "string")
  );
}

const memory = new Map<string, string>();

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage !== "undefined") {
      const v = localStorage.getItem(key);
      if (v !== null) return v;
    }
  } catch {
    // fall back to memory
  }
  return memory.get(key) ?? null;
}

function storageSet(key: string, value: string): void {
  memory.set(key, value);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // memory fallback already set
  }
}

let _auditLog: AuditLog | null = null;

export function getAuditLog(): AuditLog {
  if (!_auditLog) _auditLog = new AuditLog();
  return _auditLog;
}

export function resetAuditLog(): void {
  _auditLog = null;
  memory.delete(STORAGE_KEY);
}
