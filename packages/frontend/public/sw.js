/*
 * KiraRoom's service worker: the team's appointment notices (web push) and
 * nothing else. No fetch handler and no cache -- the panel works exactly as
 * without it. Registered only when someone turns on «Avisos en este
 * dispositivo» (Ajustes > Seguridad, src/components/auth/push-notices-settings.tsx).
 *
 * The server sends { title, body, url, tag } (packages/backend/src/push/push-message.ts).
 * A tap opens `url` -- a path of this same site -- in a KiraRoom window that is
 * already open, or in a new one.
 */

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = {};
  }
  const title = typeof data.title === "string" && data.title ? data.title : "KiraRoom";
  const options = {
    body: typeof data.body === "string" ? data.body : "",
    tag: typeof data.tag === "string" && data.tag ? data.tag : undefined,
    renotify: typeof data.tag === "string" && data.tag ? true : undefined,
    data: { url: typeof data.url === "string" ? data.url : "/dashboard" },
    lang: "es",
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  // Only a page of this site: anything else opens the panel's home.
  let target = new URL("/dashboard", self.location.origin);
  try {
    const wanted = new URL((event.notification.data && event.notification.data.url) || "/dashboard", self.location.origin);
    if (wanted.origin === self.location.origin) target = wanted;
  } catch (e) {
    // keep /dashboard
  }
  event.waitUntil(
    self.clients
      .matchAll({ type: "window", includeUncontrolled: true })
      .then((windows) => {
        const open = windows.find((c) => new URL(c.url).origin === self.location.origin && "focus" in c);
        if (!open) return self.clients.openWindow(target.href);
        return open
          .focus()
          .then((focused) => (focused || open).navigate(target.href))
          .catch(() => self.clients.openWindow(target.href));
      }),
  );
});

// A new version takes over at once, and the open KiraRoom tabs become its
// clients, so a tap can bring one of them to the appointment (navigate()
// only works on a client of this worker). Nothing is fetched or cached.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
