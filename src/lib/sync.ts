/**
 * Scheduled Auto-Sync (Paid Tier Feature)
 *
 * Background sync every 15min/1hr/day (vs manual Free sync). Paid tier only.
 * Queues sync operations if offline; reconciles on reconnect.
 *
 * Free tier: manual sync trigger; last successful sync timestamp stored locally.
 * Paid tier: background timer; offline queue; reconcile on reconnect.
 */

import { randomId } from "./random";

export type SyncInterval = "manual" | "15min" | "1hr" | "1day";
export type SyncStatus = "idle" | "syncing" | "error" | "offline";

export interface SyncConfig {
  interval: SyncInterval;
  lastSyncAt: string | null;
  lastError: string | null;
  queuedChanges: number;
  deviceName: string;
  deviceId: string;
}

export interface SyncQueueItem {
  id: string;
  type: "upload" | "download" | "delete" | "update";
  entityType: string;
  entityId: string;
  timestamp: string;
  retries: number;
}

const SYNC_INTERVALS: Record<SyncInterval, number> = {
  manual: 0,
  "15min": 15 * 60 * 1000,
  "1hr": 60 * 60 * 1000,
  "1day": 24 * 60 * 60 * 1000,
};

const MAX_RETRIES = 5;

export class SyncManager {
  private config: SyncConfig;
  private queue: SyncQueueItem[] = [];
  private timerId: number | null = null;
  private status: SyncStatus = "idle";
  private online: boolean = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  private listeners = new Set<() => void>();
  private syncHandler: ((item: SyncQueueItem) => Promise<void>) | null = null;
  private onOnline = (): void => this.handleOnline();
  private onOffline = (): void => this.handleOffline();
  private attached = false;

  constructor(config: Partial<SyncConfig> = {}) {
    this.config = {
      interval: config.interval ?? "manual",
      lastSyncAt: config.lastSyncAt ?? null,
      lastError: config.lastError ?? null,
      queuedChanges: config.queuedChanges ?? 0,
      deviceName: config.deviceName ?? "Unknown Device",
      deviceId: config.deviceId ?? generateDeviceId(),
    };
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      window.addEventListener("offline", this.onOffline);
      this.attached = true;
    }
  }

  /** Remove listeners and stop the timer. Call before discarding. */
  dispose(): void {
    this.stopScheduledSync();
    if (this.attached && typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("offline", this.onOffline);
      this.attached = false;
    }
    this.listeners.clear();
  }

  setSyncHandler(handler: (item: SyncQueueItem) => Promise<void>): void {
    this.syncHandler = handler;
  }

  startScheduledSync(paidTier: boolean): void {
    if (!paidTier) {
      console.warn("Scheduled sync requires a paid tier subscription.");
      return;
    }
    if (this.config.interval === "manual") return;
    this.stopScheduledSync();
    const intervalMs = SYNC_INTERVALS[this.config.interval];
    if (intervalMs <= 0) return;
    this.timerId = window.setInterval(() => void this.triggerSync(), intervalMs);
  }

  stopScheduledSync(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  async triggerSync(): Promise<void> {
    if (this.status === "syncing") return;
    if (!this.online) {
      this.status = "offline";
      this.emit();
      return;
    }

    this.status = "syncing";
    this.emit();

    try {
      // Snapshot the queue so items added during the run are handled next time.
      const itemsToProcess = [...this.queue];
      for (const item of itemsToProcess) {
        if (!this.syncHandler) break;
        try {
          await this.syncHandler(item);
          this.queue = this.queue.filter((q) => q.id !== item.id);
        } catch {
          item.retries++;
          if (item.retries >= MAX_RETRIES) {
            this.queue = this.queue.filter((q) => q.id !== item.id);
          }
        }
      }
      this.config.lastSyncAt = new Date().toISOString();
      this.config.lastError = null;
      this.config.queuedChanges = this.queue.length;
      this.status = "idle";
    } catch (error) {
      this.config.lastError = error instanceof Error ? error.message : "Sync failed";
      this.status = "error";
    }

    this.emit();
  }

  enqueue(item: Omit<SyncQueueItem, "id" | "timestamp" | "retries">): void {
    this.queue.push({
      ...item,
      id: randomId(12),
      timestamp: new Date().toISOString(),
      retries: 0,
    });
    this.config.queuedChanges = this.queue.length;
    this.emit();
    if (this.online) void this.triggerSync();
  }

  setInterval(interval: SyncInterval, paidTier: boolean): void {
    if (interval !== "manual" && !paidTier) {
      console.warn("Scheduled sync requires a paid tier subscription.");
      return;
    }
    this.config.interval = interval;
    this.startScheduledSync(paidTier);
    this.emit();
  }

  getConfig(): SyncConfig {
    return { ...this.config };
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  getQueue(): SyncQueueItem[] {
    return [...this.queue];
  }

  isOnline(): boolean {
    return this.online;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private handleOnline(): void {
    this.online = true;
    this.status = "idle";
    this.emit();
    if (this.queue.length > 0) void this.triggerSync();
  }

  private handleOffline(): void {
    this.online = false;
    this.status = "offline";
    this.emit();
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

function generateDeviceId(): string {
  const key = "lifeadmin-device-id";
  try {
    if (typeof localStorage !== "undefined") {
      const existing = localStorage.getItem(key);
      if (existing) return existing;
      const id = randomId(16);
      localStorage.setItem(key, id);
      return id;
    }
  } catch {
    // fall through
  }
  return randomId(16);
}

let _syncManager: SyncManager | null = null;

export function getSyncManager(): SyncManager {
  if (!_syncManager) _syncManager = new SyncManager();
  return _syncManager;
}

export function resetSyncManager(): void {
  _syncManager?.dispose();
  _syncManager = null;
}
