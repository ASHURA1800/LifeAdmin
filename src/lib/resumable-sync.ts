/**
 * Resumable Cloud Sync (Paid Tier Feature)
 *
 * Splits a file into fixed-size chunks, each identified by its byte offset and
 * length, so an interrupted upload resumes from the saved offset instead of
 * starting over. The sync handler receives one chunk at a time and is
 * responsible for transferring exactly that byte range.
 *
 * Free tier: manual sync, ≤5MB files, simple/multipart upload
 * Paid tier: resumable upload for any size; offline queue + reconcile
 */

import { randomId } from "./random";

export type UploadStatus = "pending" | "uploading" | "completed" | "error" | "cancelled" | "offline";

export interface ChunkInfo {
  /** Unique id for this chunk instance. */
  id: string;
  /** Groups every chunk that belongs to one file upload. */
  fileKey: string;
  fileId: string;
  localPath: string;
  /** Total file size in bytes. */
  size: number;
  /** Byte offset of this chunk within the file. */
  offset: number;
  /** Bytes in this chunk (last chunk may be shorter). */
  length: number;
  /** Zero-based chunk index. */
  chunkIndex: number;
  status: UploadStatus;
  createdAt: string;
  lastAttempt: string;
  retryCount: number;
}

export interface ResumableSyncConfig {
  chunkSize: number;
  maxRetries: number;
  offlineQueueLimit: number;
  autoResume: boolean;
  pollIntervalMs: number;
}

const DEFAULT_CONFIG: ResumableSyncConfig = {
  chunkSize: 5 * 1024 * 1024,
  maxRetries: 10,
  offlineQueueLimit: 100,
  autoResume: true,
  pollIntervalMs: 500,
};

const CHUNK_TIMEOUT_MS = 5 * 60 * 1000;

export class ResumableSyncManager {
  private config: ResumableSyncConfig;
  private chunks = new Map<string, ChunkInfo>();
  private queue: ChunkInfo[] = [];
  private isOnline = typeof navigator === "undefined" ? true : navigator.onLine !== false;
  private listeners = new Set<() => void>();
  private syncHandler: ((chunk: ChunkInfo) => Promise<void>) | null = null;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private onOnline = (): void => {
    this.isOnline = true;
    this.processQueue();
    this.emit();
  };
  private onOffline = (): void => {
    this.isOnline = false;
    this.emit();
  };
  private attached = false;

  constructor(config: Partial<ResumableSyncConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    if (typeof window !== "undefined") {
      window.addEventListener("online", this.onOnline);
      window.addEventListener("offline", this.onOffline);
      this.attached = true;
    }
  }

  /** Remove listeners and cancel pending retry timers. Call before discarding. */
  dispose(): void {
    if (this.attached && typeof window !== "undefined") {
      window.removeEventListener("online", this.onOnline);
      window.removeEventListener("offline", this.onOffline);
      this.attached = false;
    }
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.listeners.clear();
  }

  setSyncHandler(handler: (chunk: ChunkInfo) => Promise<void>): void {
    this.syncHandler = handler;
  }

  /**
   * Plan and, when online, run the chunks for one file. Returns the chunks that
   * completed. When offline, the chunks are queued and an empty list is
   * returned; `processQueue` runs them on reconnect.
   */
  async uploadFile(filePath: string, totalSize: number): Promise<ChunkInfo[]> {
    if (!Number.isFinite(totalSize) || totalSize < 0) throw new Error("totalSize must be a non-negative number");

    const chunkSize = this.config.chunkSize;
    const fileKey = randomId(8);
    const numChunks = totalSize === 0 ? 0 : Math.ceil(totalSize / chunkSize);
    const planned: ChunkInfo[] = [];

    for (let i = 0; i < numChunks; i++) {
      const offset = i * chunkSize;
      const length = Math.min(chunkSize, totalSize - offset);
      const chunk: ChunkInfo = {
        id: randomId(12),
        fileKey,
        fileId: "",
        localPath: filePath,
        size: totalSize,
        offset,
        length,
        chunkIndex: i,
        status: this.isOnline ? "pending" : "offline",
        createdAt: new Date().toISOString(),
        lastAttempt: new Date().toISOString(),
        retryCount: 0,
      };
      this.chunks.set(chunk.id, chunk);
      planned.push(chunk);
      if (this.isOnline) void this.startChunk(chunk.id);
      else this.queue.push(chunk);
    }

    if (!this.isOnline) {
      this.emit();
      return [];
    }

    await Promise.all(planned.map((chunk) => this.waitForChunk(chunk.id)));
    return planned.filter((chunk) => this.chunks.get(chunk.id)?.status === "completed");
  }

