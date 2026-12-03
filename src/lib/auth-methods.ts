/**
 * Multiple Sign Methods (Paid Tier Feature)
 *
 * A registry of the auth methods the app can offer, plus the challenge/response
 * plumbing around them. This module deliberately does NOT implement password or
 * biometric verification itself: each method must be backed by a `verifier`
 * callback supplied by the caller (e.g. comparing against the vault verifier, or
 * a WebAuthn assertion). A method with no verifier fails closed.
 */

import { randomId, randomToken } from "./random";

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

/** Returns true only when `response` validly answers `challenge` for `method`. */
export type AuthVerifier = (challenge: AuthChallenge, response: string) => Promise<boolean>;

export interface AuthMethodManagerOptions {
  verifiers?: Partial<Record<AuthMethod, AuthVerifier>>;
  challengeTtlMs?: number;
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
    paidTierOnly: false,
    displayName: "Biometric",
    description: "Fingerprint or Face ID (WebAuthn)",
  },
  {
    method: "passkey",
    enabled: false,
    required: false,
    paidTierOnly: false,
    displayName: "Passkey",
    description: "FIDO2 passkey for passwordless login",
  },
  {
    method: "qr-code",
    enabled: false,
    required: false,
    paidTierOnly: false,
    displayName: "QR Code",
    description: "Scan QR code to link and authenticate devices",
  },
];

const DEFAULT_CHALLENGE_TTL_MS = 60 * 1000;

export class AuthMethodManager {
  private methods: AuthMethodConfig[];
  private verifiers: Partial<Record<AuthMethod, AuthVerifier>>;
  private challengeTtlMs: number;
  private listeners = new Set<() => void>();

  constructor(options: AuthMethodManagerOptions = {}) {
    this.methods = DEFAULT_AUTH_METHODS.map((m) => ({ ...m }));
    this.verifiers = options.verifiers ? { ...options.verifiers } : {};
    this.challengeTtlMs = options.challengeTtlMs ?? DEFAULT_CHALLENGE_TTL_MS;
  }

  /** Attach or replace the verifier for a method. */
  setVerifier(method: AuthMethod, verifier: AuthVerifier | null): void {
    if (verifier) this.verifiers[method] = verifier;
    else delete this.verifiers[method];
    this.emit();
  }

  getMethods(): AuthMethodConfig[] {
    return this.methods.map((m) => ({ ...m }));
  }

  getEnabledMethods(): AuthMethodConfig[] {
    return this.methods.filter((m) => m.enabled).map((m) => ({ ...m }));
  }

  getAvailableMethods(paidTier: boolean): AuthMethodConfig[] {
    return this.methods.filter((m) => !m.paidTierOnly || paidTier).map((m) => ({ ...m }));
  }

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

  isMethodAvailable(method: AuthMethod, paidTier: boolean): boolean {
    const config = this.methods.find((m) => m.method === method);
    if (!config) return false;
    if (config.paidTierOnly && !paidTier) return false;
    return config.enabled;
  }

  async generateChallenge(method: AuthMethod): Promise<AuthChallenge | null> {
    const config = this.methods.find((m) => m.method === method);
    if (!config || !config.enabled) return null;
    const now = Date.now();
    return {
      method,
      timestamp: now,
      nonce: randomToken(16),
      expiresAt: now + this.challengeTtlMs,
    };
  }

  /**
   * Verify a response against a challenge. Fails closed: a method with no
   * configured verifier never succeeds, so this can never be used as a
   * passthrough "any non-empty string authenticates" check.
   */
  async verifyChallenge(challenge: AuthChallenge, response: string): Promise<AuthResult> {
    const deviceId = getOrCreateDeviceId();
    const now = new Date().toISOString();
    const denied = (error: string): AuthResult => ({
      method: challenge.method,
      success: false,
      timestamp: now,
      deviceId,
      error,
    });

    if (Date.now() > challenge.expiresAt) return denied("Challenge expired");

    const verifier = this.verifiers[challenge.method];
    if (!verifier) return denied(`No verifier configured for ${challenge.method}`);

    if (typeof response !== "string" || response.length === 0) {
      return denied("Empty response");
    }

    try {
      const ok = await verifier(challenge, response);
      return ok
        ? { method: challenge.method, success: true, timestamp: now, deviceId }
        : denied("Invalid credentials");
    } catch {
      return denied("Verification failed");
    }
  }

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

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}

function getOrCreateDeviceId(): string {
  const key = "lifeadmin-device-id";
  try {
    if (typeof localStorage !== "undefined") {
      const existing = localStorage.getItem(key);
      if (existing) return existing;
      const id = randomId(16);
      localStorage.setItem(key, id);
      return id;
    }
  } catch {
    // fall through to an ephemeral id
  }
  return randomId(16);
}
