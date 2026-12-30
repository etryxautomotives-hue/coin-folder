// Network first, so a new upload to GitHub shows up straight away. The cache only covers going offline.
const CACHE = "coin-folder-1";
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then((s) => s.put(e.request, c))); }
    return r;
  }).catch(async () => (await caches.match(e.request)) || Response.error()));
});
