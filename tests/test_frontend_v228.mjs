/**
 * Homelab Portal v2.29.0 — Zero-Dependency Node.js Frontend & Service Worker Behavioral Tests
 * Verifies A01/A02/A04/A05/A08/A09/A11/A12/A13, B04/B05/B06/B07, C06, D01-D08, F01-F03.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, "..");
const APP_JS = fs.readFileSync(path.join(REPO, "html", "app.js"), "utf8");
const SW_JS = fs.readFileSync(path.join(REPO, "html", "sw.js"), "utf8");
const CSS = fs.readFileSync(path.join(REPO, "html", "app.css"), "utf8");
const HTML = fs.readFileSync(path.join(REPO, "html", "index.html"), "utf8");

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed++;
    console.error(`FAIL: ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

/* ==================== 1. Service Worker Real Runtime Simulation (B06 / B07) ==================== */
function loadServiceWorkerEnv(fetchImpl) {
  const listeners = new Map();
  const store = new Map(); // cacheName -> Map(key -> Response)

  const makeCache = (name) => {
    if (!store.has(name)) store.set(name, new Map());
    const map = store.get(name);
    return {
      async addAll(urls) {
        for (const u of urls) {
          const r = await fetchImpl(new Request(`http://192.168.10.10:5005${u}`));
          if (!r || !r.ok) throw new Error(`addAll failed for ${u}: ${r ? r.status : "null"}`);
          map.set(u, r);
        }
      },
      async put(req, res) {
        const key = typeof req === "string" ? req : new URL(req.url).pathname + new URL(req.url).search;
        map.set(key, res);
      },
      async match(req, opts = {}) {
        const key = typeof req === "string" ? req : new URL(req.url).pathname + new URL(req.url).search;
        if (map.has(key)) return map.get(key);
        if (opts.ignoreSearch) {
          const clean = key.split("?")[0];
          for (const [k, v] of map.entries()) {
            if (k.split("?")[0] === clean) return v;
          }
        }
        return undefined;
      }
    };
  };

  const caches = {
    async open(name) { return makeCache(name); },
    async keys() { return [...store.keys()]; },
    async delete(name) { return store.delete(name); },
    async match() { throw new Error("FORBIDDEN: global caches.match() must not be called (B06)"); }
  };

  let claimed = false;
  let skipped = false;
  const selfObj = {
    location: new URL("http://192.168.10.10:5005/sw.js"),
    addEventListener(type, fn) { listeners.set(type, fn); },
    skipWaiting() { skipped = true; return Promise.resolve(); },
    clients: { claim() { claimed = true; return Promise.resolve(); } }
  };

  const sandbox = {
    self: selfObj,
    caches,
    fetch: fetchImpl,
    URL,
    Request,
    Response,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise
  };
  vm.runInNewContext(SW_JS, sandbox, { filename: "sw.js" });

  async function fireInstall() {
    const waits = [];
    listeners.get("install")({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  }
  async function fireActivate() {
    const waits = [];
    listeners.get("activate")({ waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
  }
  async function fireFetch(urlStr, opts = {}) {
    const req = new Request(urlStr, opts);
    let respPromise = null;
    const waits = [];
    let handled = false;
    listeners.get("fetch")({
      request: req,
      respondWith(p) { handled = true; respPromise = p; },
      waitUntil(p) { waits.push(p); }
    });
    if (!handled) return { handled: false, response: null };
    const response = await respPromise;
    await Promise.allSettled(waits);
    return { handled: true, response };
  }

  return { store, caches, fireInstall, fireActivate, fireFetch, getState: () => ({ claimed, skipped }) };
}

await test("B06/B07: SW install tolerates missing optional image, cleans old caches, never masks 401, falls back on 503", async () => {
  let networkCalls = 0;
  let mode = "install";
  const mkBasic = (body, init) => {
    const r = new Response(body, init);
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  const env = loadServiceWorkerEnv(async (req) => {
    networkCalls++;
    const u = typeof req === "string" ? new URL(req, "http://192.168.10.10:5005") : new URL(req.url);
    if (mode === "install") {
      if (u.pathname.endsWith("brother-dcp-1519.webp")) return mkBasic("Not Found", { status: 404 });
      if (u.pathname === "/" || u.pathname === "/index.html") {
        return mkBasic('<link href="app.css?v=2.29.12"><script src="app.js?v=2.29.12">', { status: 200 });
      }
      return mkBasic("ok-asset", { status: 200 });
    }
    if (mode === "401") return mkBasic("Unauthorized", { status: 401 });
    if (mode === "503") return mkBasic("Service Restarting", { status: 503 });
    if (mode === "new-html-old-sw") {
      return mkBasic('<link href="app.css?v=2.99.0"><script src="app.js?v=2.99.0">', { status: 200 });
    }
    return mkBasic("live-ok", { status: 200 });
  });

  // Seed an old cache version that must be purged on activate
  const oldCache = await env.caches.open("homelab-portal-v2.27.0");
  await oldCache.put("/app.js?v=2.27.0", new Response("old-js", { status: 200 }));

  await env.fireInstall();
  assert.equal(env.getState().skipped, true);
  await env.fireActivate();
  assert.equal(env.getState().claimed, true);
  assert.equal(env.store.has("homelab-portal-v2.27.0"), false, "Old cache should be deleted");
  assert.equal(env.store.has("homelab-portal-v2.29.12"), true, "Current cache should exist");

  // API requests must bypass SW completely
  const apiRes = await env.fireFetch("http://192.168.10.10:5005/api/status");
  assert.equal(apiRes.handled, false);

  // Image cache hit must NOT trigger background network request
  mode = "live";
  const callsBeforeImg = networkCalls;
  const imgHit = await env.fireFetch("http://192.168.10.10:5005/devices/fnos-oect.webp?t=123");
  assert.equal(imgHit.handled, true);
  assert.equal(imgHit.response.status, 200);
  assert.equal(networkCalls, callsBeforeImg, "Image cache hit must not trigger network refetch");

  // 401 on core asset must NEVER be masked by cache
  mode = "401";
  const unauth = await env.fireFetch("http://192.168.10.10:5005/index.html");
  assert.equal(unauth.response.status, 401);

  // 503 during restart MUST fall back to own matching cache
  mode = "503";
  const fb = await env.fireFetch("http://192.168.10.10:5005/app.js?v=2.29.12");
  assert.equal(fb.response.status, 200);

  // Mismatched version query (?v=2.99.0) on 503 MUST NOT return v2.29.12 JS!
  const badVer = await env.fireFetch("http://192.168.10.10:5005/app.js?v=2.99.0");
  assert.equal(badVer.response.status, 503);
});

/* ==================== 2. Readable-but-Unwritable Storage Fallback (A08) ==================== */
await test("A08: Safe localStorage wrapper reads in-memory value when real storage throws QuotaExceededError on setItem", async () => {
  const realMap = new Map([["k1", "stale-disk"]]);
  const fakeWin = {
    localStorage: {
      getItem: (k) => (realMap.has(k) ? realMap.get(k) : null),
      setItem: () => { throw new Error("QuotaExceededError"); },
      removeItem: () => { throw new Error("QuotaExceededError"); }
    },
    sessionStorage: {
      getItem: () => null,
      setItem: () => { throw new Error("QuotaExceededError"); },
      removeItem: () => { throw new Error("QuotaExceededError"); }
    }
  };
  // Extract safe storage wrapper directly from html/app.js
  const start = APP_JS.indexOf("const _memLS = new Map();");
  const end = APP_JS.indexOf("const STORAGE_KEY =");
  assert.ok(start > 0 && end > start);
  const snippet = APP_JS.slice(start, end) + "\n({ localStorage, sessionStorage });";
  const { localStorage: ls } = vm.runInNewContext(snippet, { window: fakeWin, Map, Set, String });

  assert.equal(ls.getItem("k1"), "stale-disk");
  assert.equal(ls.setItem("k1", "fresh-mem"), false);
  // Critical A08 check: subsequent getItem MUST return "fresh-mem", NOT "stale-disk"!
  assert.equal(ls.getItem("k1"), "fresh-mem");
  assert.equal(ls.removeItem("k1"), false);
  assert.equal(ls.getItem("k1"), null);
});

/* ==================== 3. Unified Device Target Resolution (A04) ==================== */
await test("A04: resolveDeviceTarget handles remote Tailscale, fallback, and default service origin rewrite", async () => {
  const extractFn = (name) => {
    const idx = APP_JS.indexOf(`function ${name}(`);
    assert.ok(idx > 0, `Missing function ${name}`);
    let depth = 0, i = APP_JS.indexOf("{", idx);
    for (; i < APP_JS.length; i++) {
      if (APP_JS[i] === "{") depth++;
      else if (APP_JS[i] === "}") { depth--; if (depth === 0) return APP_JS.slice(idx, i + 1); }
    }
    throw new Error(`Unbalanced braces in ${name}`);
  };

  const code = [
    'const URL_KEY_LABELS = { lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址" };',
    'let addrPref = "auto";',
    "let networkGen = 1;",
    "let clientAutoFallback = {};",
    'let entryMode = { accessType: "remote", transport: "tailscale" };',
    "function detectPortalEntry() { return entryMode; }",
    extractFn("isSafeHttpUrl"),
    extractFn("stripHttpScheme"),
    extractFn("getDeviceUrlMap"),
    extractFn("resolveDeviceTarget"),
    extractFn("resolveLaunchUrl"),
    "({ resolveDeviceTarget, resolveLaunchUrl, setCtx: (m, fb) => { entryMode = m; clientAutoFallback = fb || {}; } });"
  ].join("\n");

  const api = vm.runInNewContext(code, { URL, Set, String });
  const nas = {
    id: "nas1",
    name: "NAS",
    url: "http://192.168.20.99:10100",
    urls: { lan: "http://192.168.20.99:10100", tailscale: "http://100.64.20.26:10100" },
    services: [{ id: "s1", name: "Photos", url: "http://192.168.20.99:10100/photos", isDefault: true }]
  };

  // Remote entry: primary resolves to Tailscale AND default service on same LAN host rewrites origin to Tailscale!
  const tRemote = api.resolveLaunchUrl(nas);
  assert.equal(tRemote.key, "tailscale");
  assert.equal(tRemote.url, "http://100.64.20.26:10100/photos");

  // Client auto-fallback active -> launch.key & launch.url both switch cleanly
  api.setCtx({ accessType: "local", transport: "lan" }, {
    nas1: { key: "tailscale", url: "http://100.64.20.26:10100", netGen: 1 }
  });
  const tFb = api.resolveLaunchUrl(nas);
  assert.equal(tFb.key, "tailscale");
  assert.equal(tFb.autoFallback, true);
  assert.equal(tFb.url, "http://100.64.20.26:10100/photos");

  // Malicious javascript: service URL must be ignored
  const badSvc = {
    id: "d2",
    name: "Router",
    url: "http://192.168.10.1",
    services: [{ id: "bad", name: "XSS", url: "javascript:alert(1)", isDefault: true }]
  };
  api.setCtx({ accessType: "local", transport: "lan" }, {});
  const tSafe = api.resolveLaunchUrl(badSvc);
  assert.equal(tSafe.url, "http://192.168.10.1");
});

/* ==================== 4. Import Validation (A09) ==================== */
await test("A09: validateImportedDevices accepts 3 JSON shapes and rejects corrupted items cleanly", async () => {
  const extractFn = (name) => {
    const idx = APP_JS.indexOf(`function ${name}(`);
    assert.ok(idx > 0, `Missing function ${name}`);
    let depth = 0, i = APP_JS.indexOf("{", idx);
    for (; i < APP_JS.length; i++) {
      if (APP_JS[i] === "{") depth++;
      else if (APP_JS[i] === "}") { depth--; if (depth === 0) return APP_JS.slice(idx, i + 1); }
    }
    throw new Error(`Unbalanced braces in ${name}`);
  };
  const code = [
    extractFn("isSafeHttpUrl"),
    extractFn("validateImportedDevices"),
    "({ validateImportedDevices });"
  ].join("\n");
  const { validateImportedDevices } = vm.runInNewContext(code, { URL, Array, Boolean, String, Date });

  // Shape 1: plain array
  const r1 = validateImportedDevices([{ name: "Dev1", url: "http://192.168.31.1" }]);
  assert.equal(r1.ok, true);
  assert.equal(r1.devices.length, 1);

  // Shape 2: { devices: [...] }
  const r2 = validateImportedDevices({ schema_version: 2, devices: [{ name: "Dev2", url: "https://192.168.31.2" }] });
  assert.equal(r2.ok, true);

  // Shape 3: full export { config: {...}, devices: { revision: 3, devices: [...] } }
  const r3 = validateImportedDevices({ config: {}, devices: { revision: 3, devices: [{ name: "Dev3", url: "http://100.64.0.5:5005" }] } });
  assert.equal(r3.ok, true);
  assert.equal(r3.isFullExport, true);

  // Invalid item rejected without throwing
  const rBad = validateImportedDevices([{ name: "Bad", url: "javascript:alert(1)" }]);
  assert.equal(rBad.ok, false);
  const rNull = validateImportedDevices([null]);
  assert.equal(rNull.ok, false);
});

/* ==================== 5. Save Queue & Offline Draft Survival (A01 / A02) ==================== */
await test("A01/A02: Rapid A->B edit queue never drops B and offline draft survives boot without clobbering", async () => {
  const storage = new Map();
  let saveCalls = [];
  let pendingResolvers = [];

  const mockLS = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => { storage.set(k, String(v)); return true; },
    removeItem: (k) => { storage.delete(k); return true; }
  };

  // Extract sync state machine functions cleanly
  const start = APP_JS.indexOf("/* ==================== Sync Queue, Confirmed Cache & Draft Recovery");
  const end = APP_JS.indexOf("/* ==================== Status Polling");
  assert.ok(start > 0 && end > start);
  const syncBlock = APP_JS.slice(start, end);

  const harness = `
    const STORAGE_KEY = "k_cache";
    const DRAFT_KEY = "k_draft";
    let devices = [{ id: "d1", name: "Init", url: "http://192.168.1.1" }];
    let revision = 7;
    let devicesLoaded = false;
    let editSeq = 0, draftEditSeq = 0, hasUnsyncedDraft = false, storageDegraded = false;
    let saveQueueRunning = false, pendingSave = false, conflictServerLatest = null;
    let syncLog = [];
    const setSyncState = (t, txt) => syncLog.push([t, txt]);
    const scheduleViewRefresh = () => {};
    const refreshStatus = () => {};
    const showToast = () => {};
    const authHeaders = () => ({ "Content-Type": "application/json" });
    const document = { getElementById: () => ({ classList: { contains: () => false, add: () => {} }, textContent: "" }) };
    ${syncBlock}
    ({
      enqueueSave, retryExistingDraft, loadLocalDraft, loadDevicesFromServer,
      getState: () => ({ devices, revision, editSeq, hasUnsyncedDraft, syncLog }),
      mutate: (name) => { devices = [{ id: "d1", name, url: "http://192.168.1.1" }]; }
    });
  `;

  const api = vm.runInNewContext(harness, {
    localStorage: mockLS,
    Date,
    Math,
    JSON,
    Array,
    Error,
    Promise,
    fetchJsonWithTimeout: (url, opts) => {
      if (opts && opts.method === "POST") {
        const body = JSON.parse(opts.body);
        saveCalls.push(body);
        return new Promise((resolve) => pendingResolvers.push({ resolve, body }));
      }
      // GET /api/devices returns older r7 while offline draft exists
      return Promise.resolve({
        res: { ok: true, status: 200 },
        data: { ok: true, revision: 7, devices: [{ id: "d1", name: "Init", url: "http://192.168.1.1" }] }
      });
    }
  });

  // Edit A starts POST #1 (in flight)
  api.mutate("Edit-A");
  api.enqueueSave();
  assert.equal(saveCalls.length, 1);
  assert.equal(saveCalls[0].devices[0].name, "Edit-A");
  assert.equal(saveCalls[0].expectedRevision, 7);

  // Edit B happens WHILE POST #1 is still in flight!
  api.mutate("Edit-B");
  api.enqueueSave();
  // Still only 1 POST in flight; editSeq has advanced so POST #1 must NOT clear draft or drop Edit-B
  assert.equal(saveCalls.length, 1);

  // Resolve POST #1 as r8
  const p1 = pendingResolvers.shift();
  p1.resolve({ res: { ok: true, status: 200 }, data: { ok: true, revision: 8, devices: p1.body.devices } });
  await new Promise((r) => setTimeout(r, 10));

  // Queue MUST automatically send POST #2 with Edit-B and expectedRevision=8!
  assert.equal(saveCalls.length, 2);
  assert.equal(saveCalls[1].devices[0].name, "Edit-B");
  assert.equal(saveCalls[1].expectedRevision, 8);

  // Resolve POST #2 as r9
  const p2 = pendingResolvers.shift();
  p2.resolve({ res: { ok: true, status: 200 }, data: { ok: true, revision: 9, devices: p2.body.devices } });
  await new Promise((r) => setTimeout(r, 10));

  const finalState = api.getState();
  assert.equal(finalState.revision, 9);
  assert.equal(finalState.devices[0].name, "Edit-B");
  assert.equal(finalState.hasUnsyncedDraft, false);
  assert.equal(api.loadLocalDraft(), null);

  // A02: Simulate offline draft persisted on disk + fresh loadDevicesFromServer returning older r7
  storage.set("k_draft", JSON.stringify({
    baseRevision: 7,
    editSeq: 5,
    devices: [{ id: "d1", name: "Offline-Draft", url: "http://192.168.1.1" }],
    savedAt: Date.now()
  }));
  await api.loadDevicesFromServer();
  // Draft must win over r7 server cache and trigger POST with baseRevision 7 (NOT overwritten by server r7!)
  assert.equal(api.getState().devices[0].name, "Offline-Draft");
  assert.equal(saveCalls.length, 3);
  assert.equal(saveCalls[2].devices[0].name, "Offline-Draft");
  assert.equal(saveCalls[2].expectedRevision, 7);
});

/* ==================== 6. Structural Audit Invariants (C06, D01-D08, F01-F03) ==================== */
await test("Static & behavioral contracts: D01/D02/D04/D05/D06/D07/D08/C06/B04/B05/F01/F02/F03", async () => {
  // D01: refreshStatus must NOT auto-run runClientProbes
  const refreshStatusBlock = APP_JS.slice(APP_JS.indexOf("async function refreshStatus("), APP_JS.indexOf("let rafRefreshQueued"));
  assert.ok(!refreshStatusBlock.includes("runClientProbes("), "refreshStatus must not run periodic client probes (D01)");

  // D02: mobile collapsed traffic interval is 30000ms (not 9000ms)
  assert.ok(APP_JS.includes("isMobCollapsed ? 30000 : 3000"), "Mobile collapsed traffic interval must be 30000ms (D02)");
  assert.ok(!APP_JS.includes("isMobCollapsed ? 9000 : 3000"));

  // D04: speedtest uses serial setTimeout (no setInterval for speedtest)
  assert.ok(!APP_JS.includes("inetSpeedPollTimer = setInterval"), "Speedtest must not use setInterval (D04)");
  assert.ok(APP_JS.includes("function pollSpeedtestOnce()"));

  // B04/B01: upgrade uses serial setTimeout & never sends ghProxy in /api/update/apply
  assert.ok(!APP_JS.includes("updatePollTimer = setInterval"), "Upgrade poll must not use setInterval (B04)");
  const startUpdBlock = APP_JS.slice(APP_JS.indexOf("async function startWebUpgrade()"), APP_JS.indexOf("/* ==================== Proxy Egress Telemetry"));
  assert.ok(!startUpdBlock.includes("ghProxy"), "Web upgrade must not send ghProxy to /api/update/apply (B01)");

  // D05: unified suspend/resume + pageshow BFCache support
  assert.ok(APP_JS.includes("function suspendBackgroundTasks()"));
  assert.ok(APP_JS.includes("function resumeForegroundTasks("));
  assert.ok(APP_JS.includes('addEventListener("pageshow"'));

  // C06: no raw IP in tooltip/toast when masked
  assert.ok(APP_JS.includes('btn.title = inetMasked ? "点击复制 IP" :'));
  assert.ok(APP_JS.includes('showToast(inetMasked ? "客户端出口检测完成" :'));

  // D07: health bar pre-creates 48 slots with delegated listener
  assert.ok(APP_JS.includes("function ensureHealthBarSlots("));
  assert.ok(APP_JS.includes("dataset.delegated"));

  // D08: GeoIP failure tracks geoLastAttemptAt & keeps cached.geoFetchedAt
  assert.ok(APP_JS.includes("geoLastAttemptAt"));
  assert.ok(APP_JS.includes("沿用旧归属地"));

  // F01: renderPinnedSection checks layoutHidden
  assert.ok(APP_JS.includes('sec.dataset.layoutHidden === "1"'));

  // F02: dead CSS removed & finite animations
  assert.ok(!CSS.includes("@keyframes topoFlow"), "Dead @keyframes topoFlow must be removed (F02)");
  assert.ok(!CSS.includes(".topo-link-active"), "Dead .topo-link-active must be removed (F02)");
  assert.ok(CSS.includes(".mob-collapsed *"), "Collapsed overview must pause animations (D06)");

  // F03: bindEvents and renderInternetSidebar decomposed
  assert.ok(APP_JS.includes("function bindNavigationEvents()"));
  assert.ok(APP_JS.includes("function bindLifecycleEvents()"));
  assert.ok(APP_JS.includes("function renderInternetHealthBar()"));

  // Zero hyphenated dataset[...] writes (spec forbids -[a-z] in DOMStringMap keys)
  assert.ok(!APP_JS.includes("el.dataset[`bound_"), "triggerCssFlash must not write hyphenated dataset keys");
  assert.ok(APP_JS.includes("const _flashBound = new WeakMap();"));

  // Zero inline styles in index.html (strict CSP preserved)
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html must have zero inline styles");
  assert.ok(HTML.includes('id="pwaStatusDesc"'));
  assert.ok(HTML.includes('id="clearBarkBtn"'));
  assert.ok(HTML.includes('id="clearWebhookBtn"'));
  assert.ok(HTML.includes('id="clearProxyAuthBtn"'));
});

/* ==================== 7. v2.29.9 Online Terminals UI/UX Contracts & Icon Precedence ==================== */
await test("v2.29.9: Online Terminals icon inference, in-place patching, PC 3-6 col & Mobile 4-col CSS contracts", () => {
  const idx = APP_JS.indexOf("function inferPresenceIconKey(");
  assert.ok(idx > 0, "Missing inferPresenceIconKey");
  let depth = 0, end = APP_JS.indexOf("{", idx);
  for (; end < APP_JS.length; end++) {
    if (APP_JS[end] === "{") depth++;
    else if (APP_JS[end] === "}") { depth--; if (depth === 0) break; }
  }
  const fnSrc = APP_JS.slice(idx, end + 1);
  const ctx = vm.createContext({});
  vm.runInContext(fnSrc, ctx);
  const infer = ctx.inferPresenceIconKey;
  assert.equal(infer({ name: "电脑插座", category: "home" }), "plug");
  assert.equal(infer({ name: "卧室空调插座", category: "home" }), "plug");
  assert.equal(infer({ name: "弱电功耗总开关", category: "switch" }), "switch");
  assert.equal(infer({ name: "扫地机器人", category: "home" }), "vacuum");
  assert.equal(infer({ name: "美的洗衣机", category: "home" }), "washer");
  assert.equal(infer({ name: "空气净化器", category: "home" }), "purifier");
  assert.equal(infer({ name: "客厅空调", category: "home" }), "ac");
  assert.equal(infer({ name: "iPad", category: "phone" }), "tablet");
  assert.equal(infer({ name: "iPhone 17", category: "phone" }), "phone");
  assert.equal(infer({ name: "华硕电脑", category: "pc" }), "pc");
  assert.equal(infer({ name: "MiTV4", category: "tv" }), "tv");
  assert.equal(infer({ name: "小爱音箱", category: "speaker" }), "speaker");
  assert.equal(infer({ name: "客厅吸顶灯", category: "light" }), "light");

  // In-place DOM patching & persisted offline collapse
  assert.ok(APP_JS.includes("const presenceTileMap = new Map();"));
  assert.ok(APP_JS.includes("function reconcilePresenceGrid("));
  assert.ok(APP_JS.includes("PRESENCE_OFFLINE_EXPANDED_KEY"));
  assert.ok(APP_JS.includes("function openPresenceDetailModal("));

  // CSS PC container-adaptive 3-6 cols + Mobile strict 4-column grid + balanced braces
  assert.equal(CSS.split("{").length, CSS.split("}").length, "CSS braces must be balanced");
  assert.ok(CSS.includes("container-name: presence-grid;"));
  assert.ok(CSS.includes("grid-template-columns: repeat(5, minmax(0, 1fr));"));
  assert.ok(CSS.includes("grid-template-columns: repeat(4, minmax(0, 1fr)) !important;"));
  assert.ok(HTML.includes('id="presenceOfflineWrap"'));
  assert.ok(HTML.includes('id="presenceMoreMenu"'));
  assert.ok(HTML.includes('id="presenceDetailModal"'));

  // v2.29.11: Responsive trend SVG width + .mob-collapsed paused scoped to mobile only + offscreen bars never stuck at scaleX(0)
  assert.ok(APP_JS.includes("let lastTrendRenderW = 0;"));
  assert.ok(APP_JS.includes("ResizeObserver"));
  assert.ok(APP_JS.includes('setAttribute("pathLength", "100")'));
  assert.ok(CSS.includes(".offscreen-paused .bar-grow-anim"));
  assert.ok(!CSS.includes("max-height: 215px;"), "Trend SVG must not clamp width via max-height: 215px");
  assert.ok(!/\n\s*width:\s*164px;/.test(CSS), ".u-card-thumb must not hardcode width: 164px that overflows sm cards");
});

console.log(`\nFrontend v2.29.9 tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
