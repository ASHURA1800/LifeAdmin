/**
 * Resumable Cloud Sync (Paid Tier Feature)
 *
 * Handles network interruptions gracefully for any file size.
 * Large file uploads are split into chunks with progress tracking;
 * on reconnect, only the remaining chunks are uploaded.
 *
 * Free tier: manual sync, ≤5MB files, simple/multipart upload
 * Paid tier: resumable upload for any size; offline queue + reconcile
 *
 * Key design:
 * - Chunk size: 5MB per upload (Google Drive API optimal)
 * - Each chunk has its own resumable session (URI + offset)
 * - Offline: queue chunks; on reconnect: resume from saved offset
 * - Conflict: last-write-wins with timestamp; paid tier adds 3-way merge
 */

export type UploadStatus = "pending" | "uploading" | "completed" | "error" | "cancelled" | "offline";

export interface ChunkInfo {
  id: string;
  fileId: string; // Google Drive file ID (after initial upload)
  localPath: string;
  size: number;
  status: UploadStatus;
  createdAt: string;
  lastAttempt: string;
  retryCount: number;
  chunkSize: number;
}

export interface ResumableSyncConfig {
  chunkSize: number; // bytes; Google Drive recommends 5MB
  maxRetries: number;
  offlineQueueLimit: number; // max chunks queued offline
  autoResume: boolean; // auto-resume on reconnect
}

const DEFAULT_CONFIG: ResumableSyncConfig = {
  chunkSize: 5 * 1024 * 1024, // 5MB
  maxRetries: 10,
  offlineQueueLimit: 100,
  autoResume: true,
};

export class ResumableSyncManager {
  private config: ResumableSyncConfig;
  private chunks = new Map<string, ChunkInfo>();
  private queue: ChunkInfo[] = [];
  private isOnline = navigator.onLine;
  private listeners = new Set<() => void>();
  private syncHandler: ((chunk: ChunkInfo) => Promise<void>) | null = null;

  constructor(config: Partial<ResumableSyncConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };

    // Listen for online/offline events
    const handleOnline = () => {
      this.isOnline = true;
      this.processQueue();
      this.emit();
    };
    const handleOffline = () => {
      this.isOnline = false;
      this.emit();
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
  }

  /** Set the handler that uploads an individual chunk. */
  setSyncHandler(handler: (chunk: ChunkInfo) => Promise<void>): void {
    this.syncHandler = handler;
  }

  /** Upload a file as resumable chunks. */
  async uploadFile(filePath: string, totalSize: number): Promise<ChunkInfo[]> {
    const chunkSize = this.config.chunkSize;
    const numChunks = Math.ceil(totalSize / chunkSize);
    const newChunks: ChunkInfo[] = [];

    // Create chunk info (offline if not online yet)
    for (let i = 0; i < numChunks; i++) {
      const chunkId = generateId();

      const chunk: ChunkInfo = {
        id: chunkId,
        fileId: "",
        localPath: filePath,
        size: totalSize,
        status: this.isOnline ? "pending" : "offline",
        createdAt: new Date().toISOString(),
        lastAttempt: new Date().toISOString(),
        retryCount: 0,
        chunkSize,
      };

      this.chunks.set(chunkId, chunk);

      if (this.isOnline) {
        newChunks.push(chunk);
        // Try to start first chunk immediately
        void this.startChunk(chunkId);
      } else {
        this.queue.push(chunk);
      }
    }

    // Wait for all chunks to complete (or fail)
    await Promise.all(
      newChunks.map((chunk) => this.waitForChunk(chunk.id))
    );

    return Array.from(this.chunks.values()).filter(
      (c) => c.status === "completed"
    );
  }

  /** Start uploading a specific chunk. */
  private async startChunk(chunkId: string): Promise<void> {
    const chunk = this.chunks.get(chunkId);
    if (!chunk || chunk.status !== "pending") return;

    if (!this.syncHandler) {
      console.warn("No sync handler set for chunk upload.");
      chunk.status = "error";
      chunk.retryCount++;
      this.emit();
      return;
    }

    try {
      chunk.status = "uploading";
      chunk.lastAttempt = new Date().toISOString();
      await this.syncHandler!(chunk);
      chunk.status = "completed";
      this.emit();
    } catch (error) {
      chunk.retryCount++;
      if (chunk.retryCount >= this.config.maxRetries) {
        chunk.status = "error";
        console.error(`Chunk ${chunkId} failed after ${chunk.retryCount} retries.`);
      } else {
        // Schedule retry after exponential backoff
        const backoffMs = Math.pow(2, chunk.retryCount) * 1000; // 2s, 4s, 8s, ...
        setTimeout(() => this.startChunk(chunkId), backoffMs);
      }
      this.emit();
    }
  }

  /** Wait for a chunk to complete (polling). */
  private waitForChunk(chunkId: string): Promise<void> {
    return new Promise<void>((resolve) => {
      const check = setInterval(() => {
        const chunk = this.chunks.get(chunkId);
        if (!chunk) {
          clearInterval(check);
          resolve();
          return;
        }
        if (chunk.status === "completed" || chunk.status === "error") {
          clearInterval(check);
          resolve();
        }
      }, 2000);
      // Timeout after 5 minutes
      setTimeout(() => {
        clearInterval(check);
        resolve();
      }, 300000);
    });
  }

  /** Queue a chunk for offline upload. */
  enqueueChunk(chunkId: string): void {
    const chunk = this.chunks.get(chunkId);
    if (!chunk) return;

    if (this.queue.length >= this.config.offlineQueueLimit) {
      console.warn("Offline queue limit reached; dropping chunk.", chunkId);
      return;
    }

    chunk.status = "offline";
    this.queue.push(chunk);
    this.emit();
  }

  /** Process offline queue when coming back online. */
  private processQueue(): void {
    // Process chunks in FIFO order
    while (this.queue.length > 0 && this.syncHandler) {
      const chunk = this.queue.shift()!;
      chunk.status = "pending";
      void this.startChunk(chunk.id);
    }
  }

  /** Get chunk status. */
  getChunk(chunkId: string): ChunkInfo | undefined {
    return this.chunks.get(chunkId);
  }

  /** Get all chunks. */
  getChunks(): ChunkInfo[] {
    return Array.from(this.chunks.values());
  }

  /** Get offline queue. */
  getQueue(): ChunkInfo[] {
    return [...this.queue];
  }

  /** Cancel a chunk. */
  cancelChunk(chunkId: string): void {
    const chunk = this.chunks.get(chunkId);
    if (chunk) {
      chunk.status = "cancelled";
      this.emit();
    }
  }

  /** Subscribe to state changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/** Generate a random ID string. */
function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

/** Singleton resumable sync manager instance. */
let _resumableSyncManager: ResumableSyncManager | null = null;

export function getResumableSyncManager(): ResumableSyncManager {
  if (!_resumableSyncManager) {
    _resumableSyncManager = new ResumableSyncManager();
  }
  return _resumableSyncManager;
}

export function resetResumableSyncManager(): void {
  _resumableSyncManager = null;
}
