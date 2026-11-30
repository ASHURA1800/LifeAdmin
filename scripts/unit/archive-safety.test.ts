import { describe, expect, test } from "bun:test";
import { openEnvelope, type BackupPayload } from "../../src/lib/archive";
import { safeDownloadName } from "../../src/lib/files";

/** The smallest payload validatePayload accepts, so a test can add one hostile record. */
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

function envelope(data: Record<string, unknown>) {
  return {
    format: "lifeadmin-backup" as const,
    version: 1 as const,
    encrypted: false as const,
    exportedAt: "",
    data: data as unknown as BackupPayload,
  };
}

function nest(depth: number): Record<string, unknown> {
  let node: Record<string, unknown> = { leaf: "x" };
  for (let i = 0; i < depth; i++) node = { level: node };
  return node;
}

describe("backup validation", () => {
  test("refuses a record nested past the depth limit instead of skipping the check", async () => {
    const payload = basePayload();
    payload.bills = [{ id: "bill-deep", meta: nest(12) }];
    await expect(openEnvelope(envelope(payload))).rejects.toThrow("nested too deeply");
  });

  test("still refuses prototype keys at any depth", async () => {
    const payload = basePayload();
    // JSON.parse gives __proto__ as an own property, the way a hostile file arrives.
    const host = JSON.parse('{"meta":{"__proto__":{"polluted":true}}}') as Record<string, unknown>;
    payload.bills = [{ id: "bill-proto", ...host }];
    await expect(openEnvelope(envelope(payload))).rejects.toThrow("unsafe field name");
  });
});

describe("download names", () => {
  test("a stored file name cannot carry a path", () => {
    const name = safeDownloadName("../../.config/autostart/evil.pdf");
    expect(name).not.toContain("/");
    expect(name).not.toContain("\\");
    expect(name.startsWith(".")).toBe(false);
  });

  test("strips control characters and keeps ordinary names", () => {
    expect(safeDownloadName("Invoice\u0000\u001f.pdf")).toBe("Invoice__.pdf");
    expect(safeDownloadName("receipt.png")).toBe("receipt.png");
  });

  test("falls back to a plain name when nothing is left", () => {
    expect(safeDownloadName("")).toBe("lifeadmin-document");
    expect(safeDownloadName("...")).toBe("lifeadmin-document");
  });
});
