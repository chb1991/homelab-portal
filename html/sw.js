const APP_VERSION = "3.21.0";
const CACHE_PREFIX = "homelab-portal-";
const CACHE_VERSION = `homelab-portal-v${APP_VERSION}`;
// Persistent media cache bucket: unchanged device photos & brand SVGs are NEVER re-downloaded on app upgrades
const MEDIA_CACHE_VERSION = "homelab-portal-media-v1";
const MAX_MEDIA_CACHE_ENTRIES = 64;

// Core application shell: must stay strictly version-consistent as an atomic set
// Note: "/" is cached once and also serves "/index.html" fallback to avoid downloading HTML twice per upgrade
const CORE_ASSETS = [
  "/",
  `/app.css?v=${APP_VERSION}`,
  `/css/device-studio.css?v=${APP_VERSION}`,
  `/css/rack-wiring.css?v=${APP_VERSION}`,
  `/css/crafted-motion.css?v=${APP_VERSION}`,
  `/css/porcelain-os.css?v=${APP_VERSION}`,
  `/css/clients-view.css?v=${APP_VERSION}`,
  `/css/health-audit.css?v=${APP_VERSION}`,
  `/css/qb-monitor.css?v=${APP_VERSION}`,
  `/css/proxy-routing.css?v=${APP_VERSION}`,
  `/js/portal-drawer.js?v=${APP_VERSION}`,
  `/js/portal-infra.js?v=${APP_VERSION}`,
  `/js/portal-health-audit.js?v=${APP_VERSION}`,
  `/js/portal-qb-monitor.js?v=${APP_VERSION}`,
  `/js/portal-rack.js?v=${APP_VERSION}`,
  `/js/portal-motion.js?v=${APP_VERSION}`,
  `/js/portal-porcelain.js?v=${APP_VERSION}`,
  `/js/portal-clients.js?v=${APP_VERSION}`,
  `/app.js?v=${APP_VERSION}`,
  "/manifest.json",
  "/asset-map.json"
];

// On-demand lazy modules: cached Cache-First on first visit (never block SW install)
const LAZY_ASSETS = [
  `/js/portal-topology.js?v=${APP_VERSION}`,
  `/js/portal-topo-particles.js?v=${APP_VERSION}`,
  `/js/portal-proxy-routing.js?v=${APP_VERSION}`,
  `/js/portal-changelog.js?v=${APP_VERSION}`
];
const LAZY_ASSET_PATHS = [
  "/js/portal-topology.js",
  "/js/portal-topo-particles.js",
  "/js/portal-proxy-routing.js",
  "/js/portal-changelog.js"
];

