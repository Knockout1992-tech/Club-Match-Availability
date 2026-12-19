const CACHE_NAME = "rhrfc-parent-portal-shell-v4";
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
