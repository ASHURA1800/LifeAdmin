import { describe, expect, test } from "bun:test";
import { backupOverdue, reminderDelayMs, reminderIntervalMs, ReminderTimer, type TimerClock } from "../../src/lib/sync";

const HOUR = 60 * 60 * 1000;

/** A controllable clock so the timer tests do not wait in real time. */
function fakeClock() {
  let callback: (() => void) | null = null;
  let delay: number | null = null;
  let clears = 0;
  const clock: TimerClock = {
    setInterval: (fn, ms) => {
      callback = fn;
      delay = ms;
      return 1;
    },
    clearInterval: () => {
      clears += 1;
    },
  };
  return {
    clock,
    tick: () => callback?.(),
    delay: () => delay,
    clears: () => clears,
  };
}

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

describe("store reminder timer (ReminderTimer)", () => {
  test("paid non-manual schedule arms the timer and ticks the callback", () => {
    const fake = fakeClock();
    const timer = new ReminderTimer(fake.clock);
    let ticks = 0;
    expect(timer.start("1hr", true, () => (ticks += 1))).toBe(true);
    expect(timer.isRunning()).toBe(true);
    expect(fake.delay()).toBe(HOUR);
    fake.tick();
    fake.tick();
    expect(ticks).toBe(2);
  });

  test("free tier never arms the timer", () => {
    const fake = fakeClock();
    const timer = new ReminderTimer(fake.clock);
    expect(timer.start("15min", false, () => {})).toBe(false);
    expect(timer.isRunning()).toBe(false);
    expect(fake.delay()).toBeNull();
  });

  test("manual interval never arms the timer even on paid", () => {
    const fake = fakeClock();
    const timer = new ReminderTimer(fake.clock);
    expect(timer.start("manual", true, () => {})).toBe(false);
    expect(timer.isRunning()).toBe(false);
  });

  test("stop clears the armed timer", () => {
    const fake = fakeClock();
    const timer = new ReminderTimer(fake.clock);
    timer.start("1day", true, () => {});
    timer.stop();
    expect(timer.isRunning()).toBe(false);
    expect(fake.clears()).toBe(1);
  });

  test("restarting replaces the previous timer", () => {
    const fake = fakeClock();
    const timer = new ReminderTimer(fake.clock);
    timer.start("15min", true, () => {});
    timer.start("1hr", true, () => {});
    expect(fake.clears()).toBe(1);
    expect(fake.delay()).toBe(HOUR);
    expect(timer.isRunning()).toBe(true);
  });
});
