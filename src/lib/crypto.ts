/**
 * Zero-Knowledge Encryption (Local Only)
 *
 * This is the core paid-tier feature: LifeAdmin staff cannot read user data.
 * The encryption key is derived from the user's passphrase + a random salt
 * using PBKDF2-HMAC-SHA256 (600,000 iterations). The derived key is held in
 * memory only; the salt and a verifier blob are stored locally. No key ever
 * leaves the device.
 *
 * All encryption/decryption happens locally in the browser/Tauri runtime.
 * Even if data is uploaded to Google Drive or Cloudflare R2, only the
 * encrypted ciphertext is transmitted. LifeAdmin has no access to the key.
 *
 * The derivation cost is versioned. Vaults and backups written before it was
 * recorded used 210,000 iterations, so anything without explicit parameters is
 * read with that cost; new keys use KDF_ITERATIONS and say so in their metadata.
 */

import type { SecurityMeta } from "./types";

/** The cost of every key written before the KDF parameters were recorded. */
export const LEGACY_KDF_ITERATIONS = 210_000;
/** Current cost for new keys (OWASP's PBKDF2-HMAC-SHA256 recommendation). */
export const KDF_ITERATIONS = 600_000;
/** Format version written into the vault security record. */
export const KDF_VERSION = 2;
/**
 * A backup file may declare its own cost so it can be opened years later. Those files are
 * untrusted input: a declaration outside this range is refused before any key is derived,
 * so a crafted file cannot ask for billions of rounds and hang the unlock.
 */
export const MIN_ACCEPTED_KDF_ITERATIONS = 100_000;
export const MAX_KDF_ITERATIONS = 2_000_000;

const VERIFIER = "lifeadmin.vault.v1";

const enc = new TextEncoder();
const dec = new TextDecoder();

export interface KdfParams {
  name: "PBKDF2";
  hash: "SHA-256";
  iterations: number;
}

/** Parameters for a key this build writes. */
export function kdfParams(iterations: number = KDF_ITERATIONS): KdfParams {
  return { name: "PBKDF2", hash: "SHA-256", iterations };
}

/** The cost a stored security record was sealed with; records without metadata used 210k. */
export function iterationsFor(meta: { kdf?: { iterations?: unknown } } | null | undefined): number {
  const value = meta?.kdf?.iterations;
  return typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : LEGACY_KDF_ITERATIONS;
}

/**
 * Validate the KDF metadata declared by an untrusted file. Missing metadata means the legacy
 * cost. Throws with a message meant for the person importing the file.
 */
export function declaredIterations(kdf: unknown): number {
  if (kdf === undefined || kdf === null) return LEGACY_KDF_ITERATIONS;
  if (typeof kdf !== "object" || Array.isArray(kdf)) {
    throw new Error("This backup declares an unreadable key-derivation setting.");
  }
  const params = kdf as Record<string, unknown>;
  if (params.name !== undefined && params.name !== "PBKDF2") {
    throw new Error("This backup uses an unsupported key-derivation function.");
  }
  if (params.hash !== undefined && params.hash !== "SHA-256") {
    throw new Error("This backup uses an unsupported key-derivation hash.");
  }
  const iterations = params.iterations;
  if (typeof iterations !== "number" || !Number.isInteger(iterations)) {
    throw new Error("This backup declares an unreadable key-derivation cost.");
  }
  if (iterations < MIN_ACCEPTED_KDF_ITERATIONS || iterations > MAX_KDF_ITERATIONS) {
    throw new Error(
      `This backup declares an unsupported key-derivation cost (${iterations} iterations).`,
    );
  }
  return iterations;
}

/**
 * True when a stored security record was written by a build that knows a newer vault format. Such a
 * vault cannot be opened here: the passphrase would "fail" for a reason that has nothing to do with
 * the passphrase, so callers must say what actually happened instead.
 */
export function isNewerVaultFormat(meta: SecurityMeta | null | undefined): boolean {
  const version = meta?.version;
  return typeof version === "number" && Number.isFinite(version) && version > KDF_VERSION;
}

/**
 * Fill in the parameters of a security record written by an older build, so every code path can
 * assume the metadata exists. A record with no passphrase stays empty.
 */
export function normalizeSecurityMeta(meta: SecurityMeta | null | undefined): SecurityMeta {
  if (!meta || !meta.salt || !meta.verifier) return { salt: null, verifier: null };
  const iterations = iterationsFor(meta);
  return {
    salt: meta.salt,
    verifier: meta.verifier,
    version: meta.version ?? KDF_VERSION,
    kdf: meta.kdf ?? kdfParams(iterations),
    upgradingFrom: meta.upgradingFrom ?? null,
  };
}

function randomBytes(length: number): Uint8Array {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

export function newSalt(): string {
  return toBase64(randomBytes(16));
}

export async function deriveKey(
  passphrase: string,
  salt: string,
  iterations: number = KDF_ITERATIONS,
): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: fromBase64(salt),
      iterations,
      hash: "SHA-256",
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypt bytes into a self-describing base64 string: iv(12) || ciphertext. */
export async function encryptBytes(key: CryptoKey, bytes: Uint8Array): Promise<string> {
  const iv = randomBytes(12);
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, bytes);
  const out = new Uint8Array(iv.length + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), iv.length);
  return toBase64(out);
}

export async function decryptBytes(key: CryptoKey, payload: string): Promise<Uint8Array> {
  const raw = fromBase64(payload);
  // iv(12) + at least a GCM authentication tag(16); anything shorter is corrupt input.
  if (raw.length < 28) throw new Error("Encrypted data is corrupted.");
  const iv = raw.subarray(0, 12);
  const data = raw.subarray(12);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, data);
  return new Uint8Array(plain);
}

export async function encryptText(key: CryptoKey, text: string): Promise<string> {
  return encryptBytes(key, enc.encode(text));
}

export async function decryptText(key: CryptoKey, payload: string): Promise<string> {
  return dec.decode(await decryptBytes(key, payload));
}

export async function encryptJSON(key: CryptoKey, value: unknown): Promise<string> {
  return encryptText(key, JSON.stringify(value));
}

export async function decryptJSON<T>(key: CryptoKey, payload: string): Promise<T> {
  return JSON.parse(await decryptText(key, payload)) as T;
}

export async function encryptBlob(key: CryptoKey, blob: Blob): Promise<Blob> {
  const packed = await encryptBytes(key, new Uint8Array(await blob.arrayBuffer()));
  return new Blob([packed], { type: "application/octet-stream" });
}

export async function decryptBlob(key: CryptoKey, blob: Blob, mime: string): Promise<Blob> {
  const bytes = await decryptBytes(key, await blob.text());
  return new Blob([bytes], { type: mime });
}

export function createVerifier(key: CryptoKey): Promise<string> {
  return encryptText(key, VERIFIER);
}

export async function verifyKey(key: CryptoKey, verifier: string): Promise<boolean> {
  try {
    return (await decryptText(key, verifier)) === VERIFIER;
  } catch {
    return false;
  }
}

/** Passphrase strength feedback for the setup screen (no external service). */
export function passphraseScore(passphrase: string): { score: number; label: string } {
  let score = 0;
  if (passphrase.length >= 8) score++;
  if (passphrase.length >= 12) score++;
  if (/[a-z]/.test(passphrase) && /[A-Z]/.test(passphrase)) score++;
  if (/\d/.test(passphrase)) score++;
  if (/[^A-Za-z0-9]/.test(passphrase)) score++;
  const label = ["Too short", "Weak", "Fair", "Good", "Strong", "Very strong"][Math.min(score, 5)];
  return { score: Math.min(score, 5), label };
}
