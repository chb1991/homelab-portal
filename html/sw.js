const CACHE_PREFIX = "homelab-portal-";
const CACHE_VERSION = "homelab-portal-v2.17.2";
const STATIC_ASSETS = [
  "/",
  "/index.html",
  "/app.css",
  "/app.js",
  "/manifest.json",
  "/icon-192.png",
  "/icon.png",
  "/devices/nas-ds220.png",
  "/devices/server-oect.png",
  "/devices/router-be6500.png",
  "/devices/router-ax3000.png",
  "/devices/gateway-openwrt.png",
  "/devices/printer-dcp1519.png",
  "/isp/cmcc.png",
  "/isp/cucc.png",
  "/isp/ctcc.png"
];
const ALLOWED_PATHS = new Set(STATIC_ASSETS);
const IMAGE_RE = /\.(png|jpg|jpeg|webp|svg|ico)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(STATIC_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION)
          .map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Strictly never cache /api/* or cross-origin requests or unknown paths
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || !ALLOWED_PATHS.has(url.pathname)) {
    return;
  }

  // Cache-first + background revalidate for static images (instant 0ms icon render)
  if (IMAGE_RE.test(url.pathname)) {
    event.respondWith(
      caches.match(req, { ignoreSearch: true }).then((cached) => {
        const net = fetch(req).then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
          }
          return res;
        }).catch(() => cached);
        return cached || net;
      })
    );
    return;
  }

  // Network-first (bypassing stale HTTP cache) for HTML/JS/CSS so upgrades never mix old/new versions;
  // offline fallback uses ignoreSearch so ?v=X.Y.Z resolves cleanly to cached static assets.
  event.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }))
  );
});
