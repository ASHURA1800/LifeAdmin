/**
 * Scheduled Auto-Sync (Paid Tier Feature)
 *
 * Background sync every 15min/1hr/day (vs manual Free sync). Paid tier only.
 * Queues sync operations if offline; reconciles on reconnect.
 *
 * Free tier: manual sync trigger; last successful sync timestamp stored locally.
 * Paid tier: background Tauri timer; offline queue; reconcile on reconnect.
 */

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
  private online: boolean = navigator.onLine;
  private listeners = new Set<() => void>();
  private syncHandler: ((item: SyncQueueItem) => Promise<void>) | null = null;

  constructor(config: Partial<SyncConfig> = {}) {
    this.config = {
      interval: config.interval ?? "manual",
      lastSyncAt: config.lastSyncAt ?? null,
      lastError: config.lastError ?? null,
      queuedChanges: config.queuedChanges ?? 0,
      deviceName: config.deviceName ?? "Unknown Device",
      deviceId: config.deviceId ?? generateDeviceId(),
    };

    // Listen for online/offline events
    window.addEventListener("online", () => this.handleOnline());
    window.addEventListener("offline", () => this.handleOffline());
  }

  /** Set the handler that processes individual sync queue items. */
  setSyncHandler(handler: (item: SyncQueueItem) => Promise<void>): void {
    this.syncHandler = handler;
  }

  /** Start scheduled sync at the configured interval. Paid tier only. */
  startScheduledSync(paidTier: boolean): void {
    if (!paidTier) {
      console.warn("Scheduled sync requires a paid tier subscription.");
      return;
    }
    if (this.config.interval === "manual") return;
    this.stopScheduledSync();
    const intervalMs = SYNC_INTERVALS[this.config.interval];
    if (intervalMs <= 0) return;
    this.timerId = window.setInterval(() => this.triggerSync(), intervalMs);
  }

  /** Stop scheduled sync. */
  stopScheduledSync(): void {
    if (this.timerId !== null) {
      clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  /** Manually trigger a sync (works for all tiers). */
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
      // Process queued items
      const itemsToProcess = [...this.queue];
      for (const item of itemsToProcess) {
        if (!this.syncHandler) break;
        try {
          await this.syncHandler(item);
          this.queue = this.queue.filter((q) => q.id !== item.id);
        } catch (error) {
          item.retries++;
          if (item.retries >= MAX_RETRIES) {
            this.queue = this.queue.filter((q) => q.id !== item.id);
            console.error(`Sync item ${item.id} failed after ${MAX_RETRIES} retries.`);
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

  /** Add an item to the sync queue. */
  enqueue(item: Omit<SyncQueueItem, "id" | "timestamp" | "retries">): void {
    const queueItem: SyncQueueItem = {
      ...item,
      id: generateId(),
      timestamp: new Date().toISOString(),
      retries: 0,
    };
    this.queue.push(queueItem);
    this.config.queuedChanges = this.queue.length;
    this.emit();

    // If online, try to sync immediately
    if (this.online) {
      void this.triggerSync();
    }
  }

  /** Set the sync interval. */
  setInterval(interval: SyncInterval, paidTier: boolean): void {
    if (interval !== "manual" && !paidTier) {
      console.warn("Scheduled sync requires a paid tier subscription.");
      return;
    }
    this.config.interval = interval;
    this.startScheduledSync(paidTier);
    this.emit();
  }

  /** Get the current sync config. */
  getConfig(): SyncConfig {
    return { ...this.config };
  }

  /** Get the current sync status. */
  getStatus(): SyncStatus {
    return this.status;
  }

  /** Get the sync queue. */
  getQueue(): SyncQueueItem[] {
    return [...this.queue];
  }

  /** Check if online. */
  isOnline(): boolean {
    return this.online;
  }

  /** Subscribe to sync state changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private handleOnline(): void {
    this.online = true;
    this.status = "idle";
    this.emit();
    // Reconcile queued changes
    if (this.queue.length > 0) {
      void this.triggerSync();
    }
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
  let id = localStorage.getItem("lifeadmin-device-id");
  if (!id) {
    id = generateId();
    localStorage.setItem("lifeadmin-device-id", id);
  }
  return id;
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

/** Singleton sync manager instance. */
let _syncManager: SyncManager | null = null;

export function getSyncManager(): SyncManager {
  if (!_syncManager) {
    _syncManager = new SyncManager();
  }
  return _syncManager;
}

export function resetSyncManager(): void {
  _syncManager = null;
}
