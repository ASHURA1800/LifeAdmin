/**
 * Cryptographically strong random helpers.
 *
 * Device ids, nonces and pairing secrets must not come from Math.random():
 * its output is predictable from a few samples. Everything here uses the
 * WebCrypto CSPRNG (crypto.getRandomValues).
 */

export function randomBytes(length: number): Uint8Array {
  if (!Number.isInteger(length) || length <= 0) {
    throw new Error("randomBytes length must be a positive integer");
  }
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/** Lower-case hex id, `bytes * 2` characters long. Safe for ids, not for secrets. */
export function randomId(bytes = 16): string {
  return Array.from(randomBytes(bytes))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Base64 secret from the CSPRNG. Use for keys, nonces and pairing secrets. */
export function randomToken(bytes = 32): string {
  return toBase64(randomBytes(bytes));
}

/**
 * Human-friendly numeric code (e.g. a pairing confirmation code). Not a secret:
 * `% 10` introduces a slight modulo bias, which is irrelevant for a short,
 * user-compared display value.
 */
export function randomDigits(count: number): string {
  if (!Number.isInteger(count) || count <= 0) {
    throw new Error("randomDigits count must be a positive integer");
  }
  let out = "";
  for (const byte of randomBytes(count)) out += (byte % 10).toString();
  return out;
}
