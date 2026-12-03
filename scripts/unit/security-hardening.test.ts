import { describe, expect, test } from "bun:test";
import { AuthMethodManager } from "../../src/lib/auth-methods";
import { DeviceLinkManager } from "../../src/lib/device-link";
import { ResumableSyncManager, type ChunkInfo } from "../../src/lib/resumable-sync";
import { AuditLog } from "../../src/lib/audit-log";
import { randomDigits, randomId, randomToken } from "../../src/lib/random";

/* ------------------------------- random --------------------------------- */

describe("random helpers", () => {
  test("randomId is 32 hex chars and unpredictable", () => {
    const id = randomId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(randomId()).not.toBe(id);
  });

  test("randomToken and randomDigits produce well-formed values", () => {
    expect(randomToken(32).length).toBeGreaterThan(20);
    expect(randomDigits(6)).toMatch(/^[0-9]{6}$/);
  });

  test("rejects invalid lengths", () => {
    expect(() => randomId(0)).toThrow();
    expect(() => randomDigits(-1)).toThrow();
  });
});

/* ----------------------------- auth methods ------------------------------ */

describe("auth methods fail closed", () => {
  test("a method without a verifier never authenticates", async () => {
    const manager = new AuthMethodManager();
    const challenge = await manager.generateChallenge("password");
    expect(challenge).not.toBeNull();
    const result = await manager.verifyChallenge(challenge!, "anything at all");
    expect(result.success).toBe(false);
    expect(result.error).toContain("No verifier");
  });

  test("verifier decides the outcome", async () => {
    const manager = new AuthMethodManager({
      verifiers: { password: async (_challenge, response) => response === "correct-horse" },
    });
    const challenge = (await manager.generateChallenge("password"))!;
    expect((await manager.verifyChallenge(challenge, "wrong")).success).toBe(false);
    expect((await manager.verifyChallenge(challenge, "correct-horse")).success).toBe(true);
  });

  test("empty response is rejected before the verifier runs", async () => {
    let called = false;
    const manager = new AuthMethodManager({
      verifiers: {
        pin: async () => {
          called = true;
          return true;
        },
      },
    });
    const challenge = (await manager.generateChallenge("pin"))!;
    expect((await manager.verifyChallenge(challenge, "")).success).toBe(false);
    expect(called).toBe(false);
  });

  test("all sign-in methods are free", () => {
    const methods = new AuthMethodManager().getMethods();
    expect(methods.length).toBeGreaterThan(0);
    expect(methods.every((method) => method.paidTierOnly === false)).toBe(true);
  });

  test("a previously paid method can be enabled without a subscription", () => {
    const manager = new AuthMethodManager();
    expect(manager.setMethodEnabled("biometric", true, false)).toBe(true);
    expect(manager.isMethodAvailable("biometric", false)).toBe(true);
  });

  test("expired challenge is rejected", async () => {
    const manager = new AuthMethodManager({
      challengeTtlMs: -1,
      verifiers: { password: async () => true },
    });
    const challenge = (await manager.generateChallenge("password"))!;
    const result = await manager.verifyChallenge(challenge, "anything");
    expect(result.success).toBe(false);
    expect(result.error).toBe("Challenge expired");
  });
});

/* ------------------------------ device link ------------------------------ */

function decodePayload<T>(payload: string): T {
  const binary = atob(payload);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

function encodePayload(value: unknown): string {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

describe("device link tokens are authenticated", () => {
  test("valid token links; tampered, unconfirmed and reused tokens do not", async () => {
    const manager = new DeviceLinkManager({ requireConfirmation: true, maxDevices: 5 });
    const payload = await manager.generateLinkToken("Phone", "mobile");
    const token = decodePayload<Record<string, unknown>>(payload);
    const code = String(token.code);

    // Tampered payload (changed device name) fails the MAC.
    const tampered = { ...token, deviceName: "Attacker" };
    expect(await manager.acceptLinkToken(encodePayload(tampered), code)).toBeNull();

    // Missing / wrong confirmation code is rejected.
    expect(await manager.acceptLinkToken(payload)).toBeNull();
    expect(await manager.acceptLinkToken(payload, "000000")).toBeNull();

    // Correct payload + code links.
    const device = await manager.acceptLinkToken(payload, code);
    expect(device).not.toBeNull();
    expect(device!.name).toBe("Phone");
    expect(device!.type).toBe("mobile");

    // Replaying the same payload is refused.
    expect(await manager.acceptLinkToken(payload, code)).toBeNull();
  });

  test("oversized or malformed payloads are refused", async () => {
    const manager = new DeviceLinkManager({ requireConfirmation: false });
    expect(await manager.acceptLinkToken("x".repeat(9000))).toBeNull();
    expect(await manager.acceptLinkToken("not base64 json")).toBeNull();
  });
});

/* ---------------------------- resumable sync ---------------------------- */

describe("resumable sync chunks cover the file exactly", () => {
  test("chunk offsets and lengths partition the file", async () => {
    const manager = new ResumableSyncManager({ chunkSize: 4, pollIntervalMs: 25 });
    const sent: ChunkInfo[] = [];
    manager.setSyncHandler(async (chunk) => {
      sent.push(chunk);
    });

    const done = await manager.uploadFile("/tmp/file.bin", 10);
    const ordered = done.slice().sort((a, b) => a.chunkIndex - b.chunkIndex);

    expect(ordered.map((c) => c.offset)).toEqual([0, 4, 8]);
    expect(ordered.map((c) => c.length)).toEqual([4, 4, 2]);
    expect(ordered.reduce((sum, c) => sum + c.length, 0)).toBe(10);
    expect(new Set(ordered.map((c) => c.fileKey)).size).toBe(1);

    manager.dispose();
  });

  test("a failing handler eventually marks chunks as errors", async () => {
    const manager = new ResumableSyncManager({
      chunkSize: 4,
      pollIntervalMs: 10,
      maxRetries: 1,
    });
    manager.setSyncHandler(async () => {
      throw new Error("network down");
    });

    const done = await manager.uploadFile("/tmp/file.bin", 4);
    expect(done).toEqual([]);
    manager.dispose();
  });
});

/* -------------------------------- audit log ------------------------------ */

describe("audit log", () => {
  test("records, counts and exports entries", () => {
    const log = new AuditLog();
    log.clear();
    log.record("encryption", "enabled");
    log.record("tier", "upgraded", { detail: "pro" });
    log.record("encryption", "disabled");

    expect(log.list().length).toBe(3);
    expect(log.counts().encryption).toBe(2);
    expect(log.counts().tier).toBe(1);

    const parsed = JSON.parse(log.exportJSON()) as { entries: unknown[] };
    expect(parsed.entries.length).toBe(3);

    const csv = log.exportCSV().split("\n");
    expect(csv[0]).toContain("category");
    expect(csv.length).toBe(4);

    log.clear();
    expect(log.list().length).toBe(0);
  });

  test("escapes quotes in CSV cells", () => {
    const log = new AuditLog();
    log.clear();
    log.record("sync", 'ran "nightly"');
    const csv = log.exportCSV();
    expect(csv).toContain('""nightly""');
  });
});
