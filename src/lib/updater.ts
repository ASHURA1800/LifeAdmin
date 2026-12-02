/**
 * Manual update checks for the desktop shell.
 *
 * LifeAdmin never checks for updates in the background: this module is only
 * called when the user explicitly presses "Check for updates". It asks Tauri's
 * updater plugin to compare the installed version against the signed release
 * manifest. Nothing is downloaded or installed here — the user installs a new
 * release themselves.
 */

import { isTauri } from "./notify";

export type UpdateCheckResult =
  | { kind: "unavailable" }
  | { kind: "up-to-date"; currentVersion: string }
  | { kind: "available"; currentVersion: string; version: string; notes?: string; date?: string }
  | { kind: "error"; message: string };

function errorMessage(err: unknown): string {
  const raw = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  if (raw.includes("public key") || raw.includes("pubkey") || raw.includes("signature")) {
    return "This build has no update signing key configured, so releases cannot be verified. Download new releases from GitHub.";
  }
  if (
    raw.includes("endpoint") ||
    raw.includes("network") ||
    raw.includes("fetch") ||
    raw.includes("request") ||
    raw.includes("connect")
  ) {
    return "Could not reach the update server. Check your connection and try again.";
  }
  if (raw.includes("updater") && raw.includes("not allowed")) {
    return "Update checks are not permitted in this build. Download new releases from GitHub.";
  }
  return "Update check failed. Download new releases from GitHub.";
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  // Browsers and the installable PWA have no native updater; the service worker
  // handles web updates on its own.
  if (!isTauri()) return { kind: "unavailable" };

  let currentVersion = "";
  try {
    const { getVersion } = await import("@tauri-apps/api/app");
    currentVersion = await getVersion();
  } catch {
    // Version is only used for messaging; never fail the check over it.
  }

  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check();
    if (!update) {
      return { kind: "up-to-date", currentVersion };
    }
    return {
      kind: "available",
      currentVersion,
      version: update.version,
      notes: update.body ?? undefined,
      date: update.date ?? undefined,
    };
  } catch (err) {
    return { kind: "error", message: errorMessage(err) };
  }
}
