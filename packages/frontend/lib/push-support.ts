/**
 * What a browser can do about the team's push notices, with no browser or
 * network access: testable on its own (push-support.spec.ts). The browser
 * and API side is push-notices.ts.
 */
export const PUSH_EVENTS = ["booked", "cancelled", "rescheduled"] as const;
export type PushEvent = (typeof PUSH_EVENTS)[number];

export interface PushPreferences {
  events: PushEvent[];
  salonWide: boolean;
  showDetails: boolean;
}

export interface PushDevice extends PushPreferences {
  deviceLabel: string | null;
}

export const DEFAULT_PUSH_PREFERENCES: PushPreferences = {
  events: [...PUSH_EVENTS],
  salonWide: false,
  showDetails: false,
};

export const SERVICE_WORKER_URL = "/sw.js";

// ------------------------------------------------------------ pure helpers

export interface BrowserTraits {
  userAgent: string;
  platform?: string;
  maxTouchPoints?: number;
  /** Opened from the home screen / as an installed app. */
  standalone: boolean;
  hasServiceWorker: boolean;
  hasPushManager: boolean;
  hasNotification: boolean;
  /** Notification.permission */
  permission?: "default" | "granted" | "denied";
}

/**
 * What the section can offer on this browser:
 * - ios-home-screen: iPhone/iPad in Safari -- notices only work once KiraRoom
 *   is added to the home screen and opened from there (iOS 16.4+).
 * - unsupported: no web push here at all.
 * - denied: the person blocked notifications for the site.
 * - ready: the switch.
 */
export type PushSupport = "ios-home-screen" | "unsupported" | "denied" | "ready";

export function isIos(t: Pick<BrowserTraits, "userAgent" | "platform" | "maxTouchPoints">): boolean {
  if (/iPad|iPhone|iPod/.test(t.userAgent)) return true;
  // iPadOS asks for the desktop site: it says "Macintosh" but has a touch screen.
  return t.platform === "MacIntel" && (t.maxTouchPoints ?? 0) > 1;
}

export function pushSupport(t: BrowserTraits): PushSupport {
  const capable = t.hasServiceWorker && t.hasPushManager && t.hasNotification;
  if (isIos(t) && (!t.standalone || !capable)) return "ios-home-screen";
  if (!capable) return "unsupported";
  if (t.permission === "denied") return "denied";
  return "ready";
}

/** "iPhone · Safari", "Windows · Chrome": so the person recognises the device. */
export function deviceLabelOf(userAgent: string, platform?: string, maxTouchPoints?: number): string {
  const ua = userAgent || "";
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua) || (platform === "MacIntel" && (maxTouchPoints ?? 0) > 1)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Windows/.test(ua)
          ? "Windows"
          : /Mac OS X|Macintosh/.test(ua)
            ? "Mac"
            : /CrOS/.test(ua)
              ? "Chromebook"
              : /Linux/.test(ua)
                ? "Linux"
                : "";
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /SamsungBrowser\//.test(ua)
      ? "Samsung Internet"
      : /OPR\//.test(ua)
        ? "Opera"
        : /Firefox\/|FxiOS\//.test(ua)
          ? "Firefox"
          : /Chrome\/|CriOS\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : "";
  return [os, browser].filter(Boolean).join(" · ") || "Este dispositivo";
}

/** The server's VAPID public key (base64url) as the bytes subscribe() wants. */
export function base64UrlToBytes(value: string): Uint8Array {
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (value.length % 4)) % 4);
  const raw = typeof atob === "function" ? atob(padded) : Buffer.from(padded, "base64").toString("binary");
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
