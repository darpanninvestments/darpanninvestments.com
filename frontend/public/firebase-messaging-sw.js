/* Darpann CRM – push notification service worker (Firebase Cloud Messaging, data-only messages).
   Runs even when no CRM tab is open: shows the notification and opens the right page on click. */

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { data: { title: "Darpann CRM", body: event.data && event.data.text() } }; }
  const d = payload.data || payload.notification || payload;
  const title = d.title || "Darpann CRM";
  event.waitUntil((async () => {
    // let open CRM tabs refresh their bell immediately
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    tabs.forEach((c) => c.postMessage({ type: "crm-push", payload: d }));
    await self.registration.showNotification(title, {
      body: d.body || "",
      icon: "/icon-192.png",
      badge: "/badge-72.png",
      tag: d.tag || undefined,
      renotify: !!d.tag,
      data: { link: d.link || "/" },
    });
  })());
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.link) || "/", self.location.origin);
  event.waitUntil((async () => {
    const tabs = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const tab of tabs) {
      if (new URL(tab.url).origin === target.origin) {
        await tab.focus();
        if (target.origin === self.location.origin) return tab.navigate(target.href);
        return;
      }
    }
    return self.clients.openWindow(target.href);
  })());
});
