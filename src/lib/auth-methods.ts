/**
 * Multiple Sign Methods (Paid Tier Feature)
 *
 * Supports multiple authentication methods for device access:
 * - Password (free tier)
 * - PIN (free tier, 4-6 digits)
 * - Biometric (paid tier, WebAuthn/FIDO2)
 * - Passkey (paid tier, WebAuthn/FIDO2)
 * - QR code (paid tier, device linking)
 */

export type AuthMethod = "password" | "pin" | "biometric" | "passkey" | "qr-code";

export interface AuthMethodConfig {
  method: AuthMethod;
  enabled: boolean;
  required: boolean;
  paidTierOnly: boolean;
  displayName: string;
  description: string;
}

export interface AuthChallenge {
  method: AuthMethod;
  timestamp: number;
  nonce: string;
  expiresAt: number;
}

export interface AuthResult {
  method: AuthMethod;
  success: boolean;
  timestamp: string;
  deviceId: string;
  error?: string;
}

const DEFAULT_AUTH_METHODS: AuthMethodConfig[] = [
  {
    method: "password",
    enabled: true,
    required: false,
    paidTierOnly: false,
    displayName: "Password",
    description: "Standard password authentication (8+ characters)",
  },
  {
    method: "pin",
    enabled: true,
    required: false,
    paidTierOnly: false,
    displayName: "PIN",
    description: "4-6 digit PIN for quick access",
  },
  {
    method: "biometric",
    enabled: false,
    required: false,
    paidTierOnly: true,
    displayName: "Biometric",
    description: "Fingerprint or Face ID (WebAuthn)",
  },
  {
    method: "passkey",
    enabled: false,
    required: false,
    paidTierOnly: true,
    displayName: "Passkey",
    description: "FIDO2 passkey for passwordless login",
  },
  {
    method: "qr-code",
    enabled: false,
    required: false,
    paidTierOnly: true,
    displayName: "QR Code",
    description: "Scan QR code to link and authenticate devices",
  },
];

export class AuthMethodManager {
  private methods: AuthMethodConfig[] = [...DEFAULT_AUTH_METHODS];
  private listeners = new Set<() => void>();

  /** Get all auth methods. */
  getMethods(): AuthMethodConfig[] {
    return [...this.methods];
  }

  /** Get enabled methods. */
  getEnabledMethods(): AuthMethodConfig[] {
    return this.methods.filter((m) => m.enabled);
  }

  /** Get available methods based on paid tier. */
  getAvailableMethods(paidTier: boolean): AuthMethodConfig[] {
    return this.methods.filter((m) => !m.paidTierOnly || paidTier);
  }

  /** Enable/disable a method (paid tier required for paid methods). */
  setMethodEnabled(method: AuthMethod, enabled: boolean, paidTier: boolean): boolean {
    const config = this.methods.find((m) => m.method === method);
    if (!config) return false;

    if (config.paidTierOnly && !paidTier) {
      console.warn(`${config.displayName} requires a paid tier subscription.`);
      return false;
    }

    config.enabled = enabled;
    this.emit();
    return true;
  }

  /** Check if a method is available. */
  isMethodAvailable(method: AuthMethod, paidTier: boolean): boolean {
    const config = this.methods.find((m) => m.method === method);
    if (!config) return false;
    if (config.paidTierOnly && !paidTier) return false;
    return config.enabled;
  }

  /** Generate a challenge for a given auth method. */
  async generateChallenge(method: AuthMethod): Promise<AuthChallenge | null> {
    const config = this.methods.find((m) => m.method === method);
    if (!config || !config.enabled) return null;

    const nonce = generateNonce();
    const now = Date.now();
    return {
      method,
      timestamp: now,
      nonce,
      expiresAt: now + 60 * 1000, // 1 minute
    };
  }

  /** Verify an auth challenge response. */
  async verifyChallenge(challenge: AuthChallenge, response: string): Promise<AuthResult> {
    const deviceId = generateDeviceId();
    const now = new Date().toISOString();

    // Check expiry
    if (Date.now() > challenge.expiresAt) {
      return {
        method: challenge.method,
        success: false,
        timestamp: now,
        deviceId,
        error: "Challenge expired",
      };
    }

    // Method-specific verification
    switch (challenge.method) {
      case "password":
      case "pin":
        // In production, verify against stored hash
        return {
          method: challenge.method,
          success: response.length > 0,
          timestamp: now,
          deviceId,
        };

      case "biometric":
      case "passkey":
        // In production, verify WebAuthn assertion
        return {
          method: challenge.method,
          success: response.length > 0,
          timestamp: now,
          deviceId,
        };

      case "qr-code":
        // In production, verify QR token
        return {
          method: challenge.method,
          success: response.length > 0,
          timestamp: now,
          deviceId,
        };

      default:
        return {
          method: challenge.method,
          success: false,
          timestamp: now,
          deviceId,
          error: "Unsupported method",
        };
    }
  }

  /** Get required methods for a given security level. */
  getRequiredMethods(securityLevel: "low" | "medium" | "high"): AuthMethod[] {
    switch (securityLevel) {
      case "low":
        return ["password"];
      case "medium":
        return ["password", "pin"];
      case "high":
        return ["password", "biometric"];
      default:
        return ["password"];
    }
  }

  /** Subscribe to auth method changes. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function generateDeviceId(): string {
  let id = localStorage.getItem("lifeadmin-device-id");
  if (!id) {
    id = Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15);
    localStorage.setItem("lifeadmin-device-id", id);
  }
  return id;
}

/** Singleton auth method manager instance. */
let _authMethodManager: AuthMethodManager | null = null;

export function getAuthMethodManager(): AuthMethodManager {
  if (!_authMethodManager) {
    _authMethodManager = new AuthMethodManager();
  }
  return _authMethodManager;
}

export function resetAuthMethodManager(): void {
  _authMethodManager = null;
}
