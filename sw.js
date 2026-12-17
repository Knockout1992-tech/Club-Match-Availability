const CACHE_NAME = "rhrfc-parent-portal-shell-v1";
const APP_SHELL = [
  "/",
  "/manifest.webmanifest",
  "/app.js?v=1.0.3",
  "/style.css?v=1.0.2",
  "/RHRFC.jpg"
];
const STATIC_PATHS = new Set(["/", "/index.html", "/manifest.webmanifest", "/app.js", "/style.css", "/RHRFC.jpg"]);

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
    try {
      const response = await fetch(new Request(request, { cache: "no-store" }));
      if (response.ok && response.type === "basic") {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(request, response.clone());
      }
      return response;
    } catch (_) {
      const cached = await caches.match(request);
      if (cached) return cached;
      if (request.mode === "navigate" && (url.pathname === "/" || url.pathname === "/index.html")) {
        return await caches.match("/") || new Response("You are offline. Reconnect to use fixtures and availability.", { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } });
      }
      return new Response("Offline", { status: 503 });
    }
  })());
});
