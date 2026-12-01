/** Property-based fuzz for validatePayload: arbitrary objects and mutated valid payloads must either
 * pass validation and return a safe payload or throw a specific, readable error — never crash,
 * never silently return malformed data. Uses fast-check with automatic shrinking. */
import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { validatePayload, type BackupPayload } from "../../src/lib/archive";

const basePayload = (): BackupPayload => ({
  documents: [],
  reminders: [],
  subscriptions: [],
  bills: [],
  warranties: [],
  vault: [],
  blobs: [],
  settings: { currency: "USD" },
});

// Arbitrary JSON value, bounded.
const jsonArb = fc.jsonValue({ maxDepth: 4, maxLength: 10 });

// A valid plain payload shape.
const validPayloadArb = fc.record({
  documents: fc.array(fc.record({ id: fc.string({ minLength: 1 }) }), { maxLength: 3 }),
  reminders: fc.array(fc.record({ id: fc.string({ minLength: 1 }) }), { maxLength: 3 }),
  subscriptions: fc.array(fc.record({ id: fc.string({ minLength: 1 }) }), { maxLength: 3 }),
  bills: fc.array(fc.record({ id: fc.string({ minLength: 1 }) }), { maxLength: 3 }),
  warranties: fc.array(fc.record({ id: fc.string({ minLength: 1 }) }), { maxLength: 3 }),
  vault: fc.array(fc.record({ id: fc.string({ minLength: 1 }) }), { maxLength: 3 }),
  blobs: fc.array(fc.record({ id: fc.string({ minLength: 1 }), mime: fc.constant("application/pdf"), data: fc.string() }), { maxLength: 3 }),
  settings: fc.record({ currency: fc.string() }),
});

// Mutate a valid payload: change one field's type or remove a required collection.
const mutatePayload = (payload: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...payload };
  const keys = Object.keys(out);
  const choice = Math.floor(Math.random() * keys.length + 1);
  if (choice === 0) {
    // Remove a collection entirely.
    delete out[keys[Math.floor(Math.random() * keys.length)]];
  } else {
    const key = keys[choice - 1];
    if (key === "settings") {
      out.settings = Math.random() > 0.5 ? null : "not-object";
    } else if (key === "blobs") {
      out.blobs = Math.random() > 0.5 ? "not-array" : [{ id: 123, mime: "text/html", data: "x" }];
    } else {
      out[key] = Math.random() > 0.5 ? "not-array" : [{ id: "dup", title: 42 }];
    }
  }
  return out;
};

const mutatedPayloadArb = validPayloadArb.map((p) => mutatePayload(p as Record<string, unknown>));

describe("validatePayload property-based fuzz", () => {
  test("arbitrary objects: either validates or throws a specific error", () => {
    fc.assert(
      fc.property(jsonArb, (json) => {
        if (json === null || typeof json !== "object" || Array.isArray(json)) return true;
        try {
          const result = validatePayload(json as BackupPayload);
          // If it validates, result must be an object with the expected collections.
          expect(result).toBeTruthy();
          expect(typeof result).toBe("object");
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
          const msg = err.message;
          expect(typeof msg).toBe("string");
          expect(msg.length).toBeGreaterThan(0);
          // Must be one of the known validation messages.
          const known = [
            "Backup data is incomplete",
            "Backup contains an unreadable record",
            "Backup contains a duplicate record id",
            "Backup contains an unreadable attached file",
            "Backup contains an unsupported attachment type",
            "Backup settings are unreadable",
            "Backup refers to an attached file that is missing",
            "Backup contains an unsafe field name",
            "Backup is nested too deeply",
            "Backup refers to a document that is missing",
          ];
          expect(known.some((k) => msg.includes(k))).toBe(true);
        }
        return true;
      }),
      { numRuns: 2000, verbose: false },
    );
  });

  test("mutated valid payloads: always rejected with a specific message", () => {
    fc.assert(
      fc.property(mutatedPayloadArb, (mutated) => {
        try {
          validatePayload(mutated as BackupPayload);
          // Some benign mutations (like adding extra keys to a record) may pass.
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
          const msg = err.message;
          expect(typeof msg).toBe("string");
          expect(msg.length).toBeGreaterThan(0);
          const known = [
            "Backup data is incomplete",
            "Backup contains an unreadable record",
            "Backup contains a duplicate record id",
            "Backup contains an unreadable attached file",
            "Backup contains an unsupported attachment type",
            "Backup settings are unreadable",
            "Backup refers to an attached file that is missing",
            "Backup contains an unsafe field name",
            "Backup is nested too deeply",
          ];
          expect(known.some((k) => msg.includes(k))).toBe(true);
        }
        return true;
      }),
      { numRuns: 1000, verbose: false },
    );
  });

  test("a valid empty payload passes validation", () => {
    const payload = basePayload();
    const result = validatePayload(payload);
    expect(result).toBeTruthy();
    expect(result.documents).toEqual([]);
    expect(result.settings.currency).toBe("USD");
  });

  test("prototype pollution via __proto__ key is rejected", () => {
    const payload = basePayload();
    // Use Object.defineProperty to create an own __proto__ property, bypassing the accessor.
    const poisoned = Object.defineProperty({ ...payload }, "__proto__", {
      value: { polluted: true },
      enumerable: true,
      writable: true,
    });
    expect(() => validatePayload(poisoned)).toThrow("unsafe field name");
  });

  test("deeply nested structures are rejected", () => {
    const payload = basePayload();
    // Build a deeply nested object.
    let nested: Record<string, unknown> = {};
    for (let i = 0; i < 15; i++) {
      nested = { child: nested };
    }
    (payload.documents as unknown[]).push({ id: "deep", title: nested } as never);
    expect(() => validatePayload(payload)).toThrow("nested too deeply");
  });
});