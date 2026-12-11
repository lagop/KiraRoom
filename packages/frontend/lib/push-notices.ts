/**
 * «Avisos en este dispositivo»: web push for the salon team (new booking,
 * cancellation, change of time). The browser side -- the service worker
 * (public/sw.js), the permission, the subscription -- and the API calls
 * (backend src/push, under /auth/push because the session cookie only goes
 * to /auth/*).
 *
 * The worker is registered only when someone turns notices on, and removed
 * when they turn them off.
 */
import apiClient from "./api";
import {
  base64UrlToBytes,
  deviceLabelOf,
  SERVICE_WORKER_URL,
  type BrowserTraits,
  type PushDevice,
  type PushPreferences,
} from "./push-support";

export * from "./push-support";

function sameBytes(a: ArrayBuffer | null | undefined, b: Uint8Array): boolean {
  if (!a) return false;
  const x = new Uint8Array(a);
  return x.length === b.length && x.every((v, i) => v === b[i]);
}

// ------------------------------------------------------------ API

export async function getPushConfig(): Promise<{ enabled: boolean; publicKey: string | null }> {
  return apiClient.request("/auth/push/config");
}

async function currentDevice(endpoint: string): Promise<PushDevice | null> {
  const res = await apiClient.request<{ subscription: PushDevice | null }>("/auth/push/subscriptions/current", {
    method: "POST",
    body: JSON.stringify({ endpoint }),
  });
  return res?.subscription ?? null;
}

async function saveDevice(subscription: PushSubscription, prefs: PushPreferences): Promise<PushDevice> {
  const json = subscription.toJSON();
  const res = await apiClient.request<{ subscription: PushDevice }>("/auth/push/subscriptions", {
    method: "PUT",
    body: JSON.stringify({
      endpoint: json.endpoint,
      keys: { p256dh: json.keys?.p256dh, auth: json.keys?.auth },
      deviceLabel: deviceLabelOf(navigator.userAgent, navigator.platform, navigator.maxTouchPoints),
      ...prefs,
    }),
  });
  return res.subscription;
}

// ------------------------------------------------------------ browser

export function browserTraits(): BrowserTraits {
  const nav = navigator as Navigator & { standalone?: boolean };
  return {
    userAgent: nav.userAgent,
    platform: nav.platform,
    maxTouchPoints: nav.maxTouchPoints,
    standalone:
      nav.standalone === true ||
      (typeof window.matchMedia === "function" && window.matchMedia("(display-mode: standalone)").matches),
    hasServiceWorker: "serviceWorker" in nav,
    hasPushManager: "PushManager" in window,
    hasNotification: "Notification" in window,
    permission: "Notification" in window ? Notification.permission : undefined,
  };
}

/** This browser's push subscription, without registering anything. */
async function existingSubscription(): Promise<PushSubscription | null> {
  if (!("serviceWorker" in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration("/");
  if (!registration || !registration.active?.scriptURL.endsWith(SERVICE_WORKER_URL)) return null;
  return registration.pushManager.getSubscription();
}

/** Whether this device gets notices from the signed-in account, and with which choices. */
export async function loadThisDevice(): Promise<PushDevice | null> {
  if (typeof Notification === "undefined" || Notification.permission !== "granted") return null;
  const subscription = await existingSubscription();
  return subscription ? currentDevice(subscription.endpoint) : null;
}

export class PushPermissionError extends Error {
  constructor(public readonly permission: NotificationPermission) {
    super(permission === "denied" ? "denied" : "dismissed");
  }
}

/**
 * Turns notices on: asks for permission (first, while the tap still counts
 * as the person's gesture -- Safari requires it), registers the worker,
 * subscribes with the server's key and saves the device.
 */
export async function turnOnThisDevice(publicKey: string, prefs: PushPreferences): Promise<PushDevice> {
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new PushPermissionError(permission);
  const registration = await navigator.serviceWorker.register(SERVICE_WORKER_URL, { scope: "/" });
  await navigator.serviceWorker.ready;
  const key = base64UrlToBytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  // Made with another key (the server's keys changed): start again.
  if (subscription && !sameBytes(subscription.options?.applicationServerKey, key)) {
    await subscription.unsubscribe().catch(() => undefined);
    subscription = null;
  }
  if (!subscription) {
    subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: key as unknown as BufferSource,
    });
  }
  return saveDevice(subscription, prefs);
}

/** Saves new choices for this device. */
export async function updateThisDevice(prefs: PushPreferences): Promise<PushDevice> {
  const subscription = await existingSubscription();
  if (!subscription) throw new Error("Este dispositivo ya no tiene los avisos activados. Vuelve a activarlos.");
  return saveDevice(subscription, prefs);
}

/** Turns notices off here: the server forgets the device and the worker goes. */
export async function turnOffThisDevice(): Promise<void> {
  const registration = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration("/") : undefined;
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (subscription) {
    await apiClient.request("/auth/push/subscriptions/remove", {
      method: "POST",
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    });
    await subscription.unsubscribe().catch(() => undefined);
  }
  if (registration?.active?.scriptURL.endsWith(SERVICE_WORKER_URL)) await registration.unregister().catch(() => undefined);
}

export async function sendTestToThisDevice(): Promise<boolean> {
  const subscription = await existingSubscription();
  if (!subscription) return false;
  const res = await apiClient.request<{ sent: boolean }>("/auth/push/test", {
    method: "POST",
    body: JSON.stringify({ endpoint: subscription.endpoint }),
  });
  return res?.sent === true;
}
