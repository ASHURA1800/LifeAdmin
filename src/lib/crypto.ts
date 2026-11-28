/**
 * Vault encryption: AES-GCM 256 with a PBKDF2-SHA256 key derived from the
 * user's passphrase. The derived key is held in memory only; the salt and a
 * verifier blob are stored locally. No key ever leaves the device.
 */

const PBKDF2_ITERATIONS = 210_000;
const VERIFIER = "lifeadmin.vault.v1";

const enc = new TextEncoder();
const dec = new TextDecoder();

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

export async function deriveKey(passphrase: string, salt: string): Promise<CryptoKey> {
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
      iterations: PBKDF2_ITERATIONS,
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
