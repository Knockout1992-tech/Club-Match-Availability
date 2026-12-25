const CACHE_NAME = "rhrfc-parent-portal-shell-v7";
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/app.js",
  "/style.css",
  "/RHRFC.jpg"
];
const STATIC_PATHS = new Set(["/", "/index.html", "/manifest.webmanifest", "/app.js", "/style.css", "/RHRFC.jpg"]);

function cacheKey(requestUrl) {
  const url = new URL(requestUrl);
  url.search = "";
  url.hash = "";
  return new Request(url.origin + url.pathname, { method: "GET" });
}

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(APP_SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith("rhrfc-parent-portal-") && key !== CACHE_NAME).map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !STATIC_PATHS.has(url.pathname)) return;

  event.respondWith((async () => {
    const key = cacheKey(request.url);
    try {
      const response = await fetch(new Request(request, { cache: "no-store" }));
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(key, response.clone());
      }
      return response;
    } catch (_) {
      const cached = await caches.match(key);
      if (cached) return cached;
      if (request.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html")) {
        return await caches.match("/") || new Response("You are offline. Reconnect to use fixtures and availability.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
      return new Response("Offline", { status: 503 });
    }
  })());
});


self.addEventListener("push", event => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (_) {}
  const title = typeof payload.title === "string" ? payload.title : "Club update";
  const body = typeof payload.body === "string" ? payload.body : "There is a new update in the Club Portal.";
  const notificationUrl = typeof payload.url === "string" ? payload.url : "/";
  event.waitUntil(self.registration.showNotification(title, {
    body,
    icon: "/RHRFC.jpg",
    badge: "/RHRFC.jpg",
    tag: typeof payload.tag === "string" ? payload.tag : "rhrfc-parent-update",
    data: { url: notificationUrl },
    renotify: false,
  }));
});

self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil((async () => {
    const scopeUrl = new URL(self.registration.scope);
    let target = new URL(event.notification.data?.url || "/", scopeUrl);
    // Notification destinations must remain inside this app's service-worker scope.
    if (target.origin !== scopeUrl.origin || !target.pathname.startsWith(scopeUrl.pathname)) {
      target = new URL("/", scopeUrl);
    }
    // The Portal owns the root scope, which also contains the nested Check-In
    // path. Never let a parent notification hijack a Check-In window.
    if (target.pathname === "/club-check-in" || target.pathname.startsWith("/club-check-in/")) {
      target = new URL("/", scopeUrl);
    }

    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const portalClient = windows.find(client => {
      const clientUrl = new URL(client.url);
      return clientUrl.origin === scopeUrl.origin &&
        clientUrl.pathname !== "/club-check-in" &&
        !clientUrl.pathname.startsWith("/club-check-in/");
    });

    if (portalClient) {
      if ("navigate" in portalClient) await portalClient.navigate(target.href);
      if ("focus" in portalClient) await portalClient.focus();
      return;
    }

    // No Portal window is open: open a new Portal window instead of reusing
    // whichever same-origin app window happens to be available.
    if (self.clients.openWindow) await self.clients.openWindow(target.href);
  })());
});
