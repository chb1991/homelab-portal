const APP_VERSION = "2.29.10";
const CACHE_PREFIX = "homelab-portal-";
const CACHE_VERSION = `homelab-portal-v${APP_VERSION}`;

// Core application shell: must stay strictly version-consistent as an atomic set
const CORE_ASSETS = [
  "/",
  "/index.html",
  `/app.css?v=${APP_VERSION}`,
  `/app.js?v=${APP_VERSION}`,
  "/manifest.json",
  "/asset-map.json"
];

// Optional static images: cached best-effort via Promise.allSettled so a single 404 never aborts SW install
const OPTIONAL_IMAGES = [
  "/icon-192.png",
  "/icon.png",
  "/devices/xiaomi-be6500-pro.webp",
  "/devices/fnos-oect.webp",
  "/devices/jdcloud-ax1800-pro.webp",
  "/devices/zte-ax3000.webp",
  "/devices/synology-ds220-plus.webp",
  "/devices/brother-dcp-1519.webp",
  "/brands/alidns.svg",
  "/brands/google.svg",
  "/brands/china-mobile.svg",
  "/brands/china-unicom.svg",
  "/brands/china-telecom.png",
  "/brands/tailscale.svg",
  "/brands/tailscale-dark.svg",
  "/brands/cloudflare.svg",
  "/brands/microsoft.svg",
  "/brands/speedtest.svg",
  "/brands/speedtest-dark.svg",
  "/fallback/router.svg",
  "/fallback/server.svg",
  "/fallback/nas.svg",
  "/fallback/printer.svg",
  "/fallback/network.svg"
];

const ALLOWED_PATHS = new Set([
  "/",
  "/index.html",
  "/app.css",
  "/app.js",
  "/manifest.json",
  "/asset-map.json",
  ...OPTIONAL_IMAGES
]);

const IMAGE_RE = /\.(png|jpg|jpeg|webp|svg|ico)$/i;
const NAV_TIMEOUT_MS = 4500;

async function fetchWithAbortTimeout(req, opts, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(req, { ...opts, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function safeCachePut(cache, key, response) {
  try {
    await cache.put(key, response);
  } catch {
    // Ignore QuotaExceededError / storage errors without breaking fetch handling
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    // 1. Core shell MUST succeed atomically with fresh no-cache responses
    await Promise.all(CORE_ASSETS.map(async (assetUrl) => {
      const res = await fetch(assetUrl, { cache: "no-cache" });
      if (!res || res.status !== 200 || res.type !== "basic") {
        throw new Error(`core_asset_failed:${assetUrl}`);
      }
      await cache.put(assetUrl, res);
    }));

    // 2. Optional images cached best-effort under normalized pathname keys
    await Promise.allSettled(OPTIONAL_IMAGES.map(async (imgPath) => {
      const res = await fetch(imgPath);
      if (res && res.status === 200 && res.type === "basic") {
        await safeCachePut(cache, imgPath, res);
      }
    }));

    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Strictly never cache /api/*, cross-origin requests, or unknown paths
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || !ALLOWED_PATHS.has(url.pathname)) {
    return;
  }

  // Static images: cache-first by normalized pathname key (no redundant fetch on cache hit)
  if (IMAGE_RE.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(url.pathname);
      if (cached) return cached;
      try {
        const net = await fetch(req);
        if (net && net.status === 200 && net.type === "basic") {
          event.waitUntil(safeCachePut(cache, url.pathname, net.clone()));
        }
        return net;
      } catch {
        return new Response("", { status: 503, statusText: "Offline" });
      }
    })());
    return;
  }

  // Core HTML/JS/CSS/JSON: network-first with short timeout; fallback strictly inside CACHE_VERSION
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const isHtml = url.pathname === "/" || url.pathname === "/index.html";
    const isVersionedCode = url.pathname === "/app.js" || url.pathname === "/app.css";
    const exactKey = isVersionedCode
      ? `${url.pathname}?v=${url.searchParams.get("v") || APP_VERSION}`
      : url.pathname;

    const matchOwnCache = async () => {
      if (isHtml) {
        return (await cache.match("/")) || (await cache.match("/index.html"));
      }
      if (isVersionedCode) {
        // Only fall back to this worker's matching versioned asset (never mix old/new shell versions)
        const vParam = url.searchParams.get("v");
        if (!vParam || vParam === APP_VERSION) {
          return await cache.match(`${url.pathname}?v=${APP_VERSION}`);
        }
        return undefined;
      }
      return await cache.match(url.pathname);
    };

    try {
      const res = await fetchWithAbortTimeout(req, { cache: "no-cache" }, NAV_TIMEOUT_MS);
      if (res && res.status === 200 && res.type === "basic") {
        if (isHtml) {
          // Only cache HTML into this version's cache if it references the same APP_VERSION bundle
          const copyForCheck = res.clone();
          const copyForPut = res.clone();
          event.waitUntil((async () => {
            try {
              const htmlText = await copyForCheck.text();
              if (htmlText.includes(`app.js?v=${APP_VERSION}`) && htmlText.includes(`app.css?v=${APP_VERSION}`)) {
                await safeCachePut(cache, url.pathname, copyForPut);
              }
            } catch {}
          })());
        } else if (!isVersionedCode || url.searchParams.get("v") === APP_VERSION) {
          event.waitUntil(safeCachePut(cache, exactKey, res.clone()));
        }
        return res;
      }
      // Never mask 401/403/4xx authorization errors with cached responses
      if (res && res.status >= 400 && res.status < 500) {
        return res;
      }
      // On 5xx (e.g., 502/503 during service restart), gracefully degrade to own complete cached shell
      if (res && res.status >= 500) {
        const cached = await matchOwnCache();
        if (cached) return cached;
      }
      return res;
    } catch {
      const cached = await matchOwnCache();
      if (cached) return cached;
      return new Response("Offline", { status: 503, statusText: "Offline" });
    }
  })());
});
