/**
 * Strict Android 6.0 (API 23 / Chromium 56) & Homelab TV 3.0 (v2.37.5 Batch 4) Guard
 * Enforces:
 * 1. Pure ES5 syntax in html/tv/tv.js (zero Android 6.0 WebView SyntaxError constructs, zero rAF)
 * 2. Zero Chromium 56 incompatible CSS + ZERO Blink 56 flex:N 1 0 collapse + ZERO CSS transitions/animations/filter
 * 3. True single-page subtraction + topbar Refresh & 3-mode Theme controls + permanent static rate & peak spans
 * 4. Strict CSP compliance & VERSION-synced static assets in html/tv/index.html & html/tv/tv.js (T-06)
 * 5. Isolated homelab_tv_* localStorage keys (including homelab_tv_boot_cache_v1)
 * 6. Runtime ES5 unit tests for T-02 (honest offline duration), T-03 (5-min node peak),
 *    T-04 (auto day/night 07:00/19:00), T-05 (10s focus idle + menu key), T-07 (skeleton cache & onLowMemory)
 * 7. Android TV APK v0.1.3 static contracts (T-01, T-05, T-06, T-07) & T-10 large density scale
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const EXPECTED_VERSION = fs.readFileSync(path.join(REPO, 'VERSION'), 'utf8').trim();
const TV_HTML = fs.readFileSync(path.join(REPO, 'html', 'tv', 'index.html'), 'utf8');
const TV_CSS = fs.readFileSync(path.join(REPO, 'html', 'tv', 'tv.css'), 'utf8');
const TV_JS = fs.readFileSync(path.join(REPO, 'html', 'tv', 'tv.js'), 'utf8');
const APK_MAIN = fs.readFileSync(path.join(REPO, 'android-tv', 'app', 'src', 'main', 'java', 'com', 'chb1991', 'homelabportal', 'tv', 'MainActivity.java'), 'utf8');
const APK_PREFS = fs.readFileSync(path.join(REPO, 'android-tv', 'app', 'src', 'main', 'java', 'com', 'chb1991', 'homelabportal', 'tv', 'Prefs.java'), 'utf8');
const APK_LAYOUT = fs.readFileSync(path.join(REPO, 'android-tv', 'app', 'src', 'main', 'res', 'layout', 'activity_main.xml'), 'utf8');
const APK_STRINGS = fs.readFileSync(path.join(REPO, 'android-tv', 'app', 'src', 'main', 'res', 'values', 'strings.xml'), 'utf8');
const APK_GRADLE = fs.readFileSync(path.join(REPO, 'android-tv', 'app', 'build.gradle'), 'utf8');

const JS_CODE = TV_JS
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');

const CSS_CODE = TV_CSS.replace(/\/\*[\s\S]*?\*\//g, '');

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`FAIL: ${name}\n  ${err && err.stack ? err.stack : err}`);
  }
}

test('html/tv/tv.js is 100% pure ES5 & strictly zero-animation (zero rAF, zero CountUp)', () => {
  const forbiddenJs = [
    ['async keyword', /\basync\s+(function|\()/],
    ['await keyword', /\bawait\s+/],
    ['let declaration', /\blet\s+[A-Za-z_$]/],
    ['const declaration', /\bconst\s+[A-Za-z_$]/],
    ['class keyword', /\bclass\s+[A-Za-z_$]/],
    ['arrow function =>', /=>/],
    ['template literal backtick', /`/],
    ['optional catch {}', /\bcatch\s*\{/],
    ['spread/rest ...', /\.\.\.[A-Za-z_$]/],
    ['optional chaining ?.', /\?\./],
    ['nullish coalescing ??', /\?\?/],
    ['fetch API', /\bfetch\s*\(/],
    ['AbortController', /\bAbortController\b/],
    ['IntersectionObserver', /\bIntersectionObserver\b/],
    ['ResizeObserver', /\bResizeObserver\b/],
    ['Promise constructor/finally', /\bnew\s+Promise\b|\.finally\s*\(/],
    ['Object.entries/values', /\bObject\.(entries|values)\s*\(/],
    ['String.padStart', /\.padStart\s*\(/],
    ['Array.includes', /\.includes\s*\(/],
    ['Element.append', /\.append\s*\(/],
    ['Element.closest', /\.closest\s*\(/],
    ['for..of loop', /\bfor\s*\([^)]*\bof\b/],
    ['inline style setAttribute', /setAttribute\(\s*["']style["']/],
    ['requestAnimationFrame loop', /\brequestAnimationFrame\b/],
  ];
  for (const [label, re] of forbiddenJs) {
    assert.equal(re.test(JS_CODE), false, `html/tv/tv.js must not use Android 6.0 unsafe ${label}`);
  }
  new vm.Script(TV_JS, { filename: 'html/tv/tv.js' });
});

test('html/tv/tv.css enforces Chromium 56 definite-box safety, ZERO animations/transitions & complete dual themes', () => {
  const forbiddenCss = [
    ['CSS var(--*)', /var\(--/],
    ['CSS custom property declaration --*:', /(^|[{;\s])--[a-z0-9_-]+\s*:/i],
    ['CSS Grid display: grid', /display\s*:\s*grid\b/i],
    ['Flex/Grid gap:', /(^|[{;\s])(gap|row-gap|column-gap)\s*:/i],
    ['CSS logical inset:', /(^|[{;\s])inset\s*:/i],
    ['@container query', /@container\b/i],
    [':has() selector', /:has\(/i],
    ['clamp()/min()/max()', /\b(clamp|min|max)\(/i],
    ['backdrop-filter', /backdrop-filter\s*:/i],
    ['CSS filter (forbids filter:invert theme hack)', /(^|[{;\s])filter\s*:/i],
    ['CSS transition (zero-transition policy)', /(^|[{;\s])(-webkit-)?transition(-[a-z]+)?\s*:/i],
    ['aspect-ratio', /aspect-ratio\s*:/i],
    ['dvh unit', /\bdvh\b/i],
    ['Blink 56 flex-basis:0 collapse (flex: N 1 0)', /flex\s*:\s*\d+\s+\d+\s+0\b/i],
    ['Blink 56 min-height:0 flex collapse', /min-height\s*:\s*0\b/i],
    ['device card mouse hover chrome', /\.tv-dev-card[^}]*:hover/i],
    ['forced GPU layer bloat on all cards', /\.tv-dev-card[^}]*(will-change|translateZ)/i],
    ['global transform:none breaking burn-in shift', /transform\s*:\s*none/i],
  ];
  for (const [label, re] of forbiddenCss) {
    assert.equal(re.test(CSS_CODE), false, `html/tv/tv.css must not use unsafe ${label}`);
  }
  // Live FX animations (v3.2+ live/calm tiers) must be strictly gated under body.tv-live-* and never run unconditionally
  const animBlocks = CSS_CODE.match(/[^{}]+\{[^{}]*\banimation\s*:[^{}]*\}/g) || [];
  for (const blk of animBlocks) {
    const sel = blk.slice(0, blk.indexOf('{')).trim();
    assert.ok(sel.includes('body.tv-live-'), `TV CSS animation rule must be strictly gated behind body.tv-live-*: ${sel}`);
  }
  const radBlocks = CSS_CODE.match(/[^{}]+\{[^{}]*radial-gradient\([^{}]*\}/g) || [];
  for (const blk of radBlocks) {
    const sel = blk.slice(0, blk.indexOf('{')).trim();
    assert.ok(sel.includes('.tv-photo-stage::after'), `TV CSS radial-gradient only allowed on .tv-photo-stage::after floor shadow, got: ${sel}`);
  }
  assert.ok(/\.tv-main\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-main must have definite absolute top & bottom bounds');
  assert.ok(/\.tv-dev-matrix\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-dev-matrix must have definite absolute top & bottom bounds');
  assert.ok(TV_HTML.includes('tv-theme-dark') && CSS_CODE.includes('body.tv-theme-light'), 'Supports dark default and light theme class overrides');
  assert.ok(CSS_CODE.includes('body.tv-theme-light .tv-svg-dn') && CSS_CODE.includes('body.tv-theme-light .tv-svg-up'), 'Adapts SVG chart colors purely via CSS classes');
  assert.ok(TV_HTML.includes('overscan-std') && CSS_CODE.includes('overscan-tight') && CSS_CODE.includes('overscan-wide'), 'Includes all 3 overscan classes');
  assert.ok(CSS_CODE.includes('tv-vp-hd') && CSS_CODE.includes('tv-vp-fhd') && CSS_CODE.includes('tv-vp-4k'), 'Includes multi-viewport tier classes');
});

test('html/tv/index.html enforces strict CSP, VERSION-synced bundles (T-06), static rate & node peak spans (T-03)', () => {
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(TV_HTML), false, 'Zero inline <script> allowed');
  assert.equal(/\sstyle\s*=/i.test(TV_HTML), false, 'Zero inline style= attributes allowed');
  assert.equal(/\son[a-z]+\s*=/i.test(TV_HTML), false, 'Zero inline event handlers allowed');
  assert.ok(TV_HTML.includes(`tv.css?v=${EXPECTED_VERSION}`), `Loads VERSION-matched tv.css?v=${EXPECTED_VERSION}`);
  assert.ok(TV_HTML.includes(`tv.js?v=${EXPECTED_VERSION}`), `Loads VERSION-matched tv.js?v=${EXPECTED_VERSION}`);
  assert.ok(new RegExp(`var\\s+TV_ASSET_VERSION\\s*=\\s*"${EXPECTED_VERSION.replace(/\./g, '\\.')}";`).test(TV_JS), `tv.js TV_ASSET_VERSION matches ${EXPECTED_VERSION}`);
  assert.ok(TV_HTML.includes('id="tvTopRefreshBtn"') && TV_HTML.includes('id="tvTopThemeBtn"'), 'Includes topbar Refresh and Theme controls');
  assert.ok(TV_HTML.includes('id="tvDownVal"') && TV_HTML.includes('id="tvDownUnit"') && TV_HTML.includes('id="tvUpVal"') && TV_HTML.includes('id="tvUpUnit"'), 'Uses permanent static rate value & unit spans');
  assert.ok(TV_HTML.includes('id="tvTrafficPeakLabel"') && TV_HTML.includes('节点峰值') && TV_HTML.includes('id="tvTrafficPeakVal"'), 'Includes permanent static node peak spans labeled 节点峰值');
  for (const removedId of ['tvViewDashboard', 'tvViewLinks', 'tvViewSettings', 'tvBottomNav', 'tvDeviceModal', 'tvCalibModal', 'tvSiteBar']) {
    assert.equal(TV_HTML.includes(removedId), false, `Legacy element ${removedId} must remain removed`);
  }
  assert.ok(TV_HTML.includes('<div id="tvOverlayRoot"></div>'), 'Provides empty on-demand overlay mount');
});

test('TV localStorage keys are strictly isolated under homelab_tv_* prefix', () => {
  assert.ok(TV_JS.includes('homelab_tv_theme_v1'), 'Persists TV theme under homelab_tv_theme_v1');
  assert.ok(TV_JS.includes('homelab_tv_overscan_v1'), 'Retains overscan pref');
  assert.ok(TV_JS.includes('homelab_tv_density_v1'), 'Retains density pref');
  assert.ok(TV_JS.includes('homelab_tv_burnin_v1'), 'Retains burn-in pref');
  assert.ok(TV_JS.includes('homelab_tv_mask_ip_v1'), 'Retains mask-ip pref');
  assert.ok(TV_JS.includes('homelab_tv_boot_cache_v1'), 'Persists minimal boot skeleton cache under homelab_tv_boot_cache_v1');
  for (const dropped of ['start_mode', 'ok_action', 'openDeviceUrl', 'homelab_card_size_v1', 'homelab_portal_theme_mode']) {
    assert.equal(TV_JS.includes(dropped), false, `Must not retain removed or cross-platform symbol: ${dropped}`);
  }
});

test('Batch 4 TV Web logic: T-02 honest offline duration, T-03 node peak, T-04 auto day/night theme, T-05 idle focus', () => {
  // Extract pure ES5 functions into isolated VM for deterministic execution
  const extractFn = (name) => {
    const start = TV_JS.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `Missing function ${name} in tv.js`);
    let depth = 0;
    let i = TV_JS.indexOf('{', start);
    for (; i < TV_JS.length; i++) {
      if (TV_JS[i] === '{') depth++;
      else if (TV_JS[i] === '}') {
        depth--;
        if (depth === 0) return TV_JS.slice(start, i + 1);
      }
    }
    throw new Error(`Unterminated function ${name}`);
  };

  const sandbox = {
    AUTO_DAY_START_HOUR: 7,
    AUTO_NIGHT_START_HOUR: 19,
    state: { offlineSinceById: {}, lastHealthyById: {} },
    hasOwn: (o, k) => Object.prototype.hasOwnProperty.call(o, k),
    getDeviceMonitorMode: (d) => (d && (d.monitorMode === 'on_demand' || d.monitorMode === 'shortcut_only' || d.monitorMode === 'always')) ? d.monitorMode : 'always',
  };
  const helpers = [
    'normalizeThemePref',
    'resolveEffectiveTheme',
    'reconcileOfflineTracking',
    'formatOfflineDurationLabel',
    'computeTrafficPeak',
    'formatCompactPeakRate',
    'formatTrafficPeakText',
  ].map(extractFn).join('\n');
  vm.runInNewContext(helpers, sandbox);

  // T-04: Auto Day/Night (07:00 Light / 19:00 Dark)
  assert.equal(sandbox.resolveEffectiveTheme('auto', new Date(2026, 11, 16, 6, 59)), 'dark');
  assert.equal(sandbox.resolveEffectiveTheme('auto', new Date(2026, 11, 16, 7, 0)), 'light');
  assert.equal(sandbox.resolveEffectiveTheme('auto', new Date(2026, 11, 16, 14, 30)), 'light');
  assert.equal(sandbox.resolveEffectiveTheme('auto', new Date(2026, 11, 16, 18, 59)), 'light');
  assert.equal(sandbox.resolveEffectiveTheme('auto', new Date(2026, 11, 16, 19, 0)), 'dark');
  assert.equal(sandbox.resolveEffectiveTheme('auto', new Date(2026, 11, 16, 23, 30)), 'dark');
  assert.equal(sandbox.resolveEffectiveTheme('light', new Date(2026, 11, 16, 23, 30)), 'light');
  assert.equal(sandbox.resolveEffectiveTheme('dark', new Date(2026, 11, 16, 12, 0)), 'dark');

  // T-02: Honest offline duration (boot-offline vs observed online->offline vs disconnected)
  const devs = [
    { id: 'd_boot_off', monitorMode: 'always' },
    { id: 'd_live_drop', monitorMode: 'always' },
    { id: 'd_ondemand', monitorMode: 'on_demand' },
  ];
  // First probe: d_boot_off already offline, d_live_drop online
  sandbox.reconcileOfflineTracking(
    { d_boot_off: { healthy: false }, d_live_drop: { healthy: true }, d_ondemand: { healthy: false } },
    devs, 1000000, false, false
  );
  assert.equal(sandbox.state.offlineSinceById.d_boot_off.knownStart, false);
  assert.equal(sandbox.formatOfflineDurationLabel(sandbox.state.offlineSinceById.d_boot_off, 1300000), '离线 · 起始未知');
  assert.equal(sandbox.state.offlineSinceById.d_live_drop, undefined);
  assert.equal(sandbox.state.offlineSinceById.d_ondemand, undefined);

  // Second probe: d_live_drop transitions online -> offline at t=1060000
  sandbox.reconcileOfflineTracking(
    { d_boot_off: { healthy: false }, d_live_drop: { healthy: false }, d_ondemand: { healthy: false } },
    devs, 1060000, false, false
  );
  assert.equal(sandbox.state.offlineSinceById.d_live_drop.knownStart, true);
  assert.equal(sandbox.formatOfflineDurationLabel(sandbox.state.offlineSinceById.d_live_drop, 1060000 + 30000), '离线 <1m');
  assert.equal(sandbox.formatOfflineDurationLabel(sandbox.state.offlineSinceById.d_live_drop, 1060000 + 5 * 60000), '离线 5m');
  assert.equal(sandbox.formatOfflineDurationLabel(sandbox.state.offlineSinceById.d_live_drop, 1060000 + 135 * 60000), '离线 2h15m');

  // Portal disconnected (disconnected=true): must NOT mutate offline tracking
  const snapshotBefore = JSON.stringify(sandbox.state.offlineSinceById);
  sandbox.reconcileOfflineTracking({ d_live_drop: { healthy: true } }, devs, 2000000, false, true);
  assert.equal(JSON.stringify(sandbox.state.offlineSinceById), snapshotBefore);

  // Recovery clears offline tracking cleanly
  sandbox.reconcileOfflineTracking({ d_boot_off: { healthy: true }, d_live_drop: { healthy: true } }, devs, 2100000, false, false);
  assert.equal(sandbox.state.offlineSinceById.d_boot_off, undefined);
  assert.equal(sandbox.state.offlineSinceById.d_live_drop, undefined);

  // T-03: 5-minute node traffic peak calculation & edge cases (1 valid sample already reports honest peak)
  assert.equal(sandbox.computeTrafficPeak([]), null);
  const singlePeak = sandbox.computeTrafficPeak([{ tsMs: 1, downMbps: 10, upMbps: 2 }]);
  assert.ok(singlePeak && singlePeak.count === 1 && singlePeak.downMbps === 10 && singlePeak.upMbps === 2);
  const peak = sandbox.computeTrafficPeak([
    { tsMs: 1000, downMbps: 12.4, upMbps: 1.5 },
    { tsMs: 11000, downMbps: 42.84, upMbps: 6.42 },
    { tsMs: 21000, downMbps: 0.4, upMbps: 0.1 },
  ]);
  assert.ok(peak && Math.abs(peak.downMbps - 42.84) < 0.001 && Math.abs(peak.upMbps - 6.42) < 0.001);
  assert.equal(sandbox.formatTrafficPeakText(peak, { available: true, calibrating: false }), '↓42.8M  ↑6.4M');
  assert.equal(sandbox.formatTrafficPeakText(peak, { available: true, calibrating: true }), '--');
  assert.equal(sandbox.formatTrafficPeakText(peak, { available: false, calibrating: false }), '--');
  assert.equal(sandbox.formatTrafficPeakText(null, { available: true, calibrating: false }), '--');

  // T-05 & T-07 contracts
  assert.ok(/TOP_FOCUS_IDLE_MS\s*=\s*10000/.test(TV_JS), 'Topbar focus idle timeout is 10s');
  assert.ok(TV_JS.includes('if (timers.topFocusIdle)'), 'stopPolling cleans topFocusIdle timer');
  assert.ok(TV_JS.includes('onLowMemory: function ()'), 'Exposes window.HomelabTV.onLowMemory buffer trim hook');
  assert.ok(TV_JS.includes('state.fromBootCache') && TV_JS.includes('"检测中"'), 'Local skeleton cache renders honest 检测中 status');
  assert.ok(TV_JS.includes('onHostKey:') && TV_JS.includes('onHostPause:') && TV_JS.includes('onHostResume:') && TV_JS.includes('setHostInfo:'), 'Preserves full Native Bridge');
});

test('T-10 large density scale covers all 8 far-distance groups & thickens light-theme SVG strokes', () => {
  for (const sel of [
    'body.tv-vp-compact.tv-dens-large .tv-rate-num',
    'body.tv-vp-compact.tv-dens-large .tv-q-ms',
    'body.tv-vp-compact.tv-dens-large .tv-dev-name',
    'body.tv-vp-compact.tv-dens-large .tv-dev-status',
    'body.tv-vp-compact.tv-dens-large .tv-dev-site',
    'body.tv-vp-compact.tv-dens-large .tv-dev-photo-box',
    'body.tv-vp-compact.tv-dens-large .tv-foot-item',
    'body.tv-vp-compact.tv-dens-large .tv-health-pct',
    'body.tv-vp-compact.tv-dens-large .tv-svg-dn',
    'body.tv-theme-light .tv-svg-dn',
    '.tv-dev-status.is-fault-pill',
    '.tv-chart-peak-val',
  ]) {
    assert.ok(CSS_CODE.includes(sel), `html/tv/tv.css must define ${sel}`);
  }
});

test('Android TV APK v0.1.3 contracts: T-01 recovery, T-05 menu, T-06 cleanup+theme, T-07 gentle trim', () => {
  assert.ok(APK_GRADLE.includes('versionCode 4') && APK_GRADLE.includes('versionName "0.1.3"'), 'APK bumped to v0.1.3 (versionCode 4)');
  assert.ok(APK_MAIN.includes('SLOW_RETRY_DELAY_SEC = 60'), 'T-01: slow foreground recovery interval is 60s');
  assert.ok(APK_MAIN.includes('CONNECTIVITY_ACTION') && APK_MAIN.includes('unregisterConnectivityReceiver()'), 'T-01: listens to network restoration and unregisters cleanly');
  assert.ok(APK_MAIN.includes('isForMainFrame()') && APK_MAIN.includes('isScreenInteractive()'), 'T-01: separates main-frame errors and checks interactive screen');
  assert.ok(APK_MAIN.includes('handleMenuKey()') && APK_MAIN.includes("onHostKey('menu')"), 'T-05: remote Menu key forwards to /tv/ Web Settings with fallback');
  assert.ok(APK_MAIN.includes('syncTheme(') && APK_MAIN.includes('applyThemeBackground('), 'T-06: syncs effective theme background to reduce cold-start flash');
  assert.ok(APK_PREFS.includes('KEY_LAST_THEME') && APK_PREFS.includes('getLastTheme') && APK_PREFS.includes('setLastTheme'), 'T-06: Prefs persists last effective theme');
  assert.ok(APK_MAIN.includes('onTrimMemory(int level)') && APK_MAIN.includes('onLowMemory()') && APK_MAIN.includes('HomelabTV.onLowMemory'), 'T-07: gentle low-memory trim hook implemented');
const APK_MAIN_CODE = APK_MAIN
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  assert.equal(APK_MAIN_CODE.includes('clearCache('), false, 'T-07: must NOT aggressively call webView.clearCache()');
  for (const deadSym of ['externalNavBar', 'externalNavHint', 'externalBackBtn', 'openDeviceUrl', 'ext_bar_hint', 'ext_bar_back']) {
    assert.equal(APK_MAIN.includes(deadSym), false, `T-06: dead symbol ${deadSym} must be removed from MainActivity.java`);
    assert.equal(APK_LAYOUT.includes(deadSym), false, `T-06: dead symbol ${deadSym} must be removed from activity_main.xml`);
    assert.equal(APK_STRINGS.includes(deadSym), false, `T-06: dead symbol ${deadSym} must be removed from strings.xml`);
  }
});

test('TV compact device PNG assets stay intact, compact, and strictly ICC-free for Chromium 56 qcms safety', () => {
  const tvDevDir = path.join(REPO, 'html', 'tv', 'devices');
  const PNG_SIG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
  for (const fn of ['xiaomi-be6500-pro.png', 'fnos-oect.png', 'jdcloud-ax1800-pro.png', 'synology-ds220-plus.png', 'zte-ax3000.png', 'brother-dcp-1519.png']) {
    const p = path.join(tvDevDir, fn);
    assert.ok(fs.existsSync(p), `Missing TV device PNG asset: ${fn}`);
    const buf = fs.readFileSync(p);
    assert.ok(buf.length < 81920, `TV device PNG asset ${fn} stays compact (<80KiB), got ${buf.length}`);
    assert.ok(buf.subarray(0, 8).equals(PNG_SIG), `TV device asset ${fn} has valid PNG signature`);
    const chunks = [];
    for (let off = 8; off + 8 <= buf.length; ) {
      const sz = buf.readUInt32BE(off);
      const tag = buf.subarray(off + 4, off + 8).toString('ascii');
      chunks.push(tag);
      off += 12 + sz;
    }
    assert.ok(
      chunks.length >= 3 && chunks[0] === 'IHDR' && chunks[chunks.length - 1] === 'IEND' && chunks.slice(1, -1).every((t) => t === 'IDAT'),
      `TV device PNG ${fn} must strip all ICC/color chunks (iCCP/sRGB/gAMA/cHRM) and contain only IHDR/IDAT+/IEND for Chromium 56 qcms compatibility, got ${chunks.join(',')}`
    );
  }
  const leftoverWebp = fs.readdirSync(tvDevDir).filter((f) => f.endsWith('.webp'));
  assert.deepEqual(leftoverWebp, [], `Legacy ICC-tagged TV WebP assets must be removed: ${leftoverWebp.join(',')}`);
  assert.ok(TV_JS.includes('fname.replace(/\\.webp$/i, ".png")'), 'tv.js must resolve TV device assets to ICC-free .png');
});

test('v3.2.7: TV traffic chart draws one continuous smooth curve (never gap-broken) & supports data-driven site color classes', () => {
  assert.equal(TV_JS.includes('TRAFFIC_GAP_BREAK_MS'), false, 'tv.js must not split traffic chart on TRAFFIC_GAP_BREAK_MS');
  assert.ok(TV_JS.includes('var x = padL + (k / denom) * plotW;'), 'tv.js traffic chart uses even sample-index X layout');
  assert.ok(TV_JS.includes('function getTvSiteColorKey('), 'tv.js resolves site color dynamically from state.config.sites');
  for (const ck of ['blue', 'violet', 'cyan', 'rose', 'slate']) {
    assert.ok(CSS_CODE.includes(`.tv-site-${ck}`) && CSS_CODE.includes(`body.tv-theme-light .tv-site-${ck}`), `tv.css defines dark & light .tv-site-${ck}`);
  }
});

console.log(`\nTV 3.0 v${EXPECTED_VERSION} (Batch 4 Reliability & Display / Chromium 56) tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
