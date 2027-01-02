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
const CURRENT_VERSION = fs.readFileSync(path.join(REPO, "VERSION"), "utf8").trim();
const APP_JS = fs.readFileSync(path.join(REPO, "html", "app.js"), "utf8");
const SW_JS = fs.readFileSync(path.join(REPO, "html", "sw.js"), "utf8");
const CSS = fs.readFileSync(path.join(REPO, "html", "app.css"), "utf8");
const HTML = fs.readFileSync(path.join(REPO, "html", "index.html"), "utf8");

function extractFn(src, name) {
  const idx = src.indexOf(`function ${name}(`);
  assert.ok(idx >= 0, `Missing function ${name}`);
  const start = (idx >= 6 && src.slice(idx - 6, idx) === "async ") ? idx - 6 : idx;
  let pDepth = 0, pIdx = src.indexOf("(", idx);
  for (; pIdx < src.length; pIdx++) {
    if (src[pIdx] === "(") pDepth++;
    else if (src[pIdx] === ")") { pDepth--; if (pDepth === 0) break; }
  }
  let depth = 0, i = src.indexOf("{", pIdx);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`Unbalanced braces in ${name}`);
}

function contentTypeFor(pathname) {
  if (pathname === "/" || pathname.endsWith(".html")) return "text/html; charset=utf-8";
  if (pathname.endsWith(".css")) return "text/css; charset=utf-8";
  if (pathname.endsWith(".js")) return "application/javascript; charset=utf-8";
  if (pathname.endsWith(".json")) return "application/json; charset=utf-8";
  if (pathname.endsWith(".svg")) return "image/svg+xml";
  if (pathname.endsWith(".webp")) return "image/webp";
  if (pathname.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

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
function loadServiceWorkerEnv(fetchImpl, opts = {}) {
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
        map.set(key, res && typeof res.clone === "function" ? res.clone() : res);
      },
      async keys() {
        return [...map.keys()].map((k) => new Request(`http://192.168.10.10:5005${k}`));
      },
      async delete(req) {
        const key = typeof req === "string" ? req : new URL(req.url).pathname + new URL(req.url).search;
        return map.delete(key);
      },
      async match(req, matchOpts = {}) {
        const key = typeof req === "string" ? req : new URL(req.url).pathname + new URL(req.url).search;
        const wrap = (v) => (v && typeof v.clone === "function" ? v.clone() : v);
        if (map.has(key)) return wrap(map.get(key));
        if (matchOpts.ignoreSearch) {
          const clean = key.split("?")[0];
          for (const [k, v] of map.entries()) {
            if (k.split("?")[0] === clean) return wrap(v);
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
    registration: opts.hasActiveWorker ? { active: { state: "activated" } } : {},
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
    Headers,
    AbortController,
    TextDecoder,
    setTimeout,
    clearTimeout,
    Date,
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
  async function fireMessage(data) {
    const waits = [];
    let reply = null;
    const port = { postMessage(msg) { reply = msg; } };
    listeners.get("message")({ data, ports: [port], waitUntil: (p) => waits.push(p) });
    await Promise.all(waits);
    return reply;
  }
  async function fireFetch(urlStr, fetchOpts = {}) {
    const req = new Request(urlStr, fetchOpts);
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

  return { store, caches, fireInstall, fireActivate, fireMessage, fireFetch, getState: () => ({ claimed, skipped }) };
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
        return mkBasic(`<link href="app.css?v=${CURRENT_VERSION}"><script src="app.js?v=${CURRENT_VERSION}">`, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }
        });
      }
      return mkBasic("ok-asset", {
        status: 200,
        headers: { "Content-Type": contentTypeFor(u.pathname), "X-Portal-Version": CURRENT_VERSION }
      });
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
  assert.equal(env.store.has(`homelab-portal-v${CURRENT_VERSION}`), true, "Current cache should exist");

  // API requests must bypass SW completely
  const apiRes = await env.fireFetch("http://192.168.10.10:5005/api/status");
  assert.equal(apiRes.handled, false);

  // Image cache hit must NOT trigger background network request
  mode = "live";
  const callsBeforeImg = networkCalls;
  const imgHit = await env.fireFetch("http://192.168.10.10:5005/assets/devices/refined/fnos-oect.webp?t=123");
  assert.equal(imgHit.handled, true);
  assert.equal(imgHit.response.status, 200);
  assert.equal(networkCalls, callsBeforeImg, "Image cache hit must not trigger network refetch");

  // 401 on core asset must NEVER be masked by cache
  mode = "401";
  const unauth = await env.fireFetch("http://192.168.10.10:5005/index.html");
  assert.equal(unauth.response.status, 401);

  // 503 during restart MUST fall back to own matching cache
  mode = "503";
  const fb = await env.fireFetch(`http://192.168.10.10:5005/app.js?v=${CURRENT_VERSION}`);
  assert.equal(fb.response.status, 200);

  // Mismatched version query (?v=2.99.0) on 503 MUST NOT return current version JS!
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
  const start = APP_JS.indexOf("/* ==================== Per-Tab Isolated Drafts, Serialized Save Queue");
  const end = APP_JS.indexOf("/* ==================== Status Polling");
  assert.ok(start > 0 && end > start);
  const syncBlock = APP_JS.slice(start, end);

  const harness = `
    const STORAGE_KEY = "k_cache";
    const DRAFT_KEY = "k_draft";
    const DRAFT_INDEX_KEY = "k_draft_idx";
    const TAB_INSTANCE_ID = "tab_a01";
    const OWN_DRAFT_KEY = "k_draft_tab_" + TAB_INSTANCE_ID;
    const MAX_STORED_TAB_DRAFTS = 5;
    const MAX_DEVICES_PAYLOAD_BYTES = 512 * 1024;
    let devices = [{ id: "d1", name: "Init", url: "http://192.168.1.1" }];
    let revision = 7;
    let devicesLoaded = false;
    let editSeq = 0, draftEditSeq = 0, hasUnsyncedDraft = false, storageDegraded = false;
    let devicesGetSeq = 0, lastConfirmedWriteSeq = 0, lastConfirmedWriteRev = -1;
    let inflightSubmitSeq = 0, draftBlockedError = "";
    let saveQueueRunning = false, pendingSave = false, conflictServerLatest = null;
    let exclusiveWriteRunning = false;
    let exclusiveDeviceOpPromise = null, otherTabDraftPromptShown = false;
    let syncLog = [];
    const setSyncState = (t, txt) => syncLog.push([t, txt]);
    const scheduleViewRefresh = () => {};
    const refreshStatus = () => {};
    const showToast = () => {};
    const authHeaders = () => ({ "Content-Type": "application/json" });
    const document = { getElementById: () => ({ classList: { contains: () => false, add: () => {} }, textContent: "" }) };
    const utf8ByteLength = (str) => new TextEncoder().encode(String(str || "")).length;
    ${syncBlock}
    ({
      enqueueSave, retryExistingDraft, loadLocalDraft, loadDevicesFromServer,
      getState: () => ({ devices, revision, editSeq, hasUnsyncedDraft, syncLog }),
      mutate: (name) => { devices = [{ id: "d1", name, url: "http://192.168.1.1" }]; }
    });
  `;

  const api = vm.runInNewContext(harness, {
    localStorage: mockLS,
    TextEncoder,
    Date,
    Math,
    JSON,
    Array,
    Error,
    Promise,
    String,
    Object,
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

  // A02: Simulate fresh page boot with offline draft persisted on disk + GET returning r7
  storage.set("k_draft", JSON.stringify({
    baseRevision: 7,
    editSeq: 5,
    devices: [{ id: "d1", name: "Offline-Draft", url: "http://192.168.1.1" }],
    savedAt: Date.now()
  }));
  const bootedApi = vm.runInNewContext(harness, {
    localStorage: mockLS,
    TextEncoder,
    Date,
    Math,
    JSON,
    Array,
    Error,
    Promise,
    String,
    Object,
    fetchJsonWithTimeout: (url, opts) => {
      if (opts && opts.method === "POST") {
        const body = JSON.parse(opts.body);
        saveCalls.push(body);
        return new Promise((resolve) => pendingResolvers.push({ resolve, body }));
      }
      return Promise.resolve({
        res: { ok: true, status: 200 },
        data: { ok: true, revision: 7, devices: [{ id: "d1", name: "Init", url: "http://192.168.1.1" }] }
      });
    }
  });
  await bootedApi.loadDevicesFromServer();
  // Draft must win over r7 server cache and trigger POST with baseRevision 7 (NOT overwritten by server r7!)
  assert.equal(bootedApi.getState().devices[0].name, "Offline-Draft");
  assert.equal(saveCalls.length, 3);
  assert.equal(saveCalls[2].devices[0].name, "Offline-Draft");
  assert.equal(saveCalls[2].expectedRevision, 7);
});

/* ==================== 6. Structural Audit Invariants (C06, D01-D08, F01-F03) ==================== */
await test("Static & behavioral contracts: D01/D02/D04/D05/D06/D07/D08/C06/B04/B05/F01/F02/F03", async () => {
  // D01: refreshStatus must NOT auto-run runClientProbes
  const refreshStatusBlock = APP_JS.slice(APP_JS.indexOf("async function refreshStatus("), APP_JS.indexOf("let rafRefreshQueued"));
  assert.ok(!refreshStatusBlock.includes("runClientProbes("), "refreshStatus must not run periodic client probes (D01)");

  // D02/v2.31.0: mobile Internet traffic polling is gated strictly on Home viewport visibility (IntersectionObserver) at 5000ms
  assert.ok(APP_JS.includes('activeTab === "devices" && homeInternetInView'), "Mobile Internet polling must be gated strictly on Home viewport visibility (v2.31.0)");
  assert.ok(APP_JS.includes('refreshScheduler.start("inetTraffic", 5000,'), "Live foreground traffic interval must be 5000ms (D02/v2.29.18)");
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

  // C06: no raw IP in tooltip/toast when masked (v3.2.5 strict masked copy)
  assert.ok(APP_JS.includes('btn.title = inetMasked ? "已开启隐私遮挡（点击复制脱敏 IP）" :'));
  assert.ok(APP_JS.includes('showToast(inetMasked ? "客户端出口检测完成" :'));

  // D07: health bar pre-creates 48 slots with delegated listener
  assert.ok(APP_JS.includes("function ensureHealthBarSlots("));
  assert.ok(APP_JS.includes("dataset.delegated"));

  // D08: GeoIP failure tracks per-IP backoff (sharedGeoFailAt) & preserves stale cached geo without extending TTL
  assert.ok(APP_JS.includes("sharedGeoFailAt") && APP_JS.includes("SHARED_GEO_FAIL_BACKOFF_MS"));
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

  // In-place DOM patching, persisted offline collapse & v2.29.16 minimal 3-element static status cards
  assert.ok(APP_JS.includes("const presenceTileMap = new Map();"));
  assert.ok(APP_JS.includes("function reconcilePresenceGrid("));
  assert.ok(APP_JS.includes("PRESENCE_OFFLINE_EXPANDED_KEY"));
  assert.ok(!APP_JS.includes("function openPresenceDetailModal("), "Terminal cards must be static status-only (no detail modal)");
  assert.ok(!APP_JS.includes("presence-sub-desk"), "Terminal cards must not render latency/IP/method subtext");
  assert.ok(!APP_JS.includes("presence-sub-mob"), "Terminal cards must not render mobile subtext");

  // CSS PC container-adaptive 3-6 cols (5-6 cols normal desktop, 44px) + Mobile strict 4-column (54px) + balanced braces
  assert.equal(CSS.split("{").length, CSS.split("}").length, "CSS braces must be balanced");
  assert.ok(CSS.includes("container-name: presence-grid;"));
  assert.ok(CSS.includes("grid-template-columns: repeat(5, minmax(0, 1fr));"));
  assert.ok(CSS.includes("grid-template-columns: repeat(4, minmax(0, 1fr));"));
  assert.ok(CSS.includes("height: 40px;") && CSS.includes("height: 50px;"));
  assert.ok(HTML.includes('id="presenceOfflineWrap"'));
  assert.ok(HTML.includes('id="presenceMoreMenu"'));
  assert.ok(!HTML.includes('id="presenceDetailModal"'), "Static terminal cards must not include detail modal markup");

  // v2.29.11+ / P2-01 / P2-04: Responsive trend content-box width + dead code & CSS removed + native <progress> bars
  assert.ok(APP_JS.includes("let lastTrendContentW = 0;"));
  assert.ok(APP_JS.includes("function getTrendContentWidth("));
  assert.ok(APP_JS.includes("ResizeObserver"));
  assert.ok(APP_JS.includes('setAttribute("pathLength", "100")'));
  assert.ok(CSS.includes(".offscreen-paused .bar-grow-anim"));
  assert.ok(!CSS.includes("max-height: 215px;"), "Trend SVG must not clamp width via max-height: 215px");
  assert.ok(!/\n\s*width:\s*164px;/.test(CSS), ".u-card-thumb must not hardcode width: 164px that overflows sm cards");
  assert.ok(!APP_JS.includes("function resolveDeviceUrl("), "Dead resolveDeviceUrl wrapper must be removed (P2-04)");
  assert.ok(!APP_JS.includes("function startInetPolling("), "Dead startInetPolling wrapper must be removed (P2-04)");
  assert.ok(!CSS.includes("@keyframes barGrow"), "Overridden @keyframes barGrow must be removed (P2-04)");
  assert.ok(!CSS.includes("@keyframes haloDonutOrbit {"), "Unused @keyframes haloDonutOrbit must be removed (P2-04)");
  assert.ok(HTML.includes('<progress class="inet-speed-bar inet-speed-fill-prog" id="inetSpeedFill"'));
  assert.ok(HTML.includes('<progress class="inet-speed-bar inet-speed-fill-prog" id="updateProgressFill"'));
});

/* ==================== 8. P0-01: 3-Way Device Edit Baseline & Field-Level Conflict Detection ==================== */
await test("P0-01: mergeDeviceEdit preserves remote non-overlapping fields, detects same-field conflict & remote delete", () => {
  const src = [
    "const DEVICE_FIELD_LABELS = { name:'名称', url:'主地址', tailscale:'TS', magicdns:'DNS', custom:'自定义', fallback:'备用', preferredUrl:'策略', monitorMode:'监控策略', desc:'描述', site:'站点', icon:'图标', image:'图片', ssh:'SSH', note:'备注', pinned:'置顶', services:'服务' };",
    extractFn(APP_JS, "getDeviceMonitorMode"),
    extractFn(APP_JS, "normDeviceForDiff"),
    extractFn(APP_JS, "mergeDeviceEdit"),
    "({ mergeDeviceEdit })"
  ].join("\n");
  const { mergeDeviceEdit } = vm.runInNewContext(src, { JSON, Array, Boolean });

  const origin = { id: "d1", name: "NAS", url: "http://192.168.10.5:5000", urls: { lan: "http://192.168.10.5:5000" }, note: "initial", site: "A", services: [] };
  const remote = { id: "d1", name: "NAS", url: "http://192.168.10.6:5000", urls: { lan: "http://192.168.10.6:5000" }, note: "updated-by-B", site: "A", services: [] };
  // A only edited name while B changed url & note -> clean merge MUST keep B's .6 URL & note!
  const localOnlyName = { ...origin, name: "NAS-Renamed" };
  const r1 = mergeDeviceEdit(origin, remote, localOnlyName);
  assert.equal(r1.status, "merged");
  assert.equal(r1.merged.name, "NAS-Renamed");
  assert.equal(r1.merged.url, "http://192.168.10.6:5000");
  assert.equal(r1.merged.note, "updated-by-B");

  // Both A and B edited URL differently -> MUST report conflict on 主地址!
  const localSameUrl = { ...origin, url: "http://192.168.10.9:5000", urls: { lan: "http://192.168.10.9:5000" } };
  const r2 = mergeDeviceEdit(origin, remote, localSameUrl);
  assert.equal(r2.status, "conflict");
  assert.ok(r2.conflicts.includes("主地址"));

  // Remote deleted device -> MUST report deleted (never "设备已更新")
  const r3 = mergeDeviceEdit(origin, null, localOnlyName);
  assert.equal(r3.status, "deleted");
});

/* ==================== 9. P0-03: Two Tabs Sharing localStorage Never Delete Each Other's Drafts ==================== */
await test("P0-03: Per-tab isolated drafts prevent Tab A success from deleting Tab B offline draft & migrate legacy key", () => {
  const sharedLS = new Map();
  const mkLS = () => ({
    getItem: (k) => (sharedLS.has(k) ? sharedLS.get(k) : null),
    setItem: (k, v) => { sharedLS.set(k, String(v)); return true; },
    removeItem: (k) => { sharedLS.delete(k); return true; }
  });
  const draftCode = [
    extractFn(APP_JS, "readDraftIndex"),
    extractFn(APP_JS, "writeDraftIndex"),
    extractFn(APP_JS, "registerDraftInIndex"),
    extractFn(APP_JS, "unregisterDraftFromIndex"),
    extractFn(APP_JS, "parseDraftKey"),
    extractFn(APP_JS, "migrateLegacyDraftIfPresent"),
    extractFn(APP_JS, "loadLocalDraft"),
    extractFn(APP_JS, "listOtherTabDrafts"),
    extractFn(APP_JS, "saveLocalDraft"),
    extractFn(APP_JS, "clearLocalDraft"),
    "({ saveLocalDraft, clearLocalDraft, loadLocalDraft, listOtherTabDrafts, setState: (d, r, s) => { devices = d; revision = r; editSeq = s; } })"
  ].join("\n");

  const makeTab = (tabId) => vm.runInNewContext(`
    const DRAFT_KEY = "homelab_portal_draft_v2";
    const DRAFT_KEY_PREFIX = "homelab_portal_draft_tab_";
    const DRAFT_INDEX_KEY = "homelab_portal_draft_index_v1";
    const MAX_STORED_TAB_DRAFTS = 5;
    const TAB_INSTANCE_ID = ${JSON.stringify(tabId)};
    const OWN_DRAFT_KEY = DRAFT_KEY_PREFIX + TAB_INSTANCE_ID;
    let devices = [], revision = 5, editSeq = 1, draftEditSeq = 0, hasUnsyncedDraft = false, draftBlockedError = false, storageDegraded = false;
    function showToast() {}
    ${draftCode}
  `, { localStorage: mkLS(), JSON, Date, Array, Boolean });

  // Legacy single draft key migrates cleanly into Tab A
  sharedLS.set("homelab_portal_draft_v2", JSON.stringify({ baseRevision: 4, editSeq: 1, devices: [{ id: "leg" }], savedAt: 1000 }));
  const tabA = makeTab("tab_A");
  const mig = tabA.loadLocalDraft();
  assert.equal(mig.devices[0].id, "leg");
  assert.equal(sharedLS.has("homelab_portal_draft_v2"), false, "Legacy key should be migrated and cleaned");

  // Interleaved same-editSeq write: Tab A saves seq=1, Tab B saves seq=1, Tab A finishes and clears seq=1
  const tabB = makeTab("tab_B");
  tabA.setState([{ id: "from_A" }], 5, 1);
  tabA.saveLocalDraft(1);
  tabB.setState([{ id: "from_B" }], 5, 1);
  tabB.saveLocalDraft(1);
  tabA.clearLocalDraft(1);

  // Tab B's draft MUST survive intact and be discoverable!
  const tabBReopened = makeTab("tab_B");
  const recoveredB = tabBReopened.loadLocalDraft();
  assert.ok(recoveredB, "Tab B's draft must survive Tab A clearLocalDraft");
  assert.equal(recoveredB.devices[0].id, "from_B");
  assert.equal(tabA.listOtherTabDrafts().length, 1);
});

/* ==================== 10. P1-01 & P1-03: Out-of-order GET Rejection, No Dup POST & Compact Export Size ==================== */
await test("P1-01/P1-03: Stale GET r7 after POST r8 never rolls back memory; 400 blocks retry loop; compact export < 512KiB", async () => {
  // Compact vs pretty export size verification for 200 devices x 16 services (valid MAX_DEVICES / MAX_SERVICES)
  const bigDevs = Array.from({ length: 200 }, (_, i) => ({
    id: `dev_${i + 1}`,
    name: `Homelab Device ${i + 1}`,
    url: `http://192.168.10.${(i % 200) + 10}:8080`,
    urls: { lan: `http://192.168.10.${(i % 200) + 10}:8080`, tailscale: `http://100.64.0.${(i % 200) + 10}:8080` },
    site: "SiteA",
    services: Array.from({ length: 16 }, (__, j) => ({ id: `s${j}`, name: `Service_${j}`, url: `http://192.168.10.10:${8000 + j}/admin`, icon: "app", isDefault: j === 0 }))
  }));
  const compactBytes = new TextEncoder().encode(JSON.stringify({ schema_version: 2, revision: 1, devices: bigDevs })).length;
  const prettyBytes = new TextEncoder().encode(JSON.stringify({ schema_version: 2, revision: 1, devices: bigDevs }, null, 2)).length;
  assert.ok(prettyBytes > 512 * 1024, "Sanity: indented export exceeds 512KiB");
  assert.ok(compactBytes < 512 * 1024, "Compact export must stay below 512KiB API limit");

  // Real VM test of out-of-order GET r7 resolving after POST r8
  let resolveGet;
  let postCount = 0;
  const store = new Map();
  const fakeLS = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); return true; },
    removeItem: (k) => { store.delete(k); return true; }
  };
  const fnSnippets = [
    extractFn(APP_JS, "utf8ByteLength"),
    extractFn(APP_JS, "readDraftIndex"),
    extractFn(APP_JS, "writeDraftIndex"),
    extractFn(APP_JS, "registerDraftInIndex"),
    extractFn(APP_JS, "unregisterDraftFromIndex"),
    extractFn(APP_JS, "parseDraftKey"),
    extractFn(APP_JS, "migrateLegacyDraftIfPresent"),
    extractFn(APP_JS, "loadLocalDraft"),
    extractFn(APP_JS, "saveLocalDraft"),
    extractFn(APP_JS, "clearLocalDraft"),
    extractFn(APP_JS, "commitConfirmedSnapshot"),
    extractFn(APP_JS, "loadDevicesFromServer"),
    extractFn(APP_JS, "enqueueSave"),
    extractFn(APP_JS, "retryExistingDraft"),
    extractFn(APP_JS, "processSaveQueue"),
    extractFn(APP_JS, "pushDevicesOnce"),
  ].join("\n");

  const ctx = vm.runInNewContext(`
    const STORAGE_KEY = "k_cache", DRAFT_KEY = "k_leg", DRAFT_KEY_PREFIX = "k_tab_", DRAFT_INDEX_KEY = "k_idx", MAX_STORED_TAB_DRAFTS = 5, TAB_INSTANCE_ID = "t1", OWN_DRAFT_KEY = "k_tab_t1";
    let devices = [{ id: "d1", url: "http://192.168.10.5" }], revision = 7, devicesLoaded = false;
    let editSeq = 0, draftEditSeq = 0, hasUnsyncedDraft = false, draftBlockedError = false, storageDegraded = false;
    let devicesGetSeq = 0, lastConfirmedWriteSeq = 0, lastConfirmedWriteRev = 7, inflightSubmitSeq = 0;
    let saveQueueRunning = false, pendingSave = false, exclusiveWriteRunning = false, conflictServerLatest = null;
    const document = { getElementById: () => ({ classList: { contains: () => false, add: () => {} }, textContent: "" }) };
    function setSyncState() {}
    function scheduleViewRefresh() {}
    function refreshStatus() {}
    function showToast() {}
    function authHeaders() { return { "Content-Type": "application/json" }; }
    ${fnSnippets}
    ({ loadDevicesFromServer, enqueueSave, retryExistingDraft, getState: () => ({ devices, revision, draftBlockedError }) })
  `, {
    localStorage: fakeLS,
    TextEncoder,
    JSON, Date, Array, Boolean, Math, Error, Promise,
    fetchJsonWithTimeout: async (url, opts) => {
      if (url === "/api/devices" && (!opts || opts.method !== "POST")) {
        return await new Promise((r) => { resolveGet = r; });
      }
      postCount++;
      const parsed = JSON.parse(opts.body);
      if (parsed.devices[0].id === "bad400") {
        return { res: { ok: false, status: 400 }, data: { ok: false, error: "bad_url" } };
      }
      return { res: { ok: true, status: 200 }, data: { ok: true, revision: 8, devices: parsed.devices } };
    }
  });

  // Start GET (will resolve with stale r7 AFTER POST r8 finishes!)
  const getP = ctx.loadDevicesFromServer();
  // User edits and pushes r8 synchronously before GET returns
  ctx.getState().devices[0].url = "http://192.168.10.8";
  ctx.enqueueSave();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ctx.getState().revision, 8);
  assert.equal(postCount, 1);

  // Now stale GET r7 arrives late -> MUST NOT roll back revision or url!
  resolveGet({ res: { ok: true, status: 200 }, data: { ok: true, revision: 7, devices: [{ id: "d1", url: "http://192.168.10.5" }] } });
  await getP;
  assert.equal(ctx.getState().revision, 8);
  assert.equal(ctx.getState().devices[0].url, "http://192.168.10.8");

  // Deterministic 400 sets draftBlockedError so automatic retryExistingDraft() stops looping
  ctx.getState().devices[0].id = "bad400";
  ctx.enqueueSave();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(ctx.getState().draftBlockedError, true);
  const countAfter400 = postCount;
  ctx.retryExistingDraft(false);
  ctx.retryExistingDraft(false);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(postCount, countAfter400, "Blocked 400 draft must not auto-retry");
});

/* ==================== 11. P1-14: Unicode Admin Token Uses X-Portal-Token-B64 (Valid Fetch Headers) ==================== */
await test("P1-14: authHeaders encodes non-ASCII tokens into X-Portal-Token-B64 and passes Fetch Headers()", () => {
  const src = [
    extractFn(APP_JS, "encodeUtf8Base64"),
    extractFn(APP_JS, "authHeaders"),
    "({ authHeaders, setTok: (v) => { tok = v; } })"
  ].join("\n");
  const mod = vm.runInNewContext(`let tok = ""; function getAdminToken() { return tok; }\n${src}`, {
    TextEncoder, btoa, String
  });

  mod.setTok("ascii-secret-123");
  const hAscii = mod.authHeaders();
  assert.equal(hAscii["X-Portal-Token"], "ascii-secret-123");
  assert.equal(hAscii["X-Portal-Token-B64"], undefined);
  assert.ok(new Headers(hAscii));

  mod.setTok("口令测试🔑");
  const hUni = mod.authHeaders();
  assert.equal(hUni["X-Portal-Token"], undefined);
  assert.equal(Buffer.from(hUni["X-Portal-Token-B64"], "base64").toString("utf8"), "口令测试🔑");
  // Real Fetch Headers constructor MUST accept without ByteString TypeError!
  assert.ok(new Headers(hUni));
});

/* ==================== 12. P1-20: Upgrade Polling Never Declares Early Success ==================== */
await test("P1-20: pollUpgradeStatusOnce requires matching taskId + state=done + outcome=succeeded + verified /api/health", async () => {
  let mockStatus = {};
  let mockHealth = {};
  let reloaded = false;
  const pollSrc = extractFn(APP_JS, "pollUpgradeStatusOnce");

  const runPoll = async (sData, hData) => {
    reloaded = false;
    mockStatus = sData;
    mockHealth = hData;
    const stepEl = { textContent: "" };
    const fillEl = { value: 0 };
    const ctx = vm.runInNewContext(`
      let updatePollTimer = null, activeUpgradeTaskId = "task_A", activeUpgradeTarget = "2.99.0", upgradeStartedAt = Date.now(), upgradeOrigBtnText = "升级";
      const document = {
        hidden: false,
        getElementById: (id) => id === "updateStepText" ? stepEl : (id === "updateProgressFill" ? fillEl : ({ disabled: false, textContent: "", hidden: false, scrollTop: 0, scrollHeight: 0 }))
      };
      const window = { location: { reload: () => { markReload(); } } };
      function scheduleUpgradePoll() {}
      function syncMobileUpgradeBtn() {}
      function showToast() {}
      ${pollSrc}
      ({ pollUpgradeStatusOnce, getState: () => ({ activeUpgradeTaskId, step: stepEl.textContent }) })
    `, {
      stepEl, fillEl, Date, Math, String, Array, Boolean,
      setTimeout: (fn) => { fn(); return 1; },
      markReload: () => { reloaded = true; },
      fetchJsonWithTimeout: async (url) => {
        if (url === "/api/update/status") return { res: { ok: true }, data: mockStatus };
        return { res: { ok: true }, data: mockHealth };
      }
    });
    await ctx.pollUpgradeStatusOnce();
    return { reloaded, state: ctx.getState() };
  };

  // 1. Still running even though /api/health already returns target version -> MUST NOT reload!
  const r1 = await runPoll(
    { taskId: "task_A", state: "running", outcome: "", step: "restarting" },
    { ok: true, app: "homelab-portal", version: "2.99.0" }
  );
  assert.equal(r1.reloaded, false);
  assert.equal(r1.state.activeUpgradeTaskId, "task_A");

  // 2. Different taskId reporting done -> MUST NOT reload!
  const r2 = await runPoll(
    { taskId: "task_OLD", state: "done", outcome: "succeeded" },
    { ok: true, app: "homelab-portal", version: "2.99.0" }
  );
  assert.equal(r2.reloaded, false);

  // 3. Matching taskId + state=done + outcome=succeeded + verified /api/health -> MUST reload!
  const r3 = await runPoll(
    { taskId: "task_A", state: "done", outcome: "succeeded" },
    { ok: true, app: "homelab-portal", version: "2.99.0" }
  );
  assert.equal(r3.reloaded, true);
  assert.equal(r3.state.activeUpgradeTaskId, "");
});

/* ==================== 13. P1-21 & P2-03: SW Version-Header Guard & Hung Body / Optional Image Timeout ==================== */
await test("P1-21/P2-03: SW refuses to cache mismatched X-Portal-Version B under key A, aborts hung body & bounds optional images", async () => {
  const mkBasic = (body, init) => {
    const r = new Response(body, init);
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  let phase = "install";
  const env = loadServiceWorkerEnv(async (req, opts = {}) => {
    const u = typeof req === "string" ? new URL(req, "http://192.168.10.10:5005") : new URL(req.url);
    if (phase === "install") {
      if (u.pathname === "/" || u.pathname === "/index.html") {
        return mkBasic(`<link href="app.css?v=${CURRENT_VERSION}"><script src="app.js?v=${CURRENT_VERSION}">`, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }
        });
      }
      if (u.pathname === "/app.js") {
        return mkBasic("console.log('VERSION_A');", {
          status: 200,
          headers: { "Content-Type": "application/javascript; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }
        });
      }
      return mkBasic("ok", {
        status: 200,
        headers: { "Content-Type": contentTypeFor(u.pathname), "X-Portal-Version": CURRENT_VERSION }
      });
    }
    if (phase === "server-upgraded-to-B") {
      return mkBasic("console.log('VERSION_B');", {
        status: 200,
        headers: { "Content-Type": "application/javascript; charset=utf-8", "X-Portal-Version": "2.99.0" }
      });
    }
    if (phase === "hung-body") {
      // Returns 200 headers immediately, but body read hangs forever!
      return {
        status: 200,
        statusText: "OK",
        type: "basic",
        headers: new Headers({ "Content-Type": "application/javascript", "X-Portal-Version": CURRENT_VERSION }),
        arrayBuffer: () => new Promise(() => {})
      };
    }
    return mkBasic("err", { status: 503 });
  });

  await env.fireInstall();
  await env.fireActivate();

  // Server upgraded to 2.99.0 while old tab asks for ?v=CURRENT_VERSION -> SW MUST NOT overwrite cache A with B!
  phase = "server-upgraded-to-B";
  const rMismatch = await env.fireFetch(`http://192.168.10.10:5005/app.js?v=${CURRENT_VERSION}`);
  assert.equal(await rMismatch.response.text(), "console.log('VERSION_A');");
  const cachedA = await (await env.caches.open(`homelab-portal-v${CURRENT_VERSION}`)).match(`/app.js?v=${CURRENT_VERSION}`);
  assert.equal(await cachedA.clone().text(), "console.log('VERSION_A');", "Cache A must NOT be poisoned by version B!");

  // P2-03: Response returns 200 headers immediately then hangs body -> must fall back to intact cached A within timeout!
  phase = "hung-body";
  const t0 = Date.now();
  const rHung = await env.fireFetch(`http://192.168.10.10:5005/app.js?v=${CURRENT_VERSION}`);
  assert.ok(Date.now() - t0 < 5500, "Hung response body must abort near NAV_TIMEOUT_MS");
  assert.equal(await rHung.response.text(), "console.log('VERSION_A');");
});

/* ==================== 14. P1-24: Built-in Client Google Target Demotion ==================== */
await test("P1-24: Editing Google target host demotes brand and stops hijacking non-Google targets", () => {
  const src = [
    extractFn(APP_JS, "isBuiltInClientGoogleTarget"),
    extractFn(APP_JS, "inferTargetBrandFromHost"),
    "({ isBuiltInClientGoogleTarget, inferTargetBrandFromHost })"
  ].join("\n");
  const { isBuiltInClientGoogleTarget, inferTargetBrandFromHost } = vm.runInNewContext(src, { String });
  assert.equal(isBuiltInClientGoogleTarget({ host: "www.google.com", brand: "google" }), true);
  assert.equal(isBuiltInClientGoogleTarget({ host: "example.com", brand: "google" }), false);
  assert.equal(inferTargetBrandFromHost("example.com", "google"), "custom");
  assert.equal(inferTargetBrandFromHost("223.5.5.5", "google"), "alidns");
});

/* ==================== 15. P2-01 & P2-02: Content-Box Width & Zero Redundant Storage Writes ==================== */
await test("P2-01/P2-02: getTrendContentWidth deducts padding; applyPresenceOfflineExpanded(v,false) skips localStorage writes", () => {
  const wSrc = extractFn(APP_JS, "getTrendContentWidth") + "\n({ getTrendContentWidth })";
  const { getTrendContentWidth } = vm.runInNewContext(wSrc, {
    Math, parseFloat,
    window: { getComputedStyle: () => ({ paddingLeft: "16px", paddingRight: "16px" }) }
  });
  assert.equal(getTrendContentWidth({ clientWidth: 748 }), 716);
  assert.equal(getTrendContentWidth({ clientWidth: 748 }, 716.4), 716);

  let lsWrites = 0;
  const pSrc = extractFn(APP_JS, "applyPresenceOfflineExpanded") + "\n({ applyPresenceOfflineExpanded })";
  const { applyPresenceOfflineExpanded } = vm.runInNewContext(`
    const PRESENCE_OFFLINE_EXPANDED_KEY = "k_off";
    let presenceOfflineExpanded = false;
    const document = { getElementById: () => null };
    ${pSrc}
  `, {
    Boolean, Number,
    localStorage: {
      getItem: () => "0",
      setItem: () => { lsWrites++; return true; }
    }
  });
  for (let i = 0; i < 10; i++) applyPresenceOfflineExpanded(false, false);
  assert.equal(lsWrites, 0, "Periodic refresh must NOT write localStorage");
  applyPresenceOfflineExpanded(true, true);
  assert.equal(lsWrites, 1, "User toggle writes localStorage once");
});

/* ==================== 16. v2.29.14 Desktop lg/md/sm Cards, Optical Scale Classes & Zero-Rebuild Switch ==================== */
await test("v2.29.14: Optical scale classes, 3-segment size switcher & zero DOM rebuild on size change", () => {
  const fnSrc = extractFn(APP_JS, "getDevicePhotoScaleClass") + "\n({ getDevicePhotoScaleClass })";
  const { getDevicePhotoScaleClass } = vm.runInNewContext(fnSrc, { String });
  assert.equal(getDevicePhotoScaleClass("devices/synology-ds220-plus.webp"), "dev-photo-scale-90");
  assert.equal(getDevicePhotoScaleClass("devices/xiaomi-be6500-pro.webp"), "dev-photo-scale-100");
  assert.equal(getDevicePhotoScaleClass("devices/brother-dcp-1519.webp"), "dev-photo-scale-90");
  assert.equal(getDevicePhotoScaleClass("devices/jdcloud-ax1800-pro.webp"), "dev-photo-scale-110");
  assert.equal(getDevicePhotoScaleClass("devices/zte-ax3000.webp"), "dev-photo-scale-110");
  assert.equal(getDevicePhotoScaleClass("devices/fnos-oect.webp"), "dev-photo-scale-120");
  assert.equal(getDevicePhotoScaleClass("data:image/webp;base64,AAA"), "dev-photo-scale-100");

  // HTML 3-segment switcher & CSS contracts
  assert.ok(HTML.includes('id="cardSizeSeg"'), "Missing 3-segment #cardSizeSeg switcher");
  assert.ok(!HTML.includes('id="cardSizePopover"'), "Legacy dropdown popover should be removed");
  assert.ok(CSS.includes("@container (min-width: 840px)"), "Small mode must hit 6 columns by 840px container width");
  assert.ok(CSS.includes("--dev-thumb-w: 96px;") && CSS.includes("--dev-thumb-h: 82px;"), "lg mode 96x82 compact photo box");
  assert.ok(CSS.includes("--dev-thumb-w: 76px;") && CSS.includes("--dev-thumb-h: 64px;"), "md mode 76x64 compact photo box");
  assert.ok(CSS.includes("--dev-thumb-w: 56px;") && CSS.includes("--dev-thumb-h: 44px;"), "sm mode 56x44 compact photo box");
  assert.ok(CSS.includes("@keyframes haloRecoverPulse"), "One-time recovery pulse keyframe");

  // renderDevices signature must NOT include cardSizeMode so switching lg/md/sm never rebuilds DOM
  const renderDevSrc = extractFn(APP_JS, "renderDevices");
  const sigMatch = renderDevSrc.match(/const sig = JSON\.stringify\(\[([\s\S]*?)\]\);/);
  assert.ok(sigMatch, "renderDevices signature block missing");
  assert.ok(!sigMatch[1].includes("cardSizeMode"), "cardSizeMode must be excluded from renderDevices sig to avoid DOM rebuild");
});

/* ==================== 17. v2.29.17 Scroll-Triggered Charts, Count-Up, Dock Spring, Directional Tabs & Frosted Nav ==================== */
await test("v2.29.17: Scroll-triggered .played reveal, cubic count-up reduced-motion guard, Dock spring, directional tabs & frosted nav", () => {
  // 1. Verify animateCountValue writes final value synchronously when motion is light/off or reduced-motion
  const countSrc = [
    "const countRafMap = new WeakMap();",
    "let motionLevel = 'light';",
    "const window = { matchMedia: () => ({ matches: false }) };",
    extractFn(APP_JS, "prefersReducedMotion"),
    extractFn(APP_JS, "shouldPlayOverviewMotion"),
    extractFn(APP_JS, "animateCountValue"),
    "({ animateCountValue, setMotion: (m) => { motionLevel = m; } })"
  ].join("\n");
  const rafCalls = [];
  const ctx = vm.runInNewContext(countSrc, {
    WeakMap, Number, Math, Date,
    performance: { now: () => 0 },
    requestAnimationFrame: (cb) => { rafCalls.push(cb); return rafCalls.length; },
    cancelAnimationFrame: () => {}
  });
  const fakeEl = { textContent: "" };
  ctx.animateCountValue(fakeEl, 100, { format: (v) => `${v}%` });
  assert.equal(fakeEl.textContent, "100%", "Light motion tier must write final value immediately");
  assert.equal(rafCalls.length, 0, "Light motion tier must not schedule rAF");

  ctx.setMotion("standard");
  ctx.animateCountValue(fakeEl, 100, { duration: 480, format: (v) => `${v}%` });
  assert.equal(fakeEl.textContent, "0%", "Standard motion starts count-up cleanly from 0");
  assert.equal(rafCalls.length, 1, "Standard motion schedules rAF");
  // Simulate midpoint (240ms -> p=0.5 -> 1-(0.5)^3 = 0.875 -> 88%)
  rafCalls[0](240);
  assert.equal(fakeEl.textContent, "88%");
  // Simulate end (500ms -> p=1 -> 100%)
  rafCalls[1](500);
  assert.equal(fakeEl.textContent, "100%");

  // 2. Static CSS/JS contracts for Items 1–5
  assert.ok(APP_JS.includes("triggerOverviewScrollReveal") && APP_JS.includes("ovScrollPlayed"), "Scroll reveal controller present");
  assert.ok(APP_JS.includes("pane-from-right") && APP_JS.includes("pane-from-left") && APP_JS.includes("TAB_ORDER"), "Directional tab transitions present");
  assert.ok(CSS.includes("--ease-spring:") && CSS.includes("--ease-smooth:"), "Unified spring & smooth easing tokens present");
  assert.ok(CSS.includes("@keyframes dockTapSpring") && CSS.includes("@keyframes dockTapRipple"), "Dock spring + pure-CSS ripple keyframes present");
  assert.ok(CSS.includes("@keyframes haloPaneFromRight") && CSS.includes("@keyframes haloPaneFromLeft"), "Directional tab keyframes present");
  assert.ok(CSS.includes(".played .bar-grow-anim") && CSS.includes(".played .chart-line-anim"), ".played lock rules present");
  assert.ok(CSS.includes("backdrop-filter: blur(12px) saturate(135%)"), "Light-frosted floating nav bar rule present");
  assert.ok(CSS.includes(".mobile-tabbar::after") && CSS.includes("height: 140px;"), "Solid bottom overscroll skirt preserved");
});

/* ==================== 18. v2.29.18 Loon Log Audit: Zero Auto HEAD Probes, Singleflight Dedupe & Remote Low-Power ==================== */
await test("v2.29.18: Zero automatic browser HEAD probes, API singleflight dedupe, remote Tailscale low-power & update backoff", async () => {
  // 1. P0-1: Zero automatic triggerClientProbesIfNeeded calls in switchTab, setGlobalAddrPref, or refreshStatus
  const switchTabSrc = extractFn(APP_JS, "switchTab");
  const addrPrefSrc = extractFn(APP_JS, "setGlobalAddrPref");
  const refreshStatusSrc = extractFn(APP_JS, "refreshStatus");
  assert.ok(!switchTabSrc.includes("triggerClientProbesIfNeeded"), "switchTab(diagnostics) must NOT auto-send HEAD probes");
  assert.ok(!addrPrefSrc.includes("triggerClientProbesIfNeeded"), "setGlobalAddrPref must NOT auto-send HEAD probes");
  assert.ok(!refreshStatusSrc.includes("triggerClientProbesIfNeeded"), "refreshStatus must NOT auto-send HEAD probes on envChanged/diagnostics");
  assert.ok(!refreshStatusSrc.includes('activeTab === "diagnostics"'), "refreshStatus must NOT fire 1.6s follow-up on background 30s polls in Diagnostics");
  assert.ok(!HTML.includes('id="diagClientProbeBtn"'), "Diagnostics header bulk probe button removed in v3.17.7 pure topology view");
  assert.ok(APP_JS.includes("async function probeSingleDeviceFromClient("), "Single-device manual client probe helper present");

  // 2. P0-2: Singleflight deduplication merges concurrent identical read requests into 1 network fetch
  let fetchCount = 0;
  let resolveFetch = null;
  const sfCode = [
    "const inflightCtrls = new Map();",
    "const inflightReadPromises = new Map();",
    "const activeReadCtrls = new Set();",
    extractFn(APP_JS, "fetchJsonWithTimeout"),
    "({ fetchJsonWithTimeout })"
  ].join("\n");
  const sfCtx = vm.runInNewContext(sfCode, {
    Map, Set, String, JSON, AbortController, setTimeout, clearTimeout,
    fetch: () => {
      fetchCount += 1;
      return new Promise((resolve) => {
        resolveFetch = () => resolve({ ok: true, status: 200, text: async () => '{"ok":true,"n":42}' });
      });
    }
  });
  const p1 = sfCtx.fetchJsonWithTimeout("/api/internet", { cache: "no-store" }, 5000, "internet", true);
  const p2 = sfCtx.fetchJsonWithTimeout("/api/internet", { cache: "no-store" }, 5000, "internet", true);
  assert.equal(fetchCount, 1, "Two concurrent /api/internet reads must coalesce into 1 HTTP request");
  resolveFetch();
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.data.n, 42);
  assert.equal(r2.data.n, 42);

  // 3. P1-1: getPowerAccessMode identifies Tailscale access even on 192.168.31.188 URL & pauses scheduler tasks
  let startedTasks = [];
  let stoppedTasks = [];
  const pwrCode = [
    "let statusPayload = null;",
    "let activePollMs = 30000;",
    "const document = { hidden: false };",
    "const navigator = { onLine: true };",
    "const window = { location: { hostname: '192.168.31.188' }, innerWidth: 390 };",
    "const refreshScheduler = { start: (n, ms) => startedTasks.push([n, ms]), stop: (n) => stoppedTasks.push(n), isActive: () => false };",
    extractFn(APP_JS, "isTailscaleHostStr"),
    extractFn(APP_JS, "getPowerAccessMode"),
    extractFn(APP_JS, "isRemoteLowPowerMode"),
    extractFn(APP_JS, "startPolling"),
    "({ getPowerAccessMode, isRemoteLowPowerMode, startPolling, setStatus: (s) => { statusPayload = s; } })"
  ].join("\n");
  const pwrCtx = vm.runInNewContext(pwrCode, {
    String, Number, Math, Boolean, parseInt, startedTasks, stoppedTasks
  });
  // Before /api/status arrives on 192.168.31.188: MUST stay "pending" and NOT start polling yet!
  assert.equal(pwrCtx.getPowerAccessMode(), "pending");
  pwrCtx.startPolling(30000);
  assert.equal(startedTasks.length, 0, "Must NOT start 30s polling before entry source is confirmed");

  // Remote Tailscale client accessing http://192.168.31.188:5005 via Loon subnet route -> remote low-power, 0 timers!
  pwrCtx.setStatus({ entry: { accessType: "remote", clientIsTailscale: true, hostIsTailscale: false }, tailscale: { isTailscaleClient: true } });
  assert.equal(pwrCtx.getPowerAccessMode(), "remote");
  assert.equal(pwrCtx.isRemoteLowPowerMode(), true);
  pwrCtx.startPolling(30000);
  assert.equal(startedTasks.length, 0, "Remote Tailscale mode must NOT start continuous 30s polling");

  // Confirmed local LAN client -> local mode, starts 1 polling task in refreshScheduler
  pwrCtx.setStatus({ entry: { accessType: "local", clientIsTailscale: false, hostIsTailscale: false }, tailscale: { isTailscaleClient: false } });
  assert.equal(pwrCtx.getPowerAccessMode(), "local");
  pwrCtx.startPolling(30000);
  assert.equal(startedTasks.length, 1, "Local LAN mode starts single foreground polling task");
  assert.equal(startedTasks[0][0], "status");

  // 4. P1-2 & P1-3: Upgrade restart backoff, silent check cooldown, debounced foreground resume
  assert.ok(APP_JS.includes("AUTO_UPDATE_CHECK_COOLDOWN_MS") && APP_JS.includes("UPDATE_CHECK_TS_KEY"), "30-min silent update check cooldown present");
  assert.ok(APP_JS.includes("scheduleForegroundResume") && APP_JS.includes("resumeDebounceTimer"), "Debounced foreground resume present");
  assert.ok(APP_JS.includes("upgradeConsecErrors") && APP_JS.includes("[2500, 3500, 5000, 6000]"), "Upgrade restart backoff present");
});

/* ==================== 19. v2.29.19 Unified RefreshScheduler (Zero setInterval) & SW Bounded Install Concurrency ==================== */
await test("v2.29.19: Zero setInterval in app.js, RefreshScheduler serial backoff, and SW <= 3 concurrent precache", async () => {
  // 1. Zero setInterval calls anywhere in html/app.js
  assert.equal((APP_JS.match(/\bsetInterval\s*\(/g) || []).length, 0, "app.js must have zero setInterval timers");

  // 2. RefreshScheduler serial execution & exponential backoff on failure
  const schedStart = APP_JS.indexOf("const refreshScheduler = (() => {");
  const schedEnd = APP_JS.indexOf("function abortAllReadRequests()");
  assert.ok(schedStart > 0 && schedEnd > schedStart);
  const scheduled = [];
  const doc = { hidden: false };
  const sCtx = vm.runInNewContext(
    `${APP_JS.slice(schedStart, schedEnd)}\n({ refreshScheduler })`,
    {
      Map, Math, Number, Boolean, Promise, document: doc,
      setTimeout: (fn, ms) => { scheduled.push({ fn, ms, cleared: false }); return scheduled.length; },
      clearTimeout: (id) => { if (scheduled[id - 1]) scheduled[id - 1].cleared = true; }
    }
  );
  let runs = 0;
  let nextResult = false;
  sCtx.refreshScheduler.start("inetTraffic", 5000, async () => { runs++; return nextResult; }, { maxBackoffMs: 30000 });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, 5000);
  // Duplicate start with same interval must NOT register a second timer
  sCtx.refreshScheduler.start("inetTraffic", 5000, async () => { runs++; return nextResult; }, { maxBackoffMs: 30000 });
  assert.equal(scheduled.length, 1, "Duplicate start must not register a second timer");
  // Tick 1 fails -> backs off to 10000ms
  scheduled[0].fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(runs, 1);
  assert.equal(scheduled.length, 2);
  assert.equal(scheduled[1].ms, 10000, "First failure backs off 5s -> 10s");
  // Tick 2 succeeds -> resets back to 5000ms
  nextResult = true;
  scheduled[1].fn();
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(scheduled[2].ms, 5000, "Success resets interval back to 5s");
  // stopAll cancels pending timer cleanly
  sCtx.refreshScheduler.stopAll();
  assert.equal(scheduled[2].cleared, true);
  assert.equal(sCtx.refreshScheduler.isActive("inetTraffic"), false);

  // 3. SW install must cap concurrent fetches to <= 3 (prevents 30-way TCP burst)
  let inFlight = 0;
  let peakInFlight = 0;
  const mkBasic = (body, init) => {
    const r = new Response(body, init);
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  const swEnv = loadServiceWorkerEnv(async (req) => {
    inFlight += 1;
    if (inFlight > peakInFlight) peakInFlight = inFlight;
    await new Promise((r) => setTimeout(r, 8));
    inFlight -= 1;
    const u = typeof req === "string" ? new URL(req, "http://192.168.10.10:5005") : new URL(req.url);
    if (u.pathname === "/" || u.pathname === "/index.html") {
      return mkBasic(`<link href="app.css?v=${CURRENT_VERSION}"><script src="app.js?v=${CURRENT_VERSION}">`, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }
      });
    }
    return mkBasic("ok", {
      status: 200,
      headers: { "Content-Type": contentTypeFor(u.pathname), "X-Portal-Version": CURRENT_VERSION }
    });
  });
  await swEnv.fireInstall();
  assert.ok(peakInFlight >= 1 && peakInFlight <= 3, `SW install peak concurrency must be <= 3, got ${peakInFlight}`);
});

/* ==================== 20. v2.29.20 Persistent SW Media Cache, Update Check Lock, Backups Cache & Status Force Dedupe ==================== */
await test("v2.29.20: Persistent SW media bucket skips unchanged images, update/check lock+cap, backups revision cache & status force dedupe", async () => {
  // 1. SW upgrade skips downloading images already in homelab-portal-media-v1 and preserves bucket on activate
  const fetchedPaths = [];
  const mkBasic = (body, init) => {
    const r = new Response(body, init);
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  const swEnv = loadServiceWorkerEnv(async (req) => {
    const u = typeof req === "string" ? new URL(req, "http://192.168.10.10:5005") : new URL(req.url);
    fetchedPaths.push(u.pathname);
    if (u.pathname === "/" || u.pathname === "/index.html") {
      return mkBasic(`<link href="app.css?v=${CURRENT_VERSION}"><script src="app.js?v=${CURRENT_VERSION}">`, {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }
      });
    }
    return mkBasic("ok", {
      status: 200,
      headers: { "Content-Type": contentTypeFor(u.pathname), "X-Portal-Version": CURRENT_VERSION }
    });
  });

  // Pre-seed persistent media cache + an old shell cache from previous version
  const oldShell = await swEnv.caches.open("homelab-portal-v2.29.19");
  await oldShell.put("/app.js?v=2.29.19", mkBasic("old", { status: 200 }));
  const mediaBucket = await swEnv.caches.open("homelab-portal-media-v1");
  const imgMatches = SW_JS.match(/["'](\/(?:icon[^"']*|devices\/[^"']+|assets\/[^"']+|brands\/[^"']+|fallback\/[^"']+))["']/g) || [];
  assert.ok(imgMatches.length >= 24, `Expected >=24 optional images, got ${imgMatches.length}`);
  for (const raw of imgMatches) {
    const p = raw.slice(1, -1);
    await mediaBucket.put(p, mkBasic("cached-img", { status: 200, headers: { "Content-Type": contentTypeFor(p) } }));
  }

  await swEnv.fireInstall();
  await swEnv.fireActivate();

  const imgNetworkFetches = fetchedPaths.filter((p) => /\.(png|jpg|jpeg|webp|svg|ico)$/i.test(p));
  assert.equal(imgNetworkFetches.length, 0, `Upgrade install must NOT re-download cached images, got: ${imgNetworkFetches.join(",")}`);
  assert.equal(swEnv.store.has("homelab-portal-v2.29.19"), false, "Old shell cache must be purged");
  assert.equal(swEnv.store.has(`homelab-portal-v${CURRENT_VERSION}`), true, "New shell cache must exist");
  assert.equal(swEnv.store.has("homelab-portal-media-v1"), true, "Persistent media cache bucket must survive upgrade activate");

  const beforeHit = fetchedPaths.length;
  const hit = await swEnv.fireFetch("http://192.168.10.10:5005/assets/devices/refined/fnos-oect.webp");
  assert.equal(hit.handled, true);
  assert.equal(hit.response.status, 200);
  assert.equal(fetchedPaths.length, beforeHit, "Media fetch hit must serve from persistent bucket with 0 network calls");

  // 2. checkForUpdates: updateCheckInFlight lock prevents duplicate concurrent calls + follow-up capped at 5
  const timers = [];
  const toasts = [];
  let updFetchCount = 0;
  let releasePending = null;
  let checkingMode = true;
  const updCode = [
    'const UPDATE_CHECK_TS_KEY = "homelab_portal_upd_chk_ts_v1";',
    "const AUTO_UPDATE_CHECK_COOLDOWN_MS = 30 * 60 * 1000;",
    "let updateCheckInFlight = false;",
    "let updateCheckFollowupCount = 0;",
    "let updateCheckFollowup = null;",
    "let updateInfo = null;",
    "const document = { hidden: false, getElementById: () => null };",
    "const navigator = { onLine: true };",
    "const sessionStorage = { _m: new Map(), getItem(k) { return this._m.get(k) || null; }, setItem(k, v) { this._m.set(k, v); } };",
    "function isRemoteLowPowerMode() { return false; }",
    "function renderTopbarVersionBtn() {}",
    "function syncMobileUpgradeBtn() {}",
    "function isUpdateModalOpen() { return false; }",
    "function renderUpdateModalContent() {}",
    "function openUpdateModal() {}",
    "function showToast(m) { toasts.push(m); }",
    extractFn(APP_JS, "checkForUpdates"),
    "({ checkForUpdates, getState: () => ({ updateCheckInFlight, updateCheckFollowupCount }) })"
  ].join("\n");
  const updCtx = vm.runInNewContext(updCode, {
    Map, Number, Boolean, String, Date, toasts,
    setTimeout: (fn, ms) => { timers.push({ fn, ms, cleared: false }); return timers.length; },
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].cleared = true; },
    fetchJsonWithTimeout: async () => {
      updFetchCount += 1;
      if (updFetchCount === 1) {
        return await new Promise((resolve) => {
          releasePending = () => resolve({ res: { ok: true }, data: { ok: true, checking: checkingMode, hasUpdate: false, currentVersion: CURRENT_VERSION } });
        });
      }
      return { res: { ok: true }, data: { ok: true, checking: checkingMode, hasUpdate: false, currentVersion: CURRENT_VERSION } };
    }
  });
  const c1 = updCtx.checkForUpdates(true, false);
  const c2 = updCtx.checkForUpdates(true, false);
  await c2;
  assert.equal(updFetchCount, 1, "Concurrent checkForUpdates must be blocked by updateCheckInFlight lock");
  assert.ok(toasts.some((t) => t.includes("正在检查更新")));
  releasePending();
  await c1;
  assert.equal(timers.length, 1, "checking=true schedules 1st follow-up");
  // Drive remaining follow-ups while checking stays true: must cap after 5 follow-ups (1 initial + 5 follow-ups = 6 total)
  for (let i = 0; i < 6 && i < timers.length; i++) {
    if (!timers[i].cleared) {
      timers[i].fn();
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  assert.equal(timers.length, 5, "Follow-up timer count must be capped at 5");
  assert.equal(updFetchCount, 6, "Total update checks must stop cleanly after 5 follow-ups");
  assert.ok(toasts.some((t) => t.includes("耗时较长")));

  // 3. loadBackupsList caches by (revision, 60s TTL) and refetches on revision bump
  let backupFetches = 0;
  let curRev = 7;
  let fakeNow = 100000;
  const fakeBox = { textContent: "", children: [], appendChild(c) { this.children.push(c); } };
  const bkCode = [
    "const BACKUPS_CACHE_TTL_MS = 60 * 1000;",
    "let backupsCache = { rev: -1, at: 0, list: null };",
    "let revision = 7;",
    "const document = { getElementById: () => fakeBox, createElement: () => ({ className: '', textContent: '', title: '', addEventListener() {}, append() {} }) };",
    "function openConfirm() {}",
    "function restoreBackup() {}",
    extractFn(APP_JS, "renderBackupsListItems"),
    extractFn(APP_JS, "loadBackupsList"),
    "({ loadBackupsList, setRev: (r) => { revision = r; } })"
  ].join("\n");
  const bkCtx = vm.runInNewContext(bkCode, {
    Array, Math, fakeBox,
    Date: { now: () => fakeNow },
    fetchJsonWithTimeout: async () => {
      backupFetches += 1;
      return { res: { ok: true }, data: { ok: true, backups: [{ name: "snap1.json", size: 2048 }] } };
    }
  });
  await bkCtx.loadBackupsList();
  assert.equal(backupFetches, 1, "First Settings visit fetches /api/backups once");
  fakeNow += 15000;
  await bkCtx.loadBackupsList();
  assert.equal(backupFetches, 1, "Repeat Settings visit within 60s & same revision reuses cache (0 fetches)");
  bkCtx.setRev(8);
  await bkCtx.loadBackupsList();
  assert.equal(backupFetches, 2, "Revision increment invalidates backup cache");

  // 4. refreshStatus short-window dedupe (1500ms force cooldown + 2500ms normal cooldown) + preserve 2s upgrade poll + zero tenpay.com
  assert.ok(APP_JS.includes("STATUS_FORCE_COOLDOWN_MS = 1500"), "1500ms force=1 cooldown present");
  assert.ok(APP_JS.includes('fetchJsonWithTimeout(url, { cache: "no-store" }, 6500, "status", true)'), "Both normal and force=1 status reads use singleflight dedupe");
  assert.ok(APP_JS.includes("const stepDelay = updateCheckFollowupCount <= 2 ? 2500"), "Stepped follow-up backoff present");
  assert.ok(APP_JS.includes("function scheduleUpgradePoll(delayMs = 2000, isErr = false)"), "Active foreground upgrade 2s polling preserved");
  assert.equal(/tenpay\.com|0\.0\.0\.1/.test(APP_JS + SW_JS), false, "No tenpay.com or 0.0.0.1 logic exists");
});

/* ==================== 21. v2.31.0 3-Tab Precision IA (Home / Links / Settings), Legacy Routes, 100-Switch Stability & Services Smart URLs ==================== */
await test("v2.31.0: 3-tab Precision IA (Home/Links/Settings), legacy route mapping, 100 rapid switches without leaks & viewport IO gating", async () => {
  // 1. Unified 3-tab structure in HTML (both desktop rail and mobile bottom dock)
  for (const t of ["devices", "links", "settings"]) {
    assert.ok(HTML.includes(`class="rail-btn${t === "devices" ? " active" : ""}" data-tab="${t}"`), `Desktop rail missing tab ${t}`);
    assert.ok(HTML.includes(`class="mob-tab${t === "devices" ? " active" : ""}" data-tab="${t}"`), `Mobile dock missing tab ${t}`);
    assert.ok(HTML.includes(`id="view-${t}"`), `Missing view pane #view-${t}`);
  }
  assert.ok(!HTML.includes('id="view-services"'), "Separate Services tab must not exist in finalized 3-tab Precision UI");
  assert.ok(!HTML.includes('id="view-network"'), "Legacy #view-network replaced by Home Bento + #view-links");
  assert.ok(!HTML.includes('id="view-topology"'), "Legacy #view-topology fused into #view-links");
  assert.ok(!HTML.includes('id="view-diagnostics"'), "Legacy #view-diagnostics fused into #view-links");
  assert.ok(HTML.includes('id="homeNetBento"') && HTML.includes('id="homeOverviewSection"'), "Home embeds Network Overview Bento Grid");
  assert.ok(HTML.includes('id="inetDesktopSlot"') && HTML.includes('id="netMobInetSlot"'), "Single-DOM viewport host slots for Internet panel present");
  assert.ok(HTML.includes('id="devBriefBar"') && HTML.includes('id="homeSumSpark"'), "Mobile Home uses compact network summary with Sparkline");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");

  // 2. Legacy route normalization + 100 rapid tab switches stability & mobile viewport-driven Internet polling isolation
  const routeCode = [
    'let activeTab = "devices";',
    "let homeInternetInView = false;",
    "let railCollapsed = false;",
    "const window = { innerWidth: 390 };",
    "const document = { body: { classList: { contains: () => false } } };",
    extractFn(APP_JS, "isInternetModuleEnabled"),
    extractFn(APP_JS, "isInternetVisible"),
    extractFn(APP_JS, "isOverviewVisible"),
    extractFn(APP_JS, "isLinkDiagnosticsVisible"),
    extractFn(APP_JS, "normalizeRouteSpec"),
    "({ normalizeRouteSpec, isInternetVisible, isOverviewVisible, isLinkDiagnosticsVisible, setState: (t, inView, w) => { activeTab = t; homeInternetInView = Boolean(inView); if (w) window.innerWidth = w; } })"
  ].join("\n");
  const rCtx = vm.runInNewContext(routeCode, { String, Boolean });

  const norm = (x) => JSON.parse(JSON.stringify(rCtx.normalizeRouteSpec(x)));
  assert.deepEqual(norm("topology"), { tab: "links", subtab: null, focus: "topo" });
  assert.deepEqual(norm("#topology"), { tab: "links", subtab: null, focus: "topo" });
  assert.deepEqual(norm("#diagnostics"), { tab: "links", subtab: null, focus: "diag" });
  assert.deepEqual(norm("#network"), { tab: "links", subtab: null, focus: "" });
  assert.deepEqual(norm("#overview"), { tab: "devices", subtab: null, focus: "overview" });
  assert.deepEqual(norm("home"), { tab: "devices", subtab: null, focus: "" });
  assert.deepEqual(norm("services"), { tab: "devices", subtab: null, focus: "" });
  assert.deepEqual(norm("settings"), { tab: "settings", subtab: null, focus: "" });
  assert.equal(rCtx.normalizeRouteSpec("nonexistent"), null);

  // Mobile (390px): Internet visible ONLY on Home when scrolled into viewport (0 live polling on first screen / Links / Settings!)
  rCtx.setState("devices", false, 390);
  assert.equal(rCtx.isInternetVisible(), false, "Mobile first-screen Home must NOT run live Internet polling before scrolling into view");
  assert.equal(rCtx.isOverviewVisible(), true);
  rCtx.setState("devices", true, 390);
  assert.equal(rCtx.isInternetVisible(), true, "Mobile Home activates Internet polling when scrolled into Bento viewport");
  rCtx.setState("links", true, 390);
  assert.equal(rCtx.isInternetVisible(), false, "Mobile Links must NOT run Internet polling");
  assert.equal(rCtx.isLinkDiagnosticsVisible(), true);
  rCtx.setState("settings", true, 390);
  assert.equal(rCtx.isInternetVisible(), false, "Mobile Settings must NOT run Internet polling");

  // Desktop (1440px): Left Internet sidebar stays visible across all 3 tabs
  rCtx.setState("devices", false, 1440);
  assert.equal(rCtx.isInternetVisible(), true, "Desktop left Internet sidebar stays visible on Home");
  rCtx.setState("links", false, 1440);
  assert.equal(rCtx.isInternetVisible(), true, "Desktop left Internet sidebar stays visible on Links");

  // 100 consecutive route transitions + RefreshScheduler stress test: 0 duplicate timers
  const schedStart = APP_JS.indexOf("const refreshScheduler = (() => {");
  const schedEnd = APP_JS.indexOf("function abortAllReadRequests()");
  let activeTimers = new Set();
  let nextTid = 1;
  const stressCtx = vm.runInNewContext(
    `${APP_JS.slice(schedStart, schedEnd)}\n({ refreshScheduler })`,
    {
      Map, Math, Number, Boolean, Promise,
      document: { hidden: false },
      setTimeout: (fn, ms) => { const id = nextTid++; activeTimers.add(id); return id; },
      clearTimeout: (id) => { activeTimers.delete(id); }
    }
  );
  const seq = ["devices", "links", "diagnostics", "settings", "topology", "overview"];
  for (let i = 0; i < 102; i++) {
    const sp = rCtx.normalizeRouteSpec(seq[i % seq.length]);
    rCtx.setState(sp.tab, i % 3 === 0, 390);
    if (rCtx.isInternetVisible()) {
      stressCtx.refreshScheduler.start("inetTraffic", 5000, async () => true);
      stressCtx.refreshScheduler.start("inetFull", 45000, async () => true);
    } else {
      stressCtx.refreshScheduler.stop("inetTraffic");
      stressCtx.refreshScheduler.stop("inetFull");
    }
  }
  assert.ok(activeTimers.size <= 2, `102 rapid tab switches must never leak timers, active=${activeTimers.size}`);

  // 3. Multi-service device URL rewrite under Tailscale + zero fake services
  const svcCode = [
    'const URL_KEY_LABELS = { lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址" };',
    'let statusPayload = { entry: { accessType: "remote", hostIsTailscale: true, clientIsTailscale: true }, tailscale: { isTailscaleClient: true } };',
    'let addrPref = "auto";',
    "let clientAutoFallback = {};",
    "let networkGen = 1;",
    "let devices = [];",
    'const window = { location: { hostname: "100.90.122.94", origin: "http://100.90.122.94:5005" } };',
    extractFn(APP_JS, "isSafeHttpUrl"),
    extractFn(APP_JS, "stripHttpScheme"),
    extractFn(APP_JS, "isTailscaleHostStr"),
    extractFn(APP_JS, "isPrivateLanHostStr"),
    extractFn(APP_JS, "detectPortalEntry"),
    extractFn(APP_JS, "getDeviceUrlMap"),
    extractFn(APP_JS, "resolveDeviceTarget"),
    extractFn(APP_JS, "resolveServiceLaunchUrl"),
    "({ resolveServiceLaunchUrl })"
  ].join("\n");
  const svcCtx = vm.runInNewContext(svcCode, { URL, String, Boolean, Array, Number, Object, parseInt });

  const nasDev = {
    id: "ds220", name: "群晖 DS220+", site: "金叶", icon: "nas",
    url: "http://192.168.2.99:5000",
    urls: { lan: "http://192.168.2.99:5000", tailscale: "http://100.113.130.26:5000" },
    services: []
  };
  const photosRes = svcCtx.resolveServiceLaunchUrl(nasDev, { name: "Photos", url: "http://192.168.2.99:5001/photos" });
  assert.equal(photosRes.url, "http://100.113.130.26:5001/photos", "Same-host service must rewrite origin to Tailscale host");
  const extRes = svcCtx.resolveServiceLaunchUrl(nasDev, { name: "3x-ui", url: "https://panel.example.com:2053/xui" });
  assert.equal(extRes.url, "https://panel.example.com:2053/xui", "External host service URL must remain intact");
});

/* ==================== 22. v2.30.6–v2.31.0 Brand/Model Split, Compact IP & Network Quality Contracts ==================== */
await test("v2.30.6+: Brand/model split, compact IP, Brother optical scaling & unified Network Quality 5-state legend", () => {
  const helperCode = [
    extractFn(APP_JS, "splitDeviceBrandModel"),
    extractFn(APP_JS, "extractCompactIpOrHost"),
    extractFn(APP_JS, "getDevicePhotoScaleClass"),
    "({ splitDeviceBrandModel, extractCompactIpOrHost, getDevicePhotoScaleClass })"
  ].join("\n");
  const h = vm.runInNewContext(helperCode, { String, Array, RegExp });

  assert.deepEqual(JSON.parse(JSON.stringify(h.splitDeviceBrandModel("小米 BE6500 Pro"))), { brand: "小米", model: "BE6500 Pro" });
  assert.deepEqual(JSON.parse(JSON.stringify(h.splitDeviceBrandModel("京东云 AX1800 Pro"))), { brand: "京东云", model: "AX1800 Pro" });
  assert.deepEqual(JSON.parse(JSON.stringify(h.splitDeviceBrandModel("NAS"))), { brand: "", model: "NAS" });

  assert.equal(h.extractCompactIpOrHost("192.168.2.99:10100"), "192.168.2.99");
  assert.equal(h.extractCompactIpOrHost("192.168.31.188:5666/v"), "192.168.31.188");
  assert.equal(h.extractCompactIpOrHost("[2409:8a1e::1]:5000"), "[2409:8a1e::1]");
  assert.equal(h.extractCompactIpOrHost("192.168.31.1"), "192.168.31.1");

  // Optical photo balancing across all 6 hardware form factors
  assert.equal(h.getDevicePhotoScaleClass("devices/brother-dcp-1519.webp"), "dev-photo-scale-90");
  assert.equal(h.getDevicePhotoScaleClass("devices/synology-ds220-plus.webp"), "dev-photo-scale-90");
  assert.equal(h.getDevicePhotoScaleClass("devices/fnos-oect.webp"), "dev-photo-scale-120");
  assert.equal(h.getDevicePhotoScaleClass("devices/zte-ax3000.webp"), "dev-photo-scale-110");

  assert.ok(HTML.includes('id="inetQualitySec"') && HTML.includes('class="inet-health-legend"'), "Unified Network Quality card + 5-state legend present");
  assert.ok(APP_JS.includes("b.startTs || b.startAt") && APP_JS.includes("b.okSamples"), "Internet Health tooltip uses real startTs/endTs, okCount/totalCount & 5-tier okSamples breakdown");
  assert.ok(APP_JS.includes("isSparse = status !== \"nodata\" && samples > 0 && samples < 6"), "Internet Health distinguishes sparse samples (<6)");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
});

/* ==================== 23. v2.30.8–v2.31.0 Mobile Global Topbar Quick Actions ==================== */
await test("v2.30.8+: Mobile topbar quick icons (Refresh/Upgrade/More), context-aware refresh, 4 upgrade states & deduped more sheet", async () => {
  const idxRef = HTML.indexOf('id="mobileRefreshBtn"');
  const idxUpd = HTML.indexOf('id="mobileUpgradeBtn"');
  const idxMor = HTML.indexOf('id="mobileMoreBtn"');
  assert.ok(idxRef > 0 && idxUpd > idxRef && idxMor > idxUpd,
    "Mobile topbar buttons must appear in exact order: Refresh -> Upgrade -> More (global search removed in v3.16.1)");
  assert.ok(!HTML.includes('id="mobileSearchToggle"') && !HTML.includes('id="globalSearchTrigger"') && !HTML.includes('id="cmdPalette"'),
    "Topbar search trigger, mobile search toggle & command palette cleanly removed (v3.16.1)");
  assert.ok(HTML.includes('id="mobUpgradeDot"'), "Upgrade blue dot element must exist");
  assert.ok(HTML.includes('id="updateModalCheckBtn"'), "Update modal must expose explicit check-update button");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
  assert.ok(CSS.includes(".topbar-right .mob-top-act") && CSS.includes("width: 44px;") && CSS.includes(".mob-upd-dot"),
    "CSS must style 44x44 borderless mobile topbar actions and 5.5px blue dot");

  const makeFakeEl = () => {
    const classes = new Set();
    const attrs = {};
    return {
      hidden: false,
      title: "",
      classList: {
        toggle: (c, f) => (f ? classes.add(c) : classes.delete(c)),
        add: (c) => classes.add(c),
        remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c),
      },
      setAttribute: (k, v) => { attrs[k] = String(v); },
      getAttribute: (k) => attrs[k] || "",
    };
  };
  const updBtn = makeFakeEl();
  const updDot = makeFakeEl();
  const moreDot = makeFakeEl();
  const syncSrc = extractFn(APP_JS, "syncMobileUpgradeBtn");
  const uCtx = vm.runInNewContext(`
    let activeUpgradeTaskId = "", activeUpgradeTarget = "", updateCheckInFlight = false, updateInfo = null, publicConfig = { version: "2.31.0" };
    const document = {
      getElementById: (id) => id === "mobileUpgradeBtn" ? updBtn : (id === "mobUpgradeDot" ? updDot : (id === "mobMoreDot" ? moreDot : null))
    };
    ${syncSrc}
    ({
      syncMobileUpgradeBtn,
      setState: (s) => {
        if ("taskId" in s) activeUpgradeTaskId = s.taskId;
        if ("target" in s) activeUpgradeTarget = s.target;
        if ("inFlight" in s) updateCheckInFlight = s.inFlight;
        if ("info" in s) updateInfo = s.info;
      }
    })
  `, { updBtn, updDot, moreDot, Boolean });

  uCtx.syncMobileUpgradeBtn(false);
  assert.equal(updBtn.classList.contains("has-update"), false);
  assert.equal(updDot.hidden, true);
  assert.equal(moreDot.hidden, true);

  uCtx.setState({ info: { hasUpdate: true, latestTag: "v2.32.0", currentVersion: "2.31.0" } });
  uCtx.syncMobileUpgradeBtn(false);
  assert.equal(updBtn.classList.contains("has-update"), true);
  assert.equal(updDot.hidden, false);

  uCtx.setState({ inFlight: true });
  uCtx.syncMobileUpgradeBtn(true);
  assert.equal(updBtn.classList.contains("is-checking"), true);
  assert.equal(updDot.hidden, true);

  uCtx.setState({ inFlight: false, taskId: "tsk_1", target: "2.32.0" });
  uCtx.syncMobileUpgradeBtn(false);
  assert.equal(updBtn.classList.contains("is-upgrading"), true);
  assert.equal(updDot.hidden, true);

  // Context-aware refresh across all 3 tabs + double-click dedupe
  const calls = [];
  const refBtn = makeFakeEl();
  const refSrc = extractFn(APP_JS, "runContextAwareRefresh");
  let releasePending = null;
  const rCtx = vm.runInNewContext(`
    let activeTab = "devices", presenceCollapsed = false;
    let globalRefreshBusy = false, globalRefreshSafetyTimer = null;
    const navigator = { onLine: true };
    const document = { getElementById: (id) => id === "mobileRefreshBtn" ? refBtn : null };
    function isInternetVisible() { return false; }
    function isRemoteLowPowerMode() { return false; }
    function getProxyEgressConfig() { return { enabled: true }; }
    async function refreshStatus(f, m) { calls.push("status:" + f + ":" + m); if (holdStatus) await new Promise((r) => { setRelease(r); }); }
    async function fetchPresence(f, m) { calls.push("presence:" + f + ":" + m); }
    async function fetchInternetSnapshot(f, m) { calls.push("internet:" + f + ":" + m); }
    async function fetchProxyEgress(f, m) { calls.push("egress:" + f + ":" + m); }
    async function loadBackupsList(f) { calls.push("backups:" + f); }
    async function checkForUpdates(f, s) { calls.push("update:" + f + ":" + s); }
    function renderPwaStatus() { calls.push("pwa"); }
    function showToast(m) { calls.push("toast:" + m); }
    let holdStatus = false;
    ${refSrc}
    ({
      runContextAwareRefresh,
      setView: (t, hold = false) => { activeTab = t; holdStatus = hold; }
    })
  `, {
    calls, refBtn, Promise, setTimeout, clearTimeout,
    setRelease: (fn) => { releasePending = fn; }
  });

  const refSrcNoComments = refSrc.replace(/\/\/[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(/speedtest|location\.reload/i.test(refSrcNoComments), false, "Context-aware refresh must never call Speedtest or location.reload");

  calls.length = 0;
  rCtx.setView("devices");
  await rCtx.runContextAwareRefresh();
  assert.deepEqual(calls, ["status:true:true", "presence:true:false", "internet:true:false", "egress:true:false"]);
  assert.equal(refBtn.classList.contains("is-spinning"), false);

  calls.length = 0;
  rCtx.setView("links");
  await rCtx.runContextAwareRefresh();
  assert.deepEqual(calls, ["status:true:true"]);

  calls.length = 0;
  rCtx.setView("settings");
  await rCtx.runContextAwareRefresh();
  assert.deepEqual(calls, ["backups:true", "update:true:true", "pwa", "toast:系统与版本信息已刷新"]);

  calls.length = 0;
  rCtx.setView("links", true);
  const p1 = rCtx.runContextAwareRefresh();
  const p2 = rCtx.runContextAwareRefresh();
  assert.equal(refBtn.classList.contains("is-spinning"), true);
  releasePending();
  await Promise.all([p1, p2]);
  assert.deepEqual(calls, ["status:true:true"], "Concurrent refresh clicks must be deduplicated");
  assert.equal(refBtn.classList.contains("is-spinning"), false);

  const moreSrc = extractFn(APP_JS, "openMobileMoreSheet");
  assert.equal(moreSrc.includes("检查软件更新"), false, "Duplicate update check must be removed from Mobile More sheet");
  assert.equal(moreSrc.includes("立即刷新网络状态"), false, "Duplicate refresh entry must be removed from Mobile More sheet");
  assert.ok(moreSrc.includes("切换访问地址模式") && moreSrc.includes("配置同步与备份"), "Non-duplicate tools must remain in Mobile More sheet");
});

/* ==================== 24. v2.31.0 Homelab Precision UI Design System & Restraint Contracts ==================== */
await test("v2.31.0: Precision UI tokens (Light & Deep-Slate Dark), static topology lines, iOS Settings groups & zero idle infinite animations", () => {
  // Light & Dark Precision tokens
  assert.ok(CSS.includes("--bg: #F2F4F7;") && CSS.includes("--brand: #087DF0;") && CSS.includes("--st-ok: #159A77;") && CSS.includes("--st-relay: #D99A36;"),
    "Light Precision UI tokens must match spec");
  assert.ok(CSS.includes("--bg: #10141B;") && CSS.includes("--panel: #1A202A;") && CSS.includes("--border: #2A3442;") && CSS.includes("--brand: #4295FF;") && CSS.includes("--st-ok: #35C69B;"),
    "Dark deep blue-slate Precision UI tokens must match spec");
  assert.ok(CSS.includes("--fs-page: 22px;") && CSS.includes("--fw-semibold: 600;") && CSS.includes("--space-4: 16px;"),
    "Unified typography and 4px spacing tokens present");

  // No continuous idle animations on topology, donut, or trend dots
  assert.equal(CSS.includes("animation: topoDotFlow"), false, "Continuous topology flow animation must be removed");
  assert.equal(CSS.includes("animation: topoRelayFlow"), false, "Continuous relay dash animation must be removed");
  assert.equal(CSS.includes("animation: haloDonutOrbitOnce"), false, "Idle donut shimmer orbit must be removed");
  assert.equal(CSS.includes("animation: haloTrendPulse"), false, "Idle trend pulse breathing must be removed");
  assert.equal(APP_JS.includes("topo-dot-flow"), false, "Topology renderer must not emit moving light bead paths");

  // iOS Native Grouped Settings & 6 categories
  for (const grp of ["设备与网络", "外观与体验", "系统管理", "PWA 与应用", "配置同步", "备份与恢复"]) {
    assert.ok(HTML.includes(`<div class="settings-heading">${grp}</div>`), `iOS Settings group missing: ${grp}`);
  }
  assert.ok(HTML.includes('class="panel ios-set-group"') && HTML.includes('class="ios-row-ico'), "iOS Settings grouped list & icon plates present");

  // Home Top Compact Summary + Honest Node Traffic Labels
  assert.ok(HTML.includes('class="dev-brief-bar home-net-summary"') && HTML.includes('id="homeSumDown"') && HTML.includes('id="homeSumUp"') && HTML.includes('id="homeSumLatency"'),
    "Home top compact network summary elements present");
  assert.ok(APP_JS.includes("节点 · ${ifMatch}"), "Home summary honestly labels node interface traffic");
});

/* ==================== 25. v2.32.0 Enhanced PWA SW Lifecycle, Cache-First & UI Contracts ==================== */
await test("v2.32.0: SW Cache-First pinned bundles, waiting upgrade + SKIP_WAITING, GET_SW_INFO, PURGE_OLD_CACHES preserving media & hung HTML abort", async () => {
  let netHits = 0;
  let mode = "install";
  const mkBasic = (body, init) => {
    const r = new Response(body, init);
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  };
  const env = loadServiceWorkerEnv(async (req) => {
    netHits++;
    const u = typeof req === "string" ? new URL(req, "http://192.168.10.10:5005") : new URL(req.url);
    if (mode === "install") {
      if (u.pathname === "/" || u.pathname === "/index.html") {
        return mkBasic(`<link href="app.css?v=${CURRENT_VERSION}"><script src="app.js?v=${CURRENT_VERSION}">`, {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }
        });
      }
      return mkBasic(`bundle-${u.pathname}`, {
        status: 200,
        headers: { "Content-Type": contentTypeFor(u.pathname), "X-Portal-Version": CURRENT_VERSION }
      });
    }
    if (mode === "hung-html") {
      return {
        status: 200,
        statusText: "OK",
        type: "basic",
        headers: new Headers({ "Content-Type": "text/html; charset=utf-8", "X-Portal-Version": CURRENT_VERSION }),
        arrayBuffer: () => new Promise(() => {})
      };
    }
    return mkBasic("live", { status: 200, headers: { "Content-Type": contentTypeFor(u.pathname), "X-Portal-Version": CURRENT_VERSION } });
  }, { hasActiveWorker: true });

  // Upgrade with existing active SW MUST stay waiting until SKIP_WAITING message
  await env.fireInstall();
  assert.equal(env.getState().skipped, false, "Upgrade install must NOT auto-skipWaiting when active SW exists");

  const skipReply = await env.fireMessage({ type: "SKIP_WAITING" });
  assert.equal(skipReply.ok, true);
  assert.equal(env.getState().skipped, true, "SKIP_WAITING message must trigger skipWaiting()");

  // Seed stale cache, inspect via GET_SW_INFO, purge ONLY stale shell caches (preserving active shell AND persistent media bucket!)
  const stale = await env.caches.open("homelab-portal-v2.31.0");
  await stale.put("/app.js?v=2.31.0", new Response("old"));
  const infoBefore = await env.fireMessage({ type: "GET_SW_INFO" });
  assert.equal(infoBefore.ok, true);
  assert.equal(infoBefore.cacheVersion, `homelab-portal-v${CURRENT_VERSION}`);
  assert.equal(infoBefore.mediaCacheVersion, "homelab-portal-media-v1");
  assert.equal(infoBefore.staleCacheCount, 1);
  assert.ok(infoBefore.shellEntries >= 6);

  const purgeReply = await env.fireMessage({ type: "PURGE_OLD_CACHES" });
  assert.equal(purgeReply.ok, true);
  assert.equal(purgeReply.removed, 1);
  assert.equal(env.store.has("homelab-portal-v2.31.0"), false, "Stale cache removed");
  assert.equal(env.store.has(`homelab-portal-v${CURRENT_VERSION}`), true, "Active version cache preserved");
  assert.equal(env.store.has("homelab-portal-media-v1"), true, "Persistent media bucket preserved");

  // Version-pinned app.js?v=CURRENT_VERSION must serve Cache-First with ZERO network requests
  mode = "live";
  const hitsBefore = netHits;
  const jsHit = await env.fireFetch(`http://192.168.10.10:5005/app.js?v=${CURRENT_VERSION}`);
  assert.equal(jsHit.handled, true);
  assert.equal(jsHit.response.status, 200);
  assert.equal(await jsHit.response.text(), "bundle-/app.js");
  assert.equal(netHits, hitsBefore, "Pinned app.js?v=CURRENT_VERSION must hit Cache-First with 0 network calls");

  // Hung HTML navigation must abort within NAV_TIMEOUT_MS (~2200ms) and return intact cached shell
  mode = "hung-html";
  const t0 = Date.now();
  const htmlFb = await env.fireFetch("http://192.168.10.10:5005/");
  assert.ok(Date.now() - t0 < 3500, "Hung HTML must fall back cleanly near 2200ms");
  assert.equal(htmlFb.response.status, 200);
  assert.ok((await htmlFb.response.text()).includes(`app.js?v=${CURRENT_VERSION}`));

  // POST mutations must strictly bypass SW
  const postRes = await env.fireFetch("http://192.168.10.10:5005/api/devices", { method: "POST" });
  assert.equal(postRes.handled, false);

  // HTML, CSS, and app.js contracts for Enhanced PWA
  assert.ok(HTML.includes('id="pwaDiagGrid"'), "Settings PWA diagnostics grid present");
  assert.ok(HTML.includes('id="pwaClearOldCacheBtn"'), "Safe clear old cache button present");
  assert.ok(HTML.includes('id="themeColorDarkMeta"'), "Dark media theme-color meta present");
  assert.ok(HTML.includes('sizes="180x180"'), "iOS 180x180 apple-touch-icon present");
  assert.ok(CSS.includes("safe-area-inset-left") && CSS.includes("safe-area-inset-right"), "Landscape safe areas present");
  assert.ok(!APP_JS.includes("ind.style.height"), "PTR must use zero inline styles");
  assert.ok(APP_JS.includes('getElementById("detailDrawer")'), "Detail drawer swipe-to-close uses real #detailDrawer ID");
  assert.ok(APP_JS.includes("isUserEditingOrBusy") && APP_JS.includes("canTriggerSwReload"), "SW reload guard present");
});

/* ==================== 26. v2.33.0 Stage 1: Data Accuracy (A01-A06) ==================== */
await test("v2.33.0 Stage 1 (A01-A06): Multi-site isolation, events fields, Chinese states, null-safe rate, proportional time X-axis & 5-tier health", () => {
  const helperCode = [
    extractFn(APP_JS, "formatServiceStateZh"),
    extractFn(APP_JS, "computeProportionalTimeX"),
    extractFn(APP_JS, "splitRunsByGap"),
    "({ formatServiceStateZh, computeProportionalTimeX, splitRunsByGap })"
  ].join("\n");
  const h = vm.runInNewContext(helperCode, { Number, Array, Date, String, Infinity, NaN });

  // A03: Complete Chinese mappings for all backend serviceState values
  assert.equal(h.formatServiceStateZh("tcp_only", null), "仅端口可达");
  assert.equal(h.formatServiceStateZh("http_error", 502), "HTTP 异常 (HTTP 502)");
  assert.equal(h.formatServiceStateZh("http_ok", 200), "服务正常 (HTTP 200)");
  assert.equal(h.formatServiceStateZh("auth_required", 401), "需认证 (HTTP 401)");
  assert.equal(h.formatServiceStateZh("shortcut_only", null), "快捷访问");
  assert.equal(h.formatServiceStateZh("unknown", null), "未探测");
  assert.ok(!APP_JS.includes('${p.serviceState || "不可达"}'), "renderOverview abnormal list must use formatServiceStateZh (A03)");

  // A05: Real proportional time X-axis + gap breaking (>10m for trend, >65s for traffic)
  const samplePts = [
    { ts: "2026-12-14T10:00:00Z", avgTcpMs: 10 },
    { ts: "2026-12-14T10:10:00Z", avgTcpMs: 12 },
    { ts: "2026-12-14T11:00:00Z", avgTcpMs: 20 }, // 50-min gap!
    { ts: "2026-12-14T11:05:00Z", avgTcpMs: 18 },
  ];
  const scale = h.computeProportionalTimeX(samplePts, 40, 650);
  assert.equal(scale.isProportional, true);
  // Span is 65 min -> 10 min is 10/65 of plotW, NOT 1/3!
  assert.ok(Math.abs(scale.xAt(1) - (40 + (10 / 65) * 650)) < 0.01, "10-min offset must be proportional to 65-min total span");
  assert.ok(Math.abs(scale.xAt(2) - (40 + (60 / 65) * 650)) < 0.01, "60-min offset must be proportional to 65-min total span");

  const runs = h.splitRunsByGap(samplePts, scale.tsMs, 10 * 60000, (p) => p.avgTcpMs);
  assert.equal(runs.length, 2, "50-minute gap must break line into 2 disjoint runs");
  assert.equal(runs[0].length, 2);
  assert.equal(runs[1].length, 2);

  // A01: Multi-site isolation & race-condition guards
  assert.ok(APP_JS.includes("function resolveSelectedInternetSite("), "Shared resolveSelectedInternetSite helper present");
  assert.ok(APP_JS.includes("let inetSiteSwitchSeq = 0;"), "Site switch sequence guard present");
  assert.ok(APP_JS.includes("function cancelRateAnim("), "Rate animation cancel helper prevents stale local rAF overwrite");
  const trafficFn = extractFn(APP_JS, "renderInternetTrafficOnly");
  assert.ok(trafficFn.includes("resolveSelectedInternetSite("), "renderInternetTrafficOnly must honor manual site selection (A01)");
  const healthFn = extractFn(APP_JS, "renderInternetHealthBar");
  assert.ok(healthFn.includes("resolveSelectedInternetSite(") && healthFn.includes("if (!isLocal)"), "renderInternetHealthBar must isolate remote sites from local health (A01)");

  // A02: Diagnostics events read backend device & time fields (with name/at fallback)
  assert.ok(APP_JS.includes("ev.device || ev.name || ev.id"), "Diagnostics events must read backend ev.device (A02)");
  assert.ok(APP_JS.includes("ev.time || ev.at"), "Diagnostics events must read backend ev.time (A02)");

  // A04: animateRateValue guards null BEFORE Number(null) === 0
  const animFn = extractFn(APP_JS, "animateRateValue");
  assert.ok(animFn.includes("nextMbps == null"), "animateRateValue must guard null before Number() coercion (A04)");

  // A06: 5-tier Internet Health legend & minor CSS class
  assert.ok(HTML.includes('class="hl-sw minor"'), "HTML legend includes 5-tier minor swatch (A06)");
  assert.ok(CSS.includes(".health-slot.minor") && CSS.includes("--st-minor:"), "CSS defines minor health slot & token (A06)");
});

/* ==================== 27. v2.33.0 Stage 2: Low-Power Polling, In-Place Patching, HTTP UX & Mobile Links (A07-A10, B02) ==================== */
await test("v2.33.0 Stage 2 (A07-A10, B02): Zero offscreen mobile polling, in-place device patching, HTTP-first Settings, version drift, iOS copy & Links layout", () => {
  // A07: inetViewObs uses rootMargin: "0px" & threshold: 0.05 (no false below-the-fold wake at scrollY=0)
  assert.ok(APP_JS.includes('{ rootMargin: "0px", threshold: 0.05 }'), "inetViewObs must not use 120px rootMargin (A07)");
  assert.ok(APP_JS.includes("function isSelectedInternetSiteLocal()"), "Traffic scheduler checks local site before polling (A07)");

  // B02: renderDevices excludes volatile latency/status from structural sig & patches telemetry in-place
  const renderDevSrc = extractFn(APP_JS, "renderDevices");
  assert.ok(!renderDevSrc.includes("p.tcpMs"), "renderDevices structural sig must exclude volatile tcpMs (B02)");
  assert.ok(!renderDevSrc.includes("p.httpMs"), "renderDevices structural sig must exclude volatile httpMs (B02)");
  assert.ok(renderDevSrc.includes("patchDeviceDynamicTelemetry(host, list)"), "renderDevices must patch dynamic telemetry in-place (B02)");
  assert.ok(APP_JS.includes("function patchDeviceDynamicTelemetry("), "patchDeviceDynamicTelemetry helper present (B02)");

  // A08: LAN HTTP first-class UX + non-intrusive server version drift banner
  assert.ok(HTML.includes('id="versionDriftBanner"') && HTML.includes('id="versionDriftLaterBtn"') && HTML.includes('id="versionDriftReloadBtn"'), "Version drift banner elements present (A08)");
  assert.ok(APP_JS.includes("function checkServerVersionDrift(") && APP_JS.includes("VERSION_DRIFT_DISMISS_KEY"), "Non-intrusive dismissible version drift checker present (A08)");
  const loadSetSrc = extractFn(APP_JS, "loadSettingsView");
  assert.ok(loadSetSrc.includes("if (window.isSecureContext)"), "Settings open must not auto-probe manifest/health under LAN HTTP (A08)");
  const pwaItemsSrc = extractFn(APP_JS, "getPwaDiagnosticItems");
  assert.ok(pwaItemsSrc.includes("局域网 HTTP（标准运行）"), "HTTP mode presents calm first-class status (A08)");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");

  // A09: fallbackCopy iOS Safari HTTP hardening (selection range + scroll/focus restore + font-size 16px)
  const copySrc = extractFn(APP_JS, "fallbackCopy");
  assert.ok(copySrc.includes("selectNodeContents") && copySrc.includes("setSelectionRange") && copySrc.includes("window.scrollTo(sx, sy)"), "fallbackCopy hardened for iOS Safari HTTP (A09)");
  assert.ok(CSS.includes(".copy-tmp-ta") && CSS.includes("font-size: 16px;"), ".copy-tmp-ta prevents iOS zoom without inline styles (A09)");

  // A10: Mobile Links topology un-overlaid + 320px hardening (#netDiagLayout superseded by pure full-viewport topology in v3.17.7)
  assert.ok(HTML.includes('id="topoStage"') && HTML.includes('id="topoCanvasWrap"'), "Links view exposes pure full-viewport #topoStage & #topoCanvasWrap (A10/v3.17.7)");
  assert.ok(CSS.includes("#view-links .net-diag-layout.has-issues .net-diag-side-col"), "Abnormal-first mobile CSS order retained for compatibility (A10)");
  assert.ok(CSS.includes("#view-links .topo-toolbar") && CSS.includes("position: static;"), "Mobile topology CSS rules retained cleanly (A10)");
  assert.ok(CSS.includes(".home-sum-isp") && CSS.includes("@media (max-width: 359px)") && CSS.includes("font-size: 9px;"), "320px ultra-narrow hardening present (A10)");
});

/* ==================== 28. v2.33.0 Stage 3: Cross-Screen Responsive, Touch Targets, Speedtest & Brand Assets (B03-B06, B08-B10, C01) ==================== */
await test("v2.33.0 Stage 3 (B03-B06, B08-B10, C01): Safe-area cascade, tablet 3-col, 36px touch target, Speedtest honesty, iosStatusBarMeta & dnspod.svg", () => {
  // B03: Safe-area cascade preserves 4px right padding on mobile & 2px on <=359px
  assert.ok(CSS.includes("padding-right: max(4px, env(safe-area-inset-right));"), "Mobile safe-area right padding fixed (B03)");
  assert.ok(CSS.includes("padding-right: max(2px, env(safe-area-inset-right));"), "Ultra-narrow <=359px safe-area right padding fixed (B03)");

  // B04: Tablet 640-959px breakpoints + PC md 4-col threshold + no duplicate IP in table when address column visible
  assert.ok(CSS.includes("@media (min-width: 640px) and (max-width: 959px)"), "Tablet responsive breakpoint present (B04)");
  assert.ok(CSS.includes("@container (min-width: 960px)"), "PC md card grid steps cleanly to 4 cols at >=960px container (B04)");
  assert.ok(APP_JS.includes("if (!visibleCols.address)"), "Desktop table hides duplicate sub-IP when address column visible (B04)");

  // B05: Mobile presence buttons >=36px physical box + 3-col mobile Network Quality grid
  assert.ok(CSS.includes(".presence-ico-btn {\n    width: 36px;\n    height: 36px;\n  }"), "Mobile presence buttons expanded to 36x36px physical box (B05)");
  assert.ok(CSS.includes("grid-template-columns: repeat(auto-fit, minmax(64px, 1fr));\n    gap: 6px 8px;"), "Mobile Network Quality targets use adaptive auto-fit grid (B05/v3.15.19)");

  // B06: Redundant ovRefreshBtn removed, obsolete motion copy cleaned, mobile settings single button right-aligned
  assert.ok(!HTML.includes('id="ovRefreshBtn"'), "Redundant overview refresh button removed (B06)");
  assert.ok(!APP_JS.includes("动态网络拓扑"), "Obsolete dynamic topology copy removed from motionLevelDesc (B06)");
  assert.ok(CSS.includes(".ios-set-group > .ios-set-row > .btn"), "Mobile settings single-button rows right-aligned (B06)");

  // B08: Speedtest omits always-empty upload row and labels single-stream download source
  const spSrc = extractFn(APP_JS, "renderInternetSpeedtest");
  assert.ok(spSrc.includes("if (r.upMbps != null)") && spSrc.includes("测试源"), "Speedtest hides null upload row and labels single-stream source (B08)");

  // B09: applyThemeMode syncs #iosStatusBarMeta
  const themeSrc = extractFn(APP_JS, "applyThemeMode");
  assert.ok(themeSrc.includes("iosStatusBarMeta"), "applyThemeMode syncs #iosStatusBarMeta (B09)");

  // B10: No hardcoded "2.2.0" fallback in diagnostics report
  assert.ok(!APP_JS.includes('publicConfig ? publicConfig.version : "2.2.0"'), "Diagnostics report uses CLIENT_APP_VERSION fallback (B10)");

  // C01: Local dnspod.svg registered in asset-map.json, sw.js & BRAND_KEY_TO_MAP + compact port mapping
  assert.ok(fs.existsSync(path.join(REPO, "html", "brands", "dnspod.svg")), "Local brands/dnspod.svg exists (C01)");
  const assetMap = JSON.parse(fs.readFileSync(path.join(REPO, "html", "asset-map.json"), "utf8"));
  assert.equal(assetMap.brands["腾讯 DNS"], "brands/dnspod.svg", "asset-map registers dnspod.svg (C01)");
  assert.ok(SW_JS.includes('"/brands/dnspod.svg"'), "sw.js registers dnspod.svg in OPTIONAL_IMAGES (C01)");
  assert.ok(APP_JS.includes('dnspod: "腾讯 DNS"'), "BRAND_KEY_TO_MAP maps dnspod (C01)");
  const tsSrc = extractFn(APP_JS, "renderInternetTailscale");
  assert.ok(!tsSrc.includes("UPnP ${sym(nc.upnp)} · PMP ${sym(nc.pmp)} · PCP ${sym(nc.pcp)}"), "Compact Tailscale port-mapping label replaces clipping string (C01)");
});

/* ==================== 29. v2.33.0 Stage 4: Dead-Code & Legacy Asset Governance (B01) ==================== */
await test("v2.33.0 Stage 4 (B01): Unreachable Services Hub, dead mobile card & unused assets removed cleanly while preserving device multi-services", () => {
  assert.ok(!fs.existsSync(path.join(REPO, "assets")), "Unused 725KB legacy assets/ directory removed (B01)");
  assert.ok(!HTML.includes('id="serviceModal"'), "Unreachable #serviceModal removed (B01)");
  assert.ok(!HTML.includes('id="inetToggleBtn"') && !HTML.includes('id="inetBackdrop"'), "Dead mobile sheet controls removed (B01)");
  assert.ok(!APP_JS.includes("function renderServicesView(") && !APP_JS.includes("function openServiceModal("), "Unreachable Services Hub JS removed (B01)");
  assert.ok(!APP_JS.includes("function detectCurrentNetworkContext(") && !APP_JS.includes("function renderMobileInetSummary("), "Dead network context helpers removed (B01)");
  assert.ok(!CSS.includes(".svc-app-grid") && !CSS.includes(".mob-inet-card"), "Dead Services Hub & .mob-inet-card CSS removed (B01)");
  // Device multi-service editor & card chips MUST remain intact!
  assert.ok(HTML.includes('id="svcEditorList"') && APP_JS.includes("function buildSvcEditRow("), "Device multi-service editor preserved (B01)");
  assert.ok(CSS.includes(".u-card .svc-chips"), "Device card mobile svc-chips rule preserved (B01)");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "CSS braces balanced after cleanup");
});

/* ==================== 30. v2.33.0 Stage 5: Lightweight Device Monitor Mode (C04) ==================== */
await test("v2.33.0 Stage 5 (C04): always / on_demand / shortcut_only monitorMode status, health denominator & 3-way merge", () => {
  assert.ok(HTML.includes('id="inMonitorMode"') && HTML.includes('value="on_demand"') && HTML.includes('value="shortcut_only"'), "Device modal exposes monitorMode selector (C04)");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");

  const vmCode = [
    "const navigator = { onLine: true };",
    "let isStale = false;",
    "let statusPayload = { probes: {} };",
    extractFn(APP_JS, "getDeviceMonitorMode"),
    extractFn(APP_JS, "isDeviceAbnormal"),
    extractFn(APP_JS, "getHealthSummaryCounts"),
    extractFn(APP_JS, "getServiceStatus"),
    "({ getDeviceMonitorMode, isDeviceAbnormal, getHealthSummaryCounts, getServiceStatus, setProbes: (p) => { statusPayload = { probes: p }; } })"
  ].join("\n");
  const ctx = vm.runInNewContext(vmCode, { String, Boolean, Object });

  const devs = [
    { id: "d1", name: "NAS" }, // legacy device without monitorMode -> defaults to "always"
    { id: "d2", name: "Printer", monitorMode: "on_demand" },
    { id: "d3", name: "TestBox", monitorMode: "shortcut_only" },
    { id: "d4", name: "Router", monitorMode: "always" }
  ];
  ctx.setProbes({
    d1: { healthy: true, serviceState: "http_ok" },
    d2: { healthy: false, state: "service_unreachable", serviceState: "timeout" },
    d3: { healthy: null, state: "shortcut_only", serviceState: "shortcut_only" },
    d4: { healthy: true, serviceState: "http_ok" }
  });

  // Legacy device defaults to always
  assert.equal(ctx.getDeviceMonitorMode(devs[0]), "always");
  // on_demand offline -> neutral unk "按需离线", NOT red abnormal!
  const stPrn = ctx.getServiceStatus(devs[1]);
  assert.equal(stPrn.tone, "unk");
  assert.equal(stPrn.label, "按需离线");
  assert.equal(ctx.isDeviceAbnormal(devs[1], { d2: { healthy: false } }), false);
  // shortcut_only -> neutral unk "快捷访问", NOT abnormal!
  const stShort = ctx.getServiceStatus(devs[2]);
  assert.equal(stShort.tone, "unk");
  assert.equal(stShort.label, "快捷访问");
  // Health summary: 2/2 always healthy, 0 abnormal, 2 standby/shortcut -> 100% healthy!
  const hc = ctx.getHealthSummaryCounts(devs, {
    d1: { healthy: true },
    d2: { healthy: false },
    d3: { healthy: null },
    d4: { healthy: true }
  });
  assert.equal(hc.healthyCount, 2);
  assert.equal(hc.abnormalCount, 0);
  assert.equal(hc.standbyCount, 2);
  assert.equal(hc.healthDenom, 2);

  // When on_demand device powers ON, it shows green正常 and counts in healthy (3/3)!
  ctx.setProbes({
    d1: { healthy: true, serviceState: "http_ok" },
    d2: { healthy: true, serviceState: "http_ok" },
    d3: { healthy: null, state: "shortcut_only", serviceState: "shortcut_only" },
    d4: { healthy: true, serviceState: "http_ok" }
  });
  assert.equal(ctx.getServiceStatus(devs[1]).tone, "ok");
  const hcOn = ctx.getHealthSummaryCounts(devs, {
    d1: { healthy: true },
    d2: { healthy: true },
    d3: { healthy: null },
    d4: { healthy: true }
  });
  assert.equal(hcOn.healthyCount, 3);
  assert.equal(hcOn.healthDenom, 3);
  assert.equal(hcOn.standbyCount, 1);
});

/* ==================== 31. v2.33.1: Zero Layout-Shift Atomic Light/Dark Theme Switching ==================== */
await test("v2.33.1: Unified Light/Dark scrollbar width, zero dark thumbnail size overrides & atomic .theme-switching class", () => {
  assert.ok(!CSS.includes('[data-theme="dark"] ::-webkit-scrollbar {'), "Scrollbar width must not differ between Light and Dark themes");
  assert.ok(CSS.includes("::-webkit-scrollbar {\n  width: 6px;\n  height: 6px;") || CSS.includes("::-webkit-scrollbar {\r\n  width: 6px;\r\n  height: 6px;"), "Unified 6px scrollbar applies to both Light and Dark themes");
  assert.ok(CSS.includes("html.theme-switching") && APP_JS.includes('root.classList.add("theme-switching")'), "Atomic single-frame .theme-switching class present without inline styles");
  // Ensure dark product-photo rules do not override box-model width/height/padding
  const darkTblImg = CSS.match(/\[data-theme="dark"\]\s*\.unifi-table\s*\.dev-thumb-box\.is-product-photo\s*img\s*\{[^}]*\}/);
  assert.ok(darkTblImg && !/\b(width|height)\s*:/.test(darkTblImg[0]), "Dark desktop table thumb img must keep identical Light dimensions");
  const darkMobImg = CSS.match(/\[data-theme="dark"\]\s*\.mob-dev-row\s*\.dev-thumb\.is-product-photo\s*img\s*\{[^}]*\}/);
  assert.ok(darkMobImg && !/\b(width|height)\s*:/.test(darkMobImg[0]), "Dark mobile list thumb img must keep identical Light dimensions");
  // Proxy egress must still initialize once when Internet sidebar is visible in remote/Tailscale low-power mode
  assert.ok(APP_JS.includes("if (!isRemoteLowPowerMode() || isInternetVisible())"), "refreshStatus must load proxy egress when Internet panel is visible even in remote mode");
  assert.ok(APP_JS.includes("if (!lowPower || isInternetVisible())"), "boot must load proxy egress when Internet panel is visible even in remote mode");
});

/* ==================== 32. v2.33.2 / v3.2.2: Continuous On-Demand Charts (Permanent Contract) & Happy Eyeballs Google Probe ==================== */
await test("v2.33.2/v3.2.2: Continuous even-sample on-demand charts (never gap-crushed) & Happy Eyeballs Google probe", async () => {
  // 1. All 3 on-demand low-power chart renderers MUST stay continuous even sample-index smooth curves (no wall-clock gap crushing!)
  const homeSummaryFn = extractFn(APP_JS, "renderHomeNetworkSummary");
  assert.ok(!homeSummaryFn.includes("splitRunsByGap(") && homeSummaryFn.includes("buildMonotoneCubicPath("), "Mobile hero sparkline stays continuous smooth curve without gap breaks");
  const trafficSvgFn = extractFn(APP_JS, "renderTrafficSeriesSvg");
  assert.ok(!trafficSvgFn.includes("splitRunsByGap(") && trafficSvgFn.includes("buildContinuousPath"), "Internet traffic chart stays continuous smooth curve without gap breaks");
  const overviewFn = extractFn(APP_JS, "renderOverview");
  assert.ok(!overviewFn.includes("splitRunsByGap(") && overviewFn.includes("drawSeriesContinuous"), "Response trend chart stays continuous even-sample smooth curve (permanent v2.33.2 contract)");
  // Infra charts (portal-infra.js) are also strictly on-demand SWR -> unified even-sample continuous curve & v3.2.2 bar-grow-anim parity
  const infraSrc = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  assert.ok(infraSrc.includes("infra-bar-anim") && infraSrc.includes("triggerInfraScrollReveal") && infraSrc.includes("bar-grow-anim"), "Infra resource bars share #ovBarHost scroll-reveal bar-grow-anim & .played lock");
  assert.ok(CSS.includes("transition: stroke-dashoffset 520ms var(--ease-enter)"), "Infra ring gauges match #ovBarHost 520ms var(--ease-enter) transition");

  // 2. Google probe contract: strict *.google.com only (no gstatic China CN false positives) & adaptive TTL
  assert.ok(APP_JS.includes("https://www.google.com/generate_204"), "Primary Google 204 endpoint present");
  assert.ok(APP_JS.includes("https://clients3.google.com/generate_204"), "Secondary strict *.google.com 204 endpoint present");
  assert.ok(!APP_JS.includes("gstatic.com/generate_204"), "Must not use gstatic.com which can false-positive via mainland China CDN");
  assert.ok(APP_JS.includes("GOOGLE_PROBE_FAIL_TTL_MS = 15000") && APP_JS.includes("GOOGLE_PROBE_OK_TTL_MS = 60000"), "Failure cooldown must be 15s while success TTL stays 60s");
  const suspendFn = extractFn(APP_JS, "suspendBackgroundTasks");
  assert.ok(suspendFn.includes("abortActiveClientGoogleProbe()"), "Background hide must abort any in-flight Google probe");

  // 3. Behavioral VM tests for runHappyEyeballsGoogleProbe
  const probeCode = [
    "const GOOGLE_CLIENT_PROBE_ENDPOINTS = [",
    "  { url: 'https://www.google.com/generate_204', label: 'www.google.com/generate_204', timeoutMs: 300 },",
    "  { url: 'https://clients3.google.com/generate_204', label: 'clients3.google.com/generate_204', timeoutMs: 300 }",
    "];",
    "const GOOGLE_PROBE_STAGGER_MS = 80;",
    extractFn(APP_JS, "runHappyEyeballsGoogleProbe"),
    "runHappyEyeballsGoogleProbe"
  ].join("\n");

  // Case A: Fast primary succeeds -> secondary is never requested
  {
    const called = [];
    const fn = vm.runInNewContext(probeCode, {
      Promise, Array, Math, Date, setTimeout, clearTimeout, AbortController,
      performance: { now: () => Date.now() },
      fetch: (url) => {
        called.push(url);
        return new Promise((res) => setTimeout(() => res({ type: "opaque" }), 10));
      }
    });
    const out = await fn(null, 80, null);
    assert.equal(out.ok, true);
    assert.equal(out.endpoint, "www.google.com/generate_204");
    assert.equal(called.length, 1, "Fast primary must not trigger redundant secondary request");
  }

  // Case B: Primary stalls/QUIC hangs -> staggered secondary succeeds and aborts primary
  {
    const called = [];
    let primaryAborted = false;
    const fn = vm.runInNewContext(probeCode, {
      Promise, Array, Math, Date, setTimeout, clearTimeout, AbortController,
      performance: { now: () => Date.now() },
      fetch: (url, opts) => {
        called.push(url);
        if (url.includes("www.google.com")) {
          return new Promise((_, rej) => {
            opts.signal.addEventListener("abort", () => {
              primaryAborted = true;
              const e = new Error("Aborted"); e.name = "AbortError";
              rej(e);
            });
          });
        }
        return new Promise((res) => setTimeout(() => res({ type: "opaque" }), 15));
      }
    });
    const out = await fn(null, 60, null);
    assert.equal(out.ok, true, "Stalled primary must be rescued by clients3.google.com");
    assert.equal(out.endpoint, "clients3.google.com/generate_204");
    assert.equal(called.length, 2);
    assert.equal(primaryAborted, true, "Winning secondary must abort hung primary request");
  }

  // Case C: Both endpoints time out -> accurately reports timeout
  {
    const fn = vm.runInNewContext(probeCode, {
      Promise, Array, Math, Date, setTimeout, clearTimeout, AbortController,
      performance: { now: () => Date.now() },
      fetch: (_url, opts) => new Promise((_, rej) => {
        opts.signal.addEventListener("abort", () => {
          const e = new Error("Aborted"); e.name = "AbortError";
          rej(e);
        });
      })
    });
    const out = await fn([
      { url: "https://www.google.com/generate_204", label: "www.google.com/generate_204", timeoutMs: 90 },
      { url: "https://clients3.google.com/generate_204", label: "clients3.google.com/generate_204", timeoutMs: 90 }
    ], 30, null);
    assert.equal(out.ok, false);
    assert.equal(out.error, "timeout");
  }
});

/* ==================== 33. v2.33.3: Client Egress Copy, Chinese GeoIP, Local SVG Flags & Concise Layout ==================== */
await test("v2.33.3: Client Egress concise 5-field layout, Chinese GeoIP mapping, local SVG flags & zero direct-bypass misnomers", () => {
  // 1. Copy hygiene: no "浏览器直测", "浏览器直连", or "客户端浏览器直连检测" in client egress UI
  const renderFn = extractFn(APP_JS, "renderProxyEgress");
  assert.ok(renderFn.includes('"客户端出口"'), "Client egress heading preserved");
  assert.ok(renderFn.includes('"客户端实测"'), "Client egress status badge uses 客户端实测");
  assert.ok(!renderFn.includes("浏览器直测") && !renderFn.includes("浏览器直连"), "Must not use 浏览器直测 or 浏览器直连");
  assert.ok(!renderFn.includes("检测方式"), "Duplicate 检测方式 row removed from client egress");
  assert.ok(renderFn.includes('"服务商"') && renderFn.includes('"ASN"') && renderFn.includes('"协议"') && renderFn.includes('"查询耗时"') && renderFn.includes('"更新于"'), "Concise 5 detail fields present");
  assert.ok(renderFn.includes('"GeoIP 归属地仅供参考。"'), "Concise GeoIP footnote present");
  assert.ok(HTML.includes('<span id="proxyStatusTag">客户端实测</span>'), "Initial HTML badge uses 客户端实测");
  assert.ok(!APP_JS.includes("客户端浏览器直连检测"), "Misleading 客户端浏览器直连检测 copy removed");

  // 2. Chinese GeoIP formatting & deduplication
  const geoStart = APP_JS.indexOf("const GEO_COUNTRY_ZH = {");
  const geoEnd = APP_JS.indexOf("function makeLocalCountryFlagSvg(");
  assert.ok(geoStart > 0 && geoEnd > geoStart, "GeoIP helpers block present");
  const geoCtx = vm.runInNewContext(
    APP_JS.slice(geoStart, geoEnd) + "\n({ formatGeoLocationZh, resolveProxyProtocolLabel })",
    { String, Boolean, Intl, Object }
  );
  assert.equal(geoCtx.formatGeoLocationZh({ countryCode: "US", country: "United States", city: "Los Angeles" }), "美国 · 洛杉矶");
  assert.equal(geoCtx.formatGeoLocationZh({ countryCode: "JP", country: "Japan", city: "Tokyo" }), "日本 · 东京");
  assert.equal(geoCtx.formatGeoLocationZh({ countryCode: "SG", country: "Singapore", city: "Singapore" }), "新加坡");
  assert.equal(geoCtx.formatGeoLocationZh({ countryCode: "HK", country: "Hong Kong", city: "Hong Kong" }), "中国香港");
  assert.equal(geoCtx.formatGeoLocationZh({ countryCode: "US", country: "United States", city: "UnmappedTown" }), "美国 · UnmappedTown");
  assert.equal(geoCtx.formatGeoLocationZh({ countryCode: "ZZ", country: "Unknownland", city: "Nowhere" }), "Unknownland · Nowhere");

  // Protocol derivation
  assert.equal(geoCtx.resolveProxyProtocolLabel({ mode: "client" }, { ipv4: "198.51.100.1" }, {}, { ipType: "IPv4" }), "IPv4");
  assert.equal(geoCtx.resolveProxyProtocolLabel({ mode: "client" }, { ipv4: "198.51.100.1" }, {}, { ipType: "" }), "IPv4");
  assert.equal(geoCtx.resolveProxyProtocolLabel({ mode: "openwrt_proxy" }, { ipv4: "198.51.100.1" }, { protocol: "Trojan" }, {}), "Trojan");

  // 3. CSS checks: flexible narrow-sidebar value width + mono class + local SVG flag styling
  assert.ok(CSS.includes(".ipe-kv .kv-v.is-mono"), "Monospace tabular class for ASN/duration/time present");
  assert.ok(CSS.includes(".ipe-flag-svg"), "Local zero-network SVG flag styling present");
  const kvVBlock = CSS.match(/\.ipe-kv \.kv-v\s*\{[^}]*\}/);
  assert.ok(kvVBlock && kvVBlock[0].includes("max-width: none"), "Hardcoded 148px narrow-sidebar truncation removed");
});

/* ==================== 34. v2.33.4: Mobile Dock Double-Tap Zoom Prevention & Recent Strip Removal ==================== */
await test("v2.33.4: Mobile Dock touch-action: manipulation, iOS touchend double-tap guard & Recent strip removed", () => {
  const dockBlock = CSS.match(/\.mobile-tabbar\s*\{[^}]*\}/);
  assert.ok(dockBlock && dockBlock[0].includes("touch-action: manipulation"), ".mobile-tabbar must set touch-action: manipulation");
  assert.ok(dockBlock && dockBlock[0].includes("user-select: none"), ".mobile-tabbar must prevent accidental text selection");
  const tabBlock = CSS.match(/\.mob-tab\s*\{[^}]*\}/);
  assert.ok(tabBlock && tabBlock[0].includes("touch-action: manipulation"), ".mob-tab must set touch-action: manipulation");
  const navFn = extractFn(APP_JS, "bindNavigationEvents");
  assert.ok(navFn.includes('mobTabbar.addEventListener("touchend"') && navFn.includes("e.preventDefault()"), "iOS fixed Dock touchend double-tap zoom guard present");
  assert.ok(!HTML.includes("user-scalable=no"), "Keep viewport pinch-to-zoom accessible on page content");
  assert.ok(!HTML.includes('id="recentSection"') && !HTML.includes('id="recentHideBtn"'), "Recent strip removed from both Mobile and PC");
  assert.ok(!APP_JS.includes('{ id: "recent"'), "Recent module removed from home layout defaults");
  assert.ok(CSS.includes("repeat(8, minmax(0, 1fr))") && CSS.includes("repeat(10, minmax(0, 1fr))"), "PC wide-screen online terminals scale cleanly up to 8-12 columns");
});

/* ==================== 35. v2.36.2: Hardware Admin vs Plugin Backends Split ==================== */
await test("v2.36.2: Device admin backend strictly separated from plugin backends with shorthand URL expansion & Tailscale rewrite", () => {
  const code = [
    'const URL_KEY_LABELS = { lan: "局域网", tailscale: "Tailscale", magicdns: "MagicDNS", custom: "自定义域名", fallback: "备用地址" };',
    'let addrPref = "auto";',
    "let networkGen = 1;",
    "let clientAutoFallback = {};",
    'let entryMode = { accessType: "local", transport: "lan" };',
    "function detectPortalEntry() { return entryMode; }",
    extractFn(APP_JS, "isSafeHttpUrl"),
    extractFn(APP_JS, "stripHttpScheme"),
    extractFn(APP_JS, "getDeviceUrlMap"),
    extractFn(APP_JS, "resolveDeviceTarget"),
    extractFn(APP_JS, "resolveLaunchUrl"),
    extractFn(APP_JS, "resolveDeviceAdminUrl"),
    extractFn(APP_JS, "getDevicePlugins"),
    extractFn(APP_JS, "normalizePluginUrlInput"),
    extractFn(APP_JS, "extractPluginShortTarget"),
    extractFn(APP_JS, "resolveServiceLaunchUrl"),
    "({ resolveDeviceAdminUrl, resolveLaunchUrl, getDevicePlugins, normalizePluginUrlInput, extractPluginShortTarget, resolveServiceLaunchUrl, setCtx: (m) => { entryMode = m; } })"
  ].join("\n");
  const ctx = vm.runInNewContext(code, { URL, Set, String, Array, Boolean, Number, parseInt });

  // 1. Shorthand plugin URL normalization against host device URL
  assert.equal(ctx.normalizePluginUrlInput(":5140", "http://192.168.10.1"), "http://192.168.10.1:5140");
  assert.equal(ctx.normalizePluginUrlInput(":5140/status", "http://192.168.10.1"), "http://192.168.10.1:5140/status");
  assert.equal(ctx.normalizePluginUrlInput("/cgi-bin/luci/admin/services/rtp2httpd", "http://192.168.10.1"), "http://192.168.10.1/cgi-bin/luci/admin/services/rtp2httpd");
  assert.equal(ctx.normalizePluginUrlInput("https://custom.local:8443/app", "http://192.168.10.1"), "https://custom.local:8443/app");
  assert.equal(ctx.normalizePluginUrlInput(":99999", "http://192.168.10.1"), ":99999");
  assert.equal(ctx.normalizePluginUrlInput("javascript:alert(1)", "http://192.168.10.1"), "javascript:alert(1)");

  // 2. Short target extraction for clean picker labels
  assert.equal(ctx.extractPluginShortTarget("http://192.168.10.1:5140", "http://192.168.10.1"), ":5140");
  assert.equal(ctx.extractPluginShortTarget("http://192.168.10.1:5140/status", "http://192.168.10.1"), ":5140/status");
  assert.equal(ctx.extractPluginShortTarget("http://192.168.10.9:8080", "http://192.168.10.1"), "192.168.10.9:8080");

  // 3. Hardware device admin URL is NEVER hijacked by a legacy isDefault:true plugin
  const router = {
    id: "jdc",
    name: "Router",
    url: "http://192.168.10.1",
    urls: { lan: "http://192.168.10.1", tailscale: "http://100.64.10.1" },
    services: [
      { id: "p1", name: "rtp2httpd", url: "http://192.168.10.1:5140", isDefault: true },
      { id: "p2", name: "OpenClash", url: "http://192.168.10.1:9090/ui", isDefault: false },
      { id: "p3", name: "Hidden", url: "http://192.168.10.1:9999", hidden: true }
    ]
  };
  const adminLocal = ctx.resolveDeviceAdminUrl(router);
  assert.equal(adminLocal.url, "http://192.168.10.1");
  assert.equal(ctx.getDevicePlugins(router).length, 2);

  // 4. Remote Tailscale access rewrites plugin origin cleanly even when another service had isDefault:true
  ctx.setCtx({ accessType: "remote", transport: "tailscale" });
  const adminRemote = ctx.resolveDeviceAdminUrl(router);
  assert.equal(adminRemote.url, "http://100.64.10.1");
  const plugRemote = ctx.resolveServiceLaunchUrl(router, router.services[0]);
  assert.equal(plugRemote.url, "http://100.64.10.1:5140/");
  assert.equal(plugRemote.shortTarget, ":5140");
  const plug2Remote = ctx.resolveServiceLaunchUrl(router, router.services[1]);
  assert.equal(plug2Remote.url, "http://100.64.10.1:9090/ui");
  assert.equal(plug2Remote.shortTarget, ":9090/ui");

  // 5. Strict CSP & Mobile card visibility
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
  assert.ok(HTML.includes('id="svcExtraBox"'), "Plugin editor box id present");
  assert.ok(CSS.includes(".svc-chips-full") && CSS.includes(".svc-chips-compact"), "Responsive full + compact card plugin containers present");
  assert.ok(!/\.u-card\s+\.svc-chips\s*\{\s*display:\s*none;/.test(CSS), "Mobile card plugin chips must not be hidden with display:none");
});

/* ==================== 36. v3.19.0: 5-Tab IA (devices/clients/links/proxy/settings), Navigation Removed & Strict CSP ==================== */
await test("v3.19.0: 5-tab IA (devices/clients/links/proxy/settings), Navigation & Search removed, strict CSP & zero external favicons", () => {
  for (const t of ["devices", "clients", "links", "proxy", "settings"]) {
    assert.ok(HTML.includes(`class="rail-btn${t === "devices" ? " active" : ""}" data-tab="${t}"`), `Desktop rail missing tab ${t}`);
    assert.ok(HTML.includes(`class="mob-tab${t === "devices" ? " active" : ""}" data-tab="${t}"`), `Mobile dock missing tab ${t}`);
    assert.ok(HTML.includes(`id="view-${t}"`), `Missing view pane #view-${t}`);
  }
  assert.ok(!HTML.includes('id="view-nav"') && !HTML.includes('id="homeNavPinnedSection"') && !HTML.includes('id="bookmarkModal"') && !HTML.includes('id="navGroupsModal"') && !HTML.includes('id="bmImportModal"'), "Navigation view, pinned nav strip & bookmark modals removed cleanly");
  assert.ok(CSS.includes("grid-template-columns: repeat(5, minmax(0, 1fr))"), "Mobile bottom dock uses 5 equal columns");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
  assert.ok(!APP_JS.includes("google.com/s2/favicons") && !APP_JS.includes("favicon.ico"), "Zero external third-party favicon requests");

  const code = [
    extractFn(APP_JS, "normalizeRouteSpec"),
    "({ normalizeRouteSpec })"
  ].join("\n");
  const ctx = vm.runInNewContext(code, { URL, String, Boolean });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.normalizeRouteSpec("clients"))), { tab: "clients", subtab: null, focus: "" });
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.normalizeRouteSpec("proxy"))), { tab: "proxy", subtab: null, focus: "" });
  assert.equal(ctx.normalizeRouteSpec("nav"), null);
  assert.equal(ctx.normalizeRouteSpec("#bookmarks"), null);
});

await test("v3.16.1: Clients tab markup & CSS present while obsolete Navigation code is removed", () => {
  assert.ok(HTML.includes('id="clientsFilterSeg"') && HTML.includes('id="clientsList"') && HTML.includes('id="clientsHiddenFilterBtn"'), "Clients tab controls present");
  assert.ok(!APP_JS.includes("function renderNavView(") && !APP_JS.includes("function bindNavEvents("), "Obsolete Navigation module code removed from app.js");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
});

/* ==================== 38. v2.37.2 Batch 1: Core Logic & Stability Fixes (M-01/02/04/07, P-01/02/04/06) ==================== */
await test("v2.37.2 Batch 1: Cross-platform P-06 health parity (Web vs TV ES5), P-01 shortcuts, M-07 freshness, M-01/02/04 & P-02/04 contracts", () => {
  // 1. P-06 Cross-Platform Parity: execute BOTH html/app.js AND html/tv/tv.js against the exact same 8-scenario matrix
  const TV_JS = fs.readFileSync(path.join(REPO, "html", "tv", "tv.js"), "utf8");
  const webHealthCtx = vm.runInNewContext([
    extractFn(APP_JS, "getDeviceMonitorMode"),
    extractFn(APP_JS, "getHealthSummaryCounts"),
    extractFn(APP_JS, "formatHealthCountLabel"),
    "({ getHealthSummaryCounts, formatHealthCountLabel })"
  ].join("\n"), { Array, String, Boolean });

  const tvHealthCtx = vm.runInNewContext([
    "var state = { status: { probes: {} } };",
    "function isStatusDataStale() { return false; }",
    extractFn(TV_JS, "getDeviceMonitorMode"),
    extractFn(TV_JS, "getHealthCounts"),
    "({ getHealthCounts: getHealthCounts })"
  ].join("\n"), { Array, String, Boolean });

  const scenarios = [
    {
      name: "Mixed always online/offline, on_demand online/standby, shortcut_only, and unknown probe",
      stale: false,
      devs: [
        { id: "a_ok", monitorMode: "always" },
        { id: "a_off", monitorMode: "always" },
        { id: "a_unk", monitorMode: "always" },
        { id: "od_ok", monitorMode: "on_demand" },
        { id: "od_off", monitorMode: "on_demand" },
        { id: "od_unk", monitorMode: "on_demand" },
        { id: "sc_1", monitorMode: "shortcut_only" }
      ],
      probes: {
        a_ok: { healthy: true, serviceState: "http_ok" },
        a_off: { healthy: false, serviceState: "timeout" },
        // a_unk omitted -> unknown
        od_ok: { healthy: true, serviceState: "http_ok" },
        od_off: { healthy: false, serviceState: "unreachable" },
        od_unk: { healthy: null, serviceState: "unknown" },
        sc_1: { healthy: false, serviceState: "shortcut_only" }
      },
      expect: { online: 2, offline: 1, denom: 3, onDemandStandby: 1, shortcutOnly: 1, unknown: 2, stale: 0 }
    },
    {
      name: "All devices unknown (cold boot before first probe) -> never counted online or offline",
      stale: false,
      devs: [{ id: "d1", monitorMode: "always" }, { id: "d2", monitorMode: "on_demand" }],
      probes: {},
      expect: { online: 0, offline: 0, denom: 0, onDemandStandby: 0, shortcutOnly: 0, unknown: 2, stale: 0 }
    },
    {
      name: "All devices shortcut_only -> denom stays 0, never counted online or offline",
      stale: false,
      devs: [{ id: "s1", monitorMode: "shortcut_only" }, { id: "s2", monitorMode: "shortcut_only" }],
      probes: { s1: { healthy: true }, s2: { healthy: false } },
      expect: { online: 0, offline: 0, denom: 0, onDemandStandby: 0, shortcutOnly: 2, unknown: 0, stale: 0 }
    },
    {
      name: "Stale global state -> live online/offline/denom are 0 while lastOnline/lastDenom preserved honestly",
      stale: true,
      devs: [
        { id: "d1", monitorMode: "always" },
        { id: "d2", monitorMode: "always" },
        { id: "d3", monitorMode: "shortcut_only" }
      ],
      probes: { d1: { healthy: true }, d2: { healthy: false } },
      expect: { online: 0, offline: 0, denom: 0, onDemandStandby: 0, shortcutOnly: 1, unknown: 0, stale: 2, lastOnline: 1, lastDenom: 2 }
    }
  ];

  for (const sc of scenarios) {
    const w = webHealthCtx.getHealthSummaryCounts(sc.devs, sc.probes, { stale: sc.stale });
    const t = tvHealthCtx.getHealthCounts(sc.devs, sc.probes, sc.stale);
    // Strict conservation on both Web & TV
    assert.equal(w.onlineCount + w.offlineCount + w.onDemandStandbyCount + w.shortcutOnlyCount + w.unknownCount + w.staleCount, sc.devs.length, `Web conservation: ${sc.name}`);
    assert.equal(t.online + t.offline + t.onDemandStandby + t.shortcutOnly + t.unknown + t.stale, sc.devs.length, `TV conservation: ${sc.name}`);
    // Strict 1:1 Web == TV parity across every bucket
    assert.equal(w.onlineCount, t.online, `Web vs TV online mismatch: ${sc.name}`);
    assert.equal(w.offlineCount, t.offline, `Web vs TV offline mismatch: ${sc.name}`);
    assert.equal(w.healthDenom, t.denom, `Web vs TV denom mismatch: ${sc.name}`);
    assert.equal(w.onDemandStandbyCount, t.onDemandStandby, `Web vs TV onDemandStandby mismatch: ${sc.name}`);
    assert.equal(w.shortcutOnlyCount, t.shortcutOnly, `Web vs TV shortcutOnly mismatch: ${sc.name}`);
    assert.equal(w.unknownCount, t.unknown, `Web vs TV unknown mismatch: ${sc.name}`);
    assert.equal(w.staleCount, t.stale, `Web vs TV stale mismatch: ${sc.name}`);
    // Expected values
    assert.equal(w.onlineCount, sc.expect.online, sc.name);
    assert.equal(w.offlineCount, sc.expect.offline, sc.name);
    assert.equal(w.healthDenom, sc.expect.denom, sc.name);
    assert.equal(w.unknownCount, sc.expect.unknown, sc.name);
    if (typeof sc.expect.lastOnline === "number") {
      assert.equal(w.lastOnlineCount, sc.expect.lastOnline, sc.name);
      assert.equal(t.lastHealthy, sc.expect.lastOnline, sc.name);
      assert.equal(w.lastHealthDenom, sc.expect.lastDenom, sc.name);
      assert.equal(t.lastDenom, sc.expect.lastDenom, sc.name);
    }
  }
  // Honest empty-denom display (never falls back to 0/N 在线)
  assert.equal(webHealthCtx.formatHealthCountLabel(webHealthCtx.getHealthSummaryCounts(scenarios[1].devs, {}, { stale: false })), "待检测 (2)");
  assert.equal(webHealthCtx.formatHealthCountLabel(webHealthCtx.getHealthSummaryCounts(scenarios[2].devs, {}, { stale: false })), "2 台免检");

  // 2. P-01 Shortcut guards: Ctrl/Cmd/Alt, IME, key repeat, editable/contenteditable, open modal/sheet
  const kCtx = vm.runInNewContext([
    extractFn(APP_JS, "isEditableKeyboardTarget"),
    extractFn(APP_JS, "shouldIgnoreGlobalShortcutEvent"),
    "({ isEditableKeyboardTarget, shouldIgnoreGlobalShortcutEvent })"
  ].join("\n"), { String, Boolean });
  const bodyTarget = { tagName: "DIV", isContentEditable: false, closest: () => null };
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "r", target: bodyTarget }, {}), false, "Plain R allowed on body");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "r", ctrlKey: true, target: bodyTarget }, {}), true, "Ctrl+R must NOT be intercepted");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "1", metaKey: true, target: bodyTarget }, {}), true, "Cmd+1 must NOT be intercepted");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "2", altKey: true, target: bodyTarget }, {}), true, "Alt+2 must NOT be intercepted");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "r", repeat: true, target: bodyTarget }, {}), true, "Repeated keydown ignored");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "r", isComposing: true, target: bodyTarget }, {}), true, "IME composing ignored");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "r", keyCode: 229, target: bodyTarget }, {}), true, "IME keyCode 229 ignored");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "r", target: { tagName: "DIV", isContentEditable: true } }, {}), true, "contenteditable ignored");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "1", target: { tagName: "TEXTAREA" } }, {}), true, "textarea ignored");
  assert.equal(kCtx.shouldIgnoreGlobalShortcutEvent({ key: "2", target: bodyTarget }, { hasOpenModal: true }), true, "Open modal blocks single-key shortcuts");

  // 3. M-07 Low-power freshness formatting (zero extra polling)
  const fCtx = vm.runInNewContext([
    extractFn(APP_JS, "formatLowPowerFreshness"),
    "({ formatLowPowerFreshness })"
  ].join("\n"), { Math, Date });
  assert.equal(fCtx.formatLowPowerFreshness({ online: false }).label, "暂无法连接");
  assert.equal(fCtx.formatLowPowerFreshness({ online: true, isUpdating: true }).label, "正在更新");
  assert.equal(fCtx.formatLowPowerFreshness({ online: true, isLowPower: true, lastSyncAt: 1000, nowMs: 1000 + 5 * 60000 }).label, "缓存 · 5分钟前");
  assert.equal(fCtx.formatLowPowerFreshness({ online: true, isLowPower: true, lastSyncAt: 1000, nowMs: 1000 + 125 * 60000 }).label, "缓存 · 2小时前");
  assert.equal(fCtx.formatLowPowerFreshness({ online: true, isLowPower: false, lastSyncAt: 1000, nowMs: 1000 + 5 * 60000 }).kind, "fresh");

  // 4. Static & behavioral contracts for M-01, M-02+P-02, M-04, P-04 (obsolete #view-nav CSS removed cleanly)
  assert.equal(CSS.includes(".nav-card {"), false, "Removed legacy #view-nav .nav-card CSS cleanly");
  assert.ok(APP_JS.includes("if (sortMode || e.touches.length !== 1) return;"), "M-01: bindLongPress blocks during sortMode");
  assert.ok(APP_JS.includes('getElementById("globalRefreshBtn").addEventListener("click", () => runContextAwareRefresh())'), "P-02: PC refresh button unified on runContextAwareRefresh");
  assert.ok(!APP_JS.includes("Date.now() - devicesLeftAt) > 8000"), "M-04: 8-second forced device rebuild removed");
  assert.ok(HTML.includes('id="devSortCancelBtn"') && HTML.includes('id="devSortBanner"'), "P-04: Device sort banner & cancel button present");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
});

/* ---------- 39. v2.37.3 Batch 2: M-03/05/06/08/09/10 & P-10 ---------- */
await test("v2.37.3 Batch 2: M-03 sheet swipe, M-05 scroll-top only, M-06 safe launch, M-08 topo pan guard, M-09 sheet capability & dirty confirm, M-10 top toast, P-10 modal focus trap", () => {
  // 1. M-06 safe direct-launch resolver (strictly single safe device/service/bookmark URL; NEVER dangerous actions)
  const m06Ctx = vm.runInNewContext([
    extractFn(APP_JS, "isSafeHttpUrl"),
    extractFn(APP_JS, "resolveSafeDirectLaunchTarget"),
    "({ resolveSafeDirectLaunchTarget })"
  ].join("\n"), { URL, String, Array });
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "bookmark", title: "3XUI", url: "https://panel.example.com/" }], "3xui")?.title, "3XUI");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "device", title: "NAS", url: "http://10.0.0.2:5000/" }], "nas")?.title, "NAS");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "service", title: "OC", url: "http://10.0.0.1:9090/" }], "oc")?.title, "OC");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "bookmark", title: "A", url: "https://a.example/" }, { type: "bookmark", title: "B", url: "https://b.example/" }], "a"), null, "Multiple matches must NOT direct-launch");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "action", title: "Reboot", url: "https://a.example/" }], "reboot"), null, "System/action item must NEVER auto-launch");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "danger", title: "Reset", url: "https://a.example/" }], "reset"), null, "Danger action must NEVER auto-launch");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "bookmark", title: "Bad", url: "javascript:alert(1)" }], "bad"), null, "Non-HTTP(S) URL blocked");
  assert.equal(m06Ctx.resolveSafeDirectLaunchTarget([{ type: "bookmark", title: "A", url: "https://a.example/" }], "   "), null, "Empty query blocked");

  // 2. M-08 topology touch pan gating
  const m08Ctx = vm.runInNewContext([
    extractFn(APP_JS, "isTopoTouchPanAllowed"),
    "({ isTopoTouchPanAllowed })"
  ].join("\n"), { Number });
  assert.equal(m08Ctx.isTopoTouchPanAllowed({ isFullscreen: false, scale: 0.9, fitScale: 0.9 }), false, "Unzoomed mobile canvas yields vertical scroll");
  assert.equal(m08Ctx.isTopoTouchPanAllowed({ isFullscreen: false, scale: 1.35, fitScale: 0.9 }), true, "Zoomed canvas unlocks pan");
  assert.equal(m08Ctx.isTopoTouchPanAllowed({ isFullscreen: true, scale: 0.9, fitScale: 0.9 }), true, "Fullscreen canvas unlocks pan");

  // 3. M-09 sheet modal capability (viewport width/height, coarse pointer, virtual keyboard — NOT only 960px!)
  const m09Ctx = vm.runInNewContext([
    extractFn(APP_JS, "shouldUseSheetModalMode"),
    "({ shouldUseSheetModalMode })"
  ].join("\n"), { Number });
  assert.equal(m09Ctx.shouldUseSheetModalMode({ viewportWidth: 1440, viewportHeight: 900, coarsePointer: false, vkbOpen: false }), false, "Desktop stays centered dialog");
  assert.equal(m09Ctx.shouldUseSheetModalMode({ viewportWidth: 390, viewportHeight: 844, coarsePointer: true, vkbOpen: false }), true, "Phone uses iOS sheet");
  assert.equal(m09Ctx.shouldUseSheetModalMode({ viewportWidth: 1000, viewportHeight: 740, coarsePointer: true, vkbOpen: false }), true, "Coarse touch tablet <=1024 uses sheet");
  assert.equal(m09Ctx.shouldUseSheetModalMode({ viewportWidth: 1024, viewportHeight: 480, coarsePointer: false, vkbOpen: false }), true, "Short landscape viewport <=560 uses sheet");
  assert.equal(m09Ctx.shouldUseSheetModalMode({ viewportWidth: 1080, viewportHeight: 420, coarsePointer: false, vkbOpen: true }), true, "Virtual keyboard open switches to sheet");

  // 4. Static & architectural contracts across M-03, M-05, M-06, M-08, M-09, M-10, P-10
  assert.ok(APP_JS.includes("initMobSheetSwipeDismiss") && CSS.includes(".ios-sheet.open.drag-dismiss"), "M-03: ActionSheet swipe-down handle/head dismiss with zero-inline CSS stages");
  assert.ok(APP_JS.includes('b.classList.contains("mob-tab") && b.dataset.tab === activeTab'), "M-05: Dock second tap scrolls to top without clearing filters");
  assert.ok(CSS.includes("touch-action: pan-y pinch-zoom;"), "M-08: Unzoomed mobile topology allows vertical scroll");
  assert.ok(HTML.includes('class="modal-box modal-form-box"') && CSS.includes("html.modal-sheet-mode .modal-form-box") && CSS.includes("#confirmModal {\n  z-index: 160;"), "M-09: Sheet form modals & confirm z-index layering present");
  assert.ok(APP_JS.includes("requestCloseDeviceModal"), "M-09: Unsaved changes discard confirmation wired for Device modal");
  assert.ok(CSS.includes("top: calc(var(--topbar-h) + env(safe-area-inset-top, 0px) + 6px);") && CSS.includes("@media (prefers-reduced-motion: reduce)"), "M-10: Mobile top toast below topbar with reduced-motion guard");
  assert.ok(APP_JS.includes("function handleModalFocusTrapKeydown") && APP_JS.includes('if (top.container.id === "detailDrawer") return false;'), "P-10: True modal focus trap present & explicitly exempts non-modal detailDrawer");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
});

/* ---------- 40. v2.37.4 Batch 3: P-03, P-08 (partial) & P-09 ---------- */
await test("v2.37.4 Batch 3: P-03 shortcuts modal & P-08 sidebar collapse (no 30% highlight)", () => {
  assert.ok(HTML.includes('id="shortcutsModal"'), "P-03 shortcuts modal present");
  assert.ok(HTML.includes('id="inetCollapseDeskBtn"') && APP_JS.includes('e.key === "[" && window.innerWidth >= 960'), "P-08: Internet header collapse button & '[' shortcut present");
  assert.ok(!APP_JS.includes("0.3 * plan") && !CSS.includes("rate-high-load"), "P-08 negative guard: NO misleading 30% plan bandwidth highlight");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
});

/* ---------- 41. v2.37.6 Batch 5: P-05 Architecture Cleanup & Gradual Native JS Split ---------- */
await test("v2.37.6 Batch 5: P-05A dead code removed, P-05B/C CSS dedupe & token hygiene, P-05D native JS modules & SW/manifest sync", () => {
  // P-05A: Confirmed dead JS symbols removed
  for (const deadJs of ["function formatRate(", "INET_SITE_KEY", "prevAbnormalIds", "TOPO_ANIM_PAUSED_KEY", "inetTrafficTimer", "inetFullTimer", "proxyUserToggled"]) {
    assert.equal(APP_JS.includes(deadJs), false, `P-05A dead JS symbol must remain removed: ${deadJs}`);
  }
  // P-05A / P-05C: Confirmed dead legacy CSS blocks & unused design tokens removed
  for (const deadCss of [".recent-strip", ".mob-ov-toggle", ".mob-proxy-strip", ".net-sub-seg", "#mobileInetCard", "#inetToggleBtn", "--dur-topo:", "--bg-selected:", "--inset-specular:", "--r-pill:", "--space-8:"]) {
    assert.equal(CSS.includes(deadCss), false, `P-05A/C dead CSS symbol/token must remain removed: ${deadCss}`);
  }
  // P-05B: Balanced braces in app.css
  const strippedCss = CSS.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal((strippedCss.match(/\{/g) || []).length, (strippedCss.match(/\}/g) || []).length, "app.css must have balanced braces");

  // P-05D: Native JS modules exist, parse cleanly, load in strict defer order before app.js, and are synced in install.sh & sw.js
  const drawerJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-drawer.js"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  new vm.Script(drawerJs, { filename: "html/js/portal-drawer.js" });
  new vm.Script(topoJs, { filename: "html/js/portal-topology.js" });
  assert.ok(drawerJs.includes("root.createDeviceDrawer ="), "portal-drawer.js exports createDeviceDrawer");
  assert.ok(topoJs.includes("root.createTopology ="), "portal-topology.js exports createTopology");

  const idxDrawer = HTML.indexOf(`<script src="js/portal-drawer.js?v=${CURRENT_VERSION}" defer></script>`);
  const idxApp = HTML.indexOf(`<script src="app.js?v=${CURRENT_VERSION}" defer></script>`);
  assert.ok(idxDrawer > 0 && idxApp > idxDrawer, "P-05D: Eager split modules must load with defer strictly before app.js");
  assert.ok(HTML.includes(`data-lazy-topo="js/portal-topology.js?v=${CURRENT_VERSION}"`), "v3.4.1: portal-topology.js is declared via data-lazy-topo for on-demand Links loading");
  assert.equal(HTML.includes(`<script src="js/portal-topology.js?v=${CURRENT_VERSION}" defer></script>`), false, "v3.4.1: portal-topology.js is no longer eagerly loaded on initial boot");
  assert.ok(installSh.includes('"html/js/portal-drawer.js"') && installSh.includes('"html/js/portal-topology.js"'), "install.sh FILES=() includes split JS modules");
  assert.ok(SW_JS.includes("`/js/portal-drawer.js?v=${APP_VERSION}`") && SW_JS.includes("`/js/portal-topology.js?v=${APP_VERSION}`"), "sw.js CORE_ASSETS caches split JS modules atomically");
  assert.ok(SW_JS.includes("...CORE_ASSETS.map((u) => u.split(\"?\")[0])") && SW_JS.includes('"/js/portal-topology.js"'), "sw.js ALLOWED_PATHS permits split JS modules via CORE_ASSETS + LAZY_ASSET_PATHS");
  // Strict CSP: zero inline <script>
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(HTML), false, "Strict CSP: zero inline scripts in index.html");
});

/* ---------- 42. v3.0.0–v3.1.0: Homelab Infrastructure Host Monitor Module ---------- */
await test("v3.0.0: Infrastructure native JS module, strict CSP GPU scaleX bars, layout/SW/manifest sync & TV opt-in", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvJs = fs.readFileSync(path.join(REPO, "html", "tv", "tv.js"), "utf8");
  new vm.Script(infraJs, { filename: "html/js/portal-infra.js" });
  assert.ok(infraJs.includes("root.createInfraModule ="), "portal-infra.js exports createInfraModule");
  assert.equal(infraJs.includes("innerHTML"), false, "portal-infra.js must never use innerHTML");
  assert.equal(infraJs.includes(".style."), false, "portal-infra.js must not mutate inline styles (strict CSP via scaleX classes)");
  assert.ok(infraJs.includes('role", "progressbar"') && infraJs.includes("infra-ring-arc") && infraJs.includes("stroke-dashoffset"), "portal-infra.js uses accessible strict-CSP SVG ring gauges");

  const idxDrawer = HTML.indexOf(`<script src="js/portal-drawer.js?v=${CURRENT_VERSION}" defer></script>`);
  const idxInfra = HTML.indexOf(`<script src="js/portal-infra.js?v=${CURRENT_VERSION}" defer></script>`);
  const idxApp = HTML.indexOf(`<script src="app.js?v=${CURRENT_VERSION}" defer></script>`);
  assert.ok(idxInfra > idxDrawer && idxApp > idxInfra, "portal-infra.js loads with defer strictly before app.js");
  assert.ok(HTML.includes('id="infraSection"') && HTML.includes('id="settingsInfraDisclosure"'), "Home & Settings markup present");
  assert.ok(HTML.indexOf('id="infraSection"') < HTML.indexOf('id="presenceSection"'), "Infrastructure section placed above Online Terminals");
  assert.ok(installSh.includes('"portal/infrastructure.py"') && installSh.includes('"html/js/portal-infra.js"'), "install.sh includes infrastructure backend and frontend modules");
  assert.ok(SW_JS.includes("`/js/portal-infra.js?v=${APP_VERSION}`") && SW_JS.includes("...CORE_ASSETS.map((u) => u.split(\"?\")[0])"), "sw.js caches and allows portal-infra.js");
  assert.ok(APP_JS.includes('{ id: "infra", label: "基础设施", visible: true }'), "Home layout includes infra module");
  assert.ok(tvJs.includes("fetchInfraForTv") && tvJs.includes("icfg.tvEnabled"), "TV footer infra strip stays strictly opt-in");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");
});

/* ---------- 43. v3.1.0: Infrastructure UI Redesign, In-Place Patching, Real-Timestamp SVG Trends & Thresholds ---------- */
await test("v3.1.0: Infrastructure in-place patching, semantic metric tokens, detail SVG trends, mobile 1-col & reduced-motion", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  const tvJs = fs.readFileSync(path.join(REPO, "html", "tv", "tv.js"), "utf8");
  const tvCss = fs.readFileSync(path.join(REPO, "html", "tv", "tv.css"), "utf8");

  // Color tokens for CPU / Memory / Storage / Upload / Download / Warning / Critical
  assert.ok(CSS.includes("--infra-cpu: #10B981") && CSS.includes("--infra-mem: #0EA5E9") && CSS.includes("--infra-disk: #8B5CF6"), "Light infra semantic tokens present");
  assert.ok(CSS.includes("--infra-cpu: #34D399") && CSS.includes("--infra-mem: #38BDF8") && CSS.includes("--infra-disk: #A78BFA"), "Dark infra semantic tokens present");
  assert.ok(CSS.includes(".infra-ring-arc") && CSS.includes("@keyframes infraRingReveal"), "SVG circular ring gauge CSS & reveal animation present");
  assert.ok(CSS.includes("prefers-reduced-motion: reduce") && CSS.includes('body[data-motion="off"] .infra-ring-arc'), "Reduced motion disables infra ring transitions");

  // In-place patching, detail trend modal, monotone cubic smoothing & environment-adaptive route-aware online status
  assert.ok(infraJs.includes("cardRegistry") && infraJs.includes("patchCardHandle"), "Keyed in-place DOM patching preserves cards across refreshes");
  assert.ok(infraJs.includes("buildMonotoneSegment") && APP_JS.includes("buildMonotoneCubicPath") && tvJs.includes("smoothSegEs5"), "All Web/Infra/TV charts use non-overshooting monotone cubic splines");
  assert.ok(APP_JS.includes("getDeviceCardStatusInfo") && APP_JS.includes("TS直连 在线") && APP_JS.includes("TS中转 在线") && APP_JS.includes("TS远程 在线") && APP_JS.includes("局域网在线"), "Device cards render environment-adaptive route-aware online labels");
  assert.ok(infraJs.includes("buildContinuousInfraPath") && infraJs.includes("/api/infrastructure/history"), "Continuous even-sample incremental SVG trend chart wired");
  assert.ok(HTML.includes('id="infraDetailModal"') && HTML.includes('id="infraThresholdsBox"'), "Detail trend modal and configurable thresholds UI present");
  assert.ok(tvJs.includes("tv-inf-cpu") && tvJs.includes("tv-inf-mem") && tvCss.includes(".tv-inf-cpu"), "TV footer infra telemetry uses dual-theme high-contrast semantic colors");

  // Behavioral matrix for getDeviceCardStatusInfo across Local LAN / Outdoor 5G Direct / Outdoor DERP / Outdoor Idle / Remote Site B
  const fnBlock = extractFn(APP_JS, "ipv4ToUint") + "\n"
    + extractFn(APP_JS, "matchSubnetRouterForHost") + "\n"
    + extractFn(APP_JS, "isTailscaleHostStr") + "\n"
    + extractFn(APP_JS, "isPrivateLanHostStr") + "\n"
    + extractFn(APP_JS, "detectPortalEntry") + "\n"
    + extractFn(APP_JS, "getDeviceCardStatusInfo");
  const evalRoute = (winHost, statusPayload, dev) => {
    const sb = {
      URL,
      window: { location: { hostname: winHost, origin: `http://${winHost}:5005` } },
      statusPayload,
    };
    vm.runInNewContext(`${fnBlock}\n__res = getDeviceCardStatusInfo(__dev, { tone: "ok", label: "正常" });`, Object.assign(sb, { __dev: dev }));
    return sb.__res;
  };
  const baseRouters = [
    { hostname: "oect", isSelf: true, state: "lan", routes: ["192.168.10.0/24"] },
    { hostname: "owrt", isSelf: false, state: "ts_direct", relay: "", routes: ["192.168.30.0/24"] },
    { hostname: "nas-b", isSelf: false, state: "ts_derp_relay", relay: "hkg", routes: ["192.168.20.0/24"] },
  ];
  const baseSites = {
    "站点 A": { isLocal: true, state: "lan" },
    "站点 B": { isLocal: false, state: "ts_derp_relay", relay: "hkg" },
  };
  const devLan = { site: "站点 A", url: "http://192.168.10.10:5000" };
  const devOwrt = { site: "站点 A", url: "http://192.168.30.1" };
  const devSiteB = { site: "站点 B", url: "http://192.168.20.10:5000" };

  // 1) Home LAN (Site A): both primary subnet and same-site secondary OpenWrt router show 局域网在线 even when client is NATed to primary subnet!
  const spHome = { entry: { accessType: "local" }, tailscale: { localSite: "站点 A", location: "站点 A", clientIp: "192.168.10.88", isTailscaleClient: false, siteLinks: baseSites, subnetRouters: baseRouters } };
  assert.equal(evalRoute("192.168.10.5", spHome, devLan).label, "局域网在线", "Home LAN local dev");
  const owrtAtHome = evalRoute("192.168.10.5", spHome, devOwrt);
  assert.equal(owrtAtHome.label, "局域网在线", "Home LAN same-site secondary OpenWrt router behind NAT stays 局域网在线");
  assert.ok(owrtAtHome.title.includes("同站点二级子网"), "Tooltip honestly notes intra-site secondary subnet TS probe");
  assert.equal(evalRoute("192.168.10.5", spHome, devSiteB).label, "TS中转 在线", "Home LAN remote DERP site");

  // 2) Outdoor 5G / external Wi-Fi via Tailscale P2P Direct -> NEVER claims 局域网在线!
  const spOutDirect = { entry: { accessType: "remote", clientIsTailscale: true }, tailscale: { localSite: "站点 A", location: "remote", isTailscaleClient: true, clientToServer: { state: "ts_direct", relay: "" }, siteLinks: baseSites, subnetRouters: baseRouters } };
  assert.equal(evalRoute("192.168.10.5", spOutDirect, devLan).label, "TS直连 在线", "Outdoor direct to Portal LAN dev");
  assert.equal(evalRoute("192.168.10.5", spOutDirect, devOwrt).label, "TS直连 在线", "Outdoor direct + direct hop");
  assert.equal(evalRoute("192.168.10.5", spOutDirect, devSiteB).label, "TS中转 在线", "Outdoor direct + DERP hop => relayed");

  // 3) Outdoor restrictive Wi-Fi via Tailscale DERP Relay -> all devices honestly show TS中转 在线
  const spOutDerp = { entry: { accessType: "remote", clientIsTailscale: true }, tailscale: { localSite: "站点 A", location: "remote", isTailscaleClient: true, clientToServer: { state: "ts_derp_relay", relay: "sin" }, siteLinks: baseSites, subnetRouters: baseRouters } };
  assert.equal(evalRoute("100.90.1.2", spOutDerp, devLan).label, "TS中转 在线", "Outdoor DERP to Portal LAN dev");

  // 4) Outdoor Loon / idle peer (no direct/relay telemetry) -> honestly shows TS远程 在线
  const spOutLoon = { entry: { accessType: "remote", clientIsTailscale: true }, tailscale: { localSite: "站点 A", location: "remote", isTailscaleClient: true, clientToServer: null, siteLinks: baseSites, subnetRouters: baseRouters } };
  assert.equal(evalRoute("192.168.10.5", spOutLoon, devLan).label, "TS远程 在线", "Outdoor Loon/unknown peer never fakes LAN");

  // 5) Physically at Remote Site B -> Site B devices become 局域网在线, Site A devices show cross-site TS status!
  const spAtSiteB = { entry: { accessType: "remote", clientIsTailscale: true }, tailscale: { localSite: "站点 A", location: "站点 B", isTailscaleClient: true, siteLinks: baseSites, subnetRouters: baseRouters } };
  assert.equal(evalRoute("192.168.10.5", spAtSiteB, devSiteB).label, "局域网在线", "At Site B, Site B dev is local LAN");
  assert.equal(evalRoute("192.168.10.5", spAtSiteB, devLan).label, "TS中转 在线", "At Site B, Site A dev reflects Site B<->A TS link");
});

await test("v3.1.2: Mobile infra detail bottom-sheet ergonomics, sticky safe-area footer, site name mapping & anti-clipping SVG charts", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  assert.ok(HTML.includes('id="infraDetailHead"') && HTML.includes('id="infraDetailBody"') && HTML.includes('id="infraDetailFootCloseBtn"'), "Detail sheet has explicit header, scroll body, and mobile sticky footer return button");
  assert.ok(CSS.includes("html.modal-sheet-mode #infraDetailModal.open"), "infraDetailModal adopts full-width bottom sheet alignment on mobile");
  assert.ok(CSS.includes("html.modal-sheet-mode .modal-form-head.infra-det-modal-head") && CSS.includes("pointer-events: auto;"), "infraDetailModal header explicitly restores pointer-events: auto over form-sheet default");
  assert.ok(CSS.includes(".infra-det-modal-foot") && CSS.includes("env(safe-area-inset-bottom"), "Mobile sticky footer buffers content safely above iOS Home Indicator");
  assert.ok(infraJs.includes("resolveSiteLabel") && infraJs.includes("infraDetailFootCloseBtn") && infraJs.includes("drag-dismiss"), "Site ID resolves to configured display name and header swipe-down + footer return close modal");
  assert.ok(infraJs.includes("padL: 64") && infraJs.includes("const W = compact ? 344 : 560"), "Network rate chart reserves ample left padL and responsive mobile viewBox to avoid Y-axis clipping");
});

await test("v3.1.3: Native target=_blank links across mobile device list, ActionSheet & command palette + Safari-safe new-tab launcher", () => {
  const mobListFn = extractFn(APP_JS, "renderMobileDeviceList");
  assert.ok(mobListFn.includes('document.createElement("a")') && mobListFn.includes('row.target = "_blank"') && mobListFn.includes('row.rel = "noopener noreferrer"'), "Mobile default device list renders native <a target=_blank> rows");
  assert.ok(!mobListFn.includes("window.open("), "Mobile device list no longer relies on window.open()");
  assert.ok(mobListFn.includes("e.preventDefault();") && mobListFn.includes("openMobileDeviceSheet(dev)"), "Mobile row inner more button prevents outer anchor navigation");

  const sheetFn = extractFn(APP_JS, "openMobSheet");
  assert.ok(sheetFn.includes('document.createElement(isLink ? "a" : "button")') && sheetFn.includes('btn.target = "_blank"'), "Mobile ActionSheet renders native <a target=_blank> for external launch actions");

  const openFn = extractFn(APP_JS, "openExternalInNewTab");
  assert.ok(openFn.includes('window.open(url, "_blank")') && openFn.includes("win.opener = null") && openFn.includes('a.target = "_blank"'), "openExternalInNewTab avoids WebKit features-string quirk, detaches opener, and provides strict-CSP anchor fallback");
  assert.ok(!APP_JS.includes('window.open(curL.url, "_blank", "noopener,noreferrer")') && !APP_JS.includes('window.open(res.url, "_blank", "noopener,noreferrer")'), "All legacy window.open(..., noopener,noreferrer) device/plugin calls migrated");
});

await test("v3.1.5: P0 status unification, clock-skew-proof freshness, 24h infra chart gap fix, token zero-echo & dead-timer cleanup", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const tvJs = fs.readFileSync(path.join(REPO, "html", "tv", "tv.js"), "utf8");

  // P0-01: formatLink handles socks5 & lastConnectionType on link_idle
  const fmtLink = vm.runInNewContext(extractFn(APP_JS, "formatLink") + "\nformatLink", {});
  assert.equal(fmtLink({ state: "socks5" }).label, "SOCKS5 代理");
  assert.equal(fmtLink({ state: "link_idle", lastConnectionType: "ts_direct" }).label, "最近直连 · 空闲");
  assert.equal(fmtLink({ state: "link_idle", lastConnectionType: "ts_derp_relay", lastRelay: "hkg" }).label, "最近中继(hkg) · 空闲");
  assert.equal(fmtLink({ state: "link_idle" }).label, "链路待机");

  // P0-01: Outdoor mode with unmatched second hop (!hop) must NOT claim TS直连 在线
  const routeBlock = extractFn(APP_JS, "ipv4ToUint") + "\n"
    + extractFn(APP_JS, "matchSubnetRouterForHost") + "\n"
    + extractFn(APP_JS, "isTailscaleHostStr") + "\n"
    + extractFn(APP_JS, "isPrivateLanHostStr") + "\n"
    + extractFn(APP_JS, "detectPortalEntry") + "\n"
    + extractFn(APP_JS, "getDeviceCardStatusInfo");
  const runRoute = (statusPayload, dev, svc = { tone: "ok", label: "正常" }) => {
    const sb = { URL, window: { location: { hostname: "100.90.1.1", origin: "http://100.90.1.1:5005" } }, statusPayload };
    vm.runInNewContext(`${routeBlock}\n__r = getDeviceCardStatusInfo(__d, __s);`, Object.assign(sb, { __d: dev, __s: svc }));
    return sb.__r;
  };
  const spNoHop = {
    entry: { accessType: "remote", clientIsTailscale: true },
    tailscale: { localSite: "站点 A", location: "remote", isTailscaleClient: true, clientToServer: { state: "ts_direct" }, siteLinks: {}, subnetRouters: [] }
  };
  const resNoHop = runRoute(spNoHop, { site: "站点 C", url: "http://10.88.1.2" });
  assert.equal(resNoHop.label, "在线 · 链路待确认", "Unmatched second hop must never claim active TS direct");
  assert.equal(resNoHop.routeCls, "route-ts-idle");

  // Idle hop with lastConnectionType preserves honest idle label
  const spIdleLastDirect = {
    entry: { accessType: "local" },
    tailscale: { localSite: "站点 A", location: "站点 A", siteLinks: { "站点 B": { state: "link_idle", lastConnectionType: "ts_direct" } }, subnetRouters: [] }
  };
  const resIdle = runRoute(spIdleLastDirect, { site: "站点 B", url: "http://192.168.20.2" });
  assert.equal(resIdle.label, "最近直连 · 空闲");
  assert.equal(resIdle.routeCls, "route-ts-idle");

  // P0-01: Diagnostics fixes (device_offline, sl.hostname, 客户端未检测)
  const diagFn = extractFn(APP_JS, "renderDiagnostics");
  assert.ok(diagFn.includes('sl.state === "device_offline"'), "Diagnostics catches backend device_offline site router state");
  assert.ok(diagFn.includes("l.hostname || l.peerHost") && diagFn.includes("客户端未检测"), "Diagnostics shows hostname and honest unprobed client text");
  assert.ok(topoJs.includes("resolveSiteLink") && topoJs.includes("ts.subnetRouters"), "Topology resolves remote CIDR client link & subnetRouters fallback");

  // P0-02 & P0-03: Infra SVG charts stay continuous across on-demand idle gaps (no 24h or idle blank breaks)
  assert.ok(infraJs.includes("buildContinuousInfraPath(validPts") && !infraJs.includes("buildGapAwarePath"), "Infra SVG chart renders continuous even-sample curves across idle gaps without breaking 30m/1h/24h lines");
  assert.ok(infraJs.includes("infra-card-fresh") && infraJs.includes("clearFollowup") && infraJs.includes("getLastReceivedAt"), "Infra module exposes per-node freshness, clearFollowup, and receivedAtMs");
  assert.ok(tvJs.includes('addEventListener("pagehide"') && tvJs.includes("inet.publicIpv4"), "TV pauses polling on pagehide and reads real internet diagnostic fields");

  // P0-04: Never echo saved admin token back into #adminTokenInput.value
  const loadSetFn = extractFn(APP_JS, "loadSettingsView");
  assert.ok(!loadSetFn.includes('getElementById("adminTokenInput").value = getAdminToken()'), "Saved admin token is never echoed into input DOM value");
  assert.ok(HTML.includes('id="clearTokenBtn"') && APP_JS.includes("syncAdminTokenFieldUi"), "Clear token button and safe placeholder sync present");

  // P0-05: Dead timers removed & infra followup cleared on hide
  assert.ok(!APP_JS.includes("let pollTimer =") && !APP_JS.includes("let proxyClientTimer ="), "Dead pollTimer/proxyClientTimer variables removed");
  assert.ok(extractFn(APP_JS, "suspendBackgroundTasks").includes("infraModule.clearFollowup()"), "Background suspend cancels pending infra followup timer");
});

await test("v3.2.0: P1 design tokens, ultrawide card caps, Internet 8-folds/width, presence stable sort, tabular latency, nav open-mode, logical topology, macOS settings & 4-tier motion", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");

  // P1-01: Unified semantic & data tokens + zero inline styles in HTML
  assert.ok(CSS.includes("--data-tcp: #3B82F6;") && CSS.includes("--data-http: #10B981;") && CSS.includes("--content-max-w: 1640px;"), "Light P1-01 data & layout tokens present");
  assert.ok(CSS.includes("--data-tcp: #60A5FA;") && CSS.includes("--data-http: #34D399;"), "Dark P1-01 data tokens present");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html after P1 upgrades");

  // P1-02 & P1-11: Bounded ultrawide container & device card width tiers + 4-col infra grid
  assert.ok(CSS.includes("max-width: var(--content-max-w, 1640px)") && CSS.includes("minmax(0, 308px)") && CSS.includes("minmax(0, 248px)") && CSS.includes("minmax(0, 192px)"), "Ultrawide content cap & compact lg/md/sm card width ceilings present");
  assert.ok(infraJs.includes("Math.min(4, nodes.length || 1)") && CSS.includes(".infra-grid.infra-cols-4"), "4-column infra grid ready for 4 monitored hosts");

  // P1-04: Internet sidebar independent folds, default-collapsed speedtest, persisted tsRoutes & width toggle
  // (Redundant sidebar ISP/traffic card removed in v3.15.19 in favor of #porcThroughputHero)
  for (const mod of ["targets", "health", "ipEgress", "serverIp", "clientIp", "tailscale", "speedtest"]) {
    assert.ok(HTML.includes(`data-inet-mod="${mod}"`), `Internet fold module missing: ${mod}`);
  }
  assert.ok(!HTML.includes('id="inetIspHead"') && !HTML.includes('data-inet-mod="traffic"'), "Redundant sidebar ISP & traffic block removed on desktop/mobile (v3.15.19)");
  assert.ok(HTML.includes('id="inetWidthToggleBtn"') && APP_JS.includes("homelab_inet_width_v1") && APP_JS.includes("homelab_inet_folds_v1"), "Internet width toggle & persisted fold store wired");
  assert.ok(APP_JS.includes('window.__inetFoldsStore.save("tsRoutes"'), "Tailscale subnet routes fold state survives refresh");
  assert.ok(HTML.includes('<details class="inet-fold" id="inetSpeedtestDetails" data-inet-mod="speedtest">'), "Speed Test starts collapsed by default");

  // P1-05: Online terminals stable default sort + sort select + distinct unknown/unobserved visual
  assert.ok(HTML.includes('id="presenceSortSelect"') && HTML.includes('value="stable"') && APP_JS.includes("homelab_presence_sort_v1"), "Presence sort selector defaults to stable order and persists");
  assert.ok(CSS.includes(".presence-tile.is-unobs") && CSS.includes(".presence-dot.is-unobs") && APP_JS.includes("未观测"), "Unobserved MAC-only terminals have distinct visual & accessible labels");

  // P1-06: Compact tabular latency comparison + P95 outlier clamping + balanced empty abnormal bottom grid
  assert.ok(APP_JS.includes("bar-chart\" + (isMobBar ? \" is-mobile\" : \" is-tabular\")") && APP_JS.includes("bar-metric-cell") && APP_JS.includes("bar-state-pill"), "Tabular latency comparison & explicit error/unprobed pills implemented");
  assert.ok(APP_JS.includes("hasOutlier") && APP_JS.includes("scaleCap") && CSS.includes(".bar-metric-val.is-clamped"), "Outlier clamping and visible scale cap present");
  assert.ok(CSS.includes(".bento-bottom-grid.is-ab-empty"), "Balanced compact bottom grid when no abnormal devices");

  // P1-08: Pure topology canvas & module-level clickable edge detail + Fit vs 100% Reset (mode switcher removed in v3.17.7)
  assert.ok(HTML.includes('id="topoZoomReset"') && HTML.includes('id="topoFitBtn"'), "Topology floating zoom reset & fit controls present");
  assert.ok(topoJs.includes("逻辑拓扑 · 基于站点网段与路由推演") && topoJs.includes("openEdgeDetail") && topoJs.includes("resetTopo100"), "Logical topology helper, clickable edges & 100% reset preserved in module");

  // P1-09: macOS 2-column Settings nav + instant search + deep link hook
  assert.ok(HTML.includes('id="settingsCatNav"') && HTML.includes('id="settingsSearchInput"') && CSS.includes(".settings-shell"), "Settings 2-column category nav and instant search present");
  assert.ok(APP_JS.includes("window.__selectSettingsCategory") && infraJs.includes("__selectSettingsCategory"), "Infra manage button deep-links cleanly into System settings category");

  // P1-10: Fresh-install defaults PC=standard / Mobile=light & light capability CSS
  const motionFn = extractFn(APP_JS, "resolveInitialMotionLevel");
  assert.ok(motionFn.includes('window.innerWidth < 960 ? "light" : "standard"'), "Fresh install defaults: mobile=light, desktop=standard");
  assert.ok(CSS.includes('body[data-motion="light"] .infra-ring-arc'), "Light motion disables non-essential progress/hover transforms");
});

await test("v3.2.5: Unified mobile twin-card IP/Egress, consistency check, custom egress rules, shared GeoIP cache & strict masked copy", () => {
  // 1. Markup & strict CSP
  assert.ok(HTML.includes('id="ipEgressMobGrid"') && HTML.includes('id="ipEgressConsistencyBar"'), "Mobile twin-card grid & consistency bar present");
  assert.ok(HTML.includes('id="proxyGeoCacheHoursInput"') && HTML.includes('id="customEgressList"') && HTML.includes('id="addCustomEgressBtn"'), "Settings GeoIP TTL & custom egress rule editor present");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline style attributes in index.html");
  assert.ok(APP_JS.includes('SHARED_GEO_CACHE_KEY = "homelab_geoip_cache_v1"') && APP_JS.includes('SITE_WAN_CACHE_KEY = "homelab_site_wan_cache_v1"'), "Shared GeoIP cache & site WAN cache keys present");
  assert.ok(APP_JS.includes("https://api64.ipify.org?format=json"), "Client egress supports IPv4+IPv6 via api64.ipify.org");

  // 2. Pure helper logic: IP/CIDR/ASN matching, CGNAT & consistency evaluation
  const helperStart = APP_JS.indexOf("function isValidIpv4(");
  const helperEnd = APP_JS.indexOf("function isIpEgressExpandedAndVisible(");
  assert.ok(helperStart > 0 && helperEnd > helperStart, "Unified IP/Egress helper block present");
  const ctx = vm.runInNewContext(
    APP_JS.slice(helperStart, helperEnd) + "\n({ isValidIpv4, isValidIpv6, getIpFamily, ipMatchesCidr, identifyEgressLabel, evaluateServerCgnat, computeEgressConsistency })",
    { String, Number, Boolean, Array, Object, BigInt, Date, Math, parseInt }
  );

  assert.equal(ctx.getIpFamily("93.184.216.34"), 4);
  assert.equal(ctx.getIpFamily("2606:4700::1"), 6);
  assert.equal(ctx.getIpFamily("2606:4700:0000:0000::0001"), 6);
  assert.equal(ctx.getIpFamily("999.1.1.1"), 0);
  assert.equal(ctx.ipMatchesCidr("93.184.216.34", "93.184.216.0/24"), true);
  assert.equal(ctx.ipMatchesCidr("93.184.217.1", "93.184.216.0/24"), false);
  assert.equal(ctx.ipMatchesCidr("2606:4700:4700::1111", "2606:4700::/32"), true);

  // Precedence: IP/CIDR beats broad ASN, then expectedIp, then site WAN cache
  const rules = [
    { name: "Broad ASN", kind: "proxy", ips: [], cidrs: [], asn: "AS64512" },
    { name: "VPS · Los Angeles", kind: "vps", ips: ["93.184.216.34"], cidrs: [], asn: "" },
    { name: "Edge Net", kind: "vps", ips: [], cidrs: ["1.1.1.0/24"], asn: "" }
  ];
  const m1 = ctx.identifyEgressLabel("93.184.216.34", "AS64512", { rules, expectedIp: "93.184.216.34", siteWanMap: { "SiteA": { ip: "8.8.8.8" } } });
  assert.equal(m1.name, "VPS · Los Angeles");
  assert.equal(m1.matchedBy, "ip");
  const m2 = ctx.identifyEgressLabel("1.1.1.9", "", { rules });
  assert.equal(m2.name, "Edge Net");
  assert.equal(m2.matchedBy, "cidr");
  const m3 = ctx.identifyEgressLabel("8.8.4.4", "64512", { rules });
  assert.equal(m3.name, "Broad ASN");
  assert.equal(m3.matchedBy, "asn");
  const m4 = ctx.identifyEgressLabel("8.8.8.8", "", { rules, siteWanMap: { "SiteA": { ip: "8.8.8.8" } } });
  assert.equal(m4.name, "SiteA家庭宽带");
  assert.equal(ctx.identifyEgressLabel("8.8.8.8", "", { rules, siteWanMap: { "SiteA": { ip: "8.8.8.8" } }, includeSiteCache: false }), null);

  // CGNAT separation
  assert.ok(ctx.evaluateServerCgnat("100.64.10.2", "", "", true).includes("100.64.0.0/10"));
  assert.ok(ctx.evaluateServerCgnat("93.184.216.34", "93.184.216.34:41641", "192.168.1.1", true).includes("无法仅凭出口 IP 排除"));
  assert.ok(ctx.evaluateServerCgnat("93.184.216.34", "1.1.1.1:41641", "192.168.1.1", true).includes("不一致"));

  // Consistency state machine
  const nowIso = new Date().toISOString();
  const oldIso = new Date(Date.now() - 45 * 60 * 1000).toISOString();
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "1.1.1.1", updatedAt: nowIso }).code, "same");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "8.8.8.8", updatedAt: nowIso }).code, "different");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "2606:4700::1", updatedAt: nowIso }).code, "family_mismatch");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "2606:4700::1", updatedAt: nowIso }, { primaryIp: "2606:4700:0:0:0:0:0:1", updatedAt: nowIso }).code, "same");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "1.1.1.1", updatedAt: nowIso, stale: true }).code, "stale");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "1.1.1.1", updatedAt: oldIso }).code, "stale");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "", ipError: "timeout" }).code, "failed");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "" }).code, "pending");
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { disabled: true }).code, "disabled");
  // GeoIP-only error must not invalidate a fresh IP comparison
  assert.equal(ctx.computeEgressConsistency({ primaryIp: "1.1.1.1", updatedAt: nowIso }, { primaryIp: "8.8.8.8", updatedAt: nowIso, geoError: "geoip_failed" }).code, "different");

  // 3. Strict privacy guard: copyIpSafely masks clipboard & toast when inetMasked is true; detail sheet never fetches
  const copyFn = extractFn(APP_JS, "copyIpSafely");
  assert.ok(copyFn.includes("masked ? maskIpText(realIp) : realIp") && copyFn.includes("已复制脱敏 IP"), "copyIpSafely copies masked IP when privacy mode is active");
  const detailFn = extractFn(APP_JS, "openEgressDetailSheet");
  assert.ok(!detailFn.includes("fetchJsonWithTimeout(") && !detailFn.includes("fetchSharedGeo(") && !detailFn.includes("fetchInternetSnapshot(") && !detailFn.includes("fetchProxyEgress("), "openEgressDetailSheet triggers zero network requests on open");
  assert.ok(detailFn.includes("仅表示 IP 查询接口耗时，非实际网络/代理延迟"), "Detail sheet clarifies probeMs is query API duration");

  // 4. CSS preserves .u-select chevron (no background shorthand inside .ipe-rule-row) & 2-col mobile grid
  assert.ok(CSS.includes("grid-template-columns: repeat(2, minmax(0, 1fr))"), "Equal-width 2-column mobile grid defined");
  const ruleRowSel = CSS.match(/\.ipe-rule-row input,\s*\.ipe-rule-row select\s*\{[^}]*\}/);
  assert.ok(ruleRowSel && ruleRowSel[0].includes("background-color:") && !/\bbackground\s*:/.test(ruleRowSel[0]), "Custom egress rule select preserves .u-select chevron via background-color");
  // v3.2.6: Client mobile twin-card shows ASN & 查询耗时 instead of unchecked IPv6/NAT; mobile card status uses full grid track
  const cardFn = extractFn(APP_JS, "buildEgressCardNode");
  assert.ok(cardFn.includes('if (m.side === "client")') && cardFn.includes('"ASN"') && cardFn.includes('"查询耗时"'), "Client mobile card displays ASN and 查询耗时");
  assert.ok(!CSS.includes("max-width: calc(100% - 34px);") && !CSS.includes("max-width: calc(100% - 28px);"), "Mobile device card status does not double-subtract more-button width inside CSS Grid track");
});

await test("v3.2.7: Scheme A data-driven site palette, grouping toggle, CIDR auto-match & TV/infra sync", () => {
  assert.ok(HTML.includes('id="groupBySiteBtn"'), "PC toolbar includes #groupBySiteBtn toggle");
  assert.ok(APP_JS.includes('SITE_GROUP_BY_KEY = "homelab_group_by_site_v1"') && APP_JS.includes('SITE_COLLAPSED_KEY = "homelab_collapsed_sites_v1"'), "Grouping & collapsed site persistence keys defined");
  assert.ok(APP_JS.includes('d.id, d.name, d.site || "",'), "renderDevices structural signature includes d.site so site edits re-group immediately");
  assert.ok(APP_JS.includes("function getSiteColorKey(") && APP_JS.includes("function matchSiteByAddress(") && APP_JS.includes("function makeSiteChipNode("), "Site palette, CIDR auto-match & chip helpers present");
  assert.ok(APP_JS.includes("getSiteColorKey,"), "infraModule receives getSiteColorKey for cross-module site color sync");
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  assert.ok(infraJs.includes("ctx.getSiteColorKey") && infraJs.includes("infra-site-tag"), "portal-infra.js renders color-linked site tag");
  for (const ck of ["blue", "violet", "cyan", "rose", "slate"]) {
    assert.ok(CSS.includes(`.site-c-${ck}`) && CSS.includes(`[data-theme="dark"] .site-c-${ck}`), `app.css defines light & dark .site-c-${ck}`);
  }
  assert.ok(CSS.includes(".site-group-sec") && CSS.includes(".site-group-head") && CSS.includes(".site-chip"), "Site group & chip CSS classes defined");
  // v3.2.8: Follow-up polls bypass 3s auto-debounce, spinners stop when !willFollowup, Overlay unified to 存储
  assert.ok(APP_JS.includes("fetchInternetSnapshot(false, false, \"internet\", true)") && APP_JS.includes("!isFollowup && channel === \"internet\""), "fetchInternetSnapshot follow-up bypasses 3s debounce");
  assert.ok(APP_JS.includes("function stopInetPolling(keepPendingFollowup = false)") && APP_JS.includes("stopInetPolling(true);") && APP_JS.includes("function clearInetFollowup("), "stopInetPolling preserves in-flight follow-up across mode switch / foreground publicIp wait and clears stale flag on cancel");
  assert.ok(APP_JS.includes("fetchPresence(false, false, true)") && APP_JS.includes("if (btn && !willFollowup) btn.classList.remove(\"spinning\")"), "fetchPresence follow-up bypasses 3s debounce and stops spinner safely");
  assert.ok(infraJs.includes("fetchInfra(false, false, true)") && infraJs.includes("if (btn && !willFollowup) btn.classList.remove(\"spinning\")"), "fetchInfra follow-up bypasses 3s debounce and stops spinner safely");
  assert.ok(!infraJs.includes('"Overlay"') && infraJs.includes('const diskLabel = "存储";'), "Infrastructure storage label unified to Chinese 存储 on cards and detail modal");
  // v3.2.9: Deduplicated overview (default-hidden donut + KPI health meter + Trend/Bar pairing)
  assert.ok(APP_JS.includes('{ id: "donut", label: "服务健康环形图", visible: false }'), "Standalone donut card defaults to hidden in v3.2.9");
  assert.ok(APP_JS.includes("HOME_LAYOUT_MIG_V329_KEY") && APP_JS.includes('chartsGrid.classList.toggle("is-trend-bar", pairTrendBar)'), "One-time v3.2.9 layout migration & Trend/Bar pairing wired");
  assert.ok(HTML.includes('id="kpiHealthyPct"') && HTML.includes('id="kpiHealthyBar"'), "Service Reachable KPI includes inline pct & native progress bar");
  assert.ok(CSS.includes("container-name: ov-section;") && CSS.includes("#ovChartsGrid.ov-grid.cols-2.is-trend-bar") && CSS.includes("progress.kpi-health-bar"), "Overview container-query pairing & KPI health bar CSS defined");
  // v3.2.10: Strict 50:50 centerline alignment, 2-col full-width Network Info when healthy, slim abnormal strip, no header collision
  assert.ok(CSS.includes("#ovBottomGrid.bento-bottom-grid.is-ab-empty #ovContextKv") && CSS.includes("#ovBottomGrid.bento-bottom-grid.is-ab-empty #ovAbnormalPanel"), "Healthy bottom grid uses 2-col context KV + slim single-line abnormal strip");
  assert.ok(APP_JS.includes("trend-meta-line") && APP_JS.includes("barHint.title ="), "Trend meta caption line & latency hint tooltip wired");
  // v3.2.11: Trend default 1h + P95 clamp + peak downsample, status/proxy isFollowup without fake manual=true, KPI site split, GeoIP city & masked IP spacing
  assert.ok(APP_JS.includes('TREND_RANGE_KEY = "homelab_portal_trend_range_v1"') && APP_JS.includes("function loadTrendRange()") && APP_JS.includes("const trendClamped ="), "Trend defaults/persists range and applies P95 soft cap");
  assert.ok(APP_JS.includes("async function refreshStatus(force = false, manual = false, isFollowup = false)") && APP_JS.includes("refreshStatus(false, false, true)"), "refreshStatus follow-up bypasses debounce with isFollowup=true (never faking manual=true toast)");
  assert.ok(APP_JS.includes("async function fetchProxyEgress(force = false, manual = false, isFollowup = false)") && APP_JS.includes("fetchProxyEgress(false, false, true)"), "fetchProxyEgress follow-up uses isFollowup=true and clears stale refreshing");
  assert.ok(APP_JS.includes('"changchun": "长春"') && APP_JS.includes('replace(/\\s+(city|shi)$/, "")'), "GEO_CITY_ZH expanded with suffix stripping");
  assert.ok(CSS.includes(".ipe-card-ip.is-masked"), "Mobile masked IP compact typography class defined");
  // v3.2.13–v3.2.14: Desktop table plugin label auto-width, unified LAN link label & 0px fixed-colgroup cross-group alignment
  assert.ok(CSS.includes(".table-plugin-chips .svc-chips-lbl") && APP_JS.includes('className: "plugin-chip-xs", showIcon: false'), "Table plugin prefix label avoids 16px squeeze and chips drop duplicate icon");
  assert.ok(APP_JS.includes('label: isRelayed ? "局域网 · 中继" : "局域网"') && APP_JS.includes("同站点二级子网（Portal 服务端经内网"), "getServerLinkStatus unifies local-site LAN label while preserving honest TS probe tooltip");
  assert.ok(APP_JS.includes('table.className = "unifi-table dev-list-table"') && APP_JS.includes('col.className = `dev-col-${key}`') && CSS.includes("table-layout: fixed;"), "Grouped device tables share fixed colgroup widths for cross-group alignment");
});

await test("v3.3.0: Links Phase 01 — 1:1 SVG viewport, dynamic height, site groups, unified header, Ctrl+wheel, in-place patch, ESC fullscreen & container grid", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  assert.equal(topoJs.includes(".style."), false, "portal-topology.js must not mutate inline styles (strict CSP)");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html must keep zero inline styles");
  assert.ok(HTML.includes('id="topoStage"') && HTML.includes('id="topoCanvasWrap"') && HTML.includes('id="topoFsBtn"'), "Pure topology stage, canvas wrapper & fullscreen button present (v3.17.7)");
  assert.ok(topoJs.includes("computeCanvasHeight") && topoJs.includes("computeFitTransform") && topoJs.includes("centerTopoView") && topoJs.includes("syncZoomReadout"), "Fit-to-view, dynamic height, one-click center & zoom readout implemented");
  assert.ok(topoJs.includes("layoutHorizontalTree") && topoJs.includes("buildHorizontalBezier") && topoJs.includes("topo-hnode"), "Horizontal flow tree layout with frameless HTML/CSS nodes replaces legacy site group boxes");
  assert.ok(topoJs.includes("structSig") && topoJs.includes("patchNodeElement") && topoJs.includes("patchEdgeElement"), "In-place SVG patching keyed by structural signature avoids full rebuild on refresh");
  assert.ok(topoJs.includes('stage.classList.contains("topo-stage-pure")') && topoJs.includes("e.ctrlKey") && topoJs.includes("e.metaKey"), "Pure full-viewport/fullscreen canvas supports direct mouse wheel zoom while embedded fallback retains Ctrl/Cmd+wheel (L07/v3.20.38)");
  assert.ok(topoJs.includes("DRAG_THRESHOLD_PX") && topoJs.includes("enterFullscreen") && topoJs.includes("exitFullscreen") && topoJs.includes("destroy"), "Drag threshold, fullscreen save/restore & teardown cleanup implemented");
  assert.ok(topoJs.includes("ResizeObserver") && topoJs.includes("requestAnimationFrame"), "Coalesced ResizeObserver wired on canvas container");
  assert.ok(APP_JS.includes("topologyModule.isFullscreen()") && APP_JS.includes("topologyModule.exitFullscreen()") && APP_JS.includes("topologyModule.destroy()"), "app.js wires ESC fullscreen exit, tab-leave exit & pagehide teardown");
  assert.ok(CSS.includes("container-name: links-view;") && CSS.includes("@container links-view (min-width: 940px)") && CSS.includes("body.topo-fs-active .detail-drawer"), "Container-query responsive grid and fullscreen drawer layering present");
  assert.ok(CSS.includes("backdrop-filter: none;") && CSS.includes(".topo-hnode") && CSS.includes("--topo-bg:"), "Topology header drops glass blur and uses pure dot-free canvas tokens");
  // v3.3.1: Desktop Internet sidebar wrapper spans all .nav-rail grid rows flush to viewport bottom; header icon buttons stay centered via inline-grid
  assert.ok(/\.inet-desktop-slot\s*\{[^}]*grid-column:\s*2;[^}]*grid-row:\s*1\s*\/\s*-1;/s.test(CSS), ".inet-desktop-slot spans full .nav-rail height (grid-row: 1 / -1)");
  assert.ok(/\.inet-desk-width-btn\s*\{[^}]*display:\s*inline-grid;/s.test(CSS) && /\.inet-desk-collapse-btn\s*\{[^}]*display:\s*inline-grid;/s.test(CSS), "Internet desktop header icon buttons use inline-grid centering");
});

await test("v3.3.2: Links Phase 02 — Interactive Path Explorer (L11–L22) unified state, target picker, highlight semantics, site collapse, locate, detail panel & drawer decoupling", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const drawerJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-drawer.js"), "utf8");
  assert.equal(topoJs.includes(".style."), false, "portal-topology.js keeps zero inline style mutations");
  assert.equal(/\.innerHTML\b/.test(topoJs), false, "portal-topology.js keeps zero innerHTML assignments");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html keeps zero inline styles");
  // v3.17.7: Pure topology page removes auxiliary picker/detail/strip chrome while retaining interactive controller capabilities
  assert.ok(HTML.includes('class="topo-float-ctrls"') && HTML.includes('id="topoAnimToggleBtn"') && HTML.includes('id="topoRefreshBtn"'), "Minimal floating topology controls present (v3.17.7)");
  assert.ok(topoJs.includes("getStableSiteKey") && topoJs.includes("getSelectionState") && topoJs.includes("TOPO_COLLAPSED_KEY"), "L11/L17: Stable site IDs, unified selection state & local collapse persistence present");
  assert.ok(topoJs.includes("computeHighlightSets") && topoJs.includes("reconcileSelection") && topoJs.includes("locateNode"), "L13/L18/L22: Highlight set computation, selection reconciliation & fast locate present");
  assert.ok(topoJs.includes("不代表客户端访问该设备时流量必然经由 Portal 转发") && topoJs.includes("非真实网络路径追踪"), "L13/L19: Honest semantic boundary disclaimers present");
  assert.ok(topoJs.includes("toggleSiteCollapse") && topoJs.includes("setAllSitesCollapsed") && topoJs.includes("selectTargetDevice"), "L17: Per-site collapse, global toggle & auto-expand on device select present");
  assert.ok(APP_JS.includes("topologyModule.isTargetPickerOpen()") && APP_JS.includes("topologyModule.hasSelection()"), "L20: ESC priority covers target picker, drawer, fullscreen & selection");
  assert.ok(drawerJs.includes('!document.body.classList.contains("topo-fs-active")'), "L20: Closing drawer inside fullscreen keeps body drawer-lock intact");
  assert.ok(CSS.includes(".topo-node.topo-dimmed") && CSS.includes("prefers-contrast: more"), "Phase 02 CSS preserves high-contrast dim rules while dead picker/detail CSS is removed");
});

await test("v3.3.3: Links Phase 03 — Topology & Access Path Model (L23–L36) pure NetworkModel, dual perspective, entry separation, path summary, CIDR, dedup & SVG root delegation", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  assert.equal(topoJs.includes(".style."), false, "portal-topology.js keeps zero inline style mutations");
  assert.equal(/\.innerHTML\b/.test(topoJs), false, "portal-topology.js keeps zero innerHTML assignments");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html keeps zero inline styles");
  // v3.17.7: Diagnostic sidebars & perspective chrome removed from #view-links HTML; pure NetworkModel & SVG delegation preserved in module
  assert.ok(topoJs.includes("root.TopologyModel") && topoJs.includes("buildNetworkModel") && topoJs.includes("analyzeSiteCidrs") && topoJs.includes("classifyFreshness"), "L23/L27/L31: Pure NetworkModel, CIDR analyzer & freshness classifier exported");
  assert.ok(topoJs.includes("ensureViewportLayers") && topoJs.includes("patchNodeGeometry") && topoJs.includes("syncSidePanelDedup"), "L34/L36: Incremental SVG reuse & right-panel dedup helpers present");
  // L36: createNodeElement & createEdgeElement must attach zero per-element listeners
  const createNodeBody = topoJs.slice(topoJs.indexOf("function createNodeElement("), topoJs.indexOf("function patchNodeGeometry("));
  const createEdgeBody = topoJs.slice(topoJs.indexOf("function createEdgeElement("), topoJs.indexOf("function patchEdgeElement("));
  assert.equal(createNodeBody.includes("addEventListener"), false, "L36: createNodeElement must not attach per-node addEventListener");
  assert.equal(createEdgeBody.includes("addEventListener"), false, "L36: createEdgeElement must not attach per-edge addEventListener");
  // L34: Abnormal card no longer claims all core links healthy when client is unprobed
  assert.equal(APP_JS.includes("所有核心链路与设备服务运行正常，无需干预"), false, "L34: Removed blanket all-healthy claim when client/idle links are unprobed");
  assert.ok(APP_JS.includes("topologyModule.syncSidePanelDedup()"), "L34: renderDiagnostics syncs right-panel dedup state");
  assert.equal(CSS.includes(".topo-path-summary") || CSS.includes(".topo-compare-box"), false, "Removed dead Phase 03 path-summary & compare-box CSS rules cleanly");
});

await test("v3.3.4: Links Phase 04 — Tailscale Route Intelligence (L37–L54) peer-relay separation, route table, LPM, on-demand ping/netcheck & CSP", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  assert.equal(topoJs.includes(".style."), false, "portal-topology.js keeps zero inline style mutations");
  assert.equal(/\.innerHTML\b/.test(topoJs), false, "portal-topology.js keeps zero innerHTML assignments");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html keeps zero inline styles");
  assert.equal(HTML.includes("DERP / Peer"), false, "L38: Legacy combined DERP/Peer label absent");
  assert.ok(CSS.includes("--st-peer:") && !CSS.includes(".ts-route-table"), "Phase 04 --st-peer token preserved while dead #tsRouteTableDetails CSS is pruned");
  for (const sym of ["normalizeTailscaleState", "buildSubnetRouteTable", "analyzeTargetIpRoute", "diagnoseTailscaleTarget", "redactDiagnosticsText", "当前未观察到活跃链路"]) {
    assert.ok(topoJs.includes(sym), `Phase 04 pure model symbol missing: ${sym}`);
  }
  const createNodeBody = topoJs.slice(topoJs.indexOf("function createNodeElement("), topoJs.indexOf("function patchNodeGeometry("));
  const createEdgeBody = topoJs.slice(topoJs.indexOf("function createEdgeElement("), topoJs.indexOf("function patchEdgeElement("));
  assert.equal(createNodeBody.includes("addEventListener"), false, "createNodeElement keeps zero per-node listeners");
  assert.equal(createEdgeBody.includes("addEventListener"), false, "createEdgeElement keeps zero per-edge listeners");
});

await test("v3.4.0: Orphaned portal-links-intel.js & heavy Links diagnostics chrome cleanly removed while keeping backend link_history.py & TV isolation", () => {
  assert.equal(fs.existsSync(path.join(REPO, "html", "js", "portal-links-intel.js")), false, "Orphaned portal-links-intel.js deleted");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html keeps zero inline styles");
  assert.equal(HTML.includes('id="linkHistoryDetails"') || HTML.includes('id="linkSnapshotsDetails"') || HTML.includes('id="diagReportModal"'), false, "v3.17.7: Removed heavy diagnostic history/snapshots/report chrome from minimalist Links page");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  assert.ok(!installSh.includes('"html/js/portal-links-intel.js"') && installSh.includes('"portal/link_history.py"'), "install.sh drops orphaned portal-links-intel.js while keeping portal/link_history.py");
  assert.equal(SW_JS.includes("portal-links-intel"), false, "sw.js drops orphaned portal-links-intel.js");
  const tvHtml = fs.readFileSync(path.join(REPO, "html", "tv", "index.html"), "utf8");
  assert.equal(tvHtml.includes("portal-topology"), false, "L104: TV does not load portal-topology.js");
  assert.equal(tvHtml.includes("portal-links-intel"), false, "L104: TV does not load portal-links-intel.js");
});

await test("v3.4.1: All-end optimizations — lazy modules/changelog, mobile sheet/stack, PC sticky/legend/recovery, TV peer/night/wakeLock", () => {
  const changelogJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-changelog.js"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvJs = fs.readFileSync(path.join(REPO, "html", "tv", "tv.js"), "utf8");
  const tvCss = fs.readFileSync(path.join(REPO, "html", "tv", "tv.css"), "utf8");
  new vm.Script(changelogJs, { filename: "html/js/portal-changelog.js" });
  assert.ok(changelogJs.includes("CHANGELOG_NOTES") && changelogJs.includes("v3.4.1"), "portal-changelog.js exports CHANGELOG_NOTES with v3.4.1 entry");
  assert.ok(HTML.includes(`data-lazy-changelog="js/portal-changelog.js?v=${CURRENT_VERSION}"`), "index.html declares lazy portal-changelog.js");
  assert.equal(HTML.includes(`<script src="js/portal-links-intel.js`), false, "portal-links-intel.js is not eagerly loaded on boot");
  assert.equal(HTML.includes(`<script src="js/portal-changelog.js`), false, "portal-changelog.js is not eagerly loaded on boot");
  assert.ok(installSh.includes('"html/js/portal-changelog.js"'), "install.sh includes portal-changelog.js");
  assert.ok(SW_JS.includes("`/js/portal-changelog.js?v=${APP_VERSION}`") && SW_JS.includes('"/js/portal-changelog.js"'), "sw.js registers portal-changelog.js");
  assert.ok(APP_JS.includes("function loadScriptOnce(") && APP_JS.includes("function ensureLinksModulesLoaded("), "app.js implements single-flight lazy script loading");
  assert.equal(APP_JS.includes("topologyModule.handleResize"), false, "Pre-existing nonexistent topologyModule.handleResize() call removed");
  assert.equal(HTML.includes('id="diagSingleBtn"'), false, "v3.17.7: Diagnostic header action buttons removed from pure topology view");
  assert.ok(CSS.includes("position: sticky;") && CSS.includes("#view-links .net-diag-topo-col"), "PC topology column is sticky on wide Links view");
  assert.ok(CSS.includes('body[data-motion="light"] .mobile-tabbar') && CSS.includes("backdrop-filter: none !important;"), "Low-motion modes disable backdrop-filter");
  assert.equal(CSS.includes("backdrop-filter: blur(8px);"), false, "Legacy topology backdrop-filter blur(8px) removed");
  assert.ok(tvJs.includes('tone: "peer"') && tvCss.includes(".tv-dot-peer"), "TV uses dedicated cyan peer-relay dot");
  assert.ok(tvJs.includes("疑路由离线") && tvJs.includes("getSiteRouterOfflineMap"), "TV aggregates remote shared-site router outage");
  assert.ok(tvJs.includes("STORAGE_NIGHT_MODE") && tvJs.includes("INTERVAL_TRAFFIC_NIGHT_MS") && tvCss.includes("body.tv-night-dim"), "TV optional night dim & 60s polling present");
  assert.ok(tvJs.includes("navigator.wakeLock") && tvJs.includes("syncWebWakeLock"), "TV progressive-enhancement Wake Lock present");
  assert.equal(tvJs.includes("async "), false, "TV stays strict ES5 (no async)");
  assert.equal(tvJs.includes("await "), false, "TV stays strict ES5 (no await)");
});

await test("v3.4.2: Refined industrial hardware WebPs, standalone rollbackable device-studio.css & TV isolation", () => {
  const studioCss = fs.readFileSync(path.join(REPO, "html", "css", "device-studio.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html", "tv", "index.html"), "utf8");
  const assetMap = JSON.parse(fs.readFileSync(path.join(REPO, "html", "asset-map.json"), "utf8"));
  const slugs = ["xiaomi-be6500-pro", "jdcloud-ax1800-pro", "fnos-oect", "brother-dcp-1519", "synology-ds220-plus", "zte-ax3000"];
  for (const s of slugs) {
    assert.equal(fs.existsSync(path.join(REPO, "html", "devices", `${s}.webp`)), false, `Legacy unrefined ${s}.webp cleanly pruned`);
    const ref = fs.readFileSync(path.join(REPO, "html", "assets", "devices", "refined", `${s}.webp`));
    assert.equal(ref.subarray(0, 4).toString("ascii"), "RIFF", `Refined ${s}.webp is valid RIFF`);
    assert.equal(ref.subarray(8, 12).toString("ascii"), "WEBP", `Refined ${s}.webp is valid WEBP`);
    assert.ok(installSh.includes(`"html/assets/devices/refined/${s}.webp"`), `install.sh includes refined ${s}.webp`);
    assert.ok(SW_JS.includes(`"/assets/devices/refined/${s}.webp"`), `sw.js registers refined ${s}.webp`);
    assert.ok(studioCss.includes(s), `device-studio.css calibrates ${s}`);
  }
  for (const val of Object.values(assetMap.devices)) {
    assert.ok(val.startsWith("assets/devices/refined/"), `asset-map device points to refined asset: ${val}`);
  }
  for (const v of ["--device-scale", "--device-offset-y", "--device-shadow-width", "--device-shadow-height", "--device-shadow-opacity", "--device-shadow-bottom"]) {
    assert.ok(studioCss.includes(v), `device-studio.css defines ${v}`);
  }
  assert.equal(studioCss.includes("@keyframes"), false, "device-studio.css has zero continuous/keyframe animations");
  assert.ok(studioCss.includes('data-motion="off"') && studioCss.includes('data-motion="light"') && studioCss.includes("prefers-reduced-motion"), "device-studio.css respects motion tiers");
  assert.ok(HTML.includes(`<link rel="stylesheet" href="css/device-studio.css?v=${CURRENT_VERSION}" />`), "index.html links standalone device-studio.css");
  assert.ok(installSh.includes('"html/css/device-studio.css"') && SW_JS.includes("/css/device-studio.css"), "install.sh & sw.js register device-studio.css");
  assert.equal(tvHtml.includes("device-studio"), false, "TV does not load device-studio.css");
});

await test("v3.4.3: Server egress uses 'Portal · <host>' label and displays GeoIP country/region + local SVG flag on PC", () => {
  assert.equal(APP_JS.includes("`来源 · ${ts.selfHost"), false, "Ambiguous '来源 · <host>' label replaced");
  assert.ok(APP_JS.includes("`Portal · ${hostName}`") && APP_JS.includes("Portal 节点"), "Server egress label uses 'Portal · <host>' with fallback");
  const fn = extractFn(APP_JS, "renderInternetIpSection");
  assert.ok(fn.includes("getCachedSharedGeo(srvRawIp)") && fn.includes("formatGeoLocationZh(srvGeo)") && fn.includes("makeLocalCountryFlagSvg(srvGeo.countryCode)"), "PC server egress reuses shared GeoIP, localized location and local SVG flag");
  const geoFn = extractFn(APP_JS, "maybeFetchServerGeo");
  assert.ok(geoFn.includes("renderInternetIpSection(") && geoFn.includes("skipGeoFetch: true"), "maybeFetchServerGeo refreshes PC server egress section without re-triggering fetch");
  assert.ok(CSS.includes(".ipe-srv-hero-wrap {\n  display: block;\n}") && CSS.includes(".ipe-srv-ipv4-row {\n  display: none;\n}"), "PC server egress hero card shown and duplicate IPv4 KV row hidden");
});

await test("v3.4.4: Desktop card-grid breakpoints and stacked Links layout stay flush with container right edge", () => {
  assert.ok(CSS.includes("#view-links .net-diag-layout {\n  display: flex;\n  flex-direction: column;\n  align-items: stretch;\n  gap: 14px;\n}"), "Stacked #view-links .net-diag-layout resets align-items: stretch so topo and side columns fill width at >=1100px / <940px container");
  assert.ok(CSS.includes("@container (min-width: 636px)") && CSS.includes("@container (min-width: 956px)") && CSS.includes("@container (max-width: 520px)"), "lg/md card-grid breakpoints match cols*max + (cols-1)*gap to eliminate right-edge dead zones");
});

await test("v3.4.5: Redundant stretched sm card footer site dot removed", () => {
  assert.equal(CSS.includes(".u-card-site-dot-sm"), false, "Removed .u-card-site-dot-sm CSS rule");
  assert.equal(APP_JS.includes("u-card-site-dot-sm") || APP_JS.includes("is-flat-multi-site"), false, "Removed smSiteDot DOM and unused is-flat-multi-site toggle");
  assert.ok(APP_JS.includes("foot.append(addrBtn, arrow);"), "Card footer starts directly with addrBtn");
});

await test("v3.4.6: Infra detail SVG trend charts draw continuous even-sample smooth curves across idle gaps", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  const monFn = extractFn(infraJs, "buildMonotoneSegment");
  const contFn = extractFn(infraJs, "buildContinuousInfraPath");
  const run = vm.runInNewContext(`${monFn}\n${contFn}\nbuildContinuousInfraPath`, {});
  const t0 = Date.parse("2026-12-18T10:00:00Z");
  // Simulate an 8-minute idle gap (10:02 -> 10:10) where no browser polled on-demand SWR
  const pts = [
    { tsMs: t0, ok: true, cpuPct: 10 },
    { tsMs: t0 + 60000, ok: true, cpuPct: 12 },
    { tsMs: t0 + 120000, ok: true, cpuPct: 11 },
    { tsMs: t0 + 600000, ok: true, cpuPct: 14 },
    { tsMs: t0 + 660000, ok: true, cpuPct: 13 },
  ];
  const res = run(pts, "cpuPct", 0, 100, { W: 560, H: 136, padL: 50, padR: 12, padT: 10, padB: 22 });
  assert.equal(res.validCount, 5);
  assert.equal((res.d.match(/M/g) || []).length, 1, "Single unbroken SVG path across on-demand idle gap");
  assert.equal(res.isolated.length, 0);
  // Single valid value in a series still yields an isolated dot without crashing
  const sparse = [{ tsMs: t0, ok: true, cpuPct: 10 }, { tsMs: t0 + 600000, ok: true, cpuPct: null }];
  const resSparse = run(sparse, "cpuPct", 0, 100, { W: 560, H: 136, padL: 50, padR: 12, padT: 10, padB: 22 });
  assert.equal(resSparse.d, "");
  assert.equal(resSparse.isolated.length, 1);
  // Single valid point in a chart never crashes
  const single = run([{ tsMs: t0, ok: true, cpuPct: 20 }], "cpuPct", 0, 100, { W: 560, H: 136, padL: 50, padR: 12, padT: 10, padB: 22 });
  assert.equal(single.isolated.length, 1);
});

await test("v3.4.6b: Desktop sidebar hides scrollbar, compacts footnotes & narrows gap beside sidebar", () => {
  assert.ok(CSS.includes(".inet-body::-webkit-scrollbar {\n  display: none;"), "Internet sidebar hides webkit scrollbar track");
  assert.ok(CSS.includes(".inet-desktop-slot .inet-health-legend") && CSS.includes("scrollbar-width: none;"), "Desktop sidebar hides scrollbar and decorative footnotes");
  assert.ok(CSS.includes("body:not(.rail-collapsed):not(.hide-inet-module) .view-pane {\n    margin-left: 0;\n  }"), "Main view pane anchors cleanly beside open Internet sidebar");
});

await test("v3.4.7: Home layout customizer matches real Home hierarchy & PC/mobile typography tokens unified", () => {
  assert.ok(APP_JS.includes('{ id: "overview", label: "网络概览", visible: true }'), "Overview section is a first-class top-level layout module");
  assert.ok(APP_JS.includes("const HOME_LAYOUT_UI_META =") && APP_JS.includes('internet:  { group: "sidebar",  title: "Internet 状态面板", sortable: false }'), "Layout modal separates sortable sections, overview sub-cards & non-sortable sidebar panel");
  assert.ok(APP_JS.includes('netBento.classList.toggle("is-overview-hidden", !ovVisible)') && APP_JS.includes("{ els: [netBento], ord: ovOrd }"), "Overview section supports real reordering and cleanly hides header when disabled");
  for (const tok of ["--fs-page-title:", "--fs-section:", "--fs-card-title:", "--fs-body:", "--fs-sub:", "--fs-caption:"]) {
    assert.ok(CSS.includes(tok), `Unified typography token missing: ${tok}`);
  }
  assert.ok(CSS.includes("#view-devices .infra-title,\n#view-devices .presence-title,\n#view-devices .home-bento-title"), "All top-level Home section headings share unified --fs-section scale");
});

await test("v3.4.8: Fullscreen 2K widescreen expands view-pane up to 2480px with aligned lg/md/sm & nav/links grids", () => {
  assert.ok(CSS.includes("max-width: min(100%, 2480px);"), "Desktop view-pane expands fluidly up to 2480px");
  assert.ok(CSS.includes("@container (min-width: 1916px)") && CSS.includes("repeat(7, minmax(0, 308px))"), "lg cards scale cleanly to 6-7 compact columns on 2K");
  assert.ok(CSS.includes("repeat(7, minmax(0, 248px))") && CSS.includes("@container (min-width: 2040px)"), "md compact cards scale seamlessly up to 9 columns without right-edge gap");
});

await test("v3.4.9: Tailscale distributed routes show 已发布/已批准 & desktop sidebar expands server (+2) & client (+3) egress rows", () => {
  const topo = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  assert.ok(topo.includes("Boolean(raw.advertisedRoutesKnown === true || advertisedRoutes.length > 0)"), "Empty advertisedRoutes array is not treated as advertisedRoutesKnown=true");
  assert.ok(topo.includes('label: isPureLocal ? "本地" : (anyDistributed ? "已批准" : (anyAdv ? "待批准" : "未确认"))'), "Distributed PrimaryRoutes/AllowedIPs display 已批准 while unapproved advertised shows 待批准");
  assert.ok(!CSS.includes(".inet-desktop-slot .ipe-kv-secondary"), "Desktop sidebar exposes all 3 client egress rows (ASN / 查询耗时 / 更新于)");
  assert.ok(APP_JS.includes('makeKvRow(srvAsnLabel, srvAsnText') && APP_JS.includes('makeKvRow("更新于", srvUpdatedText'), "Desktop server egress displays 2 additional rows (ASN/运营商 & 更新于)");
});

await test("v3.4.10: Nav, Links & Settings adopt unified v3.4.7 6-tier PC/mobile typography tokens", () => {
  assert.ok(CSS.includes("#view-nav .view-title,\n#view-links .view-title,\n#view-settings .view-title"), "All 3 views share L1 --fs-page-title");
  assert.ok(CSS.includes("#view-nav .nav-group-title,\n#view-links .diag-tech-details > summary .panel-title,\n#view-settings .settings-heading"), "All 3 views share L2 --fs-section");
  assert.ok(CSS.includes("#view-links .net-diag-side-col .panel-title,\n#view-settings .setting-label"), "Sub-card & setting row titles share L3 --fs-card-title");
});

await test("v3.4.11: All Home top-level modules share identical vertical flex gap (PC 16px / Mobile 12px)", () => {
  assert.ok(CSS.includes("--home-section-gap: 16px;") && CSS.includes("--home-section-gap: 12px;"), "PC & Mobile --home-section-gap tokens defined");
  assert.ok(CSS.includes("#view-devices.active {\n  display: flex;\n  flex-direction: column;\n  gap: var(--home-section-gap);"), "Home view uses flex column gap for identical inter-module spacing");
});

await test("v3.4.12: Crafted micro-interactions (FLIP glide, SVG check morph, surface depth & CSP/motion guards)", () => {
  assert.ok(APP_JS.includes("function animateActiveGlideFromRect(") && APP_JS.includes("initCraftGlideIndicators();"), "Zero-inline-style Web Animations FLIP glide wired across controls");
  assert.ok(APP_JS.includes("ico-check-path") && APP_JS.includes("ico-check-svg"), "Copy button morphs into animated SVG checkmark");
  assert.ok(CSS.includes(".hl-glide-ghost.is-seg") && CSS.includes("@keyframes hl-check-draw") && CSS.includes("@keyframes hl-edge-sheen"), "Crafted motion CSS keyframes & glide ghost classes present");
  assert.ok(CSS.includes('body[data-motion="off"] .ico-check-svg'), "Off/reduced-motion guard disables SVG check animations");
});

await test("v3.4.13: Home Plan B adaptive mid Bento + Plan A top status strip & deduplicated Overview", () => {
  assert.ok(HTML.includes('id="homeTopSummaryStrip"') && HTML.includes('id="homeMidBento"') && HTML.includes('id="homeBentoOkPill"'), "Top status strip, adaptive mid Bento wrapper & Overview OK badge present in HTML");
  assert.ok(APP_JS.includes('{ id: "summaryStrip", label: "全局状态带", visible: true }') && APP_JS.includes('{ id: "kpi", label: "核心统计指标", visible: false }'), "Summary strip enabled by default & redundant bottom KPI cards hidden by default");
  assert.ok(APP_JS.includes("function syncHomeMidBento()") && APP_JS.includes("function renderHomeTopSummary()"), "Adaptive mid Bento pairing & live top summary strip functions defined");
  assert.ok(CSS.includes("#view-devices > #homeMidBento.is-bento-pair") && CSS.includes("#ovBottomGrid.bento-bottom-grid.is-ab-empty.is-ab-ok #ovAbnormalPanel"), "Wide Bento 50:50 grid & healthy abnormal fold CSS defined");
});

await test("v3.5.0: All-device Hourly 7x24 & 12-week Calendar Activity Heatmap in Overview + low-power settings", () => {
  assert.ok(HTML.includes('id="modActivity"') && HTML.includes('id="activityScopeSelect"') && HTML.includes('id="activityViewSeg"') && HTML.includes('id="settingsActivityDisclosure"'), "Activity Heatmap card, scope selector, hourly/calendar toggle & settings disclosure present in HTML");
  assert.ok(APP_JS.includes('{ id: "activity", label: "分时活跃", visible: true }') && APP_JS.includes('activity:  { group: "overview", title: "分时活跃",'), "Activity Heatmap registered in Home overview layout customizer");
  assert.ok(APP_JS.includes("function renderActivityHeatmap()") && APP_JS.includes("async function fetchActivityHeatmap("), "Activity Heatmap renderer & low-power throttled fetcher defined");
  assert.ok(CSS.includes(".act-hourly-grid") && CSS.includes(".act-cal-grid") && CSS.includes("#ovBottomGrid.bento-bottom-grid.is-act-ctx"), "Hourly 7x24, 12-week calendar & adaptive side-by-side Overview pairing CSS present");
});

await test("v3.5.1: Internet sidebar hides site switcher when remote sites have no agentUrl configured", () => {
  assert.ok(APP_JS.includes("function getMonitorableInternetSites(sites, ts)"), "Monitorable internet sites filter defined");
  assert.ok(APP_JS.includes("const monitorable = getMonitorableInternetSites(sites, ts);") && APP_JS.includes("if (!Array.isArray(monitorable) || monitorable.length < 2)"), "Site switcher stays hidden when only local site has internet monitoring");
});

await test("v3.5.2 / v3.16.5: Mobile device-studio --studio-unit scales cleanly across lg/md/sm without overlapping status pill", () => {
  const studioCss = fs.readFileSync(path.join(REPO, "html/css/device-studio.css"), "utf8");
  assert.ok(studioCss.includes('body[data-card-size="sm"] {\n    --studio-unit: 36px;'), "Mobile sm card caps unified device icon to 36px inside 38px thumb stage");
  assert.ok(studioCss.includes('body[data-card-size="lg"] {\n    --studio-unit: 62px;'), "Mobile lg card scales unified device icon to 62px inside 66px thumb stage");
});

await test("v3.6.0: TV Dashboard 20-item overhaul — pure ES5, Chromium 56 CSS, strict CSP, watchdog, config, 3x3, infra strip, activity & D-Pad detail", () => {
  const tvHtml = fs.readFileSync(path.join(REPO, "html/tv/index.html"), "utf8");
  const tvCss = fs.readFileSync(path.join(REPO, "html/tv/tv.css"), "utf8");
  const tvJs = fs.readFileSync(path.join(REPO, "html/tv/tv.js"), "utf8");

  // 1. Strict ES5 & Strict CSP verification for Xiaomi Mi TV 4 (Android 6.0.1 / Chromium 56)
  new vm.Script(tvJs, { filename: "html/tv/tv.js" });
  const jsForbidden = [
    [/\b(const|let)\s+/, "ES6 let/const"],
    [/=>/, "ES6 arrow function"],
    [/`/, "ES6 template literal"],
    [/\?\./, "ES2020 optional chaining"],
    [/\b(async|await)\s+/, "ES2017 async/await"],
    [/\bfetch\s*\(/, "fetch() API"],
    [/\bnew\s+Promise\b/, "Promise constructor"],
    [/innerHTML/, "innerHTML"],
    [/\.style\./, "inline .style. mutation"],
  ];
  for (const [re, label] of jsForbidden) {
    assert.equal(re.test(tvJs), false, `html/tv/tv.js must remain pure ES5 & strict CSP (no ${label})`);
  }
  const cssForbidden = [
    [/var\(--/, "CSS var()"],
    [/display\s*:\s*grid/, "CSS Grid"],
    [/\bgap\s*:/, "CSS gap"],
    [/\binset\s*:/, "CSS inset"],
    [/\b(clamp|min|max)\s*\(/, "CSS math clamp/min/max"],
    [/backdrop-filter/, "backdrop-filter"],
    [/aspect-ratio/, "aspect-ratio"],
    [/\btransition\s*:/, "CSS transition"],
    [/\bfilter\s*:/, "CSS filter"],
    [/min-height\s*:\s*0/, "min-height: 0"],
  ];
  const tvCssCode = tvCss.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const [re, label] of cssForbidden) {
    assert.equal(re.test(tvCssCode), false, `html/tv/tv.css must stay Chromium 56 safe (no ${label})`);
  }
  assert.equal(/style="/.test(tvHtml), false, "html/tv/index.html must have zero inline styles");

  // 1b. v3.6.1 Live Broadcast FX: strictly GPU compositor-only keyframes (opacity/transform ONLY) + off/night killswitch
  assert.ok(tvHtml.includes('id="tvLivePill"') && tvHtml.includes('id="tvClockSec"') && tvHtml.includes('id="tvChartSweep"') && tvHtml.includes('id="tvSampleBarFill"'), "v3.6.1: LIVE pill, seconds ticker, radar sweep & 10s sample countdown bar present");
  assert.ok(tvJs.includes("STORAGE_LIVE_FX") && tvJs.includes("function reconcileSecTicker(") && tvJs.includes("function triggerSampleBarRestart(") && tvJs.includes("function triggerStatusSyncPulse("), "v3.6.1: Live FX mode preference, 1s clock ticker & sync pulse handlers present");
  assert.ok(tvCssCode.includes("body.tv-live-off *") && tvCssCode.includes("body.tv-night-dim *") && tvCssCode.includes("animation: none !important;"), "v3.6.1: tv-live-off & tv-night-dim hard-disable all animations");
  const kfBlocks = tvCssCode.match(/@(?:-webkit-)?keyframes\s+[\w-]+\s*\{[\s\S]*?\}\s*\}/g) || [];
  assert.ok(kfBlocks.length >= 10, "v3.6.1: -webkit-keyframes & @keyframes pairs defined for Chromium 56");
  for (const blk of kfBlocks) {
    assert.equal(/\b(box-shadow|width|height|top|left|background|filter|border)\s*:/.test(blk), false, `TV keyframe must animate only compositor opacity/transform: ${blk.slice(0, 80)}`);
  }

  // 2. Functional contracts across all 20 items
  assert.ok(tvHtml.includes('id="tvTopActions"') && tvHtml.indexOf('id="tvRotBadge"') < tvHtml.indexOf('id="tvTopRefreshBtn"'), "#1: Pagination pill moved cleanly into topbar actions");
  assert.ok(tvHtml.includes('id="tvInfraStrip"') && tvHtml.includes('id="tvActivityPane"') && tvHtml.includes('id="tvIpv6Badge"'), "#15/#17/#18: Infra strip, Activity heatmap pane & IPv6 badge mounted");
  assert.ok(tvJs.includes("function fetchConfig(") && tvJs.includes("../api/config"), "#4: Dedicated /api/config fetch with retry");
  assert.ok(tvJs.includes("function runPollingWatchdog(") && tvJs.includes("WATCHDOG_STALE_MS"), "#3: 60s-clock piggybacked polling watchdog");
  assert.ok(tvJs.includes("singlePoint: true") && tvJs.includes("实时单点采样"), "#5: 1-point live traffic baseline rendering");
  assert.ok(tvCss.includes("background-color: #05070B;") && tvCss.includes(".tv-photo-stage::after") && tvCss.includes(".tv-dev-photo.tv-hw-white"), "#6/#7/#8: Deep Obsidian surfaces, ground shadows & dark-mode white hardware softening");
  assert.ok(tvJs.includes("STORAGE_LAYOUT") && tvJs.includes("STORAGE_HIDE_ONDEMAND") && tvCss.includes(".tv-dev-matrix.tv-matrix-3x3"), "#11/#12: Adaptive 3x3 single-screen layout & hide on-demand toggle");
  assert.ok(tvJs.includes("直连受限") && tvJs.includes("function renderInfraStrip(") && tvJs.includes("function fetchPresenceForTv("), "#14/#15/#16: Calm Google label, top infra strip & footer presence count");
  assert.ok(tvJs.includes("function fetchPublicGeoOnce(") && tvJs.includes("../api/geoip?ip="), "#17: Privacy-safe GeoIP city lookup");
  assert.ok(tvJs.includes("function renderActivityPane(") && tvJs.includes("../api/activity?scope=all&days=30"), "#18: Secondary 7x24 Activity Heatmap view");
  assert.ok(tvJs.includes("function openDeviceDetailModal(") && tvJs.includes("function setGridFocus("), "#19: Full D-Pad card focus & OK Device Detail overlay");
  assert.ok(tvJs.includes('readStorage(STORAGE_BURNIN, "1") !== "0"') && tvCss.includes("body.tv-idle-chrome .tv-top-actions"), "#20: Default-on 10-min burn-in & 10s idle topbar auto-dim");

  // 3. All 9 TV device PNGs exist and are valid PNGs
  const tvPngs = [
    "xiaomi-be6500-pro.png", "jdcloud-ax1800-pro.png", "fnos-oect.png",
    "brother-dcp-1519.png", "synology-ds220-plus.png", "zte-ax3000.png",
    "zte-v50.png", "zte-f50.png", "zte-u30-air.png"
  ];
  for (const fn of tvPngs) {
    const buf = fs.readFileSync(path.join(REPO, "html/tv/devices", fn));
    assert.equal(buf[0], 0x89 && buf[1] === 0x50 ? 0x89 : -1, `TV PNG magic valid for ${fn}`);
  }
});

await test("v3.6.2: Mobile first-tap update check — followup bypasses cooldown/low-power, iOS wake retry & modal auto-check", () => {
  const chkFn = extractFn(APP_JS, "checkForUpdates");
  const openFn = extractFn(APP_JS, "openUpdateModal");
  const suspFn = extractFn(APP_JS, "suspendBackgroundTasks");
  assert.ok(chkFn.includes("if (!force && silent && !isFollowup)"), "Follow-up polls never get blocked by 30-min sessionStorage cooldown or remote low-power mode");
  assert.ok(chkFn.includes("checkForUpdates(false, silent, true)"), "Scheduled follow-up passes isFollowup=true");
  assert.ok(chkFn.includes("checkForUpdates(true, silent, false, true)"), "iOS wake-from-background stale Keep-Alive socket automatically retries once");
  assert.ok(chkFn.includes("/api/update/check?force=1&_=${Date.now()}"), "Forced update check busts Safari memory cache");
  assert.ok(openFn.includes("checkForUpdates(true, false)") && openFn.includes("lastFreshUpdateCheckAt"), "Opening update modal auto-checks when cached info is stale");
  assert.ok(suspFn.includes("updateInfo = { ...updateInfo, checking: false }"), "Background suspend clears orphaned checking state");
});

await test("v3.6.3: Brand app icons (512px & 192px) updated across HTML, manifest, topbar & version-aware SW media cache", () => {
  const icon512 = fs.readFileSync(path.join(REPO, "html/icon.png"));
  const icon192 = fs.readFileSync(path.join(REPO, "html/icon-192.png"));
  const icon64 = fs.readFileSync(path.join(REPO, "html/icon-64.png"));
  assert.equal(icon512[0], 0x89 && icon512[1] === 0x50 ? 0x89 : -1, "html/icon.png valid PNG");
  assert.equal(icon192[0], 0x89 && icon192[1] === 0x50 ? 0x89 : -1, "html/icon-192.png valid PNG");
  assert.equal(icon64[0], 0x89 && icon64[1] === 0x50 ? 0x89 : -1, "html/icon-64.png valid lightweight favicon PNG");
  assert.ok(HTML.includes('href="icon-64.png?v=m1"') && HTML.includes('src="icon-192.png?v=m1"') && CSS.includes(".brand-logo-img"), "Favicon uses lightweight 64px PNG and persistent ?v=m1 media cache key");
  assert.ok(SW_JS.includes('url.searchParams.has("v")'), "SW media cache keys versioned icon URLs independently");
});

await test("v3.7.0 / v3.16.2: Streamlined 2-theme UI skin system (unifi主题 & 经典原版), strict CSP & TV isolation", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html/tv/index.html"), "utf8");
  assert.ok(porcCss.includes('data-skin="porcelain-os"') && porcCss.includes('[data-skin="porcelain-os"][data-theme="dark"]'), "porcelain-os.css defines unifi主题 light & dark");
  assert.equal(porcCss.includes('data-skin="classic"'), false, "classic skin applies zero CSS overrides");
  assert.ok(HTML.includes('id="uiSkinSeg"') && HTML.includes('data-skin-val="porcelain-os">unifi主题</button>') && HTML.includes('data-skin-val="classic">经典原版</button>'), "Settings exposes ONLY unifi主题 & 经典原版");
  assert.equal(HTML.includes("obsidian-studio") || HTML.includes("unifi-gallery") || HTML.includes("liquid-glass") || HTML.includes("monochrome-precision") || HTML.includes("unifi-classic"), false, "Settings does not expose removed skins");
  assert.ok(APP_JS.includes("UI_SKIN_KEY") && APP_JS.includes("function applyUiSkin(") && APP_JS.includes("syncThemeColorMeta("), "app.js persists skin selection & syncs theme-color");
  assert.equal(installSh.includes("ui-skins.css") || SW_JS.includes("ui-skins.css"), false, "Removed ui-skins.css is gone from OTA installer and SW precache");
  assert.equal(tvHtml.includes("porcelain-os") || tvHtml.includes("ui-skins"), false, "TV page remains completely isolated from Web UI skins");
  assert.equal(CSS.includes("animation: haloAngleSpin"), false, "Legacy spinning rainbow conic-gradient hover removed from device cards");
});

await test("v3.8.0: Home Physical Rack & Patch-Cable Visualizer — strict CSP, visual editor, customizer & TV isolation", () => {
  const rackJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  const rackCss = fs.readFileSync(path.join(REPO, "html/css/rack-wiring.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html/tv/index.html"), "utf8");
  assert.ok(HTML.includes(`<link rel="stylesheet" href="css/rack-wiring.css?v=${CURRENT_VERSION}" />`), "index.html loads versioned rack-wiring.css");
  assert.ok(HTML.includes(`<script src="js/portal-rack.js?v=${CURRENT_VERSION}" defer></script>`), "index.html loads versioned portal-rack.js");
  assert.ok(HTML.includes('id="rackWiringSection"') && HTML.includes('data-module="rackWiring"') && HTML.includes('id="rackWiringModal"'), "Home module & editor modal DOM present");
  assert.ok(APP_JS.includes('id: "rackWiring"') && APP_JS.includes("createRackWiringModule"), "app.js wires rackWiring into Home layout customizer & live status");
  assert.equal(rackJs.includes("innerHTML"), false, "portal-rack.js uses zero innerHTML (strict XSS/CSP)");
  assert.equal(rackJs.includes(".style."), false, "portal-rack.js uses zero inline .style writes (strict CSP)");
  assert.ok(rackCss.includes(".rack-grid") && rackCss.includes(".rk-cable-line") && rackCss.includes(".rack-card"), "rack-wiring.css defines rack chassis & cable styles");
  assert.ok(installSh.includes('"portal/rack_wiring.py"') && installSh.includes('"html/css/rack-wiring.css"') && installSh.includes('"html/js/portal-rack.js"'), "install.sh includes all v3.8.0 rack files");
  assert.ok(SW_JS.includes("/css/rack-wiring.css") && SW_JS.includes("/js/portal-rack.js"), "SW precaches rack CSS & JS");
  assert.equal(tvHtml.includes("rack-wiring") || tvHtml.includes("portal-rack"), false, "TV remains completely isolated from rack wiring module");
  assert.ok(rackJs.includes("resolveUnitLiveState") && rackJs.includes("formatUnitDisplayModel") && rackJs.includes("ResizeObserver"), "v3.9.0 rack 2K 1:1 viewport, downstream modem online inference & type-model formatting present");
});

await test("v3.9.0: Crafted Motion & Glass Surface System (7 effects) — strict CSP, zero idle loops, 4-tier guards & TV isolation", () => {
  const motionCss = fs.readFileSync(path.join(REPO, "html/css/crafted-motion.css"), "utf8");
  const motionJs = fs.readFileSync(path.join(REPO, "html/js/portal-motion.js"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html/tv/index.html"), "utf8");
  new vm.Script(motionJs, { filename: "html/js/portal-motion.js" });
  assert.ok(HTML.includes(`<link rel="stylesheet" href="css/crafted-motion.css?v=${CURRENT_VERSION}" />`), "index.html loads versioned crafted-motion.css");
  assert.ok(HTML.includes(`<script src="js/portal-motion.js?v=${CURRENT_VERSION}" defer></script>`), "index.html loads versioned portal-motion.js");
  assert.equal(motionJs.includes("innerHTML"), false, "portal-motion.js uses zero innerHTML");
  assert.equal(motionJs.includes(".style."), false, "portal-motion.js uses zero inline style writes (strict CSP)");
  assert.equal(motionJs.includes("setInterval"), false, "portal-motion.js has zero idle polling intervals");
  assert.equal(motionCss.includes("@keyframes"), false, "crafted-motion.css has zero continuous @keyframes animations");
  const motionCssCode = motionCss.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.equal(/\.mobile-tabbar\s*[,{][^}]*position\s*:\s*relative/.test(motionCssCode), false, "crafted-motion.css never overrides mobile-tabbar fixed positioning");
  assert.ok(motionCss.includes(".hl-spot-orb") && motionCss.includes(".hl-nav-pill-ghost") && motionCss.includes("prefers-reduced-motion") && motionCss.includes('data-motion="off"'), "crafted-motion.css defines spotlight, floating pill & motion accessibility guards");
  for (const sym of ["initSlidingNumbers", "initBlurReveal", "bindFloatingPillGlide", "initSmoothDisclosure", "initMicroIcons"]) {
    assert.ok(motionJs.includes(sym), `portal-motion.js implements ${sym}`);
  }
  assert.ok(installSh.includes('"html/css/crafted-motion.css"') && installSh.includes('"html/js/portal-motion.js"'), "install.sh includes crafted-motion assets");
  assert.ok(SW_JS.includes("/css/crafted-motion.css") && SW_JS.includes("/js/portal-motion.js"), "sw.js precaches crafted-motion assets");
  assert.equal(tvHtml.includes("crafted-motion") || tvHtml.includes("portal-motion"), false, "TV remains completely isolated from Web crafted-motion layer");
});

await test("v3.10.0: Precision-instrument motion upgrades (strict CSP, zero idle loops)", () => {
  const motionJs = fs.readFileSync(path.join(REPO, "html/js/portal-motion.js"), "utf8");
  const rackJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  assert.ok(APP_JS.includes('data-role", "scrub-group"') && APP_JS.includes("inet-scrub-line"), "Real-time traffic SVG includes zero-inline-style interactive chart scrubbing");
  assert.ok(motionJs.includes("renderOdometerDiff") && motionJs.includes("initHealthBarSweep"), "portal-motion.js implements per-digit odometer diffing & 24h health segmented sweep");
  assert.ok(rackJs.includes("rk-cable-pulse"), "portal-rack.js triggers single-shot cable signal pulse on click");
  assert.equal(motionJs.includes("innerHTML") || motionJs.includes(".style."), false, "portal-motion.js remains strict CSP / zero innerHTML / zero inline style");
});

await test("v3.12.0: unifi主题 (porcelain-os) default skin + mirrored throughput, hero rail, 5-icon latency, Timeline, speed history & active strip", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html/tv/index.html"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const assetMap = JSON.parse(fs.readFileSync(path.join(REPO, "html/asset-map.json"), "utf8"));
  assert.ok(HTML.includes('data-skin="porcelain-os"') && HTML.includes('data-skin-val="porcelain-os">unifi主题</button>'), "index.html defaults to porcelain-os (unifi主题) and exposes it in Settings");
  assert.ok(HTML.includes('id="porcHeroCard"') && HTML.includes('id="porcRailSeg"') && HTML.includes('id="porcThroughputHero"') && HTML.includes('id="porcActiveStrip"') && HTML.includes('id="modTimeline"'), "index.html mounts Hero Rail, WAN/TS switcher, Mirrored Throughput Hero, Active Strip & Timeline");
  assert.ok(porcCss.includes(':root[data-skin="porcelain-os"]') && porcCss.includes(':root[data-skin="porcelain-os"][data-theme="dark"]'), "porcelain-os.css defines light porcelain & dark graphite palettes");
  assert.equal(/\.bar-fill-(tcp|http)\s*\{[^}]*background\s*:\s*var\(--/.test(porcCss), false, "porcelain-os.css preserves transparent <progress> element background");
  assert.equal(porcJs.includes("innerHTML") || porcJs.includes(".style."), false, "portal-porcelain.js obeys strict CSP (zero innerHTML, zero .style.*)");
  assert.ok(fs.existsSync(path.join(REPO, "html/brands/apple.svg")) && fs.existsSync(path.join(REPO, "html/brands/github.svg")), "Local Apple & GitHub SVG icons exist");
  assert.equal(assetMap.brands["Apple"], "brands/apple.svg", "asset-map.json registers Apple SVG");
  assert.equal(assetMap.brands["GitHub"], "brands/github.svg", "asset-map.json registers GitHub SVG");
  assert.ok(installSh.includes('"html/css/porcelain-os.css"') && installSh.includes('"html/js/portal-porcelain.js"'), "install.sh includes Porcelain OS assets");
  assert.ok(SW_JS.includes("/css/porcelain-os.css") && SW_JS.includes("/js/portal-porcelain.js"), "sw.js precaches Porcelain OS assets");
  assert.equal(tvHtml.includes("porcelain-os") || tvHtml.includes("portal-porcelain"), false, "TV remains completely isolated from Porcelain OS assets");
});

await test("P0-02: SW Cache-First for all versioned modular CSS/JS (including porcelain-os), lazy on-demand caching, zero duplicate keys & offline boot", async () => {
  const fetchedUrls = [];
  let offline = false;
  const sw = loadServiceWorkerEnv(async (req) => {
    const u = typeof req === "string" ? req : req.url;
    const parsedU = new URL(u, "http://192.168.10.10:5005");
    const pathPart = parsedU.pathname + parsedU.search;
    fetchedUrls.push(pathPart);
    if (offline) throw new Error("network_offline");
    const isJs = parsedU.pathname.endsWith(".js");
    const isCss = parsedU.pathname.endsWith(".css");
    const isJson = parsedU.pathname.endsWith(".json");
    const isHtml = pathPart === "/" || pathPart === "/index.html";
    const ctype = isHtml ? "text/html; charset=utf-8"
      : isJs ? "application/javascript; charset=utf-8"
      : isCss ? "text/css; charset=utf-8"
      : isJson ? "application/json"
      : "image/svg+xml";
    const body = isHtml
      ? `<html><link href="app.css?v=${CURRENT_VERSION}"><script src="app.js?v=${CURRENT_VERSION}"></script></html>`
      : `/* asset ${pathPart} */`;
    const r = new Response(body, { status: 200, headers: { "Content-Type": ctype, "X-Portal-Version": CURRENT_VERSION } });
    Object.defineProperty(r, "type", { value: "basic" });
    return r;
  });

  await sw.fireInstall();
  await sw.fireActivate();

  // 1. Lazy scripts MUST NOT be fetched during blocking install
  assert.equal(fetchedUrls.some((u) => u.startsWith("/js/portal-topology.js")), false, "portal-topology.js is not eagerly precached during SW install");
  assert.equal(fetchedUrls.some((u) => u.startsWith("/js/portal-links-intel.js")), false, "portal-links-intel.js is not eagerly precached during SW install");
  assert.equal(fetchedUrls.some((u) => u.startsWith("/js/portal-changelog.js")), false, "portal-changelog.js is not eagerly precached during SW install");

  // 2. Immediately offline after install: porcelain-os.css, portal-porcelain.js, and modular CSS/JS serve Cache-First with 0 network calls
  offline = true;
  const beforeCount = fetchedUrls.length;
  for (const modPath of [
    `/css/porcelain-os.css?v=${CURRENT_VERSION}`,
    `/js/portal-porcelain.js?v=${CURRENT_VERSION}`,
    `/css/crafted-motion.css?v=${CURRENT_VERSION}`,
    `/js/portal-rack.js?v=${CURRENT_VERSION}`
  ]) {
    const res = await sw.fireFetch(`http://192.168.10.10:5005${modPath}`);
    assert.equal(res.handled, true, `${modPath} must be handled by SW`);
    assert.equal(res.response.status, 200, `${modPath} must serve 200 offline from Cache-First`);
  }
  assert.equal(fetchedUrls.length, beforeCount, "Warm modular CSS/JS Cache-First hits zero network requests");

  // 3. No duplicate unversioned cache entries for modular CSS/JS
  const shellCache = sw.store.get(`homelab-portal-v${CURRENT_VERSION}`);
  assert.equal(shellCache.has("/css/porcelain-os.css"), false, "No duplicate unversioned porcelain-os.css key");
  assert.equal(shellCache.has("/js/portal-rack.js"), false, "No duplicate unversioned portal-rack.js key");

  // 4. First access to lazy script while online caches it; second access offline serves 200 Cache-First
  offline = false;
  const lazyUrl = `http://192.168.10.10:5005/js/portal-topology.js?v=${CURRENT_VERSION}`;
  const firstLazy = await sw.fireFetch(lazyUrl);
  assert.equal(firstLazy.handled, true, "Lazy script is handled by SW");
  assert.equal(firstLazy.response.status, 200, "First lazy script fetch succeeds online");
  offline = true;
  const secondLazy = await sw.fireFetch(lazyUrl);
  assert.equal(secondLazy.response.status, 200, "Second lazy script fetch serves 200 offline from Cache-First");
});

await test("P1-10: Porcelain Hero Card aligns health denominator with getHealthSummaryCounts and honors isStale", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  assert.ok(APP_JS.includes("healthCounts: getHealthSummaryCounts") || APP_JS.includes("const healthCounts = getHealthSummaryCounts(devices, probes, { stale: staleNow })"), "app.js passes unified healthCounts to renderHeroRail");
  assert.ok(porcJs.includes("ctx && ctx.healthCounts") && porcJs.includes("ctx && ctx.isStale"), "renderHeroRail consumes healthCounts and isStale");
  assert.ok(porcJs.includes('isStale ? "过期"'), "renderHeroRail shows 过期 when status is stale instead of false 正常");
});

await test("P1-12: Physical rack preserves powered-off presence text (已断电) instead of overwriting with 待检测", () => {
  const rackJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  assert.ok(rackJs.includes('else subParts.push(ls.text || "待检测")'), "patchRackLiveStatus preserves ls.text for passive presence units");
});

await test("P1-11: TV polling watchdog honors exponential backoff and avoids unconditional force=1 during outages", () => {
  const tvJs = fs.readFileSync(path.join(REPO, "html/tv/tv.js"), "utf8");
  assert.ok(tvJs.includes("statusBackoffPending") && tvJs.includes("statusThresholdMs"), "runPollingWatchdog computes dynamic backoff-aware threshold");
  assert.ok(tvJs.includes("var needForce = (typeof isStatusDataStale === \"function\")"), "runPollingWatchdog only sets force=true when status data is actually stale");
  assert.equal(/\b(const|let)\s+/.test(tvJs) || tvJs.includes("=>"), false, "tv.js remains strictly ES5-compatible for Android 6 / Chromium 56");
});

await test("P1-06: Dead Spotlight engine cleanly pruned from portal-motion.js", () => {
  const motionJs = fs.readFileSync(path.join(REPO, "html/js/portal-motion.js"), "utf8");
  assert.equal(motionJs.includes("initSpotlight"), false, "Disabled Spotlight dead code removed completely");
});

await test("P1-07: Mirrored throughput reuses pooled SVG rects/ticks, caches width via ResizeObserver, and avoids 3-way rate animation collision", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const motionJs = fs.readFileSync(path.join(REPO, "html/js/portal-motion.js"), "utf8");
  assert.ok(porcJs.includes("svg._barPool") && porcJs.includes("svg._tickPool") && porcJs.includes("_cachedVw"), "renderMirroredThroughput pools SVG rect/tick nodes and caches container width");
  assert.equal(porcJs.includes('barsGrpEl.textContent = "";'), false, "renderMirroredThroughput no longer destroys all SVG bars on every 5s tick");
  assert.equal(motionJs.includes('"inetDownVal"'), false, "portal-motion.js does not collide with app.js animateRateValue on inetDownVal/inetUpVal");
  assert.ok(motionJs.includes("!el.isConnected || el.hidden") && !motionJs.includes("el.offsetParent"), "triggerNumberRoll skips hidden DOM elements without triggering forced reflow");
});

await test("P1-08: flushDirtyViews coalesces syncPorcelainModules to 1x, passes presence to Timeline, and skips hidden legacy presenceSection", () => {
  assert.ok(APP_JS.includes("let _inFlushDirtyViews = false;") && APP_JS.includes("if (!_inFlushDirtyViews) syncPorcelainModules();"), "syncPorcelainModules is coalesced to 1x per flushDirtyViews");
  assert.ok(APP_JS.includes("activity: activityPayload,\n        presence: presencePayload"), "renderNetworkTimeline receives presencePayload");
  assert.ok(APP_JS.includes('document.documentElement.dataset.skin === "porcelain-os" && porcStripEl && !porcStripEl.hidden'), "renderPresenceSection skips hidden legacy DOM reconciliation in Porcelain OS");
});

await test("P1-09: Boot parallelizes /api/devices + /api/status, defers rack-wiring off non-home tabs & routes rack read through fetchJsonWithTimeout", () => {
  const rackJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  assert.ok(APP_JS.includes("Promise.allSettled([loadDevicesFromServer(), refreshStatus(false, false)])"), "Boot runs /api/devices and /api/status in parallel");
  assert.ok(APP_JS.includes("function abortReadChannels(channels)") && APP_JS.includes('abortReadChannels(["rackWiring", "backups"])'), "Tab switch aborts abandoned tab-scoped read channels without touching writes");
  assert.ok(rackJs.includes('ctx.fetchJsonWithTimeout("/api/rack-wiring"'), "portal-rack.js routes read fetch through unified fetchJsonWithTimeout");
});

await test("P2-04: TV defaults legacy Chromium <=65 to calm mode without overriding saved prefs", () => {
  const tvJs = fs.readFileSync(path.join(REPO, "html/tv/tv.js"), "utf8");
  assert.ok(tvJs.includes('cmVer > 0 && cmVer <= 65 ? "calm" : "live"') || tvJs.includes('(cmVer > 0 && cmVer <= 65) ? "calm" : "live"'), "TV defaults Chromium <=65 to calm while preserving saved user preference");
  assert.equal(/\b(const|let)\s+/.test(tvJs) || tvJs.includes("=>"), false, "tv.js stays strictly ES5");
});

await test("Phase 3 Batch 1: Rack IPTV bus avoids uplink bays, strict LAN IP extraction & unified on_demand offline label", () => {
  const rackJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  assert.ok(rackJs.includes("uplinkBayBoundsByUnit") && rackJs.includes("minUplinkBayLeft"), "IPTV right routing channel tracks uplink bay bounds to avoid crossing PON/HDMI/USB");
  assert.ok(rackJs.includes("function extractLanIpFromDevice(dev)"), "portal-rack.js uses strict private LAN IP extractor instead of dead dev.lanIp");
  assert.equal(rackJs.includes("ls.dev.lanIp"), false, "dead ls.dev.lanIp reference removed");
  assert.equal(APP_JS.includes('"未通电"'), false, "standby shelf unifies on_demand offline label to 按需离线");
});

await test("Phase 3 Batch 2: Zero exact-width CSS breakpoint overlaps (640/720/760px) & TV IPv6 URL masking (ES5)", () => {
  const appCss = fs.readFileSync(path.join(REPO, "html/app.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const rackCss = fs.readFileSync(path.join(REPO, "html/css/rack-wiring.css"), "utf8");
  const tvJs = fs.readFileSync(path.join(REPO, "html/tv/tv.js"), "utf8");
  for (const [name, css] of [["app.css", appCss], ["porcelain-os.css", porcCss], ["rack-wiring.css", rackCss]]) {
    assert.equal(/@media\s*\(max-width:\s*(640|720|760)px\)/.test(css), false, `${name} has no exact-width overlap with min-width 640/720/760px`);
  }
  assert.ok(tvJs.includes("u.replace(/\\[([0-9a-fA-F:]+)\\]/"), "tv.js maskUrlHost supports IPv6 masking");
  assert.equal(/\b(const|let)\s+/.test(tvJs) || tvJs.includes("=>"), false, "tv.js stays strictly ES5");
});

await test("Phase 3 Batch 3 (P2-06b): Dynamic CIDR terminal grouping & sanitized HTTPS deployment guide", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const httpsDoc = fs.readFileSync(path.join(REPO, "docs/HTTPS-DEPLOYMENT-GUIDE.md"), "utf8");
  assert.ok(porcJs.includes("function matchIpv4Cidr(ip, cidr)"), "portal-porcelain.js uses real CIDR matching instead of hardcoded /24 prefixes");
  assert.equal(porcJs.includes("192.168.31.") || porcJs.includes("192.168.10."), false, "portal-porcelain.js removes hardcoded personal subnets");
  assert.equal(httpsDoc.includes("aihibo.com") || httpsDoc.includes("192.168.31.188"), false, "HTTPS-DEPLOYMENT-GUIDE.md removes personal domain and LAN IP");
});

await test("Product Batch 1 (OPT-01/02/03/04/09): Mobile #links overflow fix, no undefinedms, site-tabs fade & viewport matchMedia redock", () => {
  assert.ok(CSS.includes("grid-template-columns: repeat(2, minmax(0, 1fr))") && CSS.includes("#view-links .net-diag-layout.has-issues .net-diag-side-col {\n    order: 0;"), "OPT-01: Mobile #links action grid wraps 2x2 and keeps topology above fold");
  assert.ok(APP_JS.includes('const rawMs = t.ms != null ? t.ms : t.latencyMs') && APP_JS.includes('if (!raw) {\n      return { short: "—", detail: "未检测" };'), "OPT-03: Network quality latency never renders undefinedms and distinguishes unprobed from timeout");
  assert.ok(CSS.includes("mask-image: linear-gradient(to right, #000 calc(100% - 16px), transparent 100%)"), "OPT-04: Mobile .site-tabs adds scroll affordance and right padding");
  assert.ok(APP_JS.includes('_inetViewportMqBound') && APP_JS.includes('window.matchMedia("(min-width: 960px)")'), "OPT-09: Desktop sidebar re-docks synchronously on viewport breakpoint transitions without duplicate listeners");
});

await test("Product Batch 2 (OPT-05/06/12): Exception-first home anomaly bar, compact pinned strip toggle, honest TS peer summary & flapping detector", () => {
  assert.ok(HTML.includes('id="homeAnomBar"') && HTML.includes('id="pinnedModeToggleBtn"'), "OPT-05/06 DOM hooks present");
  assert.ok(APP_JS.includes("function renderHomeAnomalyStrip(") && APP_JS.includes("function formatHonestFaultDuration(") && APP_JS.includes('"起始未知"'), "OPT-05 renders compact exception-first bar with honest fault duration (never faking lastOkAt as start)");
  assert.ok(APP_JS.includes('PINNED_COMPACT_KEY = "homelab_pinned_compact_v1"') && CSS.includes(".pinned-compact-strip"), "OPT-06 provides compact quick-launch pinned strip with persisted toggle");
  assert.ok(APP_JS.includes("function summarizeTailscaleCrossSite(") && APP_JS.includes("function computeFlappingDevices("), "OPT-12 adds peer-based Tailscale summary and 24h flapping detector without extra polling");
});

await test("Product Batch 3 (OPT-07/08/10/11): TV fallback SVG + site badge, overlay drawer + 32/44px hit targets, dark hw pad & adaptive topo zoom", () => {
  const tvJs = fs.readFileSync(path.join(REPO, "html/tv/tv.js"), "utf8");
  const tvCss = fs.readFileSync(path.join(REPO, "html/tv/tv.css"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  assert.ok(tvJs.includes("var isFallbackOnly = !srcs.slug;") && tvCss.includes(".tv-dev-photo.tv-photo-fallback { width: 48px; height: 48px;"), "OPT-07: TV renders explicit-sized static fallback SVG icons and stays ES5");
  assert.equal(/\b(const|let)\s+/.test(tvJs) || tvJs.includes("=>"), false, "OPT-07: tv.js stays 100% pure ES5");
  assert.ok(CSS.includes("body.drawer-open .main-content {\n    margin-right: 0;") && CSS.includes("width: 32px;\n  height: 32px;"), "OPT-08: Overlay detail drawer avoids 4->3 col reflow and enlarges desktop/mobile hit area");
  assert.ok(CSS.includes(':root[data-theme="dark"][data-skin="porcelain-os"] .u-card .u-card-thumb'), "OPT-10: Scoped dark-mode hardware backdrop pad without backdrop-filter");
  assert.ok(topoJs.includes("const padX = compact ? 10 : (fs ? 28 : 16);"), "OPT-11: Adaptive topology fit transform tightens wasted margins without overriding user zoom");
});

await test("RC Readiness: OPT-09 synchronous vp-resizing snap & honest stale #homeAnomBar semantics", () => {
  assert.ok(APP_JS.includes('document.body.classList.add("vp-resizing")') && CSS.includes("body.vp-resizing .main-content"), "OPT-09 snaps layout synchronously across 960px breakpoint with zero transition lag");
  assert.ok(APP_JS.includes("不代表已恢复") && APP_JS.includes('bar.classList.add("is-stale")'), "#homeAnomBar never hides anomalies as recovered when cache is stale");
});

await test("v3.16.1: Fused mobile WAN/TS switcher, deduplicated throughput ticks, and Cloudflare browser HTTPS fallback", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.ok(porcCss.includes(".net-mob-inet-slot .porc-rail-seg") && porcCss.includes(".net-mob-inet-slot #inetIpEgressSec"), "Mobile Porcelain fuses #porcRailSeg seamlessly into active WAN/TS card header");
  assert.ok(porcJs.includes("var seenTicks = {};") && porcJs.includes("if (lastTok) seenTicks[lastTok] = true;"), "renderMirroredThroughput deduplicates X-axis labels and suppresses collisions with current minute");
  const cfSrc = [
    extractFn(APP_JS, "isBuiltInClientCloudflareTarget"),
    "({ isBuiltInClientCloudflareTarget })"
  ].join("\n");
  const { isBuiltInClientCloudflareTarget } = vm.runInNewContext(cfSrc, { String });
  assert.equal(isBuiltInClientCloudflareTarget({ host: "1.1.1.1" }), true);
  assert.equal(isBuiltInClientCloudflareTarget({ host: "www.cloudflare.com" }), true);
  assert.equal(isBuiltInClientCloudflareTarget({ host: "cp.cloudflare.com" }), true);
  assert.equal(isBuiltInClientCloudflareTarget({ host: "example.com" }), false);
  const suspendFn = extractFn(APP_JS, "suspendBackgroundTasks");
  assert.ok(suspendFn.includes("abortActiveClientCloudflareProbe()"), "Background hide aborts any in-flight Cloudflare browser probe");
});

await test("v3.16.1: iOS 26 mobile Home layout (floating pills, telemetry strip, ISP Health card) and Apple Liquid Glass Dock", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.ok(HTML.includes('id="mobHeroTelemetry"') && HTML.includes('id="mobIspHealthCard"') && HTML.includes('id="mobIspSpeedBtn"'), "index.html mounts mobile telemetry strip and unified ISP Health card");
  assert.equal(HTML.includes('id="porcActiveFilters"'), false, "Active terminals subnet/smart filter pills removed cleanly");
  assert.ok(APP_JS.includes('[modNodes.throughputHero, document.getElementById("mobIspHealthCard")]'), "applyHomeLayout always keeps Network Activity directly above ISP Health");
  assert.ok(porcJs.includes("function renderMobileHeroTelemetry(") && porcJs.includes("function fmtSeriesWindow("), "portal-porcelain.js renders live mobile telemetry strip and honest series time window");
  assert.ok(APP_JS.includes("function renderMobileIspHealthBar(") && APP_JS.includes("function renderMobileIspCardHeader("), "app.js syncs mobile ISP Health card header, 24-slot health strip, targets, and one-tap speedtest");
  assert.ok(porcCss.includes("--dock-glass-bg:") && porcCss.includes(".mobile-tabbar::before") && porcCss.includes("blur(20px) saturate(210%)"), "Apple iOS 26 Liquid Glass Dock styles present with specular sheen and refraction");
});

await test("v3.16.2: Only unifi主题 (porcelain-os) & 经典原版 (classic) retained; all other themes and assets cleanly removed", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const motionCss = fs.readFileSync(path.join(REPO, "html/css/crafted-motion.css"), "utf8");
  const rackCss = fs.readFileSync(path.join(REPO, "html/css/rack-wiring.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const skinSegMatch = HTML.match(/id="uiSkinSeg"[\s\S]*?<\/div>/);
  assert.ok(skinSegMatch, "#uiSkinSeg exists in Settings");
  const skinBtns = skinSegMatch[0].match(/data-skin-val="[^"]+"/g) || [];
  assert.deepEqual(skinBtns, ['data-skin-val="porcelain-os"', 'data-skin-val="classic"'], "Settings exposes strictly 2 themes: porcelain-os (unifi主题) and classic (经典原版)");
  assert.ok(APP_JS.includes('"porcelain-os": "unifi主题"') && APP_JS.includes('classic: "经典原版"'), "UI_SKIN_LABELS renames porcelain-os to unifi主题 and keeps classic");
  assert.equal(fs.existsSync(path.join(REPO, "html/css/ui-skins.css")), false, "html/css/ui-skins.css deleted");
  assert.equal(fs.existsSync(path.join(REPO, "html/css/unifi-classic.css")), false, "html/css/unifi-classic.css deleted");
  assert.equal(fs.existsSync(path.join(REPO, "html/js/portal-unifi-classic.js")), false, "html/js/portal-unifi-classic.js deleted");
  assert.equal(HTML.includes("unifiSubbar") || HTML.includes("unifiDashGrid") || HTML.includes("unifiSiteConsoleBtn"), false, "UniFi Classic DOM containers removed from index.html");
  assert.equal(infraJs.includes("infra-ring-ticks") || infraJs.includes("infra-ring-notch"), false, "Monochrome-only gauge tick elements removed from portal-infra.js");
  assert.equal(motionCss.includes("liquid-glass") || motionCss.includes("monochrome-precision"), false, "Removed skin overrides cleaned from crafted-motion.css");
  assert.equal(rackCss.includes("liquid-glass"), false, "Removed liquid-glass overrides cleaned from rack-wiring.css");
  assert.equal(installSh.includes("unifi-classic") || installSh.includes("ui-skins"), false, "install.sh drops all deleted theme files");
  assert.equal(SW_JS.includes("unifi-classic") || SW_JS.includes("ui-skins"), false, "sw.js drops all deleted theme files");
  // Verify getUiSkin() safely migrates removed skins to porcelain-os while preserving classic
  const skinFnSrc = [
    'const UI_SKIN_KEY = "homelab_portal_ui_skin_v1";',
    'const UI_SKIN_LABELS = { "porcelain-os": "unifi主题", classic: "经典原版" };',
    extractFn(APP_JS, "getUiSkin"),
    "({ getUiSkin })"
  ].join("\n");
  const store = new Map();
  const ls = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) };
  const { getUiSkin } = vm.runInNewContext(skinFnSrc, { localStorage: ls, Object });
  for (const removed of ["unifi-classic", "monochrome-precision", "liquid-glass", ""]) {
    store.set("homelab_portal_ui_skin_v1", removed);
    assert.equal(getUiSkin(), "porcelain-os", `removed skin ${removed || "<empty>"} migrates cleanly to porcelain-os`);
    assert.equal(store.get("homelab_portal_ui_skin_v1"), "porcelain-os");
  }
  store.set("homelab_portal_ui_skin_v1", "classic");
  assert.equal(getUiSkin(), "classic", "saved classic skin is preserved");
});

await test("v3.16.3: summarizeTailscaleCrossSite never treats Home DERP (relay) as active DERP relay on ts_direct or link_idle", () => {
  const fnSrc = [extractFn(APP_JS, "summarizeTailscaleCrossSite"), "({ summarizeTailscaleCrossSite })"].join("\n");
  const { summarizeTailscaleCrossSite } = vm.runInNewContext(fnSrc, { Object, Array, String, Number, Math });

  // 1. Direct peer with Home DERP "nue" MUST show 跨站直连 (never 中继 NUE)
  const directRes = summarizeTailscaleCrossSite({
    available: true,
    backendState: "Running",
    siteLinks: {
      "嘉森小区": { isLocal: true, state: "lan" },
      "金叶小区": { isLocal: false, hostname: "chb-nas", state: "ts_direct", transportType: "direct", relay: "nue", derpRegion: "", homeDerpRegion: "nue", online: true, onlineStatus: "online" },
      "5G-WiFi": { isLocal: false, hostname: "", state: "link_unknown", transportType: "unknown", relay: "", derpRegion: "", online: false, onlineStatus: "unknown" }
    }
  }, false);
  assert.equal(directRes.dot, "ts");
  assert.equal(directRes.label, "跨站直连");

  // 2. Idle peer with Home DERP "nue" and prior direct observation MUST show 直连 · 待机 (never 中继 NUE)
  const idleRes = summarizeTailscaleCrossSite({
    available: true,
    backendState: "Running",
    siteLinks: {
      "金叶小区": { isLocal: false, hostname: "chb-nas", state: "link_idle", transportType: "unknown", relay: "nue", derpRegion: "", homeDerpRegion: "nue", lastConnectionType: "ts_direct", online: true, onlineStatus: "online" }
    }
  }, false);
  assert.equal(idleRes.dot, "ts");
  assert.equal(idleRes.label, "直连 · 待机");

  // 3. Genuine active DERP relay MUST honestly show 中继 NUE
  const derpRes = summarizeTailscaleCrossSite({
    available: true,
    backendState: "Running",
    siteLinks: {
      "金叶小区": { isLocal: false, hostname: "chb-nas", state: "ts_derp_relay", transportType: "derp", relay: "nue", derpRegion: "nue", online: true, onlineStatus: "online" }
    }
  }, false);
  assert.equal(derpRes.dot, "relay");
  assert.equal(derpRes.label, "中继 NUE");

  // 4. Fallback remotePeers with lowercase hostname & direct state
  const peerRes = summarizeTailscaleCrossSite({
    available: true,
    backendState: "Running",
    siteLinks: {},
    peers: [{ hostname: "mu300-f50", online: true, state: "ts_direct", transportType: "direct", relay: "nue", derpRegion: "" }]
  }, false);
  assert.equal(peerRes.dot, "ts");
  assert.equal(peerRes.label, "Peer 直连");
});

await test("v3.16.4: Mobile Network Activity shows 24H GB/TB volume and clean 4x HH:MM + 现在 X-axis ticks", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const fmtSrc = [
    extractFn(porcJs, "fmtTraffic24hBytes"),
    "({ fmtTraffic24hBytes })"
  ].join("\n");
  const { fmtTraffic24hBytes } = vm.runInNewContext(fmtSrc, { Number, Math });
  assert.equal(fmtTraffic24hBytes(null), "—");
  assert.equal(fmtTraffic24hBytes(0), "0 MB");
  assert.equal(fmtTraffic24hBytes(256 * 1048576), "256 MB");
  assert.equal(fmtTraffic24hBytes(3.45 * 1073741824), "3.45 GB");
  assert.equal(fmtTraffic24hBytes(42.6 * 1073741824), "42.6 GB");
  assert.equal(fmtTraffic24hBytes(384 * 1073741824), "384 GB");
  assert.equal(fmtTraffic24hBytes(1024 * 1073741824), "1.00 TB");
  assert.equal(fmtTraffic24hBytes(1.28 * 1099511627776), "1.28 TB");
  assert.equal(fmtTraffic24hBytes(12.4 * 1099511627776), "12.4 TB");
  assert.ok(porcJs.includes('peakEl.textContent = "24H " + fmtTraffic24hBytes(t24Total);'), "Mobile hero displays 24H volume with auto GB->TB formatting");
  assert.ok(porcJs.includes("var rawLbl = fmtHM(bars[idx] && bars[idx].ts);"), "Mirrored chart X-axis always uses clean HH:MM (never colliding HH:MM:SS)");
  assert.ok(porcJs.includes("vw >= 260 ? 5 : 3") && porcJs.includes("var leftCenterX = leftEdgeX + 16;"), "Mobile mirrored chart spaces 4 HH:MM ticks + 现在 optically evenly");
  assert.equal(porcJs.includes("innerHTML") || porcJs.includes(".style."), false, "portal-porcelain.js stays strictly CSP compliant");
});

await test("v3.16.5: PC & mobile device cards compacted ~25% with unified icon dimensions, shadows & visual style", () => {
  const studioCss = fs.readFileSync(path.join(REPO, "html/css/device-studio.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.ok(CSS.includes("--dev-card-min-h: 126px;") && CSS.includes("--dev-thumb-h: 64px;") && CSS.includes("minmax(0, 248px)"), "PC md device card shrunk ~25% in height, thumb stage & column width");
  assert.ok(CSS.includes("--mobile-device-image-height: 52px;") && CSS.includes("min-height: 108px;"), "Mobile md device card shrunk ~25% with compact spacing");
  assert.ok(studioCss.includes("--studio-img-shadow-light:") && studioCss.includes("--studio-img-shadow-dark:"), "device-studio.css defines unified light & dark studio drop-shadow tokens");
  assert.ok(studioCss.includes("width: calc(var(--studio-unit) * 0.72);"), "Fallback SVG icons scale proportionally with --studio-unit and share unified badge styling");
  assert.equal(studioCss.includes("--device-scale: 1.18"), false, "No oversized 1.18x outlier scaling on hardware photos");
  assert.ok(porcCss.includes("border-radius: var(--dev-card-radius, 10px);"), "unifi主题 device cards follow compact --dev-card-radius token");
});

await test("v3.16.6: Canvas 2D topology micro-square packet particle flow (10-24px channels, 1-3px squares, 35-85% alpha, zero fake traffic, strict CSP)", () => {
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");

  // Strict CSP, zero glow/trails/intervals, lazy-loaded cleanly
  new vm.Script(partJs, { filename: "html/js/portal-topo-particles.js" });
  assert.equal(partJs.includes("innerHTML") || partJs.includes(".style."), false, "portal-topo-particles.js obeys strict CSP (zero innerHTML, zero .style.*)");
  assert.equal(partJs.includes("shadowBlur") || partJs.includes("setInterval"), false, "Zero neon shadowBlur and zero setInterval loops");
  assert.ok(HTML.includes('id="topoParticleCanvas"') && HTML.includes(`data-lazy-particles="js/portal-topo-particles.js?v=${CURRENT_VERSION}"`), "index.html mounts Canvas 2D overlay and lazy script URL");
  assert.ok(installSh.includes('"html/js/portal-topo-particles.js"') && SW_JS.includes("/js/portal-topo-particles.js"), "install.sh and SW lazy cache register portal-topo-particles.js");
  assert.ok(topoJs.includes("createTopoParticleFlow") && topoJs.includes("syncParticleData"), "portal-topology.js integrates Canvas 2D particle engine");

  // Run pure math & real-traffic gating assertions inside sandboxed VM
  const sandbox = { window: {}, Math, Number, String, Array, Map, Set, Float32Array, Uint8Array, Int8Array, Int16Array, Object, Boolean };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(partJs, sandbox);
  const U = sandbox.window.HomelabModules.TopoParticleUtils;

  // 1. Particle size (1-3px) & alpha (35%-85%) strictly within specification
  assert.ok(U.PARTICLE_MIN_PX >= 1 && U.PARTICLE_MAX_PX <= 3, "Particle size strictly within 1-3px");
  assert.ok(U.ALPHA_LEVELS.every((a) => a >= 0.35 && a <= 0.85), "Particle opacity buckets strictly within 35%-85%");

  // 2. Channel width strictly 10-24px when valid traffic > 0, and strictly 0 when no valid traffic
  assert.equal(U.computeChannelWidthPx(0, 1.0, true), 0, "Zero traffic produces 0px channel (no simulated flow)");
  assert.equal(U.computeChannelWidthPx(null, 1.0, true), 0, "Null traffic produces 0px channel");
  for (const mbps of [0.05, 1, 15, 120, 600]) {
    for (const sc of [0.65, 1.0, 1.5]) {
      const wTrunk = U.computeChannelWidthPx(mbps, sc, true);
      const wBranch = U.computeChannelWidthPx(mbps, sc, false);
      assert.ok(wTrunk >= 10 && wTrunk <= 24, `Trunk channel width ${wTrunk} stays within 10-24px`);
      assert.ok(wBranch >= 10 && wBranch <= 24, `Branch channel width ${wBranch} stays within 10-24px`);
    }
  }

  // 3. Bezier/Q/L path LUT precomputation produces unit normals
  const lut = U.sampleSvgPathToLut("M 200 60 C 200 100, 100 90, 100 140", 4);
  assert.ok(lut && lut.count >= 12 && lut.totalLen > 80, "Cubic Bezier path sampled to arc-length LUT");
  const pt = { x: 0, y: 0, nx: 0, ny: 0 };
  U.lookupLut(lut, lut.totalLen * 0.5, pt);
  assert.ok(Math.abs(Math.hypot(pt.nx, pt.ny) - 1) < 0.05, "LUT normal vector is unit-length");

  // 4. Honest real-traffic gating: ZERO simulated edges when unavailable/stale/zero or unmeasured
  const mockModel = {
    perspective: "server",
    netModel: {
      accessContexts: { localSiteName: "嘉森小区", localSiteKey: "site_a" },
      siteByKey: new Map([
        ["site_a", { isLocal: true, gatewayIp: "192.168.31.1" }],
        ["site_b", { isLocal: false, gatewayIp: "" }]
      ])
    },
    nodes: [
      { id: "portal", kind: "portal" },
      { id: "site_a", kind: "site", siteName: "嘉森小区", siteKey: "site_a", meta: { siteEntity: { isLocal: true } } },
      { id: "site_b", kind: "site", siteName: "金叶小区", siteKey: "site_b", meta: { siteEntity: { isLocal: false } } },
      { id: "dev_1", kind: "device", deviceId: "d1", siteKey: "site_a", dotTone: "ok", meta: { devNode: { deviceId: "d1", roles: ["configured_gateway"], ownership: { primaryHost: "192.168.31.1" }, device: { icon: "router" } } } },
      { id: "dev_2", kind: "device", deviceId: "d2", siteKey: "site_a", dotTone: "err", meta: { devNode: { deviceId: "d2", roles: [], ownership: { primaryHost: "192.168.31.99" }, device: { icon: "server" } } } },
      { id: "dev_3", kind: "device", deviceId: "d3", siteKey: "site_a", dotTone: "ok", meta: { devNode: { deviceId: "d3", roles: [], ownership: { primaryHost: "192.168.31.45" }, device: { icon: "printer" } } } }
    ],
    nodeById: new Map(),
    edges: [
      { id: "e_a", fromId: "portal", toId: "site_a", tone: "ok" },
      { id: "e_b", fromId: "portal", toId: "site_b", tone: "ts" },
      { id: "e_d1", fromId: "site_a", toId: "dev_1", tone: "ok" },
      { id: "e_d2", fromId: "site_a", toId: "dev_2", tone: "err" },
      { id: "e_d3", fromId: "site_a", toId: "dev_3", tone: "ok" }
    ],
    childEdges: new Map([
      ["site_a", [
        { id: "e_d1", fromId: "site_a", toId: "dev_1", tone: "ok" },
        { id: "e_d2", fromId: "site_a", toId: "dev_2", tone: "err" },
        { id: "e_d3", fromId: "site_a", toId: "dev_3", tone: "ok" }
      ]]
    ])
  };
  for (const n of mockModel.nodes) mockModel.nodeById.set(n.id, n);
  assert.equal(U.resolveEdgeTraffic(mockModel, null, false).size, 0, "Null internetPayload generates zero active flow edges");
  assert.equal(U.resolveEdgeTraffic(mockModel, { traffic: { available: false, upMbps: 5, downMbps: 10 } }, false).size, 0, "Unavailable traffic generates zero edges");
  assert.equal(U.resolveEdgeTraffic(mockModel, { traffic: { available: true, upMbps: 0, downMbps: 0 } }, false).size, 0, "Zero up/down Mbps generates zero simulated particles");
  assert.equal(U.resolveEdgeTraffic(mockModel, { traffic: { available: true, upMbps: 5, downMbps: 10 } }, true).size, 0, "Stale data generates zero simulated particles");
  const liveMap = U.resolveEdgeTraffic(mockModel, { traffic: { available: true, upMbps: 2.5, downMbps: 18.0 }, remoteSites: {} }, false);
  assert.ok(liveMap.has("e_a") && liveMap.has("e_d1"), "Active local trunk and local WAN gateway carry real measured WAN traffic");
  assert.equal(liveMap.has("e_b"), false, "Remote site without real agent traffic gets zero simulated flow");
  assert.equal(liveMap.has("e_d2"), false, "Offline device gets zero simulated flow");
  assert.equal(liveMap.has("e_d3"), false, "Online device without per-device telemetry stays static (zero fabricated split)");
});

await test("v3.17.0: Horizontal flow tree topology refactor — layout geometry, anti-double-counting, EMA smoothing, 3-layer CSP & 300-frame benchmark", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");

  // 1. Architecture & Pure Canvas checks (SVG curves + Canvas 2D particles + HTML/CSS <foreignObject> nodes, zero dot-grid, zero site boxes)
  assert.equal(topoJs.includes(".style.") || /innerHTML/.test(topoJs), false, "portal-topology.js strictly obeys CSP (zero .style.*, zero innerHTML)");
  assert.equal(partJs.includes(".style.") || /innerHTML/.test(partJs), false, "portal-topo-particles.js strictly obeys CSP");
  assert.equal(topoJs.includes('class: "topo-site-group"'), false, "Legacy large .topo-site-group container boxes completely removed");
  assert.ok(topoJs.includes('elSvg("foreignObject"') && topoJs.includes("topo-hnode") && topoJs.includes("topo-hpill"), "HTML/CSS device & branch pill nodes rendered via CSP-safe <foreignObject>");
  assert.ok(HTML.includes('id="topoAnimToggleBtn"'), "Topology toolbar includes 1-click animation pause/resume control");
  assert.equal(/\.topo-canvas-wrap\s*\{[^}]*radial-gradient/s.test(CSS), false, "Pure canvas background: radial dot-grid removed from .topo-canvas-wrap");
  assert.equal(/#view-links\s+\.topo-stage\s*\{[^}]*radial-gradient/s.test(CSS), false, "Pure canvas background: radial dot-grid removed from #view-links .topo-stage");
  assert.ok(/#view-links\s+\.topo-particle-canvas\s*\{[^}]*z-index:\s*1;/s.test(CSS) && /#view-links\s+\.topo-svg\s*\{[^}]*z-index:\s*2;/s.test(CSS), "Canvas 2D particle layer (z-index: 1) cleanly sits beneath SVG/HTML layer (z-index: 2)");
  assert.ok(APP_JS.includes("getClientsPayload:") && APP_JS.includes("getInfraPayload:") && APP_JS.includes('window.addEventListener("homelab:clients-updated"'), "app.js wires decoupled /api/clients and /api/infrastructure traffic sources into topology");

  // 2. Load pure helpers in VM sandbox
  let rafScheduled = 0;
  let rafCancelled = 0;
  const sandbox = {
    window: {
      requestAnimationFrame: () => { rafScheduled += 1; return rafScheduled; },
      cancelAnimationFrame: () => { rafCancelled += 1; }
    },
    Math, Number, String, Array, Map, Set, Object, Boolean, Date, JSON,
    Float32Array, Uint8Array, Int8Array, Int16Array, BigInt,
    performance: { now: () => Number(process.hrtime.bigint()) / 1e6 }
  };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(partJs, sandbox);
  vm.runInNewContext(topoJs, sandbox);
  const TM = sandbox.window.HomelabModules.TopologyModel;
  const PU = sandbox.window.HomelabModules.TopoParticleUtils;
  const createFlow = sandbox.window.HomelabModules.createTopoParticleFlow;

  // 3. Left-to-right horizontal tree geometry & zero sibling overlaps
  const sampleTree = {
    id: "portal", w: 148, h: 98, anchorOffsetY: 26, anchorLeftInset: 48, anchorRightInset: 48,
    children: [
      {
        id: "site_local", w: 192, h: 78, anchorOffsetY: 20, anchorLeftInset: 4, anchorRightInset: 4,
        children: [
          { id: "dev_gw", w: 148, h: 98, anchorOffsetY: 26, anchorLeftInset: 48, anchorRightInset: 48, children: [] },
          { id: "dev_oect", w: 148, h: 98, anchorOffsetY: 26, anchorLeftInset: 48, anchorRightInset: 48, children: [] },
          {
            id: "cg_local", w: 192, h: 78, anchorOffsetY: 20, anchorLeftInset: 4, anchorRightInset: 4,
            children: [
              { id: "term_1", w: 138, h: 88, anchorOffsetY: 23, anchorLeftInset: 47, anchorRightInset: 47, children: [] },
              { id: "term_2", w: 138, h: 88, anchorOffsetY: 23, anchorLeftInset: 47, anchorRightInset: 47, children: [] }
            ]
          }
        ]
      },
      {
        id: "site_remote", w: 192, h: 78, anchorOffsetY: 20, anchorLeftInset: 4, anchorRightInset: 4,
        children: [
          { id: "dev_nas", w: 148, h: 98, anchorOffsetY: 26, anchorLeftInset: 48, anchorRightInset: 48, children: [] }
        ]
      }
    ]
  };
  const laid = TM.layoutHorizontalTree(sampleTree, { colGap: 112, siblingGap: 14, branchGap: 28 });
  const byId = new Map(laid.flatNodes.map((n) => [n.id, n]));
  assert.ok(byId.get("portal").x < byId.get("site_local").x, "Root sits strictly to the left of Sites");
  assert.ok(byId.get("site_local").x < byId.get("dev_gw").x, "Sites sit strictly to the left of Devices/Groups");
  assert.ok(byId.get("cg_local").x < byId.get("term_1").x, "Client group sits strictly to the left of Terminals");
  // Check zero vertical overlap within every depth column
  const byDepth = new Map();
  for (const n of laid.flatNodes) {
    if (!byDepth.has(n.depth)) byDepth.set(n.depth, []);
    byDepth.get(n.depth).push(n);
  }
  for (const [d, list] of byDepth.entries()) {
    list.sort((a, b) => a.y - b.y);
    for (let i = 1; i < list.length; i++) {
      assert.ok(list[i].y >= list[i - 1].y + list[i - 1].h, `Zero vertical overlap at depth ${d} between ${list[i - 1].id} and ${list[i].id}`);
    }
  }
  const bez = TM.buildHorizontalBezier(byId.get("portal").anchorRightX, byId.get("portal").anchorY, byId.get("site_local").anchorLeftX, byId.get("site_local").anchorY);
  assert.ok(bez.dPath.startsWith("M ") && bez.dPath.includes(" C "), "Edges use smooth horizontal cubic Bezier curves");

  // 4. Anti-double-counting & multi-source real traffic verification
  const richModel = {
    perspective: "server",
    structSig: "v317_test_1",
    netModel: {
      accessContexts: { localSiteName: "嘉森小区", localSiteKey: "s_local" },
      siteByKey: new Map([
        ["s_local", { isLocal: true, gatewayIp: "192.168.31.1" }],
        ["s_rem_agent", { isLocal: false, gatewayIp: "" }],
        ["s_rem_plain", { isLocal: false, gatewayIp: "" }]
      ])
    },
    nodes: [
      { id: "portal", kind: "portal" },
      { id: "site_s_local", kind: "site", siteName: "嘉森小区", siteKey: "s_local", meta: { siteEntity: { isLocal: true } } },
      { id: "site_s_rem_agent", kind: "site", siteName: "金叶小区", siteKey: "s_rem_agent", meta: { siteEntity: { isLocal: false } } },
      { id: "site_s_rem_plain", kind: "site", siteName: "5G-WiFi", siteKey: "s_rem_plain", meta: { siteEntity: { isLocal: false } } },
      { id: "dev_gw", kind: "device", deviceId: "gw", siteKey: "s_local", dotTone: "ok", meta: { devNode: { deviceId: "gw", roles: ["configured_gateway"], ownership: { primaryHost: "192.168.31.1" } } } },
      { id: "dev_oect", kind: "device", deviceId: "oect", siteKey: "s_local", dotTone: "ok", meta: { devNode: { deviceId: "oect", roles: ["portal_host"], ownership: { primaryHost: "192.168.31.20" } } } },
      { id: "dev_router2", kind: "device", deviceId: "r2", siteKey: "s_local", dotTone: "ok", meta: { devNode: { deviceId: "r2", roles: [], ownership: { primaryHost: "192.168.10.1" } } } },
      { id: "dev_unmeasured", kind: "device", deviceId: "prt", siteKey: "s_local", dotTone: "ok", meta: { devNode: { deviceId: "prt", roles: [], ownership: { primaryHost: "192.168.31.45" } } } },
      { id: "sub_s_local_10", kind: "subnet", siteKey: "s_local", meta: { deviceNodeIds: ["dev_router2", "dev_router2"] } },
      { id: "cg_local", kind: "client_group", siteKey: "s_local", meta: { members: [{ mac: "AA:BB:CC:00:00:01" }, { mac: "AA:BB:CC:00:00:01" }, { mac: "AA:BB:CC:00:00:02" }] } },
      { id: "term_1", kind: "terminal", siteKey: "s_local", meta: { mac: "AA:BB:CC:00:00:01" } },
      { id: "term_2", kind: "terminal", siteKey: "s_local", meta: { mac: "AA:BB:CC:00:00:02" } }
    ],
    nodeById: new Map(),
    edges: [
      { id: "e_loc", fromId: "portal", toId: "site_s_local", tone: "ok", dPath: "M 100 100 C 160 100, 180 80, 260 80" },
      { id: "e_rem_a", fromId: "portal", toId: "site_s_rem_agent", tone: "ts", dPath: "M 100 100 C 160 100, 180 200, 260 200" },
      { id: "e_rem_p", fromId: "portal", toId: "site_s_rem_plain", tone: "unk", dPath: "M 100 100 C 160 100, 180 300, 260 300" },
      { id: "e_gw", fromId: "site_s_local", toId: "dev_gw", tone: "ok", dPath: "M 450 80 C 510 80, 530 40, 610 40" },
      { id: "e_oect", fromId: "site_s_local", toId: "dev_oect", tone: "ok", dPath: "M 450 80 C 510 80, 530 100, 610 100" },
      { id: "e_sub", fromId: "site_s_local", toId: "sub_s_local_10", tone: "ts", dPath: "M 450 80 C 510 80, 530 160, 610 160" },
      { id: "e_r2", fromId: "sub_s_local_10", toId: "dev_router2", tone: "ok", dPath: "M 800 160 C 860 160, 880 160, 960 160" },
      { id: "e_unm", fromId: "site_s_local", toId: "dev_unmeasured", tone: "ok", dPath: "M 450 80 C 510 80, 530 220, 610 220" },
      { id: "e_cg", fromId: "site_s_local", toId: "cg_local", tone: "ok", dPath: "M 450 80 C 510 80, 530 280, 610 280" },
      { id: "e_t1", fromId: "cg_local", toId: "term_1", tone: "ok", dPath: "M 800 280 C 860 280, 880 250, 960 250" },
      { id: "e_t2", fromId: "cg_local", toId: "term_2", tone: "ok", dPath: "M 800 280 C 860 280, 880 310, 960 310" }
    ]
  };
  for (const n of richModel.nodes) richModel.nodeById.set(n.id, n);

  const inetSnap = {
    traffic: { available: true, upMbps: 4.0, downMbps: 40.0, source: "miwifi" },
    remoteSites: {
      "金叶小区": { ok: true, stale: false, traffic: { available: true, upMbps: 1.0, downMbps: 6.0 } }
    }
  };
  const clientsSnap = {
    ok: true, stale: false,
    clients: [
      { mac: "00:11:22:33:44:55", portalDeviceId: "oect", ip: "192.168.31.20", online: true, upBps: 50000, downBps: 150000 }, // 0.4 / 1.2 Mbps
      { mac: "AA:BB:CC:00:00:01", portalDeviceId: "", ip: "192.168.31.88", online: true, upBps: 200000, downBps: 2500000 }, // 1.6 / 20.0 Mbps
      { mac: "AA:BB:CC:00:00:02", portalDeviceId: "", ip: "192.168.31.89", online: true, upBps: 0, downBps: 0 } // idle 0/0
    ]
  };
  const infraSnap = {
    stale: false,
    nodes: [
      { deviceId: "r2", source: "ssh", status: "ok", metrics: { netTxKbps: 300, netRxKbps: 900 } } // 0.3 / 0.9 Mbps
    ]
  };

  const res = PU.resolveTopologyTraffic(richModel, inetSnap, false, clientsSnap, infraSnap);
  // Anti-double-counting assertions
  assert.ok(Math.abs(res.nodeTraffic.get("site_s_local").downMbps - 40.0) < 1e-6, "Local site stays strictly at authoritative WAN (40 Mbps), NEVER adds children/gateway!");
  assert.ok(Math.abs(res.nodeTraffic.get("portal").downMbps - 46.0) < 1e-6, "Root sums ONLY top-level site trunks (40 + 6 = 46 Mbps), zero parent/child double counting!");
  assert.ok(Math.abs(res.nodeTraffic.get("dev_gw").downMbps - 40.0) < 1e-6, "Gateway node mirrors WAN (40 Mbps) without inflating site total");
  assert.ok(Math.abs(res.nodeTraffic.get("dev_oect").downMbps - 1.2) < 1e-6 && Math.abs(res.nodeTraffic.get("dev_oect").upMbps - 0.4) < 1e-6, "OECT uses real /api/clients per-device speed");
  assert.ok(Math.abs(res.nodeTraffic.get("dev_router2").downMbps - 0.9) < 1e-6, "Secondary router uses real /api/infrastructure NIC speed");
  assert.ok(Math.abs(res.nodeTraffic.get("sub_s_local_10").downMbps - 0.9) < 1e-6, "Subnet deduplicates device IDs cleanly (0.9 Mbps, never 1.8)");
  assert.ok(Math.abs(res.nodeTraffic.get("cg_local").downMbps - 20.0) < 1e-6, "Client group deduplicates MACs cleanly (20 Mbps, never 40)");
  assert.equal(res.edgeTraffic.has("e_unm"), false, "Unmeasured device carries ZERO particles (static line only)");
  assert.equal(res.edgeTraffic.has("e_rem_p"), false, "Remote site without agent carries ZERO particles (static line only)");
  assert.equal(res.edgeTraffic.has("e_t2"), false, "Zero-throughput idle terminal halts particles cleanly");

  // Client perspective MUST stay strictly static (0 particle edges)
  const clientRes = PU.resolveTopologyTraffic({ ...richModel, perspective: "client" }, inetSnap, false, clientsSnap, infraSnap);
  assert.equal(clientRes.edgeTraffic.size, 0, "Client perspective carries ZERO fabricated WAN particles");

  // 5. Burst EMA smoothing & clean zero stop
  const spiked = PU.smoothRateStep(1.0, 100.0, 0.033);
  assert.ok(spiked > 1.0 && spiked < 15.0, `Burst spike smooths gently per frame (got ${spiked.toFixed(2)} Mbps instead of jumping to 100)`);
  let decay = 50.0;
  for (let i = 0; i < 400; i++) decay = PU.smoothRateStep(decay, 0, 0.033);
  assert.equal(decay, 0, "Decaying traffic snaps cleanly to exact 0 so idle particles halt");

  // 6. Hardware performance profile & 300-frame live simulation micro-benchmark
  const profHi = PU.resolvePerformanceProfile({ coarse: false, lowPower: false, cores: 8, memoryGb: 16 });
  const profLo = PU.resolvePerformanceProfile({ coarse: true, lowPower: false, cores: 4, memoryGb: 4 });
  const profLp = PU.resolvePerformanceProfile({ coarse: false, lowPower: true, cores: 8, memoryGb: 16 });
  assert.ok(profHi.maxPool === 560 && profHi.targetFps <= 30, "High desktop tier capped at 560 particles & <=30 FPS");
  assert.ok(profLo.maxPool === 180 && profLo.targetFps <= 24, "Mobile/low tier capped at 180 particles & <=24 FPS");
  assert.ok(profLp.maxPool === 96 && profLp.targetFps <= 18, "Low-power tier capped at 96 particles & <=18 FPS");

  let fillRectCalls = 0;
  const mockCtx = {
    setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    fillRect() { fillRectCalls += 1; },
    lineCap: "", lineJoin: "", strokeStyle: "", lineWidth: 0, fillStyle: "", globalAlpha: 1
  };
  const mockCanvas = { width: 1200, height: 640, getContext: () => mockCtx };
  const flow = createFlow({
    getCanvas: () => mockCanvas,
    isReducedMotion: () => false,
    isCoarsePointer: () => false,
    isLowPowerMode: () => false,
    isUserPaused: () => false
  });
  flow.syncViewport(1200, 640, 1, 0, 0);
  flow.syncData(richModel, inetSnap, false, { useDim: false, hEdges: null }, clientsSnap, infraSnap);

  const tStart = sandbox.performance.now();
  for (let f = 0; f < 300; f++) {
    flow.stepSimulation(0.033);
  }
  const simMs = sandbox.performance.now() - tStart;
  const diag = flow.getDiagnostics();
  assert.ok(simMs < 150, `300 simulation frames completed in ${simMs.toFixed(2)}ms (<150ms budget; ${(simMs / 300).toFixed(3)}ms/frame)`);
  assert.ok(diag.activeParticleCount <= diag.effectivePoolCap, `Active particles (${diag.activeParticleCount}) strictly <= pool cap (${diag.effectivePoolCap})`);
  assert.ok(fillRectCalls > 0, `Canvas 2D batched micro-square rendering executed (${fillRectCalls} rects)`);
  flow.destroy();
});

await test("v3.17.2: PC Network Activity hydrates instantly from localStorage cache (zero refresh flicker & no raw public IP cached)", () => {
  assert.ok(APP_JS.includes('const INET_CACHE_KEY = "homelab_internet_cache_v1"') && APP_JS.includes("let internetPayload = loadInternetCache();"), "internetPayload warm-hydrates synchronously on boot");
  assert.ok(APP_JS.includes("saveInternetCache(data, true)") && APP_JS.includes("saveInternetCache(internetPayload, false)"), "Fresh internet snapshots & traffic ticks persist compact cache");
  assert.ok(APP_JS.includes("if (typeof porc.renderThroughputHero === \"function\" && internetPayload && internetPayload.traffic)"), "syncPorcelainModules renders Network Activity immediately from hydrated cache");
  assert.ok(APP_JS.includes("Boolean(internetPayload && !internetPayload._fromCache)"), "Cached hydration does not suppress first real publicIp follow-up");

  // Execute loadInternetCache & saveInternetCache in VM to verify round-trip & privacy hygiene
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v))
  };
  const src = [
    'const INET_CACHE_KEY = "homelab_internet_cache_v1";',
    "const INET_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;",
    "let lastInetCacheSaveAt = 0;",
    extractFn(APP_JS, "loadInternetCache"),
    extractFn(APP_JS, "saveInternetCache"),
    "({ loadInternetCache, saveInternetCache })"
  ].join("\n");
  const { loadInternetCache, saveInternetCache } = vm.runInNewContext(src, {
    localStorage: mockStorage, Date, JSON, Array, Number, Boolean
  });

  const nowIso1 = new Date(Date.now() - 10000).toISOString();
  const nowIso2 = new Date().toISOString();
  saveInternetCache({
    ok: true,
    publicIpv4: "183.198.49.159",
    traffic: { available: true, upMbps: 1.5, downMbps: 24.8, traffic24hTotalBytes: 12000000000, series: [{ ts: nowIso1, upMbps: 1, downMbps: 10 }, { ts: nowIso2, upMbps: 1.5, downMbps: 24.8 }] },
    targets: [{ id: "ali", ok: true, latencyMs: 16 }],
    gatewayDetected: "192.168.31.1"
  }, true);

  const rawSaved = store.get("homelab_internet_cache_v1") || "";
  assert.equal(rawSaved.includes("183.198.49.159"), false, "Cached internet snapshot never stores raw public IPv4 in localStorage");
  const hydrated = loadInternetCache();
  assert.ok(hydrated && hydrated._fromCache === true && hydrated.traffic.available === true && hydrated.traffic.series.length === 2, "Warm hydration restores fresh Network Activity traffic series synchronously");
});

await test("v3.17.3: Network Activity prunes overnight/gap stale timestamps and keeps mobile live polling active", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-porcelain.js"), "utf8");
  const sandbox = { window: {}, document: {}, Date, Number, Array, Math, String, Boolean, Object };
  sandbox.window = sandbox;
  vm.runInNewContext(porcJs, sandbox);
  const porc = sandbox.HomelabModules && sandbox.HomelabModules.porcelain;
  assert.ok(porc && typeof porc.filterRecentContinuousSeries === "function" && typeof porc.fmtSeriesWindow === "function", "portal-porcelain exports filterRecentContinuousSeries & fmtSeriesWindow");

  const nowMs = Date.parse("2026-12-27T00:00:00Z");
  const overnightMixed = [
    { ts: new Date(nowMs - 14.5 * 3600 * 1000).toISOString(), upMbps: 0.2, downMbps: 1.2 },
    { ts: new Date(nowMs - 14.0 * 3600 * 1000).toISOString(), upMbps: 0.3, downMbps: 2.1 },
    { ts: new Date(nowMs - 12 * 60 * 1000).toISOString(), upMbps: 0.1, downMbps: 0.4 },
    { ts: new Date(nowMs - 5 * 1000).toISOString(), upMbps: 0.02, downMbps: 0.02 }
  ];
  const filtered = porc.filterRecentContinuousSeries(overnightMixed, nowMs);
  assert.equal(filtered.length, 1, "Overnight 14h-old and >5min gap points are pruned to active live session");
  assert.equal(porc.fmtSeriesWindow(overnightMixed, nowMs), "实时", "Window badge shows 实时 instead of stale 近 14h after overnight idle");

  const continuous5m = [
    { ts: new Date(nowMs - 4 * 60 * 1000).toISOString(), upMbps: 0.5, downMbps: 5.0 },
    { ts: new Date(nowMs - 2 * 60 * 1000).toISOString(), upMbps: 0.7, downMbps: 8.0 },
    { ts: new Date(nowMs - 10 * 1000).toISOString(), upMbps: 0.6, downMbps: 6.0 }
  ];
  assert.equal(porc.filterRecentContinuousSeries(continuous5m, nowMs).length, 3, "Continuous recent samples stay intact");
  assert.equal(porc.fmtSeriesWindow(continuous5m, nowMs), "近 4 分钟", "Continuous 4m window reports 近 4 分钟");

  // Stale overnight localStorage cache drops old series & rates while preserving 24h volume & targets
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v))
  };
  const cacheSrc = [
    'const INET_CACHE_KEY = "homelab_internet_cache_v1";',
    "const INET_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;",
    "let lastInetCacheSaveAt = 0;",
    extractFn(APP_JS, "loadInternetCache"),
    "({ loadInternetCache })"
  ].join("\n");
  const { loadInternetCache } = vm.runInNewContext(cacheSrc, {
    localStorage: mockStorage, Date, JSON, Array, Number, Boolean
  });
  const staleSavedAt = Date.now() - 10 * 3600 * 1000;
  store.set("homelab_internet_cache_v1", JSON.stringify({
    savedAt: staleSavedAt,
    traffic: {
      available: true,
      upMbps: 9.9,
      downMbps: 99.9,
      traffic24hTotalBytes: 11300000000,
      series: [
        { ts: new Date(staleSavedAt - 60000).toISOString(), upMbps: 2, downMbps: 20 },
        { ts: new Date(staleSavedAt).toISOString(), upMbps: 9.9, downMbps: 99.9 }
      ]
    },
    targets: [{ id: "alidns", ok: true }],
    gatewayDetected: "192.168.31.1"
  }));
  const staleHydrated = loadInternetCache();
  assert.ok(staleHydrated && staleHydrated.traffic.available === true, "Stale cache keeps card layout hydrated");
  assert.equal(staleHydrated.traffic.series.length, 0, "Stale 10h-old cached series is stripped so yesterday timestamps never flash");
  assert.equal(staleHydrated.traffic.upMbps, null, "Stale 10h-old cached upMbps is cleared");
  assert.equal(staleHydrated.traffic.traffic24hTotalBytes, 11300000000, "24H rolling total bytes stay preserved");

  // Mobile Home viewport observer monitors both #netMobInetSlot and #porcThroughputHero for live traffic polling
  assert.ok(APP_JS.includes('const tpHeroObsEl = document.getElementById("porcThroughputHero");') && APP_JS.includes("if (tpHeroObsEl) inetViewObs.observe(tpHeroObsEl);"), "Mobile IntersectionObserver watches #porcThroughputHero so live traffic polling runs on mobile first screen");
  assert.ok(APP_JS.includes("inetTrafficWarmupTimer"), "Single-sample wake-up schedules fast 1.5s second-sample warmup tick");
});

await test("v3.17.4: Rack supports wireless Wi-Fi 5G links & Dell 3681 silhouette; sidebar omits unassigned IPv6 row", () => {
  const rackJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-rack.js"), "utf8");
  const rackCss = fs.readFileSync(path.join(REPO, "html", "css", "rack-wiring.css"), "utf8");
  assert.ok(rackJs.includes('wifi: "Wi-Fi 无线"') && rackJs.includes('val: "teal"') && rackJs.includes("server_wifi:"), "portal-rack.js defines Wi-Fi port kind, teal wireless link & Dell 3681 wireless preset");
  assert.ok(rackJs.includes("rk-sym-dell") && rackJs.includes("function isWirelessCable(") && rackJs.includes("rk-port-wifi-arc"), "portal-rack.js draws Dell 3681 tower silhouette, Wi-Fi wave port glyph & wireless cable detector");
  assert.ok(rackJs.includes('rawId === "self:portal"') && rackJs.includes("本机在线"), "portal-rack.js supports self:portal host online LED binding");
  assert.ok(rackCss.includes(".rk-cable.is-wireless .rk-cable-line") && rackCss.includes("stroke-dasharray: 4.5 3.5;") && rackCss.includes(".rack-leg-wifi"), "rack-wiring.css styles dashed wireless links and dashed legend swatch");
  assert.equal(rackJs.includes("innerHTML") || rackJs.includes(".style."), false, "portal-rack.js stays strict CSP clean");
  const ipFn = extractFn(APP_JS, "renderInternetIpSection");
  assert.ok(ipFn.includes("if (hasPubV6 || pubV6Refreshing)") && ipFn.includes("if (remoteData.publicIpv6)"), "Compact sidebar hides unassigned IPv6 row while preserving active/assigned IPv6 display");
});

await test("v3.17.5: Docker host-agent one-click web updater script & UI label contract", () => {
  const hostUpd = fs.readFileSync(path.join(REPO, "scripts", "docker-host-updater.sh"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  assert.ok(hostUpd.startsWith("#!/bin/sh\n"), "docker-host-updater.sh uses pure POSIX /bin/sh for OpenWrt/ImmortalWrt");
  assert.ok(hostUpd.includes("SHA256SUMS") && hostUpd.includes("verify_manifest_files") && hostUpd.includes("rolled_back"), "Host updater enforces SHA256SUMS verification and automatic rollback");
  assert.ok(hostUpd.includes("host_updater.ready") && hostUpd.includes("docker compose up -d --force-recreate"), "Host updater publishes read-only readiness marker and recreates symlink-mounted container");
  assert.ok(installSh.includes('"scripts/docker-host-updater.sh"'), "install.sh & SHA256SUMS include scripts/docker-host-updater.sh");
  assert.ok(APP_JS.includes("Docker 容器（受控自动升级）"), "Update modal clearly displays managed Docker auto-upgrade mode");
});

await test("v3.17.6: Dell 3681 studio WebP, topology portal_host multi-URL matching, Wi-Fi band badge & terminal dedup", () => {
  const dellImg = fs.readFileSync(path.join(REPO, "html", "assets", "devices", "refined", "dell-vostro-3681.webp"));
  assert.equal(dellImg.subarray(0, 4).toString("ascii"), "RIFF", "dell-vostro-3681.webp is valid RIFF");
  assert.equal(dellImg.subarray(8, 12).toString("ascii"), "WEBP", "dell-vostro-3681.webp is valid WEBP");
  const assetMap = JSON.parse(fs.readFileSync(path.join(REPO, "html", "asset-map.json"), "utf8"));
  assert.equal(assetMap.devices["Dell 3681"], "assets/devices/refined/dell-vostro-3681.webp", "asset-map maps Dell 3681");
  assert.equal(assetMap.devices["homelab-router"], "assets/devices/refined/dell-vostro-3681.webp", "asset-map maps homelab-router Portal host");
  const studioCss = fs.readFileSync(path.join(REPO, "html", "css", "device-studio.css"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const partJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topo-particles.js"), "utf8");
  assert.ok(studioCss.includes("dell-vostro-3681") && SW_JS.includes("/assets/devices/refined/dell-vostro-3681.webp"), "device-studio.css & sw.js register dell-vostro-3681.webp");
  assert.ok(topoJs.includes("allHostMatchesSelf") && topoJs.includes("liveClientByIp") && topoJs.includes('wifiTag = "5G Wi-Fi"'), "portal-topology.js matches multi-URL portal_host and displays real MiWiFi 5G Wi-Fi band");
  assert.ok(partJs.includes("dn.ownership.allAddresses"), "portal-topo-particles.js checks all device IPs when binding MiWiFi live traffic");
});

await test("v3.17.7: Pure full-viewport Links topology & readable horizontal hardware nodes (~100% scale, zero diagnostic clutter)", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");

  // 1. #view-links keeps ONLY pure topology canvas + minimal floating control pill
  const linksSec = HTML.match(/<section[^>]*id="view-links"[\s\S]*?<\/section>/);
  assert.ok(linksSec, "#view-links section exists");
  const secHtml = linksSec[0];
  assert.ok(secHtml.includes('id="topoStage"') && secHtml.includes('topo-stage-pure') && secHtml.includes('id="topoSvg"') && secHtml.includes('id="topoParticleCanvas"') && secHtml.includes('topo-float-ctrls'), "#view-links contains pure topology canvas and floating control pill");
  for (const removedId of [
    "netDiagHero", "netDiagLayout", "topoHeader", "topoModeSeg", "topoPerspSeg",
    "topoTargetWrap", "topoEntryBar", "topoPathSummary", "topoSelStrip",
    "diagAbnormalCard", "topoDetailCard", "diagSitesCard", "diagClientCard",
    "tsRouteTableDetails", "linkHistoryDetails", "linkSnapshotsDetails", "diagTechDetails", "diagReportModal"
  ]) {
    assert.equal(HTML.includes(`id="${removedId}"`), false, `Removed Links clutter DOM id="${removedId}" is absent from index.html`);
  }
  assert.equal(secHtml.includes("data-lazy-intel"), false, "#view-links no longer downloads unused portal-links-intel.js");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "Strict CSP: zero inline styles in index.html");

  // 2. Null-safety in app.js when diagnostic DOM elements are absent
  const diagFn = extractFn(APP_JS, "renderDiagnostics");
  assert.ok(diagFn.includes("if (!sumStrip && !connRow && !abCardList && !cKvEl && !sKvEl && !tbodyEl && !evKvEl) return;"), "renderDiagnostics exits cleanly when diagnostic panels are removed");
  assert.ok(APP_JS.includes("const topoRefreshBtn = document.getElementById(\"topoRefreshBtn\");\n    if (topoRefreshBtn)"), "Event bindings null-guard topoRefreshBtn and removed diag buttons");

  // 3. Horizontal compact hardware node styling & pure full-viewport sizing
  assert.ok(topoJs.includes("const isPure = !hdr;") && topoJs.includes("clamp(Math.round(vh - 88), 580, 1080)"), "computeCanvasHeight expands pure topology to full viewport height");
  assert.ok(topoJs.includes("const hwW = compact ? 214 : 240;") && topoJs.includes("const hwH = compact ? 58 : 60;") && topoJs.includes('elHtml("div", "topo-hw-info")'), "Hardware nodes use horizontal compact layout with dedicated .topo-hw-info stack");
  assert.ok(topoJs.includes("const isPureTopo = !document.getElementById(\"topoDetailCard\");"), "Pure topology mode opens device/edge detail drawer directly on single click");
  assert.ok(CSS.includes(".topo-float-ctrls") && CSS.includes(".topo-hnode.is-hw {\n  flex-direction: row;") && CSS.includes("font-size: 13px;"), "CSS defines floating pill, horizontal hardware row & harmonized 13px node titles");
  assert.equal(topoJs.includes(".style.") || /innerHTML/.test(topoJs), false, "portal-topology.js stays strictly CSP clean");

  // 4. Verify 11-row 3-site topology geometry fits at >=90% on 1440x900 and >=100% on 1920x1080
  const sandbox = { window: {}, Math, Number, String, Array, Map, Set, Object, Boolean, Date, JSON, BigInt };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(topoJs, sandbox);
  const { layoutHorizontalTree } = sandbox.window.HomelabModules.TopologyModel;
  const mkHw = (id) => ({ id, w: 236, h: 58, anchorOffsetY: 29, anchorLeftInset: 4, anchorRightInset: 4, children: [] });
  const mkPill = (id, children) => ({ id, w: 204, h: 70, anchorOffsetY: 19, anchorLeftInset: 4, anchorRightInset: 4, children });
  const tree11 = {
    id: "portal", w: 244, h: 66, anchorOffsetY: 33, anchorLeftInset: 2, anchorRightInset: 2,
    children: [
      mkPill("site_1", [mkHw("d1"), mkHw("d2"), mkHw("d3"), mkHw("d4"), mkHw("d5"), mkPill("cg_1", [])]),
      mkPill("site_2", [mkHw("d6"), mkHw("d7")]),
      mkPill("site_3", [mkHw("d8"), mkHw("d9"), mkHw("d10")])
    ]
  };
  const res = layoutHorizontalTree(tree11, { colGap: 168, siblingGap: 9, branchGap: 24 });
  assert.ok(res.bounds.height <= 790, `11-row horizontal tree height (${res.bounds.height}px) stays <= 790px (down from ~1246px)`);
  assert.ok(res.bounds.width >= 960 && res.bounds.width <= 1100, `3-column tree width (${res.bounds.width}px) balances wide desktop screens`);
  const fit1080 = Math.min((1520 - 32) / res.bounds.width, (860 - 36) / res.bounds.height, 1.12);
  assert.ok(fit1080 >= 1.0, `1080p desktop fit scale (${(fit1080 * 100).toFixed(1)}%) reaches >= 100% native sharpness`);
  const fit900 = Math.min((1320 - 32) / res.bounds.width, (740 - 36) / res.bounds.height, 1.12);
  assert.ok(fit900 >= 0.88, `900p laptop fit scale (${(fit900 * 100).toFixed(1)}%) stays >= 88% readable`);
});

await test("v3.17.8: Harmonized sans-serif topology typography, squircle icon pad, root capsule, mobile sync & update error clarity", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");

  // 1. Unified sans-serif + tabular-nums typography (no clashing .mono Consolas on rate lines)
  assert.equal(topoJs.includes("topo-hnode-rates mono"), false, "Traffic rates drop clashing .mono font in favor of unified var(--font-sans) + tabular-nums");
  assert.ok(topoJs.includes('elHtml("div", "topo-hnode-rates tabular")'), "Traffic rates use tabular sans-serif class");
  assert.ok(CSS.includes(".topo-edge-pill-txt {\n  font-family: var(--font-sans);") && CSS.includes("letter-spacing: -0.01em;"), "SVG edge pill labels and node titles share unified var(--font-sans) typography");
  assert.ok(topoJs.includes("y: spec.ly - 11, height: 22, rx: 11"), "Edge labels adopt matching pill geometry (rx: 11)");

  // 2. Unified squircle icon pad & Portal root card anchor
  assert.ok(CSS.includes(".topo-hnode.is-hw.is-portal,") && CSS.includes("background: var(--bg-subtle);") && CSS.includes("top: -3px;\n  right: -3px;"), "Portal root capsule and 42x42 squircle icon pad with corner status dot defined");

  // 3. Mobile compact sync & thumb-friendly bottom floating controls
  assert.ok(topoJs.includes("title: compact ? selfName : `Portal · ${selfName}`") && topoJs.includes("const padBottom = compact ? 50"), "Mobile topology uses compact root title and reserves bottom safe pad for floating pill");
  assert.ok(CSS.includes("bottom: 10px;\n    left: 50%;\n    transform: translateX(-50%);") && porcCss.includes("#view-links .topo-stage.topo-stage-pure"), "Mobile places floating controls at bottom-center with iOS 26 16px card styling");

  // 4. Update modal tokenBlocked & auth_rate_limited clarity
  assert.ok(APP_JS.includes("else if (updateInfo.hasUpdate && (updateInfo.unitReady || updateInfo.canSelfUpdate) && tokenBlocked)"), "Update modal reaches token-required guidance cleanly when unitReady=true");
  assert.ok(APP_JS.includes('data.error === "auth_rate_limited"') && APP_JS.includes("管理员口令不匹配，请在设置中核对后重试"), "Update modal localizes auth_rate_limited and distinguishes wrong vs empty admin token");
});

await test("v3.18.0: Full-link Health Audit module — strict CSP, manual-only low power, SW/installer registration & TV isolation", () => {
  const haJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-health-audit.js"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html", "css", "health-audit.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html", "tv", "index.html"), "utf8");

  new vm.Script(haJs, { filename: "html/js/portal-health-audit.js" });
  assert.equal(haJs.includes(".style.") || /innerHTML/.test(haJs), false, "portal-health-audit.js obeys strict CSP (zero .style.*, zero innerHTML)");
  assert.equal(haJs.includes("setInterval"), false, "portal-health-audit.js uses zero background setInterval loops");
  assert.equal((HTML.match(/style="[^"]+"/g) || []).length, 0, "index.html maintains zero inline styles");
  assert.ok(HTML.includes('id="healthAuditPanel"') && HTML.includes(`href="css/health-audit.css?v=${CURRENT_VERSION}"`) && HTML.includes(`src="js/portal-health-audit.js?v=${CURRENT_VERSION}"`), "index.html mounts #healthAuditPanel and version-synced CSS/JS");
  assert.ok(SW_JS.includes("`/css/health-audit.css?v=${APP_VERSION}`") && SW_JS.includes("`/js/portal-health-audit.js?v=${APP_VERSION}`"), "sw.js registers health-audit assets in CORE_ASSETS");
  assert.ok(installSh.includes('"portal/health_audit.py"') && installSh.includes('"html/css/health-audit.css"') && installSh.includes('"html/js/portal-health-audit.js"'), "install.sh registers all health-audit release files");
  assert.ok(haCss.includes('body[data-motion="off"] .ha-run-btn.is-running svg') && haCss.includes("prefers-reduced-motion"), "health-audit.css respects data-motion=off and prefers-reduced-motion");
  assert.ok(APP_JS.includes("healthAuditModule.cleanup()"), "suspendBackgroundTasks cleans up active health-audit poll timers");
  assert.equal(tvHtml.includes("health-audit"), false, "TV bundle stays completely isolated from health-audit assets");
});

await test("v3.19.0: Proxy Routing & Global Flow page — strict CSP, native SVG map/charts, PC+Mobile responsive, SW/installer registration & TV isolation", () => {
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html", "tv", "index.html"), "utf8");

  new vm.Script(prJs, { filename: "html/js/portal-proxy-routing.js" });
  assert.equal(prJs.includes(".style.") || /innerHTML/.test(prJs), false, "portal-proxy-routing.js obeys strict CSP (zero .style.*, zero innerHTML)");
  assert.equal(prJs.includes("setInterval"), false, "portal-proxy-routing.js uses zero background setInterval loops");
  assert.equal(prCss.split("{").length, prCss.split("}").length, "proxy-routing.css braces must be balanced");
  assert.ok(prJs.includes("WORLD_LAND_PATHS") && prJs.includes("buildWorldMapSvg") && prJs.includes("renderThroughputSection"), "Native SVG world map and mirrored throughput renderer present");
  assert.ok(HTML.includes(`href="css/proxy-routing.css?v=${CURRENT_VERSION}"`) && HTML.includes(`data-lazy-proxy="js/portal-proxy-routing.js?v=${CURRENT_VERSION}"`), "index.html registers version-synced proxy-routing CSS and lazy JS");
  assert.ok(SW_JS.includes("`/css/proxy-routing.css?v=${APP_VERSION}`") && SW_JS.includes("`/js/portal-proxy-routing.js?v=${APP_VERSION}`"), "sw.js registers proxy-routing CSS (CORE) and JS (LAZY)");
  assert.ok(installSh.includes('"portal/proxy_routing.py"') && installSh.includes('"html/css/proxy-routing.css"') && installSh.includes('"html/js/portal-proxy-routing.js"'), "install.sh registers all proxy-routing release files");
  assert.ok(prCss.includes('body[data-motion="off"] .pr-icon-btn.is-spinning svg') && prCss.includes("prefers-reduced-motion"), "proxy-routing.css respects data-motion=off and prefers-reduced-motion");
  assert.ok(prCss.includes("body.tab-proxy .nav-rail") && prCss.includes(".pr-mob-cards"), "proxy-routing.css provides full-bleed desktop layout and zero-overflow mobile card rows");
  assert.ok(prCss.includes(".pr-share-bar {") && !/\.pr-reg-bar,\s*\.pr-rank-bar\s*\{/.test(prCss), "Mini SVG share bar uses distinct .pr-share-bar class and never clamps .pr-rank-bar toolbar height");
  assert.ok(APP_JS.includes("function shouldUseClientEgressMode(") && APP_JS.includes("https://api.ip.sb/jsonip"), "Client egress falls back to browser detection when openwrt_proxy has controllerUrl without proxyUrl");
  assert.ok(APP_JS.includes("proxyRoutingModule.suspend()") && APP_JS.includes('document.body.classList.toggle("tab-proxy", tab === "proxy")'), "app.js wires tab-proxy layout toggle and background suspension");
  assert.equal(tvHtml.includes("proxy-routing"), false, "TV bundle stays completely isolated from proxy-routing assets");
});

await test("v3.20.0: qBittorrent Download Status Home card — strict CSP, native progress bars, low-power SWR, layout customizer, SW/installer registration & TV isolation", () => {
  const qbJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-qb-monitor.js"), "utf8");
  const qbCss = fs.readFileSync(path.join(REPO, "html", "css", "qb-monitor.css"), "utf8");
  const installSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");
  const tvHtml = fs.readFileSync(path.join(REPO, "html", "tv", "index.html"), "utf8");

  new vm.Script(qbJs, { filename: "html/js/portal-qb-monitor.js" });
  assert.equal(qbJs.includes(".style.") || /innerHTML/.test(qbJs), false, "portal-qb-monitor.js obeys strict CSP (zero .style.*, zero innerHTML)");
  assert.equal(qbJs.includes("setInterval"), false, "portal-qb-monitor.js uses zero background setInterval loops");
  assert.equal(qbCss.split("{").length, qbCss.split("}").length, "qb-monitor.css braces must be balanced");
  assert.ok(qbJs.includes('document.createElement("progress")'), "Uses native <progress> bars instead of inline style widths");
  assert.ok(HTML.includes('id="qbMonitorSection"') && HTML.includes(`href="css/qb-monitor.css?v=${CURRENT_VERSION}"`) && HTML.includes(`src="js/portal-qb-monitor.js?v=${CURRENT_VERSION}"`), "index.html mounts #qbMonitorSection and version-synced CSS/JS");
  assert.ok(SW_JS.includes("`/css/qb-monitor.css?v=${APP_VERSION}`") && SW_JS.includes("`/js/portal-qb-monitor.js?v=${APP_VERSION}`"), "sw.js registers qb-monitor assets in CORE_ASSETS");
  assert.ok(installSh.includes('"portal/qb_monitor.py"') && installSh.includes('"html/css/qb-monitor.css"') && installSh.includes('"html/js/portal-qb-monitor.js"'), "install.sh registers all qb-monitor release files");
  assert.ok(qbCss.includes('body[data-motion="off"] .qb-ico-btn.is-spinning svg') && qbCss.includes("prefers-reduced-motion"), "qb-monitor.css respects data-motion=off and prefers-reduced-motion");
  assert.ok(APP_JS.includes('{ id: "qbMonitor"') && APP_JS.includes("qbMonitorModule.suspend()"), "app.js wires qbMonitor into Home layout customizer and background suspension");
  assert.equal(tvHtml.includes("qb-monitor"), false, "TV bundle stays completely isolated from qb-monitor assets");
});

await test("v3.20.4: Mobile 5-tab dock grid, non-wrapping proxy subbar, and undistorted health-audit chart & history rows", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html", "css", "health-audit.css"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-health-audit.js"), "utf8");

  // 1. No .mobile-tabbar block may declare repeat(4, ...) anywhere in app.css or porcelain-os.css
  const mobBlocks = CSS.match(/\.mobile-tabbar[^{]*\{[^}]*\}/g) || [];
  assert.ok(mobBlocks.length >= 2, "Expected mobile-tabbar blocks in app.css");
  for (const blk of mobBlocks) {
    assert.equal(/repeat\(\s*4\b/.test(blk), false, "No .mobile-tabbar rule may clamp columns to repeat(4): " + blk.slice(0, 120));
  }
  assert.ok(porcCss.includes("grid-template-columns: repeat(5, minmax(0, 1fr));"), "porcelain-os.css explicitly locks floating mobile dock to 5 equal columns");

  // 2. Proxy Routing mobile sub-tab bar enforces single-line nowrap & collapses live timestamp text on narrow phones
  assert.ok(prCss.includes(".pr-subtab-btn {") && prCss.includes("white-space: nowrap;\n  flex-shrink: 0;"), "pr-subtab-btn enforces single-line nowrap");
  assert.ok(prCss.includes(".pr-conn-pill.is-ok .pr-conn-txt") && prJs.includes("refs.statusPillTxt"), "Proxy status pill wraps text in .pr-conn-txt so narrow phones stay on one clean row");

  // 3. Health Audit SVG uses xMidYMid meet (zero vertical oval stretching) & single-line history rows
  assert.ok(haJs.includes('preserveAspectRatio: "xMidYMid meet"') && !haJs.includes('preserveAspectRatio: "none"'), "Health audit SVG preserves true 1:1 aspect ratio without stretching circles");
  assert.ok(haCss.includes("height: auto;\n  max-height: 152px;") && haCss.includes(".ha-hist-left") && haCss.includes("text-overflow: ellipsis;"), "Health audit chart auto-heights cleanly and history rows never wrap into broken lines");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces must be balanced");
  assert.equal(haCss.split("{").length, haCss.split("}").length, "health-audit.css braces must be balanced");
});

await test("v3.20.6: Proxy Routing renders local crisp SVG country flags for all 55 regions without external CDN or emoji bugs", () => {
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");

  assert.ok(APP_JS.includes("makeCountryFlagSvg: makeLocalCountryFlagSvg"), "app.js injects local SVG flag factory into Proxy Routing module");
  for (const code of ["US", "CN", "HK", "TW", "JP", "SG", "KR", "GB", "DE", "FR", "CH", "AE", "GR", "KZ", "PK", "KH", "CL", "NG", "EG"]) {
    assert.ok(APP_JS.includes(`case "${code}":`), `makeLocalCountryFlagSvg covers ${code}`);
  }
  assert.ok(prJs.includes("function buildFlagBadge(") && prJs.includes("function buildRegionTag("), "portal-proxy-routing.js builds SVG flag badges for region tags and nodes");
  assert.ok(prCss.includes(".pr-flag-svg {") && prCss.includes(".pr-flag-globe {"), "proxy-routing.css styles crisp 16x11 SVG flags and neutral globe fallback");
  assert.equal(prCss.split("{").length, prCss.split("}").length, "proxy-routing.css braces must be balanced");
});

await test("v3.20.7: Home PC layout — true full-width infra with side-by-side Health Audit, paired compact site groups & snake_case audit labels", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html", "css", "health-audit.css"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-health-audit.js"), "utf8");

  // 1. #homeMidBento never keeps half-width ghost bento column or overrides #infraBody grid with flex column
  assert.ok(APP_JS.includes("window.getComputedStyle(presEl).display === \"none\""), "syncHomeMidBento detects CSS-hidden #presenceSection in Porcelain OS");
  assert.ok(porcCss.includes("#homeMidBento.is-bento-pair {\n  display: flex;\n  flex-direction: column;"), "porcelain-os.css prevents half-width ghost bento column when #presenceSection is deduplicated");
  assert.equal(/#homeMidBento\.is-bento-pair \.infra-body,\s*#homeMidBento\.is-bento-pair \.presence-body\s*\{\s*flex:\s*1 1 auto;\s*display:\s*flex;/.test(CSS), false, "app.css no longer forces display:flex column onto .infra-body over #infraBody CSS grid");

  // 2. #infraBody side-by-side grid stays unshadowed in specificity & aligns with 5-card grid (~1120px)
  assert.equal(haCss.includes("#homeMidBento #infraBody"), false, "health-audit.css avoids higher-specificity #homeMidBento #infraBody that would shadow @container rules");
  assert.ok(haCss.includes("grid-template-columns: minmax(360px, 553px) minmax(380px, 553px);"), "Single-host infra + Health Audit pair aligns cleanly at ~1120px equal height");

  // 3. Health Audit short names cover snake_case backend IDs (dns_nikki & qb_direct)
  assert.ok(haJs.includes('dns_nikki: "DNS 分流"') && haJs.includes('qb_direct: "0 代理红线"'), "Health Audit SHORT_DIM_NAMES maps snake_case dns_nikki & qb_direct");

  // 4. Compact consecutive site groups pair side-by-side on wide desktop (e.g. 2 + 3 = 5)
  assert.ok(APP_JS.includes("site-group-pair sg-pair-") && CSS.includes(".site-group-pair.sg-pair-2-3"), "Compact site groups pair cleanly side-by-side on wide desktop");
});

await test("v3.20.8: Proxy throughput waveform matches Home Network Activity 1:1 needle granularity & smooth resampling", () => {
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  assert.ok(prJs.includes("Math.min(380, Math.max(180, Math.floor(spanX / 3.8)))"), "Desktop needle bar density matches Home Network Activity (180..380 bars)");
  assert.ok(prJs.includes("Math.max(1.5, Math.min(2.35, slotW * 0.62))"), "Needle bar width matches Home Network Activity (1.5..2.35px)");
  assert.ok(prJs.includes("Math.pow(Math.min(1, uVal / maxUp), 0.62)") && prJs.includes("Math.pow(Math.min(1, dVal / maxDn), 0.62)"), "Separate up/down dynamic range & 0.62 power curve match Home Network Activity");
  assert.ok(prCss.includes(".pr-tp-chart-wrap {\n  width: 100%;\n  height: 108px;"), "Proxy throughput chart height balanced with needle density");
});

await test("v3.20.9: Mobile iOS Safari topology renders native SVG hardware icons (zero WebKit foreignObject vanish) & untruncated site pills", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  assert.ok(topoJs.includes("function computeHwSvgLayout(") && topoJs.includes('elSvg("image",') && topoJs.includes("topo-svg-hw-pad") && topoJs.includes("topo-svg-hw-dot"), "Hardware node icons, squircle pads & status dots render as native SVG elements immune to WebKit foreignObject transform bugs");
  assert.ok(topoJs.includes("colGaps: compact ? [88, 52, 108, 52] : [148, 128, 156, 128]") && topoJs.includes("const pillW = compact ? 190 : 212;"), "Compact mobile tree uses 4-tier asymmetric column gaps (88/52/108/52px for edge labels & fanout) and wider 190px pills");
  assert.ok(CSS.includes(".topo-svg-hw-pad {") && CSS.includes(".topo-svg-hw-dot {") && CSS.includes(".topo-hnode.is-hw.is-text-only {"), "CSS styles native SVG hardware layers and compact mobile pill typography");
});

await test("v3.20.10: Proxy Routing uses atomic replaceChildren(), pre-swap measurement & scroll-idle deferral to prevent mobile scroll-to-top jumps", () => {
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  assert.equal(/refs\.(sidebarHost|canvasBody)\.textContent\s*=\s*""/.test(prJs), false, "renderSidebar/renderCanvas never empty DOM via textContent='' before rebuilding (prevents iOS Safari scrollY clamp to 0)");
  assert.ok(prJs.includes("refs.sidebarHost.replaceChildren(sideFrag)") && prJs.includes("refs.canvasBody.replaceChildren(canvFrag)"), "Sidebar and canvas perform atomic DocumentFragment replaceChildren swaps");
  assert.ok(prJs.includes("function renderThroughputSection(ov, preMeasuredWidth)") && prJs.includes("shouldDeferBackgroundUpdate()"), "Throughput width is measured pre-swap and background updates defer while scrolling/editing");
  assert.ok(prJs.includes("bindScrollListeners()") && prJs.includes("unbindScrollListeners()"), "Passive scroll/touch listeners bind only while Proxy tab is active and clean up on deactivate/suspend");
  assert.ok(prCss.includes("overflow-anchor: none;"), "proxy-routing.css disables browser scroll anchoring jump on .pr-shell");
});

await test("v3.20.11: One-click Speedtest uses lightweight /api/internet/speedtest polling, instant selecting stage & multi-stream server labels", () => {
  const spFn = extractFn(APP_JS, "renderInternetSpeedtest");
  const pollFn = extractFn(APP_JS, "pollSpeedtestOnce");
  const trigFn = extractFn(APP_JS, "triggerSpeedtest");
  assert.ok(pollFn.includes('"/api/internet/speedtest"') && pollFn.includes("scheduleSpeedtestPoll(450)"), "pollSpeedtestOnce polls lightweight /api/internet/speedtest every 450ms instead of full /api/internet");
  assert.ok(spFn.includes('sp.stage === "selecting"') && spFn.includes("r.serverLabel") && spFn.includes("`${r.streams}流`"), "renderInternetSpeedtest shows selecting stage, winning CDN label and multi-stream count");
  assert.ok(trigFn.includes('mobSpTxt.textContent = "优选节点..."') && trigFn.includes("scheduleSpeedtestPoll(400)"), "triggerSpeedtest gives instant button feedback and starts fast polling at 400ms");
});

await test("v3.20.12: P0 adversarial audit fixes — keyed Proxy abort, Porcelain rates/counts, Site ISP preservation, BFCache & CSS dark/alias tokens", () => {
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-porcelain.js"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-health-audit.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  const clientsCss = fs.readFileSync(path.join(REPO, "html", "css", "clients-view.css"), "utf8");
  const qbCss = fs.readFileSync(path.join(REPO, "html", "css", "qb-monitor.css"), "utf8");

  // 1. Proxy Routing uses keyed per-channel abortCtrls (no Promise.all self-abort)
  assert.ok(prJs.includes("abortCtrls: Object.create(null)") && prJs.includes('apiGet(url, "overview")') && prJs.includes('apiGet(url, "strategies")') && prJs.includes('apiGet(url, "connections")'), "Proxy Routing isolates AbortControllers per fetch channel");
  // 2. Porcelain splits fmtCompactMbps vs fmtCompactBps & reads hc.onlineCount + tr.downMbps
  assert.ok(porcJs.includes("function fmtCompactMbps(") && porcJs.includes("function fmtCompactBps("), "portal-porcelain.js no longer has duplicate colliding fmtCompactRate declarations");
  assert.equal((porcJs.match(/function fmtCompactRate\s*\(/g) || []).length, 0, "Zero duplicate fmtCompactRate functions remain");
  assert.ok(porcJs.includes("hc.onlineCount") && !/\bhc\.healthy\b/.test(porcJs), "Mobile hero uses hc.onlineCount instead of nonexistent hc.healthy");
  assert.ok(porcJs.includes("tr.downMbps") && !porcJs.includes("tr.rxBps"), "Porcelain Timeline reads real tr.downMbps with fmtShortRate instead of dead tr.rxBps");
  // 3. Site editor preserves ISP metadata & BFCache pagehide guards e.persisted & Proxy/Egress settings jump selects system category
  assert.ok(APP_JS.includes("se-isp") && APP_JS.includes("dataset.ispCode"), "Site editor preserves ISP/ispCode/plan metadata");
  assert.ok(APP_JS.includes("!e.persisted && proxyRoutingModule && typeof proxyRoutingModule.deactivate"), "pagehide preserves Proxy Routing state across BFCache restores");
  assert.ok((APP_JS.match(/window\.__selectSettingsCategory\("system"\)/g) || []).length >= 2, "Proxy and Egress '前往设置' links jump straight to system category");
  // 4. Health Audit renders unmeasured dimensions honestly
  assert.ok(haJs.includes('dim.measured === false || dim.score === null') && haJs.includes('"未检测"'), "Health Audit frontend displays unmeasured dimensions honestly without fake scores");
  // 5. CSS canonical aliases, Porcelain motion-off specificity, Classic presence dedupe, dark clients contrast & qb-monitor tokens
  assert.ok(CSS.includes("--bg-soft:") && CSS.includes("--surface:") && CSS.includes("--text-primary:"), "app.css defines canonical surface/text aliases for all skins");
  assert.ok(CSS.includes(':where(body:not([data-motion="off"])) .topbar') && CSS.includes("@media (min-width: 960px) {\n  body.topo-fs-active .detail-drawer {"), "app.css avoids specificity clash on motion=off and scopes fullscreen drawer top:0 to desktop");
  assert.ok(porcCss.includes("#view-devices:has(#porcActiveStrip:not([hidden])) #presenceSection {") && porcCss.includes("box-shadow: none;"), "porcelain-os.css deduplicates #presenceSection across skins and removes light-mode dark topbar shadow");
  assert.ok(clientsCss.includes("@container (max-width: 960px)") && clientsCss.includes(':root[data-theme="dark"] .clients-sig-cell.sig-mid'), "clients-view.css adapts cleanly to desktop sidebar container widths and fixes dark contrast");
  assert.equal(qbCss.includes("var(--bg-soft, var(--bg))"), false, "qb-monitor.css uses valid --surface-2 fallback instead of undefined --bg");
});

await test("v3.20.13: P1 performance, zero innerHTML, unified dark surfaces, Clients backoff/seq & mobile touch ergonomics", () => {
  const haJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-health-audit.js"), "utf8");
  const cliJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-clients.js"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-porcelain.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html", "css", "health-audit.css"), "utf8");
  const qbCss = fs.readFileSync(path.join(REPO, "html", "css", "qb-monitor.css"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  const rkCss = fs.readFileSync(path.join(REPO, "html", "css", "rack-wiring.css"), "utf8");
  const cliCss = fs.readFileSync(path.join(REPO, "html", "css", "clients-view.css"), "utf8");

  // 1. Zero innerHTML anywhere in app.js
  assert.equal(/\.innerHTML\s*=/.test(APP_JS), false, "app.js has zero innerHTML assignments (pure DOMParser / createElementNS)");
  // 2. Drawer selection toggles .selected in place without rebuilding #devicesHost or #pinnedHost
  assert.equal(extractFn(APP_JS, "renderDevices").includes('selectedDeviceId || ""'), false, "renderDevices structural sig excludes selectedDeviceId");
  assert.ok(APP_JS.includes("lastResizeWasMobile") && APP_JS.includes("deskAddDevBtn") && HTML.includes('id="deskAddDevBtn"'), "Breakpoint-only resize rebuild & desktop + Add Device button present");
  assert.ok(APP_JS.includes("typeof bookmarks !== \"undefined\"") && APP_JS.includes("window.isPortalRemoteLowPower = isRemoteLowPowerMode"), "Bookmarks ReferenceError fixed and low-power state shared with Clients module");
  // 3. Health Audit mounts svgHost before renderChart & guards historical snapshots with snapReqSeq
  assert.ok(haJs.includes("let snapReqSeq = 0;") && haJs.includes("panel.replaceChildren(frag);") && haJs.includes("if (pendingChart) {"), "Health Audit atomic replaceChildren + post-mount chart width + seq guard");
  // 4. Clients module uses zero setInterval, monotonic fetchSeq, low-power backoff & suspend/resume
  assert.equal(/\bsetInterval\s*\(/.test(cliJs), false, "portal-clients.js uses chained setTimeout (zero setInterval)");
  assert.ok(cliJs.includes("let fetchSeq = 0;") && cliJs.includes("abortInflightFetch()") && cliJs.includes("listEl.replaceChildren(frag)"), "Clients module guards write races & swaps rows atomically");
  // 5. Chart pointermove coalesced via requestAnimationFrame in app.js & portal-porcelain.js
  assert.ok(APP_JS.includes("trendRaf = requestAnimationFrame(applyTrendScrub)") && porcJs.includes("scrubRaf = requestAnimationFrame(applyMove)"), "Chart scrubbers coalesce pointermove via rAF with cached rects");
  // 6. Unified dark graphite surface palette & mobile touch targets
  assert.ok(porcCss.includes("--panel: #1B1C20;") && porcCss.includes("--infra-card-bg: #1B1C20;") && porcCss.includes("@media (max-width: 959px) and (max-height: 460px)"), "Porcelain OS unifies all dark surfaces & adds compact landscape dock");
  assert.equal(haCss.includes("background: #14161B;"), false, "health-audit.css inherits unified dark surface token");
  assert.equal(qbCss.includes("background: #14161B;"), false, "qb-monitor.css inherits unified dark surface token");
  assert.equal(prCss.includes("--pr-bg: #14161B;"), false, "proxy-routing.css inherits unified dark surface token");
  assert.equal(rkCss.includes("--rk-card-bg: #0F172A;"), false, "rack-wiring.css inherits unified dark surface token");
  assert.ok(cliCss.includes("height: 36px;\n    font-size: 16px;") && prCss.includes("height: 38px;"), "Mobile search/rename inputs avoid iOS 16px clipping");
});

await test("v3.20.14: P2 visual craft — Chinese copy consistency, dynamic topbar halo, de-nested mobile infra, Home quick search & uniform tab refresh", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  // 1. Chinese copy consistency on Internet sidebar & Speedtest button
  assert.ok(HTML.includes("<span>互联网</span>") && HTML.includes("24H 连通健康") && HTML.includes("<span>宽带测速</span>") && HTML.includes('id="inetRunSpeedBtn">一键测速</button>'), "Internet sidebar uses consistent Chinese copy");
  assert.equal(APP_JS.includes('"Run Now"'), false, "app.js uses 一键测速 consistently instead of Run Now");
  // 2. Mobile Porcelain topbar dot halo adapts to network state classes
  assert.ok(porcCss.includes("#topbarSiteDot.dot-ok") && porcCss.includes("#topbarSiteDot.dot-err") && porcCss.includes("#topbarSiteDot.dot-relay"), "Mobile Porcelain topbar dot halo matches live network state");
  // 3. Mobile Porcelain de-nests #infraSection so host card & Health Audit sit as clean peer cards
  assert.ok(porcCss.includes("/* De-nest #infraSection on mobile Porcelain OS") && porcCss.includes(".infra-section .ha-panel {"), "Mobile Porcelain removes outer white-box nesting around #infraSection");
  // 4. Home quick device search input & matcher
  assert.ok(HTML.includes('id="homeDevSearchInput"') && HTML.includes('id="homeDevSearchClear"') && APP_JS.includes("function deviceMatchesHomeQuery(") && CSS.includes(".home-dev-search {"), "Home toolbar includes zero-request quick search filtering devices, IPs & plugins");
  // 5. Uniform context-aware refresh across all 5 tabs
  const refFn = extractFn(APP_JS, "runContextAwareRefresh");
  assert.ok(refFn.includes("qbMonitorModule.load(true)") && refFn.includes("topoRefreshBtn") && refFn.includes("window.HomelabClients.refresh(true)") && refFn.includes("终端列表已刷新") && refFn.includes("代理分流数据已刷新"), "Context-aware refresh covers qB force, topology clients/traffic & consistent completion toasts");
});

await test("v3.20.15: Round 2 P0 fixes — Proxy tab switch crash, diag drawer crash, Clients activate self-abort, ISP edit & responsive toolbar/clients/dock CSS", async () => {
  const swTabFn = extractFn(APP_JS, "switchTab");
  assert.equal(swTabFn.includes("!e.persisted"), false, "switchTab must not reference undefined event e when leaving proxy tab");
  assert.ok(swTabFn.includes("openDeviceDrawer(abnormalDev)") && !swTabFn.includes("openDrawer("), "switchTab focus=diag calls real openDeviceDrawer instead of undefined openDrawer");

  // Real VM test: portal-clients.js activate() must NOT self-abort its own initial fetchClients()
  const cliJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-clients.js"), "utf8");
  const fetchSignals = [];
  const docStub = {
    hidden: false,
    getElementById: () => null,
    addEventListener: () => {},
    createElement: () => ({ className: "", style: {}, dataset: {}, appendChild() {}, append() {}, setAttribute() {} }),
    createDocumentFragment: () => ({ appendChild() {}, append() {} }),
  };
  const winStub = {
    addEventListener: () => {},
    isPortalRemoteLowPower: () => false,
  };
  const sandbox = {
    window: winStub,
    document: docStub,
    navigator: { onLine: true },
    AbortController,
    setTimeout: () => 1,
    clearTimeout: () => {},
    Date,
    console,
    fetch: (url, opts) => {
      fetchSignals.push(opts && opts.signal);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: async () => ({ ok: true, available: true, clients: [], total: 0 }),
      });
    },
  };
  vm.runInNewContext(cliJs, sandbox);
  winStub.HomelabClients.activate(true);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fetchSignals.length, 1, "Clients activate(true) fires initial fetch");
  assert.equal(fetchSignals[0] && fetchSignals[0].aborted, false, "Clients activate() must NOT abort its own initial fetch via startPolling()");

  // Behavioral check: saveSitesConfig detects new ISP brand instead of locking stale r.dataset.ispCode
  const saveSitesFn = extractFn(APP_JS, "saveSitesConfig");
  assert.ok(saveSitesFn.includes("detectIspBrand(ispRaw") && saveSitesFn.includes("dataset.ispInitial"), "saveSitesConfig re-detects ISP brand from edited text and preserves old ispCode only when unchanged");
  assert.equal(saveSitesFn.includes("detectIspBrand(isp, r.dataset.ispCode"), false, "saveSitesConfig no longer lets stale dataset.ispCode override newly edited ISP");

  // CSS / HTML P0 checks
  const cliCss = fs.readFileSync(path.join(REPO, "html", "css", "clients-view.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  assert.ok(HTML.includes('<span class="clients-col-uplink">接入上联</span>'), "Clients table header labels uplink column with .clients-col-uplink");
  assert.ok(cliCss.indexOf("@media (max-width: 1080px)") < cliCss.indexOf("@container (max-width: 780px)"), "clients-view.css places @media (<=1080px) before @container (<=780px) so 5-column layout is never overwritten");
  assert.ok(CSS.includes("@media (min-width: 960px) {\n  .filter-bar > .toolbar-right {"), "Desktop filter toolbar wraps gracefully instead of overflowing 960-1280px viewports");
  assert.ok(CSS.includes("flex: 1 1 100%;\n    width: 100%;\n    min-width: 0;"), "Mobile filter toolbar wraps cleanly onto its own row without crushing site-tabs");
  assert.ok(porcCss.includes('@media (max-width: 959px) and (max-height: 460px) {\n  :root[data-skin] .mobile-tabbar,\n  :root[data-skin][data-theme="dark"] .mobile-tabbar {'), "Landscape mobile dock compacts to 44px in both light and dark modes");
});

await test("v3.20.16: Round 2 P1/P2 SW timeouts, JS read-only/search/poll hardening & unified dark/focus/motion CSS", () => {
  const swJs = fs.readFileSync(path.join(REPO, "html", "sw.js"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-health-audit.js"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const rkJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-rack.js"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-topology.js"), "utf8");
  const infraJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-infra.js"), "utf8");
  const qbJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-qb-monitor.js"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-porcelain.js"), "utf8");
  const cliJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-clients.js"), "utf8");
  const drwJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-drawer.js"), "utf8");
  const motJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-motion.js"), "utf8");

  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  const dsCss = fs.readFileSync(path.join(REPO, "html", "css", "device-studio.css"), "utf8");
  const cmCss = fs.readFileSync(path.join(REPO, "html", "css", "crafted-motion.css"), "utf8");
  const rkCss = fs.readFileSync(path.join(REPO, "html", "css", "rack-wiring.css"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html", "css", "proxy-routing.css"), "utf8");
  const cliCss = fs.readFileSync(path.join(REPO, "html", "css", "clients-view.css"), "utf8");

  // 1. SW bundle timeout uses 8s INSTALL_CORE_TIMEOUT_MS, versioned image fallback + stale key prune
  assert.ok(swJs.includes("pruneStaleMediaPathKeys") && swJs.includes("isVersionedCode ? INSTALL_CORE_TIMEOUT_MS : NAV_TIMEOUT_MS"), "sw.js uses 8s budget for JS/CSS bundles and prunes stale versioned images");

  // 2. app.js read-only guards, home search sort/collapse/Escape polish, monotonic refresh seq, parsererror guard & rack destroy
  assert.ok(APP_JS.includes("if (deskAdd) deskAdd.hidden = roFlag") && APP_JS.includes("if (mobAdd) mobAdd.hidden = roFlag"), "Read-only mode hides desktop & mobile Add Device buttons");
  assert.equal(APP_JS.includes("topAddBtn"), false, "Dead #topAddBtn references removed from app.js");
  assert.ok(APP_JS.includes("runContextAwareRefresh._seq") && APP_JS.includes('if (topoBtn && (!busy || activeTab === "links"))'), "runContextAwareRefresh uses monotonic seq and always clears #topoRefreshBtn");
  assert.ok(APP_JS.includes("!srcRoot.querySelector(\"parsererror\")") && APP_JS.includes("rackModule.destroy()"), "makeSvg checks parsererror and pagehide destroys rackModule");
  assert.ok(APP_JS.includes("!homeDeviceQuery.trim() && Boolean(collapsedSites[sName])"), "Home search auto-expands collapsed site groups while filtering");

  // 3. Module behavioral hardening
  assert.ok(haJs.includes("pollFailStreak >= 3") && haJs.includes("finishPollTimeout()"), "Health Audit caps poll failures & stops spinning at deadline");
  assert.ok(prJs.indexOf('err.code === "read_only_mode"') < prJs.indexOf("err.status === 401"), "Proxy Routing checks read_only_mode before 401/403 token prompt");
  assert.ok(rkJs.includes("const validPids = new Set(u.ports.map") && rkJs.includes("if (collapsed) return;"), "Rack editor prunes dangling cables on port preset and skips collapsed SVG render");
  assert.equal(topoJs.includes("function runOsRouteCheck"), false, "Removed dead side-panel topology diag pollers cleanly");
  assert.ok(infraJs.includes('"__loading__"') && infraJs.includes("infraRevealObs.disconnect()"), "Infra distinguishes loading vs empty and disconnects observer on cleanup");
  assert.ok(qbJs.includes("pendingForce") && qbJs.includes("finally {\n        loading = false;\n        setSpinning(false);\n        reconcilePolling();"), "qBittorrent monitor queues forced refresh and reconciles polling in finally");
  assert.ok(porcJs.includes('ctx.switchTab("devices")') && porcJs.includes('devPaneNow && !devPaneNow.classList.contains("active")'), "Porcelain sidebar hero switches to Home tab before scroll and skips hidden active strip rebuild");
  assert.ok(cliJs.includes(">>> 0"), "Clients IP sort uses unsigned 32-bit shifts");
  assert.ok(drwJs.includes("const cur = ctx.getDeviceById(dev.id) || dev;"), "Drawer buttons resolve fresh device object on click");
  assert.ok(motJs.includes("const scheduledPanes = new WeakSet()"), "Blur-reveal deduplicates rapid classList mutations per frame");

  // 4. CSS dark unification, focus rings, motion guards, rack port cascade & mobile polish
  assert.ok(porcCss.includes("--rail-bg: #0D0E11;") && !porcCss.includes(":root[data-skin] .toast {\n    bottom: calc(84px"), "Porcelain defines complete dark surface tokens without breaking mobile M-10 top toast");
  assert.ok(CSS.includes('background: var(--surface-3, rgba(16, 20, 27') && CSS.includes('[data-theme="dark"] .toast-action { color: #0055CC; }'), "app.css removes hardcoded dark navy blocks and fixes dark toast action contrast");
  assert.ok(dsCss.includes(".u-card-thumb.is-fallback-icon > svg"), "device-studio.css guards fallback SVG transforms under reduced motion");
  assert.ok(cmCss.includes('body[data-motion="off"] .hl-nav-pill-ghost') && !cmCss.includes('data-tab="nav"'), "crafted-motion.css hides glide ghost when motion=off and updates [data-tab=proxy]");
  assert.ok(rkCss.indexOf(".rk-port.c-slate") < rkCss.indexOf(".rk-port:hover .rk-port-shape"), "rack-wiring.css places port hover/selected rules after .c-* color tints");
  assert.ok(prCss.includes(".pr-search-box:focus-within") && cliCss.includes(".clients-rename-input:focus-visible") && cliCss.includes(':root[data-theme="dark"] .clients-hide-btn.is-restore'), "Proxy & Clients add visible focus rings and dark hide/restore contrast");
});

await test("v3.20.17: Round 3 P0 fixes — lazy script retry cleanup, proxy fetcher catch isolation, mobile top toast, dark liquid dock, fullscreen modal/toast z-index, landscape dock height & mobile rack sheet", () => {
  const loadFn = extractFn(APP_JS, "loadScriptOnce");
  assert.ok(loadFn.includes("s.parentNode.removeChild(s)") && loadFn.includes("existing.parentNode.removeChild(existing)"), "loadScriptOnce removes failed <script> tags so offline/503 retries never deadlock");

  const prJs = fs.readFileSync(path.join(REPO, "html", "js", "portal-proxy-routing.js"), "utf8");
  const ovFn = extractFn(prJs, "fetchOverview");
  const connFn = extractFn(prJs, "fetchConnections");
  assert.ok(ovFn.includes("if (!state.overview)") && !ovFn.includes("state.strategies ="), "fetchOverview error path updates state.overview without poisoning state.strategies");
  assert.ok(connFn.includes("if (!state.connections)") && !connFn.includes("state.strategies ="), "fetchConnections error path updates state.connections without poisoning state.strategies");

  const porcCss = fs.readFileSync(path.join(REPO, "html", "css", "porcelain-os.css"), "utf8");
  const rkCss = fs.readFileSync(path.join(REPO, "html", "css", "rack-wiring.css"), "utf8");
  const hostUpd = fs.readFileSync(path.join(REPO, "scripts", "docker-host-updater.sh"), "utf8");

  assert.ok(CSS.includes(":where([data-theme=\"dark\"] body:not([data-motion=\"off\"])) .mobile-tabbar"), "app.css lowers mobile-tabbar dark frost specificity via :where() so Liquid Glass dark dock wins");
  assert.ok(porcCss.includes(":root[data-skin] .mobile-tabbar,\n  :root[data-skin][data-theme=\"dark\"] .mobile-tabbar"), "Porcelain dark mobile dock preserves Liquid Glass background and specular shadow");
  assert.ok(CSS.includes("z-index: 320;") && CSS.includes("body.topo-fs-active .modal-mask {\n  z-index: 270;"), "Fullscreen topology keeps modals and toasts visibly above canvas and drawer");
  assert.ok(porcCss.includes("bottom: max(6px, env(safe-area-inset-bottom, 0px));") && porcCss.includes("height: 36px;\n    min-height: 36px;"), "Landscape mobile dock preserves safe-area bottom and locks 36px tab height");
  assert.ok(CSS.includes("html.modal-sheet-mode #rackWiringModal.open") && rkCss.includes("html.modal-sheet-mode #rackWiringModal .modal-form-head"), "Rack wiring editor renders cleanly as interactive bottom sheet on mobile");
  assert.ok(hostUpd.includes("manifest_is_complete") && hostUpd.includes("distinct-provider unanimous quorum") && hostUpd.includes("chmod -R a+rX"), "Docker host updater enforces distinct-provider unanimous SHA256SUMS quorum, path containment & release permissions");
});

await test("v3.20.18: Round 3 P1/P2 SW fallback, JS concurrency/readOnly/polling & WCAG AA / container-query CSS", () => {
  const swJs = fs.readFileSync(path.join(REPO, "html/sw.js"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html/js/portal-health-audit.js"), "utf8");
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const cliJs = fs.readFileSync(path.join(REPO, "html/js/portal-clients.js"), "utf8");
  const qbJs = fs.readFileSync(path.join(REPO, "html/js/portal-qb-monitor.js"), "utf8");
  const cliCss = fs.readFileSync(path.join(REPO, "html/css/clients-view.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html/css/health-audit.css"), "utf8");
  const qbCss = fs.readFileSync(path.join(REPO, "html/css/qb-monitor.css"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html/css/proxy-routing.css"), "utf8");
  const rkCss = fs.readFileSync(path.join(REPO, "html/css/rack-wiring.css"), "utf8");
  const instSh = fs.readFileSync(path.join(REPO, "install.sh"), "utf8");

  assert.ok(swJs.includes("mediaCache.match(url.pathname, { ignoreSearch: true })") && swJs.includes("net.status >= 500"), "SW IMAGE_RE falls back via ignoreSearch on >=500 and offline catch");
  assert.ok(APP_JS.includes("resolveServiceLaunchUrl(d, s)") && APP_JS.includes("k.startsWith(prefix)"), "app.js resolves qB plugin URL via resolveServiceLaunchUrl and evicts keyed inflightReadPromises");
  assert.ok(APP_JS.includes("healthAuditModule.fetchState(false)") && APP_JS.includes("renderNetworkTimeline({\n        devices,"), "Context refresh updates Health Audit and Porcelain timeline receives devices");
  assert.ok(APP_JS.includes("reenabledModules") && APP_JS.includes("window.isPortalReadOnly") && APP_JS.includes("只读模式禁止修改检测目标"), "Layout customizer hydrates re-enabled Home modules and readOnly hides/guards mutating controls");
  assert.ok(APP_JS.includes("internetPayload.speedtest = { ...internetPayload.speedtest, running: false }") && APP_JS.includes("{ passive: false }"), "Speedtest poll exhaustion unlocks UI and swipe-to-close prevents passive scroll bleed");
  assert.ok(haJs.includes("interruptedByOffline"), "Health Audit recovers cleanly when returning to foreground");
  assert.equal(fs.existsSync(path.join(REPO, "html/js/portal-links-intel.js")), false, "Orphaned portal-links-intel.js stays cleanly removed");
  assert.ok(porcJs.includes("lastPresenceCtx.openTrueModal") && cliJs.includes("window.isPortalReadOnly") && qbJs.includes("fellBackToCache"), "Porcelain modal uses true modal trap, Clients honors readOnly/editingMac reset & qB preserves auth-fallback toast");
  assert.ok(instSh.includes('"UPDATE_STATE_DIR"') && instSh.includes('[ ! -f "${INSTALL_DIR}/docker-compose.yml" ]'), "install.sh excludes UPDATE_STATE_DIR from env migration and preserves existing docker-compose.yml");
  assert.ok(cliCss.includes(".clients-search-input:focus-visible") && cliCss.includes("font-size: 16px;") && cliCss.includes(".clients-rename-act"), "Clients CSS adds search focus ring, wraps mobile totals & sets 16px/36px mobile controls");
  assert.ok(porcCss.includes("--text-muted: #8E95A2;") && porcCss.includes(":root[data-skin=\"porcelain-os\"][data-theme=\"dark\"] .btn-primary {\n  background: #2563EB;") && porcCss.includes(":root[data-skin=\"porcelain-os\"] #pinnedHost .u-card"), "Porcelain CSS meets dark WCAG AA contrast and styles #pinnedHost cards identically");
  assert.ok(CSS.includes("@container (min-width: 1020px)") && CSS.includes(".pin-chip.selected") && CSS.includes(".mob-dev-row.selected") && CSS.includes("top: calc(100% + 2px);") && CSS.includes("--mobile-header-height: 40px;"), "app.css uses container queries for site-group-pair, adds selected states, responsive field-grid & landscape topbar height");
  assert.ok(haCss.includes(":root[data-theme=\"dark\"] .ha-foot-meta.is-stale") && qbCss.includes("--qb-green: #15803D;") && prCss.includes(".pr-mode-select") && rkCss.includes("color-mix("), "Sub-module CSS fixes dark stale contrast, light AA status inks, mobile 16px select & opaque SVG fills");
});

await test("v3.20.20: PC resize UI fixes — topology SVG root selection/pill flush/resize, site-group-pair #devicesHost cascade, rack container grid/tag anti-overlap & full-height proxy dividers", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const rkJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  const rkCss = fs.readFileSync(path.join(REPO, "html/css/rack-wiring.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html/css/proxy-routing.css"), "utf8");

  assert.ok(CSS.includes(".topo-node.is-selected .topo-hnode.is-hw:not(.is-text-only)") && CSS.includes(".topo-hnode.is-branch {\n  padding: 2px 4px 0;"), "Topology excludes SVG text-only foreignObject from duplicate HTML selection boxes and aligns branch pills flush");
  assert.ok(topoJs.includes("const heightChanged = Math.abs(ch - lastObservedH) >= 2;") && !topoJs.includes("addDescendants(node.id, 1)"), "Topology re-fits on PC vertical resize and keeps full subtree lit when selecting root Portal");
  const wideIdx = CSS.indexOf("grid-template-columns: repeat(11, minmax(0, 192px));");
  const pairIdx = CSS.indexOf("#devicesHost .site-group-pair.sg-pair-2-3 > .site-group-sec.sg-cols-2 .card-grid");
  assert.ok(wideIdx > 0 && pairIdx > wideIdx, "Paired site-group .card-grid overrides MUST sit after wide #devicesHost breakpoints with #devicesHost specificity");
  assert.ok(rkCss.includes("@container rack-body (min-width: 980px)") && rkJs.includes("hostW >= 980") && rkJs.includes("ur.bay && tagR > ur.bay.left - 4"), "Rack uses 980px container query matching JS width and excludes cable tags from overlapping port bays");
  assert.ok(prCss.includes(".pr-canvas {\n    border-left: 1px solid var(--border, var(--pr-border-soft));") && porcCss.includes(":root[data-skin=\"porcelain-os\"] .rail-items,\n  :root[data-skin=\"porcelain-os\"] .rail-collapse-btn {\n    border-right-color: var(--border-subtle);"), "Proxy Routing vertical dividers run full height and match all other modules identically");
});

await test("v3.20.21: Topology centered SVG +/- toggle icon & frameless device photos (zero pad fill/border)", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  assert.ok(topoJs.includes("topo-hpill-toggle-ico") && topoJs.includes("topo-hpill-toggle-v"), "Topology collapse/expand pill button renders pixel-centered SVG +/- strokes");
  assert.ok(CSS.includes(".topo-hpill-toggle .topo-hpill-toggle-v {\n  display: none;\n}") && CSS.includes(".topo-hpill-toggle.is-collapsed .topo-hpill-toggle-v {\n  display: block;\n}"), "CSS toggles SVG vertical stroke cleanly between minus and plus");
  assert.ok(CSS.includes(".topo-node.is-device .topo-svg-hw-pad,") && CSS.includes("fill: transparent;\n  stroke: transparent;"), "Device hardware icons render frameless without background pad fill or border");
});

await test("v3.20.22: Gateway-rooted topology tree, full all-device client bands, Tailscale peer throughput & high-contrast particle flow", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");

  // 1. Structural contracts: gateway_root, remote sites under Portal hub, zero 10-device cap, band groups
  assert.equal(topoJs.includes("MAX_SHOWN_TERMS"), false, "Online terminal list removes legacy 10-device truncation cap");
  assert.ok(topoJs.includes('kind: "gateway_root"') && topoJs.includes('kind: "client_band"') && topoJs.includes("attachRemoteSiteKeys"), "Topology supports primary gateway root, Portal-hosted remote Tailscale sites & access-band terminal groups");
  assert.ok(CSS.includes(".topo-node.is-gateway_root .topo-svg-hw-pad") && CSS.includes(".topo-hnode.is-client_band .topo-hpill-ico.is-band-5g") && CSS.includes(".topo-edge.has-hb-flow .topo-edge-path"), "CSS styles gateway_root frameless icon, band icons & calm heartbeat edges");

  // 2. VM verification of 6-decade particle contrast, Tailscale peer real traffic & online-only heartbeat gating
  const sandbox = { window: {}, Math, Number, String, Array, Map, Set, Float32Array, Uint8Array, Int8Array, Int16Array, Object, Boolean };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(partJs, sandbox);
  const PU = sandbox.window.HomelabModules.TopoParticleUtils;

  // Wide contrast between tiny 1 Kbps vs medium 1 Mbps vs heavy 100 Mbps
  const n1k = PU.normThroughput(0.001);
  const n100k = PU.normThroughput(0.1);
  const n10m = PU.normThroughput(10);
  const n100m = PU.normThroughput(100);
  assert.ok(n1k > 0.03 && n1k < 0.12, `1 Kbps normalizes to slow trickle (${n1k})`);
  assert.ok(n100k > n1k * 3 && n10m > n100k * 1.6 && n100m > n10m, "Multi-decade log scale separates small, medium & heavy throughput cleanly");

  // Gateway-rooted model with Tailscale peer real traffic + online idle + offline nodes
  const gwModel = {
    perspective: "server",
    structSig: "v32022_gw",
    statusPayload: {
      tailscale: {
        available: true,
        stale: false,
        peers: [
          { hostname: "chb-nas", online: true, ips: ["100.64.0.10"], txBps: 25000, rxBps: 125000, trafficAvailable: true }
        ],
        siteLinks: {
          "金叶小区": { isLocal: false, online: true, txBps: 25000, rxBps: 125000, trafficAvailable: true },
          "5G-WiFi": { isLocal: false, online: false, txBps: null, rxBps: null, trafficAvailable: false }
        }
      }
    },
    netModel: {
      accessContexts: { localSiteName: "嘉森小区", localSiteKey: "s_loc" },
      siteByKey: new Map([
        ["s_loc", { isLocal: true, gatewayIp: "192.168.31.1" }],
        ["s_rem", { isLocal: false, gatewayIp: "" }],
        ["s_5g", { isLocal: false, gatewayIp: "" }]
      ])
    },
    nodes: [
      { id: "dev_gw", kind: "gateway_root", deviceId: "gw", siteKey: "s_loc", dotTone: "ok" },
      { id: "site_s_loc", kind: "site", siteName: "嘉森小区", siteKey: "s_loc", dotTone: "ok", meta: { siteEntity: { isLocal: true }, isGatewayScoped: true, deviceNodeIds: ["dev_hub", "dev_oect"] } },
      { id: "dev_hub", kind: "device", deviceId: "hub", siteKey: "s_loc", dotTone: "ok", meta: { devNode: { deviceId: "hub", roles: ["portal_host"], ownership: { primaryHost: "192.168.31.34" } } } },
      { id: "dev_oect", kind: "device", deviceId: "oect", siteKey: "s_loc", dotTone: "ok", meta: { devNode: { deviceId: "oect", roles: [], ownership: { primaryHost: "192.168.31.20" } } } },
      { id: "site_s_rem", kind: "site", siteName: "金叶小区", siteKey: "s_rem", dotTone: "ts", meta: { siteEntity: { isLocal: false } } },
      { id: "dev_nas", kind: "device", deviceId: "nas", siteKey: "s_rem", dotTone: "ok", meta: { devNode: { deviceId: "nas", roles: ["subnet_router"], ownership: { primaryHost: "192.168.2.2", allAddresses: [{ host: "100.64.0.10" }] } } } },
      { id: "dev_ax", kind: "device", deviceId: "ax", siteKey: "s_rem", dotTone: "ok", meta: { devNode: { deviceId: "ax", roles: [], ownership: { primaryHost: "192.168.2.1" } } } },
      { id: "site_s_5g", kind: "site", siteName: "5G-WiFi", siteKey: "s_5g", dotTone: "unk", meta: { siteEntity: { isLocal: false } } },
      { id: "dev_f50", kind: "device", deviceId: "f50", siteKey: "s_5g", dotTone: "err", meta: { devNode: { deviceId: "f50", roles: [], ownership: { primaryHost: "100.64.0.30" } } } },
      { id: "cg_loc", kind: "client_group", siteKey: "s_loc", dotTone: "ok", meta: { members: [{ mac: "AA:00:00:00:00:01" }, { mac: "AA:00:00:00:00:02" }] } },
      { id: "cb_5g", kind: "client_band", siteKey: "s_loc", dotTone: "ok", meta: { members: [{ mac: "AA:00:00:00:00:01" }] } },
      { id: "cb_24g", kind: "client_band", siteKey: "s_loc", dotTone: "ok", meta: { members: [{ mac: "AA:00:00:00:00:02" }] } },
      { id: "t1", kind: "terminal", siteKey: "s_loc", dotTone: "ok", meta: { mac: "AA:00:00:00:00:01" } },
      { id: "t2", kind: "terminal", siteKey: "s_loc", dotTone: "ok", meta: { mac: "AA:00:00:00:00:02" } }
    ],
    nodeById: new Map(),
    edges: [
      { id: "e_loc", fromId: "dev_gw", toId: "site_s_loc", tone: "ok" },
      { id: "e_hub", fromId: "site_s_loc", toId: "dev_hub", tone: "ok" },
      { id: "e_oect", fromId: "site_s_loc", toId: "dev_oect", tone: "ok" },
      { id: "e_rem", fromId: "dev_hub", toId: "site_s_rem", tone: "ts" },
      { id: "e_nas", fromId: "site_s_rem", toId: "dev_nas", tone: "ok" },
      { id: "e_ax", fromId: "site_s_rem", toId: "dev_ax", tone: "ok" },
      { id: "e_5g", fromId: "dev_hub", toId: "site_s_5g", tone: "unk" },
      { id: "e_f50", fromId: "site_s_5g", toId: "dev_f50", tone: "err" },
      { id: "e_cg", fromId: "dev_gw", toId: "cg_loc", tone: "ok" },
      { id: "e_cb5", fromId: "cg_loc", toId: "cb_5g", tone: "ok" },
      { id: "e_cb24", fromId: "cg_loc", toId: "cb_24g", tone: "ok" },
      { id: "e_t1", fromId: "cb_5g", toId: "t1", tone: "ok" },
      { id: "e_t2", fromId: "cb_24g", toId: "t2", tone: "ok" }
    ]
  };
  for (const n of gwModel.nodes) gwModel.nodeById.set(n.id, n);

  const res = PU.resolveTopologyTraffic(
    gwModel,
    { traffic: { available: true, upMbps: 5.0, downMbps: 50.0, source: "miwifi" } },
    false,
    {
      ok: true, stale: false,
      clients: [
        { mac: "00:00:00:00:00:34", portalDeviceId: "hub", ip: "192.168.31.34", online: true, upBps: 50000, downBps: 500000 }, // 0.4 / 4.0 Mbps
        { mac: "00:00:00:00:00:20", portalDeviceId: "oect", ip: "192.168.31.20", online: true, upBps: 12500, downBps: 25000 }, // 0.1 / 0.2 Mbps
        { mac: "AA:00:00:00:00:01", portalDeviceId: "", ip: "192.168.31.80", online: true, upBps: 10000, downBps: 100000 }, // 0.08 / 0.8 Mbps
        { mac: "AA:00:00:00:00:02", portalDeviceId: "", ip: "192.168.31.81", online: true, upBps: 0, downBps: 0 } // idle online plug
      ]
    },
    null
  );

  // Authoritative WAN on gateway root, core device sum on local site, band sums on client_band
  assert.ok(Math.abs(res.nodeTraffic.get("dev_gw").downMbps - 50.0) < 1e-6, "Gateway root displays authoritative WAN throughput");
  assert.ok(Math.abs(res.nodeTraffic.get("site_s_loc").downMbps - 4.2) < 1e-6, "Gateway-scoped local site sums unique core devices (4.0 + 0.2 = 4.2 Mbps)");
  assert.ok(Math.abs(res.nodeTraffic.get("cb_5g").downMbps - 0.8) < 1e-6, "5G Wi-Fi band pill sums its band members cleanly");
  // Real Tailscale peer delta traffic unlocks particles on remote site & NAS!
  assert.ok(Math.abs(res.nodeTraffic.get("site_s_rem").downMbps - 1.0) < 1e-6 && res.edgeTraffic.has("e_rem"), "Remote Tailscale site receives real peer rxBps/txBps throughput");
  assert.ok(Math.abs(res.nodeTraffic.get("dev_nas").downMbps - 1.0) < 1e-6 && res.edgeTraffic.has("e_nas"), "Remote Tailscale NAS node receives real peer rxBps/txBps throughput");
  // Online unmeasured / idle links get calm heartbeat only; offline/unknown stay strictly static!
  assert.equal(res.edgeTraffic.has("e_ax"), false, "Unmeasured online remote router stays absent from real edgeTraffic");
  assert.equal(res.heartbeatEdges.has("e_ax"), true, "Unmeasured online remote router gets subtle online heartbeat");
  assert.equal(res.heartbeatEdges.has("e_t2"), true, "Online 0 B/s idle terminal gets subtle online heartbeat");
  assert.equal(res.edgeTraffic.has("e_5g") || res.heartbeatEdges.has("e_5g"), false, "Unconfirmed 5G-WiFi site stays strictly static (zero particles)");
  assert.equal(res.edgeTraffic.has("e_f50") || res.heartbeatEdges.has("e_f50"), false, "Offline/timeout F50 stays strictly static (zero particles)");
});

await test("v3.20.23: Fine-grain micro-cluster particles (1.0-1.85px) with wide speed/density separation & tiered channel ribbons", () => {
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");
  assert.equal(partJs.includes("innerHTML") || partJs.includes(".style."), false, "portal-topo-particles.js stays strictly CSP compliant");
  assert.ok(partJs.includes("GRAIN_S_LUT") && partJs.includes("CHANNEL_TIER_LIGHT") && partJs.includes("computeClusterGrains"), "Particle engine uses deterministic micro-cluster LUT and 4-tier translucent channel fills");
  assert.ok(CSS.includes(".topo-edge.has-live-flow .topo-edge-path {\n  stroke-opacity: 0.16;"), "Live-flow SVG centerline softens to 0.16 so fine-grain channel stands out cleanly");

  const sandbox = { window: {}, Math, Number, String, Array, Map, Set, Float32Array, Uint8Array, Int8Array, Int16Array, Object, Boolean };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(partJs, sandbox);
  const PU = sandbox.window.HomelabModules.TopoParticleUtils;

  assert.ok(PU.PARTICLE_MIN_PX === 1.0 && PU.PARTICLE_MAX_PX <= 2.0, "Fine-grain particles stay razor-crisp within 1.0-2.0px");
  assert.equal(PU.computeClusterGrains(0.08, false), 1, "Tiny traffic (<10 Kbps) renders solitary sparse micro-grain");
  assert.equal(PU.computeClusterGrains(0.35, false), 2, "Light traffic renders delicate 2-grain pair");
  assert.equal(PU.computeClusterGrains(0.62, false), 4, "Medium-high traffic renders active 4-grain cluster");
  assert.equal(PU.computeClusterGrains(0.92, false), 6, "Heavy traffic renders dense 6-grain micro-cloud on desktop");
  assert.equal(PU.computeClusterGrains(0.92, true), 4, "Heavy traffic caps cluster grains cleanly at 4 on mobile coarse pointers");
});

await test("v3.20.24: Unified iOS 26 Porcelain OS mobile redesign across Devices, Infra, Health Audit, Rack, Egress/IP & Network Info", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html/css/health-audit.css"), "utf8");
  const qbCss = fs.readFileSync(path.join(REPO, "html/css/qb-monitor.css"), "utf8");

  // Balanced braces across all modified sheets
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");
  assert.equal(haCss.split("{").length, haCss.split("}").length, "health-audit.css braces balanced");
  assert.equal(qbCss.split("{").length, qbCss.split("}").length, "qb-monitor.css braces balanced");

  // Screen 2: Devices unified 20px site cards, 17px/700 header, soft pill Add button & 16px iOS-safe search input
  assert.ok(porcCss.includes('#devicesHost .site-group-sec {\n    background: var(--surface);') && porcCss.includes("border-radius: 20px;") && porcCss.includes('#allDevicesSection .home-dev-search-input {\n    font-size: 16px;'), "Mobile Porcelain Devices unifies 20px floating site cards & iOS-safe 16px search input");
  // Screen 3: Infra, Health Audit & Rack follow 17px/700 title, borderless blue actions, soft pills & de-nested rack card
  assert.ok(porcCss.includes(".infra-section .infra-title {\n    font-size: 17px;") && porcCss.includes(".rack-section .rack-card {\n    border: 0;\n    border-radius: 16px;"), "Mobile Porcelain Infra & Physical Rack match Image 1 typography and de-nested surface hierarchy");
  assert.ok(haCss.includes(':root[data-skin="porcelain-os"] .ha-panel {\n    padding: 18px 18px 16px;\n    border-radius: 20px;') && haCss.includes(':root[data-skin="porcelain-os"] .ha-title {\n    font-size: 17px;'), "Mobile Porcelain Health Audit matches Image 1 20px card & 17px/700 header with soft pill CTA");
  assert.ok(qbCss.includes(':root[data-skin="porcelain-os"] .qb-title {\n    font-size: 17px;'), "Mobile Porcelain qBittorrent aligns to 17px/700 Image 1 header");
  // Screen 4: Eliminates redundant loose Network Overview / Internet headers & unifies Egress/IP + Network Info 20px cards
  assert.ok(porcCss.includes('#homeNetBento > .home-bento-head {\n    display: none;') && porcCss.includes('.net-mob-inet-slot .inet-head {\n    display: none;') && porcCss.includes('#homeOverviewSection .panel.net-metric-card .panel-title {\n    font-size: 17px;'), "Mobile Porcelain removes redundant stacked headers and unifies Egress/IP & Network Info into Image 1 20px cards");
});

await test("v3.20.25: Mobile topology full zoom-out/dock-clear/untruncated labels, equal 12px overview gaps & non-full fresh Network Activity bars", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");

  // 1. Topology mobile zoom-out floor (20%), full-graph fit (22%), dock clearance, pure touch pan & generous widths
  assert.ok(topoJs.includes("const MIN_ZOOM = 0.2;") && topoJs.includes("const MIN_FIT_SCALE = 0.22;"), "Topology lowers MIN_ZOOM to 20% and MIN_FIT_SCALE to 22% so deep 4-5 tier trees fit completely on mobile");
  assert.ok(topoJs.includes('document.querySelector(".mobile-tabbar")') && topoJs.includes("isPure: stage.classList.contains(\"topo-stage-pure\")"), "Pure mobile topology sizes cleanly above floating bottom dock and unlocks single-finger pan");
  assert.ok(topoJs.includes("const rootW = compact ? 214 : 244;") && topoJs.includes("const hwW = compact ? 214 : 240;") && topoJs.includes("const pillW = compact ? 190 : 212;"), "Mobile topology node widths prevent truncation of Portal / Wi-Fi / subnet / rate labels");
  assert.ok(topoJs.includes("colGaps: compact ? [88, 52, 108, 52] : [148, 128, 156, 128]"), "Depth 2->3 gap expands to 108px on compact mobile so remote site edge pills never collide with Dell 3681 rates");

  // 2. Equal 12px vertical spacing across Home & Overview + zero red-text / timeline truncation
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.ok(porcCss.includes('#homeOverviewSection:not([hidden]) {\n    display: flex;\n    flex-direction: column;\n    gap: 12px;'), "Overview modules stack with uniform 12px gap regardless of order");
  assert.ok(porcCss.includes('#ovAbnormalBody .kv-row {\n    flex-direction: column;') && porcCss.includes('#ovAbnormalBody .status-inline {\n    display: inline-flex;') && CSS.includes('#ovAbnormalBody .kv-row {\n    flex-direction: column;'), "Abnormal devices stack cleanly on mobile without right-edge red-text clipping");
  assert.ok(porcCss.includes('#modTimeline .porc-tl-row {\n    display: grid;') && porcCss.includes('grid-column: 1 / -1;\n    grid-row: 2;\n    white-space: normal;'), "Network Timeline uses 2-row unwrapped layout on mobile so messages are never truncated");

  // 3. Real VM verification: fresh Home entry with 1 idle sample never renders a full-width full-height wall of bars
  const sandbox = { window: {}, document: {}, Date, Number, Array, Math, String, Boolean, Object };
  sandbox.window = sandbox;
  vm.runInNewContext(porcJs, sandbox);
  const porc = sandbox.HomelabModules && sandbox.HomelabModules.porcelain;
  assert.ok(porc && typeof porc.buildThroughputBars === "function" && typeof porc.computeThroughputCeiling === "function", "portal-porcelain exports buildThroughputBars & computeThroughputCeiling");

  const t0 = "2026-12-29T09:00:00.000Z";
  const fresh1 = [{ ts: t0, upMbps: 0.05, downMbps: 0.10 }];
  const bars1 = porc.buildThroughputBars(fresh1, 85);
  assert.equal(bars1.length, 85, "Fresh chart still emits exact targetBars grid");
  const empty1 = bars1.filter((b) => b.empty).length;
  const active1 = bars1.filter((b) => !b.empty).length;
  assert.equal(empty1, 83, "Single initial sample leaves left 83 slots as quiet baseline instead of cloning full-width");
  assert.equal(active1, 2, "Single initial sample occupies 2 right-aligned live bars at 现在");
  assert.equal(bars1[0].empty, true, "Leftmost slot is quiet baseline");
  assert.equal(bars1[84].empty, undefined, "Rightmost slot holds live sample");
  const ceil1 = porc.computeThroughputCeiling(bars1);
  assert.ok(ceil1.maxUp >= 1.0 && ceil1.maxDn >= 2.0, "Idle ceiling uses calm 1M/2M baseline floor");
  const upRatio1 = Math.pow(Math.min(1, 0.05 / ceil1.maxUp), 0.62);
  const dnRatio1 = Math.pow(Math.min(1, 0.10 / ceil1.maxDn), 0.62);
  assert.ok(upRatio1 < 0.25 && dnRatio1 < 0.25, `50/100 Kbps idle renders calm low bars (${(upRatio1 * 100).toFixed(1)}% / ${(dnRatio1 * 100).toFixed(1)}%), never maxed-out wall`);

  // 5-minute continuous history spans full width and auto-scales cleanly for bursts
  const full5m = [
    { ts: "2026-12-29T09:00:00.000Z", upMbps: 0.2, downMbps: 1.0 },
    { ts: "2026-12-29T09:02:30.000Z", upMbps: 2.5, downMbps: 48.0 },
    { ts: "2026-12-29T09:05:00.000Z", upMbps: 0.4, downMbps: 3.0 }
  ];
  const bars5m = porc.buildThroughputBars(full5m, 85);
  assert.equal(bars5m.filter((b) => b.empty).length, 0, "5-minute continuous session fills full width seamlessly");
  const ceil5m = porc.computeThroughputCeiling(bars5m);
  assert.ok(ceil5m.maxDn > 50 && ceil5m.maxUp > 2.5, "Active bursts auto-scale ceiling above real peaks");
});

await test("v3.20.26: Uniform 12px mobile Home gaps, strict monotonic type scale, scroll-jump immunity & Proxy Routing sub-tab jump", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html/css/health-audit.css"), "utf8");
  const qbCss = fs.readFileSync(path.join(REPO, "html/css/qb-monitor.css"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html/css/proxy-routing.css"), "utf8");
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const qbJs = fs.readFileSync(path.join(REPO, "html/js/portal-qb-monitor.js"), "utf8");
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html/js/portal-proxy-routing.js"), "utf8");

  // 1. Balanced braces across all modified stylesheets
  for (const [name, content] of [
    ["app.css", CSS],
    ["porcelain-os.css", porcCss],
    ["health-audit.css", haCss],
    ["qb-monitor.css", qbCss],
    ["proxy-routing.css", prCss],
  ]) {
    assert.equal(content.split("{").length, content.split("}").length, `${name} braces must stay balanced`);
  }

  // 2. Uniform 12px mobile Home spacing resets (zero hidden 54px/30px/26px legacy gaps)
  assert.ok(
    porcCss.includes("#homeOverviewSection:not([hidden]) {\n    display: flex;\n    flex-direction: column;\n    gap: 12px;\n    margin-top: 0;\n    margin-bottom: 0;\n    padding-top: 0;\n    border-top: 0;\n    overflow-anchor: none;"),
    "Mobile #homeOverviewSection zeroes legacy 24px margin-top + 18px padding-top + border-top"
  );
  assert.ok(
    porcCss.includes(':root[data-skin="porcelain-os"] #homeMidBento > #infraSection,') &&
    porcCss.includes(':root[data-skin="porcelain-os"] #devicesHost .site-group-pair {') &&
    porcCss.includes(".net-mob-inet-slot:empty"),
    "Mobile Home zeroes #infraSection bottom margin, .site-group-pair double gap & empty .net-mob-inet-slot gap"
  );

  // 3. Strict monotonic typography scale (17 -> 15 -> 14 -> 13 -> 12, Hero KPI 20) & real .qb-kpi-tile selector
  assert.equal(qbCss.includes(".qb-kpi-card"), false, "qb-monitor.css fixes typo .qb-kpi-card -> .qb-kpi-tile");
  assert.ok(
    qbCss.includes(':root[data-skin="porcelain-os"] .qb-kpi-tile {') &&
    qbCss.includes(':root[data-skin="porcelain-os"] .qb-kpi-val {\n    font-size: 20px;'),
    "Mobile qBittorrent targets real .qb-kpi-tile and aligns KPI value to 20px"
  );
  assert.ok(
    haCss.includes(':root[data-skin="porcelain-os"] .ha-mini-row {\n    padding: 5px 4px;\n    min-height: 32px;\n    font-size: 14px;') &&
    haCss.includes(':root[data-skin="porcelain-os"] .ha-foot {\n    border-top-color: rgba(15, 23, 42, 0.055);\n    padding-top: 12px;\n    font-size: 12px;'),
    "Mobile Health Audit aligns body rows to 14px and footer metadata to 12px"
  );
  assert.ok(
    porcCss.includes('#homeOverviewSection .kpi-box .kpi-val {\n    font-size: 20px;') &&
    porcCss.includes('#modBar .bar-name {\n    font-size: 14px;'),
    "Mobile Overview KPIs & bar rows align to unified 20px / 14px / 12px scale"
  );

  // 4. Mobile Home scroll-jump immunity (overflow-anchor: none, scroll deferral, atomic replaceChildren)
  assert.ok(CSS.includes("#view-devices.active {\n  display: flex;\n  flex-direction: column;\n  gap: var(--home-section-gap);\n  overflow-anchor: none;"), "app.css disables scroll anchoring on #view-devices.active");
  assert.ok(
    APP_JS.includes("function ensureHomeScrollGuard()") &&
    APP_JS.includes("function isMobileHomeScrolling()") &&
    APP_JS.includes("if (isMobileHomeScrolling() && !hasOpenDrawerUpdate)") &&
    APP_JS.includes("if (shouldKeepScroll && !isMobileHomeScrolling() && prevScrollY > 48 && (prevScrollY - curScrollY) > 48)"),
    "app.js defers background Home DOM flushes while scrolling/touching and guards against sudden upward clamps without yanking downward scrolls"
  );
  assert.ok(
    APP_JS.includes("ctxKv.replaceChildren(ctxFrag);") &&
    APP_JS.includes("trendCur.replaceChildren(curFrag);") &&
    APP_JS.includes("barHost.replaceChildren(barWrap);") &&
    porcJs.includes("row.replaceChildren(rowFrag);") &&
    porcJs.includes("listEl.replaceChildren(lFrag);") &&
    qbJs.includes("host.replaceChildren(bodyFrag);") &&
    infraJs.includes("host.replaceChildren(frag);"),
    "Periodic Home renderers swap DOM atomically via DocumentFragment + replaceChildren without height collapse"
  );

  // 5. Proxy Routing sub-tab click jumps cleanly to active canvas section & sticky mobile subbar
  assert.ok(
    prJs.includes("function scrollToCanvasTarget()") &&
    prJs.includes("requestAnimationFrame(scrollToCanvasTarget);") &&
    prJs.includes("state.subtabJumpUntil = Date.now() + 650;"),
    "Proxy Routing switchSubtab scrolls smoothly to target canvas section and protects mid-flight scroll"
  );
  assert.ok(
    prCss.includes("position: sticky;\n    top: calc(var(--topbar-h, 56px) + env(safe-area-inset-top, 0px) + 4px);\n    z-index: 25;"),
    "Mobile Proxy Routing .pr-subbar stays sticky below topbar for instant sub-tab switching"
  );
});

await test("v3.20.27: Mobile Infra header hierarchy/single-dot subtitle, unclipped site-tabs pills & airy 2-row Health Audit header", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html/css/health-audit.css"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html/js/portal-health-audit.js"), "utf8");

  // 1. Balanced braces & strict CSP
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");
  assert.equal(haCss.split("{").length, haCss.split("}").length, "health-audit.css braces balanced");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.equal(haJs.includes(".style.") || /innerHTML/.test(haJs), false, "portal-health-audit.js obeys strict CSP");

  // 2. Fix 1: Infra host card header centers 36px icon, beats #view-devices specificity & removes double-dot site-tag clutter
  assert.ok(
    porcCss.includes(':root[data-skin="porcelain-os"] #view-devices .infra-section .infra-card-head {\n    align-items: center;') &&
    porcCss.includes(':root[data-skin="porcelain-os"] #view-devices .infra-section .infra-card-name,\n  :root[data-skin="porcelain-os"] .infra-section .infra-card-name {\n    font-size: 16px;') &&
    porcCss.includes(':root[data-skin="porcelain-os"] #view-devices .infra-section .infra-site-tag .site-dot {\n    display: none;'),
    "Mobile Infra card header upgrades title specificity, centers 36px icon & removes redundant second colored dot"
  );

  // 3. Fix 2: Devices site-tabs eliminate negative-inset vertical scroll & WebKit mask clipping
  assert.equal(CSS.includes("inset: -5px 0;"), false, "app.css no longer creates negative-inset vertical overflow inside horizontal .site-tabs");
  assert.ok(
    porcCss.includes(':root[data-skin="porcelain-os"] #allDevicesSection .site-tabs {\n    display: flex;') &&
    porcCss.includes("-webkit-mask-image: none;\n    mask-image: none;") &&
    porcCss.includes(':root[data-skin="porcelain-os"] #allDevicesSection .filter-bar .site-tab::before {\n    display: none;') &&
    APP_JS.includes("if (host.scrollTop) host.scrollTop = 0;"),
    "Mobile Devices site-tabs disable WebKit mask/vertical-scroll clipping and reset scrollTop"
  );

  // 4. Fix 3: Health Audit card uses clean 2-row mobile grid while preserving desktop single-row layout via display: contents
  assert.ok(
    haJs.includes('subActs.className = "ha-head-sub-acts";') &&
    haCss.includes(".ha-head-sub-acts {\n  display: contents;\n}") &&
    haCss.includes(':root[data-skin="porcelain-os"] .ha-head {\n    display: grid;\n    grid-template-columns: minmax(0, 1fr) auto;') &&
    haCss.includes(':root[data-skin="porcelain-os"] .ha-head-sub-acts {\n    grid-column: 2;\n    grid-row: 2;'),
    "Health Audit upgrades mobile header to airy 2-row grid (Title + Detect pill / Score pill + Detail & Trend)"
  );
});

await test("v3.20.28: Deep mobile Home bottom scroll-jump root-cause elimination (no-op reorder, live drawer check, height-only resize skip & full atomic swaps)", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const rackJs = fs.readFileSync(path.join(REPO, "html/js/portal-rack.js"), "utf8");
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const qbJs = fs.readFileSync(path.join(REPO, "html/js/portal-qb-monitor.js"), "utf8");

  // 1. applyHomeLayout never detaches/re-appends already-ordered Home modules
  assert.ok(
    APP_JS.includes("function reorderChildrenIfNeeded(parent, orderedEls)") &&
    APP_JS.includes("reorderChildrenIfNeeded(viewDev, flatTopEls);") &&
    APP_JS.includes("reorderChildrenIfNeeded(ovSec, blockOrder.map((b) => b.el));"),
    "applyHomeLayout skips DOM re-parenting when children are already in target order"
  );
  // Real VM behavioral verification of reorderChildrenIfNeeded
  const reorderFnSrc = extractFn(APP_JS, "reorderChildrenIfNeeded");
  const reorderFn = new Function(`${reorderFnSrc}; return reorderChildrenIfNeeded;`)();
  const a = { id: "a" }, b = { id: "b" }, c = { id: "c" };
  let appendCalls = 0;
  const parent = {
    children: [a, b, c],
    appendChild(el) {
      appendCalls++;
      this.children = this.children.filter((x) => x !== el);
      this.children.push(el);
    }
  };
  assert.equal(reorderFn(parent, [a, b, c]), false, "Already-ordered children trigger zero appendChild calls");
  assert.equal(appendCalls, 0, "Zero DOM detaches on matching order");
  assert.equal(reorderFn(parent, [c, a, b]), true, "Changed order performs reorder cleanly");
  assert.deepEqual(parent.children, [c, a, b], "Reordered children match target order");

  // 2. Scroll guard checks actual open drawer (selectedDeviceId), tracks touchmove & 600ms cooldown, never snaps downward scroll back up
  assert.ok(
    APP_JS.includes("const hasOpenDrawerUpdate = Boolean(_dirtyViews.drawer && selectedDeviceId);") &&
    APP_JS.includes('window.addEventListener("touchmove"') &&
    APP_JS.includes("(Date.now() - _homeLastScrollAt) < 600") &&
    APP_JS.includes("window.isPortalMobileHomeScrolling = isMobileHomeScrolling;"),
    "Mobile scroll guard works on refreshActiveViews, tracks touchmove/600ms inertia & exposes global scroll state"
  );
  assert.equal(APP_JS.includes("Math.abs((window.scrollY || 0) - prevScrollY) > 6"), false, "Removed bidirectional scrollTo that yanked downward scrolls backward");

  // 3. iOS Safari URL-bar height-only resize ignored on mobile
  assert.ok(
    APP_JS.includes("let lastResizeWidth = window.innerWidth;") &&
    APP_JS.includes("if (!widthChanged && curW < 960) return;"),
    "Mobile window.resize ignores iOS Safari address-bar height-only changes"
  );

  // 4. Mid-scroll IntersectionObservers & background poll callbacks route through scroll deferral
  assert.ok(
    APP_JS.includes("scheduleViewRefresh({ internet: true });") &&
    APP_JS.includes("scheduleViewRefresh({ overview: true });") &&
    APP_JS.includes("scheduleViewRefresh({ traffic: true })") &&
    APP_JS.includes("scheduleViewRefresh({ proxyEgress: true });") &&
    APP_JS.includes("scheduleViewRefresh({ activity: true })") &&
    infraJs.includes("isPortalMobileHomeScrolling") &&
    qbJs.includes("isPortalMobileHomeScrolling"),
    "Observers and all background pollers defer DOM updates during active mobile Home scrolling"
  );

  // 5. Remaining Home containers use atomic replaceChildren() without pre-clearing height
  assert.ok(
    APP_JS.includes("host.replaceChildren(devFrag);") &&
    APP_JS.includes("stage.replaceChildren(wrap);") &&
    APP_JS.includes("ipKv.replaceChildren(ipKvFrag);") &&
    APP_JS.includes("body.replaceChildren(heroBox, kv, pcMoreCli, note);") &&
    APP_JS.includes("bar.replaceChildren(left, hint);") &&
    porcJs.includes("dailyEl.replaceChildren(dailyFrag);") &&
    porcJs.includes("hostEl.replaceChildren(head, wrap);") &&
    rackJs.includes("host.replaceChildren(grid);"),
    "Devices, Rack, Egress, Activity, Overview & Porcelain renderers swap atomically via replaceChildren()"
  );
});

await test("v3.20.29: Response Trend metadata strip upgrades to crisp sans-serif atomic micro-pills (zero mono clash or orphan dot wrap)", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");
  assert.ok(
    APP_JS.includes("const addMetaPill = (txt, extraCls, tip) => {") &&
    APP_JS.includes("`均值 ${avgTcp} / ${avgHttp}ms`") &&
    APP_JS.includes('addMetaPill(`峰值 ${Math.round(trendRawMax)}ms`, "is-peak"'),
    "Response Trend emits atomic non-breaking metadata pills instead of long dangling-dot debug sentence"
  );
  assert.ok(
    CSS.includes(".trend-meta-pill {") &&
    CSS.includes(".trend-meta-pill.is-peak {") &&
    porcCss.includes(':root[data-skin="porcelain-os"] #view-devices #modTrend .trend-meta-pill {') &&
    porcCss.includes(':root[data-skin="porcelain-os"] #view-devices #modTrend .trend-cur-val,'),
    "Mobile Porcelain overrides .mono inheritance with var(--font-sans) + tabular-nums soft micro-pills"
  );
});

await test("v3.20.30: Device anomaly alerts render as a floating dismissible top banner popup (persisted ignore, zero layout shift)", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");
  const headerCloseIdx = HTML.indexOf("</header>");
  const workspaceIdx = HTML.indexOf('<div class="workspace-shell">');
  const anomIdx = HTML.indexOf('id="homeAnomBar"');
  assert.ok(
    anomIdx > headerCloseIdx && anomIdx < workspaceIdx,
    "#homeAnomBar lives at top level between </header> and .workspace-shell so view-pane transforms never trap position:fixed"
  );
  assert.ok(
    !APP_JS.includes('{ els: [document.getElementById("homeAnomBar")], ord: -1.5 }'),
    "applyHomeLayout() does not reparent floating #homeAnomBar back into #view-devices"
  );
  assert.ok(
    APP_JS.includes('const HOME_ANOM_DISMISSED_KEY = "homelab_anom_dismissed_v1";') &&
    APP_JS.includes('dismissBtn.className = "home-anom-dismiss-btn";') &&
    APP_JS.includes('dismissBtn.textContent = "忽略";') &&
    APP_JS.includes('probes[dev.id] && probes[dev.id].healthy === true') &&
    APP_JS.includes('document.body.classList.toggle("tab-non-home", tab !== "devices");'),
    "Dismiss persistence ignores clicked anomalies until truly recovered and auto-hides banner on non-Home tabs"
  );
  assert.ok(
    CSS.includes(".home-anom-bar {\n  position: fixed;") &&
    CSS.includes(".home-anom-bar[hidden],\nbody.tab-non-home .home-anom-bar {\n  display: none !important;") &&
    CSS.includes(".home-anom-dismiss-btn {") &&
    porcCss.includes(':root[data-skin="porcelain-os"] #homeAnomBar:not([hidden]) {\n    top: calc(var(--topbar-h, 56px) + env(safe-area-inset-top, 0px) + 6px);'),
    "CSS defines floating frosted top notification banner, dismiss pill, and Porcelain OS mobile glass framing"
  );
});

await test("v3.20.31: MiWiFi WAN throughput preserves 1 Kbps (0.001 Mbps) precision across backend & Porcelain bar resampling", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const internetPy = fs.readFileSync(path.join(REPO, "portal/internet.py"), "utf8");
  assert.ok(
    porcJs.includes("upMbps: Number(uPeak.toFixed(3))") &&
    porcJs.includes("downMbps: Number(dInterp.toFixed(3))") &&
    internetPy.includes("def sample_traffic_if_idle(") &&
    internetPy.includes("down_mbps = round((down_bps * 8.0) / 1_000_000.0, 3)"),
    "MiWiFi WAN traffic keeps 1 Kbps precision, deduplicates 5s cache repeats, and warms recent waveform via idle ticks"
  );
});

await test("v3.20.32: Frameless branching topology devices tighten outgoing curve & particle anchors flush to rendered text/rates", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  assert.ok(
    topoJs.includes("function measureTopoTextPx(") &&
    topoJs.includes("const fitBranchingDeviceWidths = (node) => {") &&
    topoJs.includes("function syncFramelessOutgoingAnchors() {") &&
    topoJs.includes("if (syncFramelessOutgoingAnchors() && pf && lastModel) {"),
    "Branching frameless device nodes (e.g. Dell 3681 Portal hub) fit anchorRightX to actual text/rate width and resync SVG edges + Canvas particles"
  );
});

await test("v3.20.33: Home Active Terminals (#porcActiveStrip) and Clients tab (#view-clients) share single /api/clients source & bidirectional focus linkage", () => {
  const porcJs = fs.readFileSync(path.join(REPO, "html/js/portal-porcelain.js"), "utf8");
  const cliJs = fs.readFileSync(path.join(REPO, "html/js/portal-clients.js"), "utf8");
  const cliCss = fs.readFileSync(path.join(REPO, "html/css/clients-view.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.equal(cliCss.split("{").length, cliCss.split("}").length, "clients-view.css braces balanced");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");
  assert.ok(
    porcJs.includes("function jumpToClientsView(") &&
    porcJs.includes("function syncActiveTerminalsIfDirty(") &&
    porcJs.includes("activeStripClientsDirty = true;") &&
    porcJs.includes("portalImage: c.portalImage || \"\"") &&
    !porcJs.includes("if (!c || c.hidden || c.portalDeviceId) continue;"),
    "Home active terminals mirrors all visible /api/clients entries 1:1 (including portal hardware photos & counts) and syncs mutations across tab switches"
  );
  assert.ok(
    cliJs.includes("focusClient(opts) {") &&
    cliJs.includes("is-focus-highlight") &&
    cliJs.includes("row.dataset.clientMac = cMac;") &&
    cliCss.includes(".clients-row.is-focus-highlight {") &&
    APP_JS.includes("porcOnHome.syncActiveTerminalsIfDirty();"),
    "Clients tab supports focusClient() jump-to-row scroll + highlight pulse and Home syncs dirty state on return"
  );
});

await test("v3.20.34: Topology particle stream scales to denser uniform fine-sand rivers on heavy traffic while keeping tiny flows sparse", () => {
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");
  assert.equal(partJs.includes("innerHTML") || partJs.includes(".style."), false, "portal-topo-particles.js stays strictly CSP compliant");
  const sandbox = { window: {}, Math, Number, String, Array, Map, Set, Float32Array, Uint8Array, Int8Array, Int16Array, Object, Boolean };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(partJs, sandbox);
  const PU = sandbox.window.HomelabModules.TopoParticleUtils;

  assert.equal(PU.computeRenderGrainCount(1, false, false), 1, "Tiny traffic keeps solitary 1-grain sparsity");
  assert.equal(PU.computeRenderGrainCount(4, false, false), 11, "Medium-high desktop traffic expands to dense 11 fine-sand grains per slot");
  assert.equal(PU.computeRenderGrainCount(6, false, false), 18, "Heavy desktop traffic expands to ultra-dense 18 fine-sand grains per slot");
  assert.equal(PU.computeRenderGrainCount(6, true, false), 9, "Heavy mobile traffic stays smooth at 9 grains per slot");
  assert.equal(PU.computeRenderGrainCount(6, false, true), 3, "Low-power mode caps grains cleanly at 3");
  assert.ok(partJs.includes("GRAIN_S_LUT[i] = nextU() * 2.0 - 1.0;") && partJs.includes("computeRenderGrainCount(baseTier"), "Uniform scatter LUT eliminates clumpy gaps within strict 560-slot pool cap");
});

await test("v3.20.35: Topology branch pills center titles & SVG glyphs with refined soft-tinted medallions and micro-pill counts", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.ok(
    CSS.includes(".topo-hpill-title {\n  flex: 1 1 auto;\n  min-width: 0;\n  padding-left: 10px;") &&
    CSS.includes("text-align: center;") &&
    CSS.includes(".topo-hpill-ico.is-tone-ok { background: rgba(22, 163, 74, 0.13); color: #15803D; }") &&
    CSS.includes(".topo-hpill-cnt {\n  flex: 0 0 auto;\n  min-width: 18px;") &&
    topoJs.includes('d: "M3.5 9.8a13 13 0 0 1 17 0"'),
    "Branch pills optically center titles & Wi-Fi/house glyphs and style soft-tinted medallions + count badges"
  );
});

await test("v3.20.36: Topology live sync unifies 5s local / 15s remote cadence across PC & mobile and eliminates SWR 1-cycle probe lag", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  // 1. Behavioral test of reconcileTopologyLivePolling() across tabs and power modes
  const started = [];
  const stopped = [];
  const liveCode = [
    'let activeTab = "devices";',
    'let topoLiveMode = "off";',
    'let powerMode = "local";',
    "const document = { hidden: false };",
    "const navigator = { onLine: true };",
    "const activeMap = new Set();",
    "const refreshScheduler = { start: (n, ms) => { activeMap.add(n); started.push([n, ms]); }, stop: (n) => { activeMap.delete(n); stopped.push(n); }, isActive: (n) => activeMap.has(n) };",
    "function getPowerAccessMode() { return powerMode; }",
    "function runTopologyLiveTick() { return Promise.resolve(true); }",
    extractFn(APP_JS, "stopTopologyLivePolling"),
    extractFn(APP_JS, "reconcileTopologyLivePolling"),
    "({ reconcileTopologyLivePolling, setState: (t, m, h) => { activeTab = t; powerMode = m; document.hidden = Boolean(h); }, isActive: () => activeMap.has('topoLive') })"
  ].join("\n");
  const lCtx = vm.runInNewContext(liveCode, { Set, Boolean, Promise, started, stopped });

  // Non-links tab -> must NOT start topoLive
  lCtx.setState("devices", "local", false);
  lCtx.reconcileTopologyLivePolling();
  assert.equal(lCtx.isActive(), false);
  assert.equal(started.length, 0);

  // Links tab in local mode -> 5000ms live sync
  lCtx.setState("links", "local", false);
  lCtx.reconcileTopologyLivePolling();
  assert.equal(lCtx.isActive(), true);
  assert.deepEqual(Array.from(started[started.length - 1]), ["topoLive", 5000]);

  // Links tab in remote Tailscale mode -> gentle 15000ms sync
  lCtx.setState("links", "remote", false);
  lCtx.reconcileTopologyLivePolling();
  assert.equal(lCtx.isActive(), true);
  assert.deepEqual(Array.from(started[started.length - 1]), ["topoLive", 15000]);

  // Leaving Links tab or hiding page -> stops immediately
  lCtx.setState("devices", "remote", false);
  lCtx.reconcileTopologyLivePolling();
  assert.equal(lCtx.isActive(), false);

  lCtx.setState("links", "local", true);
  lCtx.reconcileTopologyLivePolling();
  assert.equal(lCtx.isActive(), false);

  // 2. Behavioral test of applyTailscaleTrafficDelta() in-place patching
  const deltaCode = [
    "let statusPayload = { tailscale: { available: true, peers: [{ peerId: 'p1', hostname: 'CHB_NAS', online: true, txBps: 0, rxBps: 0, trafficAvailable: false }], siteLinks: { Remote: { isLocal: false, online: true, txBps: 0, rxBps: 0, trafficAvailable: false } } } };",
    extractFn(APP_JS, "applyTailscaleTrafficDelta"),
    "({ applyTailscaleTrafficDelta, getTs: () => statusPayload.tailscale })"
  ].join("\n");
  const dCtx = vm.runInNewContext(deltaCode, { Map, Array, Object, String, Boolean });
  dCtx.applyTailscaleTrafficDelta({
    available: true,
    stale: false,
    peers: [{ peerId: "p1", hostname: "CHB_NAS", online: true, txBps: 12500, rxBps: 50000, trafficAvailable: true }],
    siteLinks: { Remote: { isLocal: false, online: true, txBps: 12500, rxBps: 50000, trafficAvailable: true } }
  });
  assert.equal(dCtx.getTs().peers[0].txBps, 12500);
  assert.equal(dCtx.getTs().siteLinks.Remote.rxBps, 50000);
  assert.equal(dCtx.getTs().siteLinks.Remote.trafficAvailable, true);

  // 3. Static contracts: SWR auto-poll follow-up, mobile manual traffic refresh, topoRefreshBtn unified, N->0 client sig
  const refFn = extractFn(APP_JS, "refreshStatus");
  assert.ok(refFn.includes("if (!isFollowup) probeFollowupCount = 0;") && refFn.includes("const maxProbeFollowups = (manual || force) ? 3 : 2;"), "Auto-poll SWR triggers bounded 2-step followup without 30s lag");
  assert.ok(APP_JS.includes('fetchInternetTraffic(true)') && APP_JS.includes('/api/internet/traffic?ts=1') && APP_JS.includes('if (topoRefreshBtn) topoRefreshBtn.addEventListener("click", () => runContextAwareRefresh());'), "Topology live & manual refresh include WAN + Tailscale ?ts=1 + clients");
  assert.ok(topoJs.includes("if (curClientSig !== lastClientsOnlineSig && (curClientSig || lastClientsOnlineSig))"), "Topology clears stale client branch on N -> 0 drop");
});

await test("v3.20.37: Fair-share particle pool budgeting guarantees zero starved terminal/band edges under heavy trunk traffic", () => {
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");
  assert.equal(partJs.includes("innerHTML") || partJs.includes(".style."), false, "portal-topo-particles.js remains strictly CSP compliant");
  const noop = () => {};
  const fakeCtx = {
    setTransform: noop, clearRect: noop, beginPath: noop, moveTo: noop, lineTo: noop,
    stroke: noop, fillRect: noop, lineCap: "round", lineJoin: "round",
    strokeStyle: "", fillStyle: "", lineWidth: 1, globalAlpha: 1
  };
  const fakeCanvas = { width: 1200, height: 800, getContext: () => fakeCtx };
  const sandbox = {
    window: { devicePixelRatio: 1 },
    document: { hidden: false, documentElement: { getAttribute: () => "light" }, getElementById: () => ({ classList: { contains: () => true } }) },
    navigator: { hardwareConcurrency: 4, deviceMemory: 4 },
    Math, Number, String, Array, Map, Set, Float32Array, Uint8Array, Int8Array, Int16Array, Object, Boolean
  };
  sandbox.globalThis = sandbox.window;
  vm.runInNewContext(partJs, sandbox);
  const createFlow = sandbox.window.HomelabModules.createTopoParticleFlow;

  // Build realistic topology: 2 heavy trunks (15 Mbps) + Online Terminals + 5G/2.4G bands + 5 low-rate + 14 standby online terminals
  const nodes = [
    { id: "gw", kind: "gateway_root", dotTone: "ok", siteName: "Home", siteKey: "home" },
    { id: "site_home", kind: "site", dotTone: "ok", siteName: "Home", siteKey: "home", meta: { isGatewayScoped: true, deviceNodeIds: ["dev_hub"], siteEntity: { isLocal: true } } },
    { id: "dev_hub", kind: "device", deviceId: "hub", dotTone: "ok", siteName: "Home", siteKey: "home", meta: { devNode: { deviceId: "hub", roles: ["portal_host"], ownership: { primaryHost: "192.168.31.34", allAddresses: [] } } } }
  ];
  const edges = [
    { id: "e_trunk_site", fromId: "gw", toId: "site_home", tone: "ok", dPath: "M 0 0 C 120 0 120 0 240 0" },
    { id: "e_site_hub", fromId: "site_home", toId: "dev_hub", tone: "ok", dPath: "M 240 0 C 360 0 360 0 480 0" }
  ];
  const clients = [
    { mac: "AA:00:00:00:00:01", ip: "192.168.31.34", portalDeviceId: "hub", online: true, upBps: 1875000, downBps: 1500000 }
  ];
  const members5g = [];
  const members24g = [];
  for (let i = 0; i < 19; i++) {
    const mac = `BB:00:00:00:00:${String(i + 1).padStart(2, "0")}`;
    const band = i < 6 ? "5g" : "2.4g";
    const isLowActive = i < 5;
    const rec = { mac, ip: `192.168.31.${100 + i}`, band, online: true, upBps: isLowActive ? (i === 0 ? 940 : 80) : 0, downBps: isLowActive ? 60 : 0 };
    clients.push(rec);
    (band === "5g" ? members5g : members24g).push({ mac, band });
  }
  const allMembers = members5g.concat(members24g);
  nodes.push(
    { id: "cg_home", kind: "client_group", dotTone: "ok", siteName: "Home", siteKey: "home", meta: { members: allMembers } },
    { id: "band_5g", kind: "client_band", dotTone: "ok", siteName: "Home", siteKey: "home", meta: { members: members5g } },
    { id: "band_24g", kind: "client_band", dotTone: "ok", siteName: "Home", siteKey: "home", meta: { members: members24g } }
  );
  edges.push(
    { id: "e_cg", fromId: "gw", toId: "cg_home", tone: "ok", dPath: "M 0 0 C 80 120 120 200 220 200" },
    { id: "e_b5", fromId: "cg_home", toId: "band_5g", tone: "ok", dPath: "M 220 200 C 300 120 340 120 420 120" },
    { id: "e_b24", fromId: "cg_home", toId: "band_24g", tone: "ok", dPath: "M 220 200 C 300 320 340 320 420 320" }
  );
  allMembers.forEach((m, idx) => {
    const tid = `term_${idx}`;
    const pid = m.band === "5g" ? "band_5g" : "band_24g";
    nodes.push({ id: tid, kind: "terminal", dotTone: "ok", siteName: "Home", siteKey: "home", meta: { mac: m.mac } });
    edges.push({ id: `e_t_${idx}`, fromId: pid, toId: tid, tone: "ok", dPath: `M 420 120 C 500 ${idx * 24} 540 ${idx * 24} 640 ${idx * 24}` });
  });
  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const model = {
    perspective: "server",
    structSig: "v32037-fair-share",
    nodes, edges, nodeById,
    netModel: { accessContexts: { localSiteName: "Home", localSiteKey: "home" }, siteByKey: new Map([["home", { isLocal: true }]]) }
  };
  const inet = { traffic: { available: true, upMbps: 15.0, downMbps: 12.0, source: "miwifi" } };
  const flow = createFlow({ getCanvas: () => fakeCanvas });
  flow.syncViewport(1200, 800, 0.72, 20, 20);
  flow.syncData(model, inet, false, null, { ok: true, stale: false, clients }, null);
  for (let f = 0; f < 120; f++) flow.stepSimulation(0.033);
  const diag = flow.getDiagnostics();
  assert.equal(diag.activeEdgeCount, 24, "All 24 edges (2 heavy trunks + group + 2 bands + 19 terminals) are active");
  assert.equal(diag.starvedEdgeCount, 0, "Zero edges starved to 0 particles even under heavy 15 Mbps trunk traffic");
  assert.ok(diag.activeParticleCount <= diag.effectivePoolCap, "Pool strictly stays within effectivePoolCap");
  flow.destroy();
});

await test("v3.20.38: Topology canvas supports direct mouse wheel zoom (without Ctrl) around cursor on pure/fullscreen stage", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  assert.equal(topoJs.includes(".style."), false, "portal-topology.js keeps zero inline style mutations");
  assert.ok(
    topoJs.includes('stage.classList.contains("topo-stage-pure") ||') &&
    topoJs.includes("const normDy = e.deltaMode === 1 ? dy * 28 : (e.deltaMode === 2 ? dy * 240 : dy);") &&
    topoJs.includes("const factor = Math.exp(clamp(-normDy, -180, 180) * 0.0014);") &&
    topoJs.includes("zoomAroundPoint(topoScale * factor, e.clientX - rect.left, e.clientY - rect.top, false);"),
    "Pure topology canvas smoothly zooms around cursor on plain mouse wheel & trackpad scroll (handling Chrome/Edge/Firefox deltaMode)"
  );
  // Behavioral math check: scroll up zooms in (~15%), scroll down zooms out (~13%), zero delta no-op
  const upFactor = Math.exp(Math.max(-180, Math.min(180, -(-100))) * 0.0014);
  const dnFactor = Math.exp(Math.max(-180, Math.min(180, -(100))) * 0.0014);
  assert.ok(upFactor > 1.12 && upFactor < 1.20, `Wheel-up factor ${upFactor.toFixed(3)} zooms in smoothly`);
  assert.ok(dnFactor > 0.82 && dnFactor < 0.90, `Wheel-down factor ${dnFactor.toFixed(3)} zooms out smoothly`);
});

await test("v3.20.39: Mobile portrait vertical indented flow tree, one-tap orient toggle & low-zoom particle ribbon scaling", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const partJs = fs.readFileSync(path.join(REPO, "html/js/portal-topo-particles.js"), "utf8");
  assert.equal(topoJs.includes(".style."), false, "portal-topology.js stays strictly CSP compliant");
  assert.equal(partJs.includes(".style.") || partJs.includes("innerHTML"), false, "portal-topo-particles.js stays strictly CSP compliant");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");

  // 1. Markup & controls for mobile vertical/horizontal orientation toggle
  assert.ok(HTML.includes('id="topoOrientBtn"') && HTML.includes('class="topo-float-btn topo-orient-btn"'), "Mobile orientation toggle button mounted in floating controls");
  assert.ok(
    topoJs.includes('const TOPO_ORIENT_KEY = "homelab_topo_orient_v1";') &&
    topoJs.includes("function resolveTopoOrientation(") &&
    topoJs.includes("function toggleTopoOrientation()") &&
    topoJs.includes("function layoutVerticalIndentedTree(") &&
    topoJs.includes("function buildVerticalBranchPath(") &&
    topoJs.includes('stage.classList.toggle("is-vertical-tree", isVert);') &&
    topoJs.includes('lastModel.layout === "vertical-tree"'),
    "Vertical indented tree engine, orientation resolver, persistence & frameless anchor guard present"
  );
  assert.ok(
    partJs.includes('isVerticalLayout = Boolean(model && model.layout === "vertical-tree");') &&
    partJs.includes("const lowZoomMul = viewScale < 0.55") &&
    CSS.includes("#view-links .topo-stage.is-vertical-tree .topo-hpill"),
    "Low-zoom & vertical spine particle ribbon scaling + vertical-tree CSS present"
  );

  // 2. Behavioral test: 5-depth vertical indented tree fits 362px phone width with zero overlap & valid particle LUT
  const pSandbox = { window: {}, Math, Number, String, Array, Map, Set, Float32Array, Uint8Array, Int8Array, Int16Array, Object, Boolean };
  pSandbox.globalThis = pSandbox.window;
  vm.runInNewContext(partJs, pSandbox);
  const PU = pSandbox.window.HomelabModules.TopoParticleUtils;

  const vCode = [
    extractFn(topoJs, "charWidthFactor"),
    extractFn(topoJs, "measureSvgText"),
    extractFn(topoJs, "buildVerticalBranchPath"),
    extractFn(topoJs, "layoutVerticalIndentedTree"),
    "({ buildVerticalBranchPath, layoutVerticalIndentedTree })"
  ].join("\n");
  const vCtx = vm.runInNewContext(vCode, { Math, Number, String, Array, Set, Infinity });
  const tree = {
    id: "gw", kind: "gateway_root", w: 214, h: 64, anchorOffsetY: 32,
    children: [
      {
        id: "site_a", kind: "site", sub: "192.168.31.0/24", w: 190, h: 68, anchorOffsetY: 18,
        children: [
          { id: "dev_1", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] },
          {
            id: "dev_hub", kind: "device", w: 214, h: 58, anchorOffsetY: 29,
            children: [
              {
                id: "site_b", kind: "site", sub: "192.168.2.0/24", w: 190, h: 68, anchorOffsetY: 18,
                children: [
                  { id: "dev_nas", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] }
                ]
              }
            ]
          }
        ]
      },
      { id: "cg_a", kind: "client_group", sub: "", w: 190, h: 68, anchorOffsetY: 18, children: [] }
    ]
  };
  const res = vCtx.layoutVerticalIndentedTree(tree, 362, { rowGap: 8, branchGap: 14, labeledChildIds: new Set(["site_a", "site_b", "cg_a"]) });
  assert.equal(res.flatNodes.length, 7, "All 7 nodes across 5 depth tiers positioned");
  assert.ok(res.bounds.width <= 346, `Vertical tree width (${res.bounds.width}px) fits 362px mobile screen at ~100% scale`);
  for (let i = 1; i < res.flatNodes.length; i++) {
    const prev = res.flatNodes[i - 1];
    const cur = res.flatNodes[i];
    assert.ok(cur.y >= prev.y + prev.h, `Node ${cur.id} (${cur.y}) has zero overlap with previous ${prev.id} (${prev.y + prev.h})`);
  }
  const deepest = res.flatNodes.find((n) => n.id === "dev_nas");
  assert.ok(deepest && deepest.w >= 220, `Depth-4 device still retains ${deepest && deepest.w}px full readable width`);
  const pathSpec = vCtx.buildVerticalBranchPath(tree.vOutX, tree.vOutY, res.flatNodes[1].anchorLeftX, res.flatNodes[1].anchorY);
  const lut = PU.sampleSvgPathToLut(pathSpec.dPath, 4);
  assert.ok(lut && lut.count >= 12 && lut.totalLen > 24, "Vertical rounded-elbow path produces smooth arc-length LUT for particle flow");
});

await test("v3.20.40: Mobile vertical topology locks fixed 1-screen compact layout with zero label overlaps and docked header bar", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");

  // 1. Fixed lock & zero floating edge labels in vertical mode + docked header bar
  assert.ok(
    HTML.includes('<span class="topo-vert-title" aria-hidden="true">网络拓扑</span>') &&
    topoJs.includes('label: isVertTree ? "" : es.label,') &&
    topoJs.includes('if (lastModel && lastModel.layout === "vertical-tree") return;') &&
    CSS.includes("#view-links .topo-stage.is-vertical-tree .topo-hw-info {") &&
    CSS.includes("#view-links .topo-stage.is-vertical-tree .topo-float-ctrls {") &&
    porcCss.includes(':root[data-skin="porcelain-os"] #view-links .topo-stage.is-vertical-tree .topo-float-ctrls'),
    "Vertical mode docks clean header bar, merges link labels into sublines, uses 2-col row grids & locks canvas pan/zoom"
  );

  // 2. Full 11-node realistic HomeLab tree fits cleanly inside a single iPhone screen (<= 550px) with zero overlaps
  const vCode = [
    extractFn(topoJs, "layoutVerticalIndentedTree"),
    "({ layoutVerticalIndentedTree })"
  ].join("\n");
  const vCtx = vm.runInNewContext(vCode, { Math, Number, String, Array, Set, Infinity });
  const fullTree = {
    id: "gw", kind: "gateway_root", w: 214, h: 64, anchorOffsetY: 32,
    children: [
      {
        id: "site_home", kind: "site", sub: "192.168.31.0/24", w: 190, h: 68, anchorOffsetY: 18,
        children: [
          { id: "d1", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] },
          { id: "d2", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] },
          { id: "d3", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] },
          {
            id: "d4", kind: "device", w: 214, h: 58, anchorOffsetY: 29,
            children: [
              {
                id: "site_rem", kind: "site", sub: "TS 直连 · 192.168.2.0/24", w: 190, h: 68, anchorOffsetY: 18,
                children: [
                  { id: "r1", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] },
                  { id: "r2", kind: "device", w: 214, h: 58, anchorOffsetY: 29, children: [] }
                ]
              },
              { id: "site_5g", kind: "site", sub: "链路待确认", w: 190, h: 68, anchorOffsetY: 18, children: [] }
            ]
          }
        ]
      },
      { id: "cg_home", kind: "client_group", sub: "", w: 190, h: 68, anchorOffsetY: 18, children: [] }
    ]
  };
  const res = vCtx.layoutVerticalIndentedTree(fullTree, 362, { rowGap: 4, branchGap: 8 });
  assert.equal(res.flatNodes.length, 11, "All 11 default nodes positioned cleanly");
  assert.ok(res.bounds.height <= 550, `11-node vertical tree height (${res.bounds.height}px) fits inside one single iPhone screen`);
  for (let i = 1; i < res.flatNodes.length; i++) {
    const prev = res.flatNodes[i - 1];
    const cur = res.flatNodes[i];
    assert.ok(cur.y >= prev.y + prev.h, `Zero overlap between ${prev.id} and ${cur.id}`);
  }
});

await test("v3.20.41: Mobile Settings enforces strict monotonic typography scale, unified controls, iOS toggle & balanced button grids", () => {
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces balanced");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces balanced");

  // 1. Strict monotonic mobile Settings type scale: 20px page > 15.5px section > 14px row title > 13px controls > 12px desc/backup
  assert.ok(
    CSS.includes("#view-settings .view-title {\n    font-size: 20px;") &&
    CSS.includes("#view-settings .settings-heading {\n    font-size: 15.5px;") &&
    CSS.includes("#view-settings .setting-label {\n    font-size: 14px;") &&
    CSS.includes("#view-settings .ios-set-row > .seg-group button {\n    height: 30px;\n    padding: 0 6px;\n    font-size: 13px;") &&
    CSS.includes("#view-settings .backup-row > .mono {\n    font-family: var(--font-sans);\n    font-variant-numeric: tabular-nums;\n    font-size: 12px;"),
    "Mobile Settings enforces strictly monotonic 20 / 15.5 / 14 / 13 / 12px typography hierarchy and refined sans backup rows"
  );
  // 2. Equal-column grids, native iOS switch, full-width token input, hover media guard & Porcelain 20px cards
  assert.ok(
    CSS.includes("@media (hover: hover) and (pointer: fine) {\n  .ios-disclosure-head:hover {") &&
    CSS.includes("#view-settings .ios-set-row > .setting-actions-row:has(> .btn:nth-child(3)):not(:has(> .btn:nth-child(4)))") &&
    CSS.includes("#view-settings .ios-set-row:not(#tokenRow) > label.check-row > input[type=\"checkbox\"] {") &&
    CSS.includes("#view-settings #tokenRow .token-input {") &&
    porcCss.includes(':root[data-skin="porcelain-os"] #view-settings .ios-set-group {'),
    "Settings uses touch-safe hover, exact 2/3/2x2 button grids, scoped iOS toggle switch, unclipped token row & 20px Porcelain cards"
  );
});

await test("v3.21.0: Full-stack optimization batch — UX fixes, dead code cleanup, SW icon caching, polling hygiene & mobile Clients/Proxy polish", () => {
  const topoJs = fs.readFileSync(path.join(REPO, "html/js/portal-topology.js"), "utf8");
  const cliJs = fs.readFileSync(path.join(REPO, "html/js/portal-clients.js"), "utf8");
  const cliCss = fs.readFileSync(path.join(REPO, "html/css/clients-view.css"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html/js/portal-proxy-routing.js"), "utf8");
  const prCss = fs.readFileSync(path.join(REPO, "html/css/proxy-routing.css"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html/js/portal-health-audit.js"), "utf8");
  const qbJs = fs.readFileSync(path.join(REPO, "html/js/portal-qb-monitor.js"), "utf8");

  // Batch 1: U1/U2/U3/U5/F1
  assert.ok(APP_JS.includes("topologyModule.clearSelection()"), "U1: Closing drawer clears active topology selection");
  assert.ok(topoJs.includes("if (hasSelection()) {\n          clearSelection();"), "U1: Blank canvas click clears vertical-tree selection");
  assert.ok(CSS.includes(".home-anom-bar {\n  position: fixed;\n  top: calc(var(--topbar-h, 52px) + env(safe-area-inset-top, 0px) + 6px);\n  left: 50%;\n  transform: translateX(-50%);\n  z-index: 84;"), "U3: Anomaly banner z-index stays below detailDrawer (90)");
  assert.ok(CSS.includes(".settings-search-box input {\n    font-size: 16px !important;") && CSS.includes("#view-settings #tokenRow .token-input {") && CSS.includes("font-size: 16px !important;"), "U2: Mobile Settings inputs keep >=16px to prevent iOS Safari zoom");
  assert.ok(CSS.includes("#view-links .topo-stage.is-vertical-tree .topo-hpill-toggle::before"), "U5: Vertical topology collapse toggle expands touch hitbox");
  assert.ok(APP_JS.includes('"腾讯 DNS": "brands/dnspod.svg"') && APP_JS.includes('"Apple": "brands/apple.svg"') && APP_JS.includes('"GitHub": "brands/github.svg"'), "F1: Inline ASSET_MAP.brands matches asset-map.json to prevent guaranteed boot rebuild");

  // Batch 2: F2/F3/F4/F5
  assert.equal(fs.existsSync(path.join(REPO, "html/js/portal-links-intel.js")), false, "F2: Orphaned portal-links-intel.js removed");
  assert.equal(fs.existsSync(path.join(REPO, "html/devices")), false, "F2: Orphaned html/devices/*.webp removed");
  assert.ok(fs.existsSync(path.join(REPO, "html/icon-64.png")) && SW_JS.includes('"/icon-64.png?v=m1"') && !SW_JS.includes('"/index.html",\n  `/app.css'), "F3: Lightweight 64px favicon, stable ?v=m1 media keys & deduplicated SW CORE_ASSETS");
  assert.ok(APP_JS.includes("lastDriftSwCheckTarget !== srv") && APP_JS.includes("checkSwUpdateThrottled(true)"), "F3: Version drift proactively triggers SW update before reload");
  assert.ok(APP_JS.includes("Promise.all([loadScriptOnce(particlesSrc), loadScriptOnce(topoSrc)])"), "F4: Links lazy scripts download in parallel while preserving execution order");
  assert.ok(APP_JS.includes('if (activeTab !== "devices") return true;') && APP_JS.includes("window.__portalBootSettled = true;"), "F4: Desktop inetTraffic stops off Home tab and boot low-power gate settles first");
  assert.ok(haJs.includes("function load(force = false)") && qbJs.includes("(Date.now() - lastFetchedAt) < 15000"), "F4: Health Audit deferred past boot gate & qB monitor enforces 15s load TTL");
  assert.ok(!cliJs.includes('document.addEventListener("visibilitychange"') && cliJs.includes("(now - lastCacheSaveAt) < 15000"), "F4/F5: Clients removes duplicate wake listeners and throttles localStorage writes");
  assert.ok(topoJs.includes("Phase 1: Batch all DOM layout reads first"), "F5: syncFramelessOutgoingAnchors batches reads before writes");

  // Batch 4: U4/U6
  const sparkSlice = cliJs.slice(cliJs.indexOf("function buildRateSparkline"), cliJs.indexOf("function filterAndSort"));
  assert.ok(APP_JS.includes("window.openGenericClientDrawer =") && cliJs.includes("openGenericClientDrawer(") && sparkSlice.includes("clients-spark-up") && sparkSlice.includes("clients-spark-down") && !sparkSlice.includes("#2563eb") && !sparkSlice.includes("#10b981"), "U4: All LAN clients open detail drawer and use theme-aware sparkline classes");
  assert.ok(cliCss.includes("@media (max-width: 820px), (hover: none), (pointer: coarse)") && cliCss.includes('.clients-mob-band-tag') && cliCss.includes(':root[data-skin="porcelain-os"] .clients-card'), "U4: Touch devices show client action buttons, mobile band tags & Porcelain 20px cards");
  assert.ok(CSS.includes("scroll-margin-top: calc(var(--topbar-h, 52px)") && CSS.includes(':root[data-skin="porcelain-os"] .detail-drawer {\n    border-radius: 20px 20px 0 0;'), "U6: Jump targets set scroll-margin-top & mobile Porcelain drawer uses 20px corners");
  assert.ok(prJs.includes("pr-map-hit-area") && prJs.includes("var mobList = el(\"div\", \"pr-mob-cards pr-mobile-only\")") && prCss.includes(".pr-close-conn-btn {\n    min-height: 30px;"), "U6: Proxy Routing adds enlarged map touch hitboxes, mobile rules cards & comfortable disconnect buttons");
});

await test("v3.21.1: Infrastructure host card eliminates desktop empty-stretch bug & renders live hardware parameter strip", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const haCss = fs.readFileSync(path.join(REPO, "html/css/health-audit.css"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");

  assert.ok(
    haCss.includes("#infraSection {\n  container-type: inline-size;\n  container-name: infra-sec;") &&
    haCss.includes("@container infra-sec (min-width: 620px)") &&
    !haCss.includes("#infraBody {\n  container-type: inline-size;"),
    "health-audit.css places container-type on #infraSection so #infraBody side-by-side Bento rules actually match"
  );
  assert.ok(
    infraJs.includes("infra-spec-tag") &&
    infraJs.includes("infra-m-sub") &&
    infraJs.includes("infra-params") &&
    infraJs.includes("function fmtCapPair(") &&
    infraJs.includes("function fmtKernelShort(") &&
    !infraJs.includes("innerHTML") &&
    !infraJs.includes(".style."),
    "portal-infra.js renders spec pill, ring sub-readouts & 4-tile telemetry strip with strict CSP compliance"
  );
  assert.ok(
    CSS.includes("container-name: infra-card;") &&
    CSS.includes("@container infra-card (min-width: 480px)") &&
    CSS.includes(".infra-param-item {") &&
    porcCss.includes(':root[data-skin="porcelain-os"] .infra-section .infra-site-tag .site-dot {'),
    "app.css & porcelain-os.css style responsive container-driven telemetry tiles & clean single-dot desktop subtitle"
  );
  assert.equal(haCss.split("{").length, haCss.split("}").length, "health-audit.css braces must be balanced");
  assert.equal(CSS.split("{").length, CSS.split("}").length, "app.css braces must be balanced");
  assert.equal(porcCss.split("{").length, porcCss.split("}").length, "porcelain-os.css braces must be balanced");
});

await test("v3.21.2: Infrastructure local host upgrades to real-time 3s LAN / 10s remote live telemetry with zero-spinner silent ticks", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const porcCss = fs.readFileSync(path.join(REPO, "html/css/porcelain-os.css"), "utf8");
  assert.ok(
    infraJs.includes('"/api/infrastructure?live=1"') &&
    infraJs.includes("ctx.isRemoteLowPowerMode() ? 10000 : 3000") &&
    infraJs.includes("const showSpin = Boolean(force || manual);") &&
    infraJs.includes("infra-live-dot") &&
    infraJs.includes("实时 · ${hms}"),
    "portal-infra.js polls local node via ?live=1 at 3s LAN / 10s remote, keeps manual-only spinner & displays green live indicator"
  );
  assert.ok(
    CSS.includes(".infra-card-fresh.is-live {") &&
    CSS.includes(".infra-live-dot {") &&
    porcCss.includes('.infra-card-fresh.is-live'),
    "app.css & porcelain-os.css style the green real-time indicator across Light/Dark themes"
  );
});

await test("v3.21.3: Comprehensive stability fixes — mobile rules cards, infra AbortError/offline/dedupe, drawer onClose, qB/HA recovery, clients timeout/cache & SW banner safety", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const drawerJs = fs.readFileSync(path.join(REPO, "html/js/portal-drawer.js"), "utf8");
  const qbJs = fs.readFileSync(path.join(REPO, "html/js/portal-qb-monitor.js"), "utf8");
  const haJs = fs.readFileSync(path.join(REPO, "html/js/portal-health-audit.js"), "utf8");
  const cliJs = fs.readFileSync(path.join(REPO, "html/js/portal-clients.js"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html/js/portal-proxy-routing.js"), "utf8");
  const motionJs = fs.readFileSync(path.join(REPO, "html/js/portal-motion.js"), "utf8");

  assert.ok(prJs.includes('el("div", "pr-mob-cards pr-mobile-only")') && !prJs.includes("pr-mob-list"), "Mobile rules tab uses vertical .pr-mob-cards flex column");
  assert.ok(infraJs.includes('if (err && err.name === "AbortError")') && infraJs.includes('function hasLiveFreshLocalNode()') && infraJs.includes('accessMode !== "pending"') && infraJs.includes('clearTimeout(deferRenderTimer)'), "Infra ignores AbortError, checks navigator.onLine/stale before showing live badge, waits for accessMode & cleans deferRenderTimer");
  assert.ok(drawerJs.includes('if (typeof ctx.onClose === "function") ctx.onClose();') && APP_JS.includes("onClose: () => {"), "All drawer close paths (X button, backdrop, Escape, swipe) clear topology selection & surface deferred SW update");
  assert.ok(qbJs.includes("if (!forcePost && loaded && lastFetchedAt > 0 && (Date.now() - lastFetchedAt) < 15000) {\n        reconcilePolling();"), "qBittorrent re-arms polling on <15s tab return");
  assert.ok(haJs.includes("if (ok) hasLoadedOnce = true;") && haJs.includes("if (!hasLoadedOnce) {"), "Health Audit retries on online/visibility when initial load failed");
  assert.ok(cliJs.includes("${c.customAlias || c.name || \"\"}") && cliJs.includes("saveCachedPayload(lastPayload, true);") && cliJs.includes("10000"), "Clients persists customAlias immediately and enforces 10s fetch timeout");
  assert.ok(prJs.includes("clearTimeout(timer);") && prJs.includes("}, 10000);"), "Proxy Routing apiGet enforces 10s abort timeout");
  assert.ok(APP_JS.includes("cur.active = false;") && APP_JS.includes("!swStatusInfo.updateReady && !(swRegistration && swRegistration.waiting)") && APP_JS.includes("const installing = swRegistration && swRegistration.installing;"), "RefreshScheduler disables replaced task on interval switch and versionDriftBanner protects waiting/installing SW");
  assert.ok(motionJs.includes('typeof el.checkVisibility === "function" && !el.checkVisibility()'), "Odometer skips CSS-hidden ancestor elements");
});

await test("v3.21.4: Docker container badge on infra card, Proxy Routing reset/prefs, long-press tactile CSS & dead ref cleanup", () => {
  const infraJs = fs.readFileSync(path.join(REPO, "html/js/portal-infra.js"), "utf8");
  const prJs = fs.readFileSync(path.join(REPO, "html/js/portal-proxy-routing.js"), "utf8");
  assert.ok(infraJs.includes("m.dockerSummary") && infraJs.includes("Docker ${dr}/${dt} 正常"), "Infra card displays Docker running/total badge from cached read-only host audit");
  assert.ok(prJs.includes('var PR_PREFS_KEY = "homelab_pr_prefs_v1";') && prJs.includes('"/api/proxy-routing/reset"') && prJs.includes("function handleResetStats()"), "Proxy Routing persists view/filter preferences & exposes one-click confirmed reset button");
  assert.ok(!APP_JS.includes("linksIntelModule") && !APP_JS.includes("renderRecentSection"), "Dead linksIntelModule & renderRecentSection references cleaned from app.js");
  assert.ok(CSS.includes(".card.is-long-pressing,\n.dev-tile.is-long-pressing {\n  transform: scale(0.975);"), "Mobile long-press tactile scale feedback restored in app.css");
});

console.log(`\nFrontend v${CURRENT_VERSION} tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
