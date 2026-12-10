const CACHE_PREFIX = "homelab-portal-";
const CACHE_VERSION = "homelab-portal-v2.10.0";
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

  // Network-first for HTML/JS/CSS so upgrades apply promptly, with cache fallback offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
