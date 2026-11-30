import { describe, expect, test } from "bun:test";
import {
  LEGACY_KDF_ITERATIONS,
  KDF_ITERATIONS,
  MAX_KDF_ITERATIONS,
  MIN_ACCEPTED_KDF_ITERATIONS,
  decryptJSON,
  deriveKey,
  encryptJSON,
  isNewerVaultFormat,
  iterationsFor,
  kdfParams,
  newSalt,
  normalizeSecurityMeta,
} from "../../src/lib/crypto";
import { openEnvelope, parseBackupFile, sealEnvelope, type BackupEnvelope } from "../../src/lib/archive";

const PASS = "a legacy vault passphrase";

/** The smallest payload validatePayload accepts, so a fixture only differs in its KDF metadata. */
function basePayload(): Record<string, unknown> {
  return {
    documents: [],
    reminders: [],
    subscriptions: [],
    bills: [],
    warranties: [],
    vault: [],
    blobs: [],
    settings: { currency: "USD" },
  };
}

/** A backup as the build before KDF versioning wrote it: salt + ciphertext, no parameters. */
async function legacyEnvelope(iterations = LEGACY_KDF_ITERATIONS): Promise<BackupEnvelope> {
  const salt = newSalt();
  const key = await deriveKey(PASS, salt, iterations);
  return {
    format: "lifeadmin-backup",
    version: 1,
    encrypted: true,
    exportedAt: "",
    salt,
    payload: await encryptJSON(key, basePayload()),
  } as BackupEnvelope;
}

const declared = (iterations: unknown) =>
  JSON.stringify({
    format: "lifeadmin-backup",
    version: 1,
    encrypted: true,
    exportedAt: "",
    salt: "AAAAAAAAAAAAAAAAAAAAAA==",
    payload: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==",
    kdf: { name: "PBKDF2", hash: "SHA-256", iterations },
  });

describe("backups written before the KDF was versioned", () => {
  test("open at the 210k cost they were sealed with", async () => {
    const envelope = await legacyEnvelope();
    expect("kdf" in envelope).toBe(false);
    const payload = await openEnvelope(envelope, PASS);
    expect(payload.documents).toEqual([]);
  });

  test("honour a declared cost that differs from the legacy default", async () => {
    const salt = newSalt();
    const key = await deriveKey(PASS, salt, MIN_ACCEPTED_KDF_ITERATIONS);
    const text = JSON.stringify({
      format: "lifeadmin-backup",
      version: 1,
      encrypted: true,
      exportedAt: "",
      salt,
      kdf: kdfParams(MIN_ACCEPTED_KDF_ITERATIONS),
      payload: await encryptJSON(key, basePayload()),
    });
    // The declared cost is believed: this opens only because it is derived at 100k, not 210k.
    const parsed = parseBackupFile(text);
    await expect(openEnvelope(parsed, PASS)).resolves.toBeDefined();
  });
});

describe("backups written now", () => {
  test("declare the current cost and reopen", async () => {
    const envelope = await sealEnvelope(basePayload(), PASS);
    expect(envelope.kdf?.iterations).toBe(KDF_ITERATIONS);
    const parsed = parseBackupFile(JSON.stringify(envelope));
    expect(parsed.encrypted && parsed.kdf?.iterations).toBe(KDF_ITERATIONS);
    await expect(openEnvelope(parsed, PASS)).resolves.toBeDefined();
  });

  test("a file sealed at one cost cannot be opened at another", async () => {
    const legacy = await legacyEnvelope();
    const wrongKey = await deriveKey(PASS, legacy.salt!, KDF_ITERATIONS);
    // The ciphertext is authentic only for the 210k key; the 600k key must be refused, not garbled.
    const sealed = legacy as Extract<BackupEnvelope, { encrypted: true }>;
    await expect(decryptJSON(wrongKey, sealed.payload)).rejects.toThrow();
  });
});

