import { describe, expect, test } from "bun:test";
import { backupOverdue, reminderDelayMs, reminderIntervalMs } from "../../src/lib/sync";

const HOUR = 60 * 60 * 1000;

describe("backup reminder scheduling", () => {
  test("intervals map to milliseconds, manual has none", () => {
    expect(reminderIntervalMs("manual")).toBeNull();
    expect(reminderIntervalMs("15min")).toBe(15 * 60 * 1000);
    expect(reminderIntervalMs("1hr")).toBe(HOUR);
    expect(reminderIntervalMs("1day")).toBe(24 * HOUR);
  });

  test("free tier never schedules", () => {
    expect(reminderDelayMs("15min", false)).toBeNull();
    expect(reminderDelayMs("1day", false)).toBeNull();
  });

  test("paid tier schedules only non-manual intervals", () => {
    expect(reminderDelayMs("manual", true)).toBeNull();
    expect(reminderDelayMs("15min", true)).toBe(15 * 60 * 1000);
    expect(reminderDelayMs("1hr", true)).toBe(HOUR);
  });
});

describe("backup staleness", () => {
  const now = Date.parse("2026-12-03T12:00:00.000Z");

  test("manual interval never reports overdue", () => {
    expect(backupOverdue(null, "manual", now)).toBe(false);
  });

  test("no backup yet is overdue", () => {
    expect(backupOverdue(null, "1day", now)).toBe(true);
  });

  test("recent backup is not overdue", () => {
    const recent = new Date(now - 2 * HOUR).toISOString();
    expect(backupOverdue(recent, "1day", now)).toBe(false);
  });

  test("old backup is overdue", () => {
    const old = new Date(now - 2 * 24 * HOUR).toISOString();
    expect(backupOverdue(old, "1day", now)).toBe(true);
  });

  test("exactly at the boundary is overdue", () => {
    const exactly = new Date(now - HOUR).toISOString();
    expect(backupOverdue(exactly, "1hr", now)).toBe(true);
  });

  test("an unparseable timestamp counts as overdue", () => {
    expect(backupOverdue("not-a-date", "1hr", now)).toBe(true);
  });
});
