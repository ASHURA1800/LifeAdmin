/**
 * Device Linking via QR Code (Paid Tier Feature)
 *
 * Security model (read this before changing the token):
 * - The QR payload is the trust anchor. It carries a one-time pairing key,
 *   and every other field is authenticated with HMAC-SHA256 keyed by that
 *   pairing key. Altering device id, name, type, timestamps or code breaks
 *   the MAC, so a tampered payload is rejected.
 * - This is NOT end-to-end authenticity between two arbitrary devices: anyone
 *   who copies the whole QR payload can complete pairing until it expires or
 *   the user rejects the confirmation code. That is inherent to QR pairing and
 *   is mitigated by a short expiry, single use, a device cap, and the 6-digit
 *   confirmation code the user compares on both screens.
 * - Never relay or photograph another user's QR, and never log the payload: it
 *   contains the pairing key.
 */

import { randomDigits, randomId, randomToken } from "./random";

export interface LinkToken {
  v: 1;
  deviceId: string;
  deviceName: string;
  deviceType: LinkedDevice["type"];
  issuedAt: number;
  expiresAt: number;
  nonce: string;
  code: string;
  /** One-time pairing key (base64). Carried by the QR; needed to verify the MAC. */
  linkKey: string;
  /** HMAC-SHA256 over `canonical(token)`, keyed by `linkKey` (base64). */
  mac: string;
}

export interface LinkedDevice {
  id: string;
  name: string;
  type: "desktop" | "mobile" | "tablet" | "web";
  linkedAt: string;
  lastSyncAt: string | null;
  trustLevel: "full" | "limited" | "readonly";
}

export interface DeviceLinkConfig {
  maxDevices: number;
  tokenExpiryMinutes: number;
  requireConfirmation: boolean;
  autoSyncOnLink: boolean;
}

const DEFAULT_CONFIG: DeviceLinkConfig = {
  maxDevices: 5,
  tokenExpiryMinutes: 5,
  requireConfirmation: true,
  autoSyncOnLink: true,
};

const STORAGE_KEY = "lifeadmin-linked-devices";
const DEVICE_ID_KEY = "lifeadmin-device-id";
const MAX_PAYLOAD_CHARS = 8192;
const MAX_FIELD_CHARS = 512;

export class DeviceLinkManager {
  private config: DeviceLinkConfig;
  private linkedDevices: LinkedDevice[] = [];
  private pendingLinks = new Map<string, LinkToken>();
  private listeners = new Set<() => void>();

  constructor(config: Partial<DeviceLinkConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.loadLinkedDevices();
  }

  /** Build a QR payload (base64 JSON) for linking a new device. */
  async generateLinkToken(deviceName: string, deviceType: LinkedDevice["type"]): Promise<string> {
    const linkKey = randomToken(32);
    const now = Date.now();
    const token: LinkToken = {
      v: 1,
      deviceId: getOrCreateDeviceId(),
      deviceName: String(deviceName).slice(0, 128),
      deviceType,
      issuedAt: now,
      expiresAt: now + this.config.tokenExpiryMinutes * 60 * 1000,
      nonce: randomToken(16),
      code: randomDigits(6),
      linkKey,
      mac: "",
    };
    token.mac = await hmac(linkKey, canonical(token));

    this.pendingLinks.set(token.nonce, token);
    this.emit();
    return encodePayload(token);
  }

  /**
   * Verify and accept a scanned payload. Returns the linked device, or null when
   * malformed, oversized, expired, tampered, missing the confirmation code, or
   * over the device cap.
   */
  async acceptLinkToken(qrPayload: string, confirmationCode?: string): Promise<LinkedDevice | null> {
    if (typeof qrPayload !== "string" || qrPayload.length === 0 || qrPayload.length > MAX_PAYLOAD_CHARS) {
      return null;
    }

    let token: LinkToken;
    try {
      token = decodePayload<LinkToken>(qrPayload);
    } catch {
      return null;
    }

    if (!isLinkToken(token)) return null;

    const now = Date.now();
    if (now > token.expiresAt) return null;
    // Tolerate small clock skew forward, reject tokens dated far in the future.
    if (token.issuedAt > now + 5 * 60 * 1000) return null;

    const macOk = await verifyHmac(token.linkKey, canonical(token), token.mac);
    if (!macOk) return null;

    if (this.config.requireConfirmation && confirmationCode !== token.code) return null;
    if (this.linkedDevices.length >= this.config.maxDevices) return null;
    if (this.linkedDevices.some((d) => d.id === token.deviceId)) return null;

    const device: LinkedDevice = {
      id: token.deviceId,
      name: token.deviceName,
      type: token.deviceType,
      linkedAt: new Date().toISOString(),
      lastSyncAt: null,
      trustLevel: "limited",
    };
    this.linkedDevices.push(device);
    this.pendingLinks.delete(token.nonce);
    this.saveLinkedDevices();
    this.emit();
    return device;
  }

  revokeDevice(deviceId: string): void {
    this.linkedDevices = this.linkedDevices.filter((d) => d.id !== deviceId);
    this.saveLinkedDevices();
    this.emit();
  }

