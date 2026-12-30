/* IronDock PWA Service Worker — caches ONLY public static app shell assets.
 * Security rule: NEVER cache /api/*, /ws/*, /sw.js, or authenticated responses. */

const CACHE_NAME = "irondock-shell-v15";
const STATIC_ASSETS = [
  "/",
  "/manifest.webmanifest",
  "/favicon-32.png",
  "/icon-192.png",
  "/icon-512.png",
  "/apple-touch-icon.png",
  "/console-icon.svg",
  "/console-icon-192.png",
  "/console-icon-512.png",
  "/console-apple-touch-icon.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)).catch(() => {})
  );
  // First install activates immediately; subsequent updates wait for user confirmation via SKIP_WAITING
  if (!self.registration.active) {
    self.skipWaiting();
  }
});

self.addEventListener("message", (event) => {
  const type = event.data && event.data.type;
  if (type === "SKIP_WAITING") {
    self.skipWaiting();
  } else if (type === "CLEAR_CACHES") {
    event.waitUntil(
      caches.keys().then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    );
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept or cache API calls, WebSockets, auth callbacks, or sw.js itself
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/ws/") ||
    url.pathname === "/sw.js"
  ) {
    return;
  }

  // Network-first for HTML navigation; NEVER fall back to IronDock's "/" shell for /console/* WebApps
  if (req.mode === "navigate") {
    if (url.pathname.startsWith("/console/")) {
      event.respondWith(fetch(req));
      return;
    }
    event.respondWith(
      fetch(req).catch(() => caches.match("/"))
    );
    return;
  }

  if (
    url.pathname.startsWith("/assets/") ||
    url.pathname.startsWith("/themes/") ||
    STATIC_ASSETS.includes(url.pathname)
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        });
      })
    );
  }
});