// Optional static images: cached best-effort with per-item & overall budgets so a hanging image never stalls install
// Icons share stable ?v=m1 with index.html & manifest.json so upgrades NEVER re-download unchanged PNG icons
const OPTIONAL_IMAGES = [
  "/icon-64.png?v=m1",
  "/icon-192.png?v=m1",
  "/icon.png?v=m1",
  "/assets/devices/refined/xiaomi-be6500-pro.webp",
  "/assets/devices/refined/fnos-oect.webp",
  "/assets/devices/refined/dell-vostro-3681.webp",
  "/assets/devices/refined/jdcloud-ax1800-pro.webp",
  "/assets/devices/refined/zte-ax3000.webp",
  "/assets/devices/refined/synology-ds220-plus.webp",
  "/assets/devices/refined/brother-dcp-1519.webp",
  "/assets/devices/refined/zte-v50.webp",
  "/assets/devices/refined/zte-f50.webp",
  "/assets/devices/refined/zte-u30-air.webp",
  "/brands/alidns.svg",
  "/brands/apple.svg",
  "/brands/dnspod.svg",
  "/brands/github.svg",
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

// Dynamically derived from CORE_ASSETS + LAZY_ASSET_PATHS + OPTIONAL_IMAGES so drift is impossible
const ALLOWED_PATHS = new Set([
  "/index.html",
  ...CORE_ASSETS.map((u) => u.split("?")[0]),
  ...LAZY_ASSET_PATHS,
  ...OPTIONAL_IMAGES.map((u) => u.split("?")[0])
]);
const VERSIONED_CODE_RE = /^\/(?:app\.(?:js|css)|(?:css|js)\/[^/]+\.(?:js|css))$/;

const IMAGE_RE = /\.(png|jpg|jpeg|webp|svg|ico)$/i;
const NAV_TIMEOUT_MS = 2200;
const INSTALL_CORE_TIMEOUT_MS = 8000;
const OPT_IMG_TIMEOUT_MS = 2500;
const OPT_IMG_TOTAL_BUDGET_MS = 6000;
const INSTALL_CONCURRENCY = 3;

async function runWithConcurrency(items, limit, workerFn) {
  const cap = Math.max(1, Math.min(limit, items.length));
  let idx = 0;
  const workers = Array.from({ length: cap }, async () => {
    while (idx < items.length) {
      const cur = items[idx++];
      await workerFn(cur);
    }
  });
  await Promise.all(workers);
}

function raceWithTimeout(promise, timeoutMs, ctrl) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      try { if (ctrl) ctrl.abort(); } catch {}
      reject(new Error("sw_timeout"));
    }, timeoutMs);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer !== null) clearTimeout(timer);
  });
}

async function fetchWithAbortTimeout(req, opts, timeoutMs) {
  const ctrl = new AbortController();
  return await raceWithTimeout(fetch(req, { ...opts, signal: ctrl.signal }), timeoutMs, ctrl);
}

/**
 * Fetch bounded core shell assets with ONE deadline covering BOTH headers AND full response body reading.
 * Returns { rawType, status, statusText, headers, bodyBuf, text, response } for 200 responses,
 * or { rawType, status, response } immediately for non-200 responses (preserving 401/403/5xx semantics).
 */
async function fetchBufferedShellWithTimeout(req, opts, timeoutMs) {
  const ctrl = new AbortController();
  return await raceWithTimeout((async () => {
    const res = await fetch(req, { ...opts, signal: ctrl.signal });
    if (!res) throw new Error("empty_response");
    if (res.status !== 200) {
      return { rawType: res.type, status: res.status, response: res };
    }
    const bodyBuf = await res.arrayBuffer();
    const rebuilt = new Response(bodyBuf, {
      status: res.status,
      statusText: res.statusText,
      headers: res.headers
    });
    return {
      rawType: res.type,
      status: res.status,
      headers: res.headers,
      bodyBuf,
      response: rebuilt
    };
  })(), timeoutMs, ctrl);
}

function decodeUtf8Buffer(buf) {
  try {
    if (typeof TextDecoder === "function") {
      return new TextDecoder("utf-8").decode(buf);
    }
  } catch {}
  try {
    return String.fromCharCode(...new Uint8Array(buf));
  } catch {
    return "";
  }
}

function responseMatchesCoreVersion(headers, pathname, bodyBuf) {
  const getHdr = (name) => (headers && typeof headers.get === "function" ? String(headers.get(name) || "").trim() : "");
  const hdrVer = getHdr("X-Portal-Version");
  if (hdrVer && hdrVer !== APP_VERSION) {
    return false;
  }
  const ctype = getHdr("Content-Type").toLowerCase();
  const isHtml = pathname === "/" || pathname === "/index.html";
  if (ctype) {
    if (isHtml && !ctype.includes("text/html")) return false;
    if (pathname.endsWith(".js") && !ctype.includes("javascript")) return false;
    if (pathname.endsWith(".css") && !ctype.includes("css")) return false;
    if ((pathname === "/manifest.json" || pathname === "/asset-map.json") && !ctype.includes("json")) return false;
  }
  if (isHtml) {
    const htmlText = decodeUtf8Buffer(bodyBuf);
    if (!htmlText.includes(`app.js?v=${APP_VERSION}`) || !htmlText.includes(`app.css?v=${APP_VERSION}`)) {
      return false;
    }
  }
  return true;
}

