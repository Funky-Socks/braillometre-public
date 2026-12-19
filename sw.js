/* Braillomètre offline shell. Keep this list in sync with web/ using
 * tools/update-sw-cache.mjs after adding a module or asset. */
const CACHE_NAME = "braillo-8c418d3087bc";
const CACHE_PREFIX = "braillo-";
const APP_ROOT = new URL("./", self.registration.scope);
// BEGIN PRECACHE
const PRECACHE = [
  "./",
  "./app.js",
  "./apple-touch-icon.png",
  "./backup.css",
  "./backup.js",
  "./constants.js",
  "./db.js",
  "./episodes.css",
  "./episodes.js",
  "./fonts/Archivo-OFL.txt",
  "./fonts/Archivo.ttf",
  "./fonts/Fraunces-OFL.txt",
  "./fonts/Fraunces.ttf",
  "./icons/apple-touch-icon.png",
  "./icons/flaque-180.png",
  "./icons/flaque-192.png",
  "./icons/flaque-512.png",
  "./icons/flaque-favicon.png",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./index.html",
  "./manifest.webmanifest",
  "./peanut/1.webp",
  "./peanut/10.webp",
  "./peanut/11.webp",
  "./peanut/12.webp",
  "./peanut/13.webp",
  "./peanut/14.webp",
  "./peanut/15.webp",
  "./peanut/16.webp",
  "./peanut/2.webp",
  "./peanut/3.webp",
  "./peanut/4.webp",
  "./peanut/5.webp",
  "./peanut/6.webp",
  "./peanut/7.webp",
  "./peanut/8.webp",
  "./peanut/9.webp",
  "./stats.js",
  "./styles.css",
  "./time.js",
];
// END PRECACHE

self.addEventListener("install", (event) => {
  // A failed addAll rejects installation, leaving the currently active worker intact.
  // `reload` bypasses a stale intermediary HTTP cache when a new worker installs.
  const requests = PRECACHE.map((url) => new Request(url, { cache: "reload" }));
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(requests)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
        .map((key) => caches.delete(key))
    ))
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const requestUrl = new URL(event.request.url);
  if (requestUrl.origin !== APP_ROOT.origin || !requestUrl.href.startsWith(APP_ROOT.href)) return;
  event.respondWith(
    // Restrict reads to this release. A global caches.match can resurrect an
    // entry from an older cache while activation is still settling.
    caches.open(CACHE_NAME).then((cache) => cache.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(event.request).then((response) => {
        if (response.ok && new URL(event.request.url).origin === self.location.origin) {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return response;
      }).catch(() => {
        if (event.request.mode === "navigate") return cache.match(APP_ROOT);
        return Response.error();
      });
    }))
  );
});