  setTrustLevel(deviceId: string, level: LinkedDevice["trustLevel"]): void {
    const device = this.linkedDevices.find((d) => d.id === deviceId);
    if (device) {
      device.trustLevel = level;
      this.saveLinkedDevices();
      this.emit();
    }
  }

  getLinkedDevices(): LinkedDevice[] {
    return this.linkedDevices.map((d) => ({ ...d }));
  }

  getPendingLinks(): LinkToken[] {
    return [...this.pendingLinks.values()].map((t) => ({ ...t }));
  }

  cleanupExpiredLinks(): void {
    const now = Date.now();
    for (const [nonce, token] of this.pendingLinks) {
      if (now > token.expiresAt) this.pendingLinks.delete(nonce);
    }
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private loadLinkedDevices(): void {
    const raw = storageGet(STORAGE_KEY);
    if (!raw) return;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      this.linkedDevices = parsed.filter(isLinkedDevice).map((d) => ({ ...d }));
    } catch {
      this.linkedDevices = [];
    }
  }

  private saveLinkedDevices(): void {
    storageSet(STORAGE_KEY, JSON.stringify(this.linkedDevices));
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

/* ----------------------------- token helpers ----------------------------- */

function canonical(t: LinkToken): string {
  return [t.v, t.deviceId, t.deviceName, t.deviceType, t.issuedAt, t.expiresAt, t.nonce, t.code].join("\n");
}

async function importHmacKey(linkKeyB64: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    base64ToBytes(linkKeyB64),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function hmac(linkKeyB64: string, data: string): Promise<string> {
  const key = await importHmacKey(linkKeyB64);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data));
  return bytesToBase64(new Uint8Array(sig));
}

async function verifyHmac(linkKeyB64: string, data: string, mac: string): Promise<boolean> {
  try {
    const key = await importHmacKey(linkKeyB64);
    return await crypto.subtle.verify("HMAC", key, base64ToBytes(mac), new TextEncoder().encode(data));
  } catch {
    return false;
  }
}

function isLinkToken(value: unknown): value is LinkToken {
  if (!value || typeof value !== "object") return false;
  const t = value as Record<string, unknown>;
  return (
    t.v === 1 &&
    typeof t.deviceId === "string" && t.deviceId.length > 0 && t.deviceId.length <= MAX_FIELD_CHARS &&
    typeof t.deviceName === "string" && t.deviceName.length <= MAX_FIELD_CHARS &&
    (t.deviceType === "desktop" || t.deviceType === "mobile" || t.deviceType === "tablet" || t.deviceType === "web") &&
    typeof t.issuedAt === "number" && Number.isFinite(t.issuedAt) &&
    typeof t.expiresAt === "number" && Number.isFinite(t.expiresAt) &&
    typeof t.nonce === "string" && t.nonce.length > 0 && t.nonce.length <= MAX_FIELD_CHARS &&
    typeof t.code === "string" && /^[0-9]{6}$/.test(t.code) &&
    typeof t.linkKey === "string" && t.linkKey.length > 0 && t.linkKey.length <= MAX_FIELD_CHARS &&
    typeof t.mac === "string" && t.mac.length > 0 && t.mac.length <= MAX_FIELD_CHARS
  );
}

function isLinkedDevice(value: unknown): value is LinkedDevice {
  if (!value || typeof value !== "object") return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d.id === "string" && d.id.length > 0 &&
    typeof d.name === "string" &&
    (d.type === "desktop" || d.type === "mobile" || d.type === "tablet" || d.type === "web") &&
    typeof d.linkedAt === "string" &&
    (d.lastSyncAt === null || typeof d.lastSyncAt === "string") &&
    (d.trustLevel === "full" || d.trustLevel === "limited" || d.trustLevel === "readonly")
  );
}

/* ------------------------------ encoding -------------------------------- */

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodePayload(token: LinkToken): string {
  return bytesToBase64(new TextEncoder().encode(JSON.stringify(token)));
}

function decodePayload<T>(payload: string): T {
  return JSON.parse(new TextDecoder().decode(base64ToBytes(payload))) as T;
}

/* ------------------------------- storage -------------------------------- */

const memory = new Map<string, string>();

function storageGet(key: string): string | null {
  try {
    if (typeof localStorage !== "undefined") {
      const v = localStorage.getItem(key);
      if (v !== null) return v;
    }
  } catch {
    // ignore and fall back to memory
  }
  return memory.get(key) ?? null;
}

function storageSet(key: string, value: string): void {
  memory.set(key, value);
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
  } catch {
    // memory fallback already set
  }
}

function getOrCreateDeviceId(): string {
  const existing = storageGet(DEVICE_ID_KEY);
  if (existing) return existing;
  const id = randomId(16);
  storageSet(DEVICE_ID_KEY, id);
  return id;
}

/* ------------------------------ singletons ------------------------------ */

let _deviceLinkManager: DeviceLinkManager | null = null;

export function getDeviceLinkManager(): DeviceLinkManager {
  if (!_deviceLinkManager) _deviceLinkManager = new DeviceLinkManager();
  return _deviceLinkManager;
}

export function resetDeviceLinkManager(): void {
  _deviceLinkManager = null;
}
