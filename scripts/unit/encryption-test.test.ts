import { describe, expect, test } from "bun:test";
import {
  deriveKey,
  encryptBytes,
  decryptBytes,
  encryptJSON,
  decryptJSON,
  encryptBlob,
  decryptBlob,
  KDF_ITERATIONS,
  KDF_VERSION,
  LEGACY_KDF_ITERATIONS,
  newSalt,
  normalizeSecurityMeta,
  iterationsFor,
  createVerifier,
  verifyKey,
} from "../../src/lib/crypto";

const PASS = "test-passphrase-123!"; // 20 chars, meets 8-char minimum
const WRONG_PASS = "wrong-passphrase-456!";

describe("zero-knowledge encryption", () => {
  test("round-trip encrypt bytes → decrypt bytes", async () => {
    const salt = newSalt();
    const key = await deriveKey(PASS, salt, KDF_ITERATIONS);
    const original = new TextEncoder().encode("Hello, Zero-Knowledge World!");
    const encryptedB64 = await encryptBytes(key, original);
    const decrypted = await decryptBytes(key, encryptedB64);
    expect(new TextDecoder().decode(decrypted)).toBe("Hello, Zero-Knowledge World!");
  });

  test("round-trip encrypt JSON → decrypt JSON", async () => {
    const salt = newSalt();
    const key = await deriveKey(PASS, salt, KDF_ITERATIONS);
    const original = { documents: [], vault: [], settings: { currency: "USD" } };
    const encryptedB64 = await encryptJSON(key, original);
    const decrypted = await decryptJSON<{ documents: unknown; vault: unknown; settings: { currency: string } }>(key, encryptedB64);
    expect(decrypted.settings.currency).toBe("USD");
    expect(decrypted.documents).toEqual(original.documents);
  });

  test("encrypt blob → decrypt blob preserves content", async () => {
    const salt = newSalt();
    const key = await deriveKey(PASS, salt, KDF_ITERATIONS);
    const blob = new Blob(["test blob content"], { type: "application/pdf" });
    const encryptedBlob = await encryptBlob(key, blob);
    const decryptedBlob = await decryptBlob(key, encryptedBlob, "application/pdf");
    const decryptedText = await new Response(decryptedBlob).text();
    expect(decryptedText).toBe("test blob content");
  });

  test("wrong passphrase fails verification", async () => {
    const salt = newSalt();
    const key = await deriveKey(PASS, salt, KDF_ITERATIONS);
    const verifier = await createVerifier(key);
    const verified = await verifyKey(key, verifier);
    expect(verified).toBe(true);

    const wrongKey = await deriveKey(WRONG_PASS, salt, KDF_ITERATIONS);
    const wrongVerified = await verifyKey(wrongKey, verifier);
    expect(wrongVerified).toBe(false);
  });

  test("backup export/import with encrypted data", async () => {
    const salt = newSalt();
    const key = await deriveKey(PASS, salt, KDF_ITERATIONS);

    const vaultItem = {
      id: "vault-1",
      title: "Test Secret",
      kind: "identity",
      holder: "John Doe",
      reference: "123-45-6789",
      issuer: "Test Issuer",
      issuedOn: null,
      expiresOn: null,
      notes: "Test notes",
      fields: [{ id: "field-1", label: "SSN", value: "123-45-6789", secret: true }],
      documentId: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    const ciphertext = await encryptJSON(key, vaultItem);
    const decrypted = await decryptJSON<typeof vaultItem>(key, ciphertext);
    expect(decrypted.title).toBe("Test Secret");
    expect(decrypted.kind).toBe("identity");
    expect(decrypted.fields[0].value).toBe("123-45-6789");
  });

  test("KDF versioning across iterations", async () => {
    // Test that legacy 210k cost works
    const legacySalt = newSalt();
    const legacyKey = await deriveKey(PASS, legacySalt, LEGACY_KDF_ITERATIONS);
    const legacyCiphertext = await encryptJSON(legacyKey, { test: "data" });
    const decrypted = await decryptJSON<{ test: string }>(legacyKey, legacyCiphertext);
    expect(decrypted.test).toBe("data");

    // New key at 600k cost
    const newSaltValue = newSalt();
    const newKey = await deriveKey(PASS, newSaltValue, KDF_ITERATIONS);
    const newCiphertext = await encryptJSON(newKey, { test: "new-data" });
    const newDecrypted = await decryptJSON<{ test: string }>(newKey, newCiphertext);
    expect(newDecrypted.test).toBe("new-data");
  });

  test("KDF version is recorded correctly", () => {
    const meta = { salt: "c2FsdA==", verifier: "dmVyaWZpZXI=", version: 2, kdf: { name: "PBKDF2", hash: "SHA-256", iterations: KDF_ITERATIONS } };
    expect(normalizeSecurityMeta(meta).version).toBe(2);
    expect(normalizeSecurityMeta(meta).kdf?.iterations).toBe(KDF_ITERATIONS);
  });

  test("KDF iterations range validation", () => {
    // Legacy 210k is within range
    expect(LEGACY_KDF_ITERATIONS).toBeGreaterThanOrEqual(100_000);
    expect(LEGACY_KDF_ITERATIONS).toBeLessThanOrEqual(2_000_000);
    // Current 600k is within range
    expect(KDF_ITERATIONS).toBeGreaterThanOrEqual(100_000);
    expect(KDF_ITERATIONS).toBeLessThanOrEqual(2_000_000);
  });
});