async function safeCachePut(cache, key, response) {
  try {
    await cache.put(key, response);
  } catch {
    // Ignore QuotaExceededError / storage errors without breaking fetch handling
  }
}

async function pruneStaleMediaPathKeys(cache, pathname, keepKey) {
  try {
    if (!cache || typeof cache.keys !== "function" || typeof cache.delete !== "function") return;
    const reqs = await cache.keys();
    for (const r of reqs) {
      try {
        const u = new URL(r.url);
        const k = u.searchParams.has("v") ? `${u.pathname}?v=${u.searchParams.get("v")}` : u.pathname;
        if (u.pathname === pathname && k !== keepKey) {
          await cache.delete(r);
        }
      } catch {}
    }
  } catch {}
}

async function pruneMediaCache(cache) {
  try {
    if (!cache || typeof cache.keys !== "function" || typeof cache.delete !== "function") return;
    const reqs = await cache.keys();
    if (reqs.length <= MAX_MEDIA_CACHE_ENTRIES) return;
    const excess = reqs.length - MAX_MEDIA_CACHE_ENTRIES;
    for (let i = 0; i < excess; i++) {
      await cache.delete(reqs[i]);
    }
  } catch {}
}

async function collectSwInfo() {
  const keys = await caches.keys();
  const ownKeys = keys.filter((k) => k.startsWith(CACHE_PREFIX));
  let shellEntries = 0;
  let imageEntries = 0;
  try {
    const shellCache = await caches.open(CACHE_VERSION);
    if (shellCache && typeof shellCache.keys === "function") {
      shellEntries = (await shellCache.keys()).length;
    }
  } catch {}
  try {
    const mediaCache = await caches.open(MEDIA_CACHE_VERSION);
    if (mediaCache && typeof mediaCache.keys === "function") {
      imageEntries = (await mediaCache.keys()).length;
    }
  } catch {}
  return {
    ok: true,
    version: APP_VERSION,
    cacheVersion: CACHE_VERSION,
    mediaCacheVersion: MEDIA_CACHE_VERSION,
    cacheNames: ownKeys,
    staleCacheCount: ownKeys.filter((k) => k !== CACHE_VERSION && k !== MEDIA_CACHE_VERSION).length,
    shellEntries,
    imageEntries,
    cacheEntries: shellEntries + imageEntries,
    maxImageEntries: MAX_MEDIA_CACHE_ENTRIES
  };
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const mediaCache = await caches.open(MEDIA_CACHE_VERSION);
    // 1. Core shell MUST succeed atomically with bounded concurrency (avoids TCP connection storm on upgrade)
    await runWithConcurrency(CORE_ASSETS, INSTALL_CONCURRENCY, async (assetUrl) => {
      const assetPath = assetUrl.split("?")[0];
      const fetched = await fetchBufferedShellWithTimeout(assetUrl, { cache: "no-cache" }, INSTALL_CORE_TIMEOUT_MS);
      if (!fetched || fetched.status !== 200 || fetched.rawType !== "basic") {
        throw new Error(`core_asset_failed:${assetUrl}`);
      }
      if (!responseMatchesCoreVersion(fetched.headers, assetPath, fetched.bodyBuf)) {
        throw new Error(`core_asset_version_mismatch:${assetUrl}`);
      }
      await cache.put(assetUrl, fetched.response);
    });

    // 2. Optional images live in persistent MEDIA_CACHE_VERSION: skip any image already cached (zero re-download on upgrade!)
    const optStart = Date.now();
    const imgTasks = runWithConcurrency(OPTIONAL_IMAGES, INSTALL_CONCURRENCY, async (imgPath) => {
      try {
        const hasV = imgPath.includes("?v=");
        const existing = await mediaCache.match(imgPath);
        if (existing) return;
        if (!hasV) {
          const anyMatch = await mediaCache.match(imgPath, { ignoreSearch: true });
          if (anyMatch) return;
        }
      } catch {}
      const elapsed = Date.now() - optStart;
      const budgetLeft = OPT_IMG_TOTAL_BUDGET_MS - elapsed;
      if (budgetLeft <= 200) return;
      try {
        const res = await fetchWithAbortTimeout(imgPath, {}, Math.min(OPT_IMG_TIMEOUT_MS, budgetLeft));
        if (res && res.status === 200 && res.type === "basic") {
          await safeCachePut(mediaCache, imgPath, res);
        }
      } catch {
        // Best-effort optional image: fetch on demand later
      }
    });
    await raceWithTimeout(imgTasks, OPT_IMG_TOTAL_BUDGET_MS + 300, null).catch(() => {});
    await pruneMediaCache(mediaCache);

    // 3. Controlled update lifecycle:
    //    - Fresh install (no active SW): activate immediately so offline shell is ready on first session.
    //    - Upgrade (existing active SW controlling tabs): wait cleanly until client sends SKIP_WAITING
    //      so open tabs never experience mid-session asset tearing or unexpected reload while editing.
    const hasActiveWorker = Boolean(self.registration && self.registration.active);
    if (!hasActiveWorker) {
      await self.skipWaiting();
    }
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION && k !== MEDIA_CACHE_VERSION)
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  const data = event && event.data ? event.data : {};
  const port = event && event.ports && event.ports[0] ? event.ports[0] : null;
  if (data.type === "SKIP_WAITING") {
    event.waitUntil((async () => {
      await self.skipWaiting();
      if (port) port.postMessage({ ok: true, version: APP_VERSION });
    })());
    return;
  }
  if (data.type === "GET_SW_INFO") {
    event.waitUntil((async () => {
      const info = await collectSwInfo();
      if (port) port.postMessage(info);
    })());
    return;
  }
  if (data.type === "PURGE_OLD_CACHES") {
    event.waitUntil((async () => {
      const keys = await caches.keys();
      const stale = keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_VERSION && k !== MEDIA_CACHE_VERSION);
      await Promise.all(stale.map((k) => caches.delete(k)));
      if (port) port.postMessage({ ok: true, removed: stale.length, cacheVersion: CACHE_VERSION });
    })());
  }
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Strictly never cache /api/*, cross-origin requests, or unknown paths
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/") || !ALLOWED_PATHS.has(url.pathname)) {
    return;
  }

  // Static images: cache-first from persistent MEDIA_CACHE_VERSION (reused across app version upgrades;
  // versioned ?v= icon URLs key separately so brand icon updates apply immediately without busting device photos)
  if (IMAGE_RE.test(url.pathname)) {
    const hasV = url.searchParams.has("v");
    const mediaKey = hasV ? `${url.pathname}?v=${url.searchParams.get("v")}` : url.pathname;
    event.respondWith((async () => {
      const mediaCache = await caches.open(MEDIA_CACHE_VERSION);
      const cached = await mediaCache.match(mediaKey);
      if (cached) return cached;
      try {
        const net = await fetchWithAbortTimeout(req, {}, NAV_TIMEOUT_MS);
        if (net && net.status === 200 && net.type === "basic") {
          event.waitUntil(
            safeCachePut(mediaCache, mediaKey, net.clone())
              .then(() => (hasV ? pruneStaleMediaPathKeys(mediaCache, url.pathname, mediaKey) : undefined))
              .then(() => pruneMediaCache(mediaCache))
          );
          return net;
        }
        if (net && net.status >= 500) {
          const staleImg = await mediaCache.match(url.pathname, { ignoreSearch: true });
          if (staleImg) return staleImg;
        }
        return net;
      } catch {
        const fallback = (hasV ? await mediaCache.match(url.pathname) : null)
          || (await mediaCache.match(url.pathname, { ignoreSearch: true }));
        if (fallback) return fallback;
        return new Response("", { status: 503, statusText: "Offline" });
      }
    })());
    return;
  }

  const isHtml = url.pathname === "/" || url.pathname === "/index.html";
  const isVersionedCode = VERSIONED_CODE_RE.test(url.pathname);
  const vParam = url.searchParams.get("v");
  const exactKey = isVersionedCode
    ? `${url.pathname}?v=${vParam || APP_VERSION}`
    : url.pathname;

  // 2. Version-pinned core code bundles & version-locked asset-map.json:
  //    Immutable once verified during atomic install -> serve Cache-First (<5ms warm start, zero re-download).
  if ((isVersionedCode && vParam === APP_VERSION) || url.pathname === "/asset-map.json") {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      const cached = await cache.match(exactKey);
      if (cached) return cached;
      try {
        const fetched = await fetchBufferedShellWithTimeout(req, { cache: "no-cache" }, INSTALL_CORE_TIMEOUT_MS);
        if (fetched && fetched.status === 200 && fetched.rawType === "basic") {
          if (responseMatchesCoreVersion(fetched.headers, url.pathname, fetched.bodyBuf)) {
            event.waitUntil(safeCachePut(cache, exactKey, fetched.response.clone()));
          }
          return fetched.response;
        }
        return (fetched && fetched.response) || new Response("Offline", { status: 503, statusText: "Offline" });
      } catch {
        return new Response("Offline", { status: 503, statusText: "Offline" });
      }
    })());
    return;
  }

  // 3. Core HTML/JSON (/, /index.html, /manifest.json, /asset-map.json) and unversioned/other-version bundles:
  //    Fast Network-First (2.2s for HTML/JSON, 8s for code bundles) with strict version-header verification + 4xx passthrough + instant shell fallback.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_VERSION);

    const matchOwnCache = async () => {
      if (isHtml) {
        return (await cache.match("/")) || (await cache.match("/index.html"));
      }
      if (isVersionedCode) {
        if (!vParam || vParam === APP_VERSION) {
          return await cache.match(`${url.pathname}?v=${APP_VERSION}`);
        }
        return undefined;
      }
      return await cache.match(url.pathname);
    };

    try {
      const fetchBudgetMs = isVersionedCode ? INSTALL_CORE_TIMEOUT_MS : NAV_TIMEOUT_MS;
      const fetched = await fetchBufferedShellWithTimeout(req, { cache: "no-cache" }, fetchBudgetMs);
      if (fetched && fetched.status === 200 && fetched.rawType === "basic") {
        const verMatches = responseMatchesCoreVersion(fetched.headers, url.pathname, fetched.bodyBuf);
        if (verMatches) {
          if (!isVersionedCode || !vParam || vParam === APP_VERSION) {
            event.waitUntil(safeCachePut(cache, exactKey, fetched.response.clone()));
          }
          return fetched.response;
        }
        // Version mismatch (server upgraded to version B while old SW A is still controlling an A tab):
        // NEVER write B's bytes under A's cache key!
        return fetched.response;
      }
      const res = fetched ? fetched.response : null;
      // Never mask 401/403/4xx authorization errors with cached responses
      if (res && res.status >= 400 && res.status < 500) {
        return res;
      }
      // On 5xx (e.g., 502/503 during service restart), gracefully degrade to own complete cached shell
      if (res && res.status >= 500) {
        const cached = await matchOwnCache();
        if (cached) return cached;
      }
      return res || new Response("Offline", { status: 503, statusText: "Offline" });
    } catch {
      const cached = await matchOwnCache();
      if (cached) return cached;
      return new Response("Offline", { status: 503, statusText: "Offline" });
    }
  })());
});
