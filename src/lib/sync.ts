/**
 * Backup reminder schedule (paid tier).
 *
 * This is NOT cloud sync. LifeAdmin has no server and never uploads data. The
 * schedule only decides when the app should check whether the user's last
 * exported backup is stale, so it can remind them locally.
 */

export type ReminderInterval = "manual" | "15min" | "1hr" | "1day";

const INTERVAL_MS: Record<ReminderInterval, number | null> = {
  manual: null,
  "15min": 15 * 60 * 1000,
  "1hr": 60 * 60 * 1000,
  "1day": 24 * 60 * 60 * 1000,
};

export function reminderIntervalMs(interval: ReminderInterval): number | null {
  return INTERVAL_MS[interval] ?? null;
}

/** Delay before the reminder timer runs, or null when it should not run at all. */
export function reminderDelayMs(interval: ReminderInterval, paidTier: boolean): number | null {
  if (!paidTier) return null;
  return reminderIntervalMs(interval);
}

/** True when there is no backup, or the last one is older than the interval. */
export function backupOverdue(lastBackupAt: string | null, interval: ReminderInterval, now: number): boolean {
  const period = reminderIntervalMs(interval);
  if (period === null) return false;
  if (!lastBackupAt) return true;
  const last = Date.parse(lastBackupAt);
  if (Number.isNaN(last)) return true;
  return now - last >= period;
}

export interface TimerClock {
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
}

const browserClock: TimerClock = {
  setInterval: (callback, ms) =>
    typeof window !== "undefined" ? window.setInterval(callback, ms) : (setInterval(callback, ms) as unknown),
  clearInterval: (handle) => {
    if (typeof window !== "undefined") window.clearInterval(handle as number);
    else clearInterval(handle as ReturnType<typeof setInterval>);
  },
};

/**
 * The timer the store owns for backup reminders. Split out from the store so the
 * start/stop/tick behaviour can be tested with an injected clock. It only ever
 * runs a local callback; nothing is uploaded.
 */
export class ReminderTimer {
  private handle: unknown = null;

  constructor(private readonly clock: TimerClock = browserClock) {}

  /** Arm the timer when the schedule is active. Returns whether it is running. */
  start(interval: ReminderInterval, paidTier: boolean, onTick: () => void): boolean {
    this.stop();
    const delay = reminderDelayMs(interval, paidTier);
    if (delay === null) return false;
    this.handle = this.clock.setInterval(onTick, delay);
    return true;
  }

  stop(): void {
    if (this.handle !== null) {
      this.clock.clearInterval(this.handle);
      this.handle = null;
    }
  }

  isRunning(): boolean {
    return this.handle !== null;
  }
}