describe("a declared derivation cost is untrusted input", () => {
  test("refuses an absurd cost before deriving anything", () => {
    expect(() => parseBackupFile(declared(MAX_KDF_ITERATIONS + 1))).toThrow(
      /unsupported key-derivation cost/,
    );
    expect(() => parseBackupFile(declared(5_000_000_000))).toThrow(/unsupported key-derivation cost/);
    expect(() => parseBackupFile(declared(1))).toThrow(/unsupported key-derivation cost/);
  });

  test("refuses a cost that is not a whole number", () => {
    for (const value of ["600000", null, 600_000.5, true]) {
      expect(() => parseBackupFile(declared(value))).toThrow(
        /unreadable key-derivation cost|unsupported key-derivation/,
      );
    }
  });

  test("refuses an unknown algorithm or hash", () => {
    const envelope = JSON.parse(declared(KDF_ITERATIONS));
    expect(() =>
      parseBackupFile(JSON.stringify({ ...envelope, kdf: { ...envelope.kdf, name: "scrypt" } })),
    ).toThrow(/unsupported key-derivation function/);
    expect(() =>
      parseBackupFile(JSON.stringify({ ...envelope, kdf: { ...envelope.kdf, hash: "SHA-1" } })),
    ).toThrow(/unsupported key-derivation hash/);
  });

  test("accepts the upper bound itself", () => {
    const parsed = parseBackupFile(declared(MAX_KDF_ITERATIONS));
    expect(parsed.encrypted && parsed.kdf?.iterations).toBe(MAX_KDF_ITERATIONS);
  });
});

describe("formats newer than this build", () => {
  test("a vault record from a newer build is recognised", () => {
    expect(isNewerVaultFormat({ salt: "a", verifier: "b", version: 3 })).toBe(true);
    expect(isNewerVaultFormat({ salt: "a", verifier: "b", version: 2 })).toBe(false);
    expect(isNewerVaultFormat({ salt: "a", verifier: "b" })).toBe(false);
    expect(isNewerVaultFormat(null)).toBe(false);
  });

  test("a backup from a newer build says so instead of blaming the file", () => {
    const newer = JSON.stringify({ format: "lifeadmin-backup", version: 2, encrypted: false, data: {} });
    expect(() => parseBackupFile(newer)).toThrow(/newer version of LifeAdmin/);
  });

  test("an unusable version number still gets the generic message", () => {
    for (const version of [0, "1"]) {
      expect(() =>
        parseBackupFile(JSON.stringify({ format: "lifeadmin-backup", version, encrypted: false, data: {} })),
      ).toThrow(/Unsupported backup format or version/);
    }
  });
});

describe("vault security records", () => {
  test("a record written before versioning is read at 210k", () => {
    const legacy = { salt: "c2FsdA==", verifier: "dmVyaWZpZXI=" };
    expect(iterationsFor(legacy)).toBe(LEGACY_KDF_ITERATIONS);
    const normalized = normalizeSecurityMeta(legacy);
    expect(normalized.kdf?.iterations).toBe(LEGACY_KDF_ITERATIONS);
    expect(normalized.upgradingFrom).toBeNull();
    expect(normalized.version).toBe(2);
  });

  test("an upgraded record keeps its own cost and an in-flight upgrade marker", () => {
    const upgraded = {
      salt: "c2FsdA==",
      verifier: "dmVyaWZpZXI=",
      version: 2,
      kdf: kdfParams(),
      upgradingFrom: { salt: "b2xk", verifier: "b2xk", iterations: LEGACY_KDF_ITERATIONS },
    };
    expect(iterationsFor(upgraded)).toBe(KDF_ITERATIONS);
    const normalized = normalizeSecurityMeta(upgraded);
    expect(normalized.kdf?.iterations).toBe(KDF_ITERATIONS);
    expect(normalized.upgradingFrom?.iterations).toBe(LEGACY_KDF_ITERATIONS);
  });

  test("an empty or unlocked record stays empty", () => {
    expect(normalizeSecurityMeta({ salt: null, verifier: null })).toEqual({ salt: null, verifier: null });
    expect(normalizeSecurityMeta(null)).toEqual({ salt: null, verifier: null });
  });
});
