/** Property-based fuzz for parseBackupFile: random JSON and mutated valid envelopes must either parse
 * as a well-formed BackupEnvelope or throw a readable, specific error — never crash, never silently
 * return malformed data. Uses fast-check so the generator shrinks failures automatically. */
import { describe, expect, test } from "bun:test";
import fc from "fast-check";
import { parseBackupFile, type BackupEnvelope, MAX_BACKUP_BYTES } from "../../src/lib/archive";

const isValidEnvelope = (value: unknown): value is BackupEnvelope => {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return (
    v.format === "lifeadmin-backup" &&
    typeof v.version === "number" &&
    (v.version === 1 || v.version > 1) &&
    typeof v.encrypted === "boolean" &&
    typeof v.exportedAt === "string" &&
    (v.encrypted
      ? typeof v.payload === "string" && typeof v.salt === "string"
      : typeof v.data === "object" && v.data !== null)
  );
};

// A valid-ish encrypted envelope (structure only; payload/salt/base64 not checked by parseBackupFile)
const encryptedEnvelopeArb = fc.record({
  format: fc.constant("lifeadmin-backup"),
  version: fc.constant(1),
  encrypted: fc.constant(true),
  exportedAt: fc.string(),
  salt: fc.string(),
  payload: fc.string(),
  kdf: fc.option(fc.record({
    name: fc.constant("PBKDF2"),
    hash: fc.constant("SHA-256"),
    iterations: fc.integer({ min: 1, max: 2_000_000 }),
  }), { nil: undefined }),
});

// A valid-ish plain envelope
const plainEnvelopeArb = fc.record({
  format: fc.constant("lifeadmin-backup"),
  version: fc.constant(1),
  encrypted: fc.constant(false),
  exportedAt: fc.string(),
  data: fc.record({
    documents: fc.array(fc.record({ id: fc.string() }), { maxLength: 3 }),
    reminders: fc.array(fc.record({ id: fc.string() }), { maxLength: 3 }),
    subscriptions: fc.array(fc.record({ id: fc.string() }), { maxLength: 3 }),
    bills: fc.array(fc.record({ id: fc.string() }), { maxLength: 3 }),
    warranties: fc.array(fc.record({ id: fc.string() }), { maxLength: 3 }),
    vault: fc.array(fc.record({ id: fc.string() }), { maxLength: 3 }),
    blobs: fc.array(fc.record({ id: fc.string(), mime: fc.string(), data: fc.string() }), { maxLength: 3 }),
    settings: fc.record({ currency: fc.string() }),
  }),
});

// One mutation of a valid envelope: wrong version, missing field, wrong type, oversize string, etc.
const mutate = (obj: Record<string, unknown>): Record<string, unknown> => {
  const out = { ...obj };
  const choice = Math.floor(Math.random() * 8);
  switch (choice) {
    case 0: out.version = fc.sample(fc.oneof(fc.constant(0), fc.constant(2), fc.constant("1"), fc.constant(-1), fc.float()), 1)[0]; break;
    case 1: delete out.format; break;
    case 2: delete out.encrypted; break;
    case 3: out.encrypted = "yes"; break;
    case 4: if (out.encrypted) out.payload = 123; else out.data = "not-object"; break;
    case 5: out.salt = 123; break;
    case 6: out.exportedAt = 123; break;
    case 7: out.kdf = { name: "PBKDF2", hash: "SHA-256", iterations: 5_000_000_000 }; break;
  }
  return out;
};

const mutatedEnvelopeArb = fc.oneof(encryptedEnvelopeArb, plainEnvelopeArb).map((env) => mutate({ ...env }));

describe("parseBackupFile property-based fuzz", () => {
  test("arbitrary JSON: either parses to a valid envelope or throws a specific error", () => {
    fc.assert(
      fc.property(fc.jsonValue({ maxDepth: 4, maxLength: 10 }), (json) => {
        const text = JSON.stringify(json);
        // Oversize text is handled before parsing; skip to avoid noise.
        if (text.length > MAX_BACKUP_BYTES) return true;
        try {
          const parsed = parseBackupFile(text);
          expect(isValidEnvelope(parsed)).toBe(true);
        } catch (err) {
          // Must be a readable, specific error — never an internal TypeError, RangeError, etc.
          expect(err).toBeInstanceOf(Error);
          const msg = err.message;
          expect(typeof msg).toBe("string");
          expect(msg.length).toBeGreaterThan(0);
          // None of these should come from the parser.
          expect(msg).not.toContain("Cannot read properties of");
          expect(msg).not.toContain("undefined");
          expect(msg).not.toContain("JSON.parse");
        }
        return true;
      }),
      { numRuns: 2000, verbose: false },
    );
  });

  test("mutated valid envelopes: always rejected with a specific message, or parses as valid", () => {
    fc.assert(
      fc.property(mutatedEnvelopeArb, (mutated) => {
        const text = JSON.stringify(mutated);
        try {
          const parsed = parseBackupFile(text);
          // If it parses, it must be a valid envelope (some mutations like extra kdf on plain are benign).
          expect(isValidEnvelope(parsed)).toBe(true);
        } catch (err) {
          expect(err).toBeInstanceOf(Error);
          const msg = err.message;
          expect(typeof msg).toBe("string");
          expect(msg.length).toBeGreaterThan(0);
          // Known specific messages the parser emits.
          const known = [
            "not a LifeAdmin backup",
            "Unsupported backup format or version",
            "newer version of LifeAdmin",
            "Backup file is incomplete",
            "Backup file is empty",
            "unsupported key-derivation cost",
            "unreadable key-derivation cost",
            "unsupported key-derivation function",
            "unsupported key-derivation hash",
          ];
          expect(known.some((k) => msg.includes(k))).toBe(true);
        }
        return true;
      }),
      { numRuns: 1000, verbose: false },
    );
  });

  test("oversize input refused by size check, not by parser", () => {
    const huge = "x".repeat(MAX_BACKUP_BYTES + 1);
    expect(() => parseBackupFile(huge)).toThrow("too large to restore");
  });
});