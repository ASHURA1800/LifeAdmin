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
