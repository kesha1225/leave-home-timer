// Serves the app shell from cache so the home-screen icon opens instantly, then refreshes the cache in the background.
// Bump VERSION when any shell file changes.
const VERSION = "leave-v10";
const SHELL = ["./", "./index.html", "./core.js", "./route40.js", "./manifest.webmanifest", "./icon-180.png", "./icon-512.png", "./fonts/unbounded-latin.woff2", "./fonts/unbounded-cyrillic.woff2", "./fonts/manrope-latin.woff2", "./fonts/manrope-cyrillic.woff2"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      const fresh = fetch(e.request).then((res) => {
        if (res.ok) cache.put(e.request, res.clone());
        return res;
      });
      if (hit) {
        e.waitUntil(fresh.catch(() => undefined));
        return hit;
      }
      return fresh;
    }),
  );
});
