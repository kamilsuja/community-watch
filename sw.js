/* Community Watch service worker
   - Caches the app shell so it opens offline.
   - Handles notification taps.
   - Has a push handler stub. REAL background push also needs a backend that
     stores Web Push subscriptions and sends them with VAPID keys (see README).
*/
const CACHE = "community-watch-v1";
const SHELL = ["./", "./community-watch.html", "./manifest.json"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Network-first for navigation (so updates show), cache fallback when offline.
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).catch(() => caches.match("./community-watch.html").then((r) => r || caches.match("./")))
    );
    return;
  }
  // Same-origin static assets: cache-first.
  if (new URL(req.url).origin === self.location.origin) {
    e.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => hit))
    );
  }
});

// Show a notification when the backend pushes one (requires VAPID setup to fire).
self.addEventListener("push", (e) => {
  let data = { title: "Community Watch", body: "New activity near you" };
  try { if (e.data) data = e.data.json(); } catch (_) {}
  e.waitUntil(
    self.registration.showNotification(data.title || "Community Watch", {
      body: data.body || "",
      tag: data.tag || "cw",
      badge: "icon-192.png",
      icon: "icon-192.png"
    })
  );
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
      for (const c of list) { if ("focus" in c) return c.focus(); }
      if (self.clients.openWindow) return self.clients.openWindow("./");
    })
  );
});