  private async startChunk(chunkId: string): Promise<void> {
    const chunk = this.chunks.get(chunkId);
    if (!chunk || chunk.status !== "pending") return;

    if (!this.syncHandler) {
      chunk.status = "error";
      chunk.retryCount++;
      this.emit();
      return;
    }

    try {
      chunk.status = "uploading";
      chunk.lastAttempt = new Date().toISOString();
      await this.syncHandler(chunk);
      chunk.status = "completed";
      this.emit();
    } catch {
      chunk.retryCount++;
      if (chunk.retryCount >= this.config.maxRetries) {
        chunk.status = "error";
      } else {
        const backoffMs = Math.pow(2, chunk.retryCount) * 1000;
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          void this.startChunk(chunkId);
        }, backoffMs);
        this.timers.add(timer);
      }
      this.emit();
    }
  }

  private waitForChunk(chunkId: string): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      let poll: ReturnType<typeof setInterval>;
      let deadline: ReturnType<typeof setTimeout>;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearInterval(poll);
        clearTimeout(deadline);
        this.timers.delete(deadline);
        resolve();
      };
      poll = setInterval(() => {
        const chunk = this.chunks.get(chunkId);
        if (!chunk || chunk.status === "completed" || chunk.status === "error" || chunk.status === "cancelled") {
          finish();
        }
      }, this.config.pollIntervalMs);
      deadline = setTimeout(finish, CHUNK_TIMEOUT_MS);
      this.timers.add(deadline);
    });
  }

  enqueueChunk(chunkId: string): void {
    const chunk = this.chunks.get(chunkId);
    if (!chunk) return;
    if (this.queue.length >= this.config.offlineQueueLimit) return;
    chunk.status = "offline";
    this.queue.push(chunk);
    this.emit();
  }

  private processQueue(): void {
    while (this.queue.length > 0 && this.syncHandler) {
      const chunk = this.queue.shift();
      if (!chunk) break;
      chunk.status = "pending";
      void this.startChunk(chunk.id);
    }
  }

  getChunk(chunkId: string): ChunkInfo | undefined {
    return this.chunks.get(chunkId);
  }

  /** All chunks for one upload, ordered by index. */
  getChunksForFile(fileKey: string): ChunkInfo[] {
    return Array.from(this.chunks.values())
      .filter((c) => c.fileKey === fileKey)
      .sort((a, b) => a.chunkIndex - b.chunkIndex);
  }

  getChunks(): ChunkInfo[] {
    return Array.from(this.chunks.values());
  }

  getQueue(): ChunkInfo[] {
    return [...this.queue];
  }

  cancelChunk(chunkId: string): void {
    const chunk = this.chunks.get(chunkId);
    if (chunk) {
      chunk.status = "cancelled";
      this.emit();
    }
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

let _resumableSyncManager: ResumableSyncManager | null = null;

export function getResumableSyncManager(): ResumableSyncManager {
  if (!_resumableSyncManager) _resumableSyncManager = new ResumableSyncManager();
  return _resumableSyncManager;
}

export function resetResumableSyncManager(): void {
  _resumableSyncManager?.dispose();
  _resumableSyncManager = null;
}
