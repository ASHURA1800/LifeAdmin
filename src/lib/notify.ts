/**
 * Native notifications. Uses the Tauri notification plugin inside the desktop
 * shell and the Web Notifications API in browsers / installable PWA.
 * Every call fails softly: no notification is never a crash.
 */

export function isTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export function notificationsSupported(): boolean {
  return isTauri() || (typeof window !== "undefined" && "Notification" in window);
}

export function notificationPermission(): "granted" | "denied" | "default" | "unsupported" {
  if (isTauri()) return "granted";
  if (!notificationsSupported()) return "unsupported";
  return Notification.permission;
}

export async function requestNotificationPermission(): Promise<boolean> {
  if (isTauri()) {
    try {
      const plugin = await import("@tauri-apps/plugin-notification");
      let granted = await plugin.isPermissionGranted();
      if (!granted) {
        const result = await plugin.requestPermission();
        granted = result === "granted";
      }
      return granted;
    } catch {
      return false;
    }
  }
  if (!notificationsSupported()) return false;
  if (Notification.permission === "granted") return true;
  try {
    return (await Notification.requestPermission()) === "granted";
  } catch {
    return false;
  }
}

export async function sendNotification(title: string, body: string, tag?: string): Promise<boolean> {
  if (isTauri()) {
    try {
      const plugin = await import("@tauri-apps/plugin-notification");
      const granted = await plugin.isPermissionGranted();
      if (!granted) return false;
      plugin.sendNotification({ title, body });
      return true;
    } catch {
      return false;
    }
  }
  if (!notificationsSupported() || Notification.permission !== "granted") return false;
  try {
    new Notification(title, { body, tag, icon: "/icons/icon-192.png" });
    return true;
  } catch {
    return false;
  }
}
