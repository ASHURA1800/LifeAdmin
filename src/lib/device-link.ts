/**
 * Device Linking via QR Code (Paid Tier Feature)
 *
 * Allows linking multiple devices by scanning a QR code displayed on one device.
 * The QR code contains an encrypted link token that the other device uses to
 * establish a secure sync channel.
 *
 * Free tier: manual device pairing via code entry
 * Paid tier: QR code scanning + automatic sync setup
 */

export interface LinkToken {
  deviceId: string;
  deviceName: string;
  timestamp: number;
  expiresAt: number;
  encryptedPayload: string;
  signature: string;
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

export class DeviceLinkManager {
  private config: DeviceLinkConfig;
  private linkedDevices: LinkedDevice[] = [];
  private pendingLinks = new Map<string, LinkToken>();
  private listeners = new Set<() => void>();

  constructor(config: Partial<DeviceLinkConfig> = {}) {
    this.config = { ...DEFAULT_CONFIG, ...config };
    this.loadLinkedDevices();
  }

  /** Generate a QR code payload for linking a new device. */
  async generateLinkToken(deviceName: string, deviceType: LinkedDevice["type"]): Promise<string> {
    const now = Date.now();
    const token: LinkToken = {
      deviceId: generateDeviceId(),
      deviceName,
      timestamp: now,
      expiresAt: now + this.config.tokenExpiryMinutes * 60 * 1000,
      encryptedPayload: await this.encryptPayload(deviceName, deviceType),
      signature: "", // Will be filled below
    };
    token.signature = await this.signToken(token);

    this.pendingLinks.set(token.deviceId, token);
    this.emit();

    // Return a base64-encoded JSON payload for QR code generation
    return btoa(JSON.stringify(token));
  }

  /** Verify and accept a scanned link token from another device. */
  async acceptLinkToken(qrPayload: string): Promise<LinkedDevice | null> {
    try {
      const token: LinkToken = JSON.parse(atob(qrPayload));

      // Check expiry
      if (Date.now() > token.expiresAt) {
        console.warn("Link token has expired.");
        return null;
      }

      // Verify signature
      const valid = await this.verifyTokenSignature(token);
      if (!valid) {
        console.warn("Invalid link token signature.");
        return null;
      }

      // Check device limit
      if (this.linkedDevices.length >= this.config.maxDevices) {
        console.warn(`Maximum device limit (${this.config.maxDevices}) reached.`);
        return null;
      }

      // Check if device already linked
      if (this.linkedDevices.some((d) => d.id === token.deviceId)) {
        console.warn("Device already linked.");
        return null;
      }

      const newDevice: LinkedDevice = {
        id: token.deviceId,
        name: token.deviceName,
        type: "mobile", // Default; will be updated
        linkedAt: new Date().toISOString(),
        lastSyncAt: null,
        trustLevel: "limited",
      };

      this.linkedDevices.push(newDevice);
      this.saveLinkedDevices();
      this.emit();

      return newDevice;
    } catch (error) {
      console.error("Failed to accept link token:", error);
      return null;
    }
  }

  /** Revoke a linked device's access. */
  revokeDevice(deviceId: string): void {
    this.linkedDevices = this.linkedDevices.filter((d) => d.id !== deviceId);
    this.saveLinkedDevices();
    this.emit();
  }

  /** Update a device's trust level. */
  setTrustLevel(deviceId: string, level: LinkedDevice["trustLevel"]): void {
    const device = this.linkedDevices.find((d) => d.id === deviceId);
    if (device) {
      device.trustLevel = level;
      this.saveLinkedDevices();
      this.emit();
    }
  }

  /** Get all linked devices. */
  getLinkedDevices(): LinkedDevice[] {
    return [...this.linkedDevices];
  }

  /** Get pending link tokens. */
  getPendingLinks(): LinkToken[] {
    return [...this.pendingLinks.values()];
  }

  /** Clean up expired pending links. */
  cleanupExpiredLinks(): void {
    const now = Date.now();
    for (const [id, token] of this.pendingLinks) {
      if (now > token.expiresAt) {
        this.pendingLinks.delete(id);
      }
    }
    this.emit();
  }

  /** Subscribe to device link changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async encryptPayload(deviceName: string, deviceType: string): Promise<string> {
    // In production, this would use the zero-knowledge encryption key
    // For now, return a simple base64-encoded payload
    const payload = JSON.stringify({ name: deviceName, type: deviceType, nonce: generateId() });
    return btoa(payload);
  }

  private async signToken(token: LinkToken): Promise<string> {
    // In production, this would use HMAC with the device's secret key
    // For now, return a simple hash
    const data = `${token.deviceId}:${token.timestamp}:${token.expiresAt}`;
    const encoder = new TextEncoder();
    const hash = await crypto.subtle.digest("SHA-256", encoder.encode(data));
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }

  private async verifyTokenSignature(token: LinkToken): Promise<boolean> {
    const expected = await this.signToken(token);
    return expected === token.signature;
  }

  private loadLinkedDevices(): void {
    try {
      const stored = localStorage.getItem("lifeadmin-linked-devices");
      if (stored) {
        this.linkedDevices = JSON.parse(stored);
      }
    } catch {
      this.linkedDevices = [];
    }
  }

  private saveLinkedDevices(): void {
    localStorage.setItem("lifeadmin-linked-devices", JSON.stringify(this.linkedDevices));
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

function generateDeviceId(): string {
  let id = localStorage.getItem("lifeadmin-device-id");
  if (!id) {
    id = generateId();
    localStorage.setItem("lifeadmin-device-id", id);
  }
  return id;
}

function generateId(): string {
  return Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
}

/** Singleton device link manager instance. */
let _deviceLinkManager: DeviceLinkManager | null = null;

export function getDeviceLinkManager(): DeviceLinkManager {
  if (!_deviceLinkManager) {
    _deviceLinkManager = new DeviceLinkManager();
  }
  return _deviceLinkManager;
}

export function resetDeviceLinkManager(): void {
  _deviceLinkManager = null;
}
