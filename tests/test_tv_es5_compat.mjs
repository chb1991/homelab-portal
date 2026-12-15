/**
 * Strict Android 6.0 (API 23 / Chromium 56) & Homelab TV 3.0 (v2.36.1) Guard
 * Enforces:
 * 1. Pure ES5 syntax in html/tv/tv.js (zero Android 6.0 WebView SyntaxError constructs, zero rAF)
 * 2. Zero Chromium 56 incompatible CSS + ZERO Blink 56 flex:N 1 0 collapse + ZERO CSS transitions/animations/filter
 * 3. True single-page subtraction + topbar Refresh & Dual-Theme controls + permanent static rate spans
 * 4. Strict CSP compliance in html/tv/index.html
 * 5. Isolated homelab_tv_* localStorage keys (including homelab_tv_theme_v1)
 * 6. Clock-skew-proof stale logic, 5-min rolling traffic window, inet.plan support, v0.1.2 APK bridge & HQ TV WebPs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TV_HTML = fs.readFileSync(path.join(REPO, 'html', 'tv', 'index.html'), 'utf8');
const TV_CSS = fs.readFileSync(path.join(REPO, 'html', 'tv', 'tv.css'), 'utf8');
const TV_JS = fs.readFileSync(path.join(REPO, 'html', 'tv', 'tv.js'), 'utf8');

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
    ['CSS transition (zero-animation policy)', /(^|[{;\s])(-webkit-)?transition(-[a-z]+)?\s*:/i],
    ['CSS animation (zero-animation policy)', /(^|[{;\s])(-webkit-)?animation(-[a-z]+)?\s*:/i],
    ['@keyframes (zero-animation policy)', /@(-webkit-)?keyframes\b/i],
    ['aspect-ratio', /aspect-ratio\s*:/i],
    ['dvh unit', /\bdvh\b/i],
    ['radial-gradient bloat', /radial-gradient\(/i],
    ['Blink 56 flex-basis:0 collapse (flex: N 1 0)', /flex\s*:\s*\d+\s+\d+\s+0\b/i],
    ['Blink 56 min-height:0 flex collapse', /min-height\s*:\s*0\b/i],
    ['device card hover/focus chrome', /\.tv-dev-card[^}]*(:hover|:focus|\.tv-focused)/i],
    ['forced GPU layer bloat on all cards', /\.tv-dev-card[^}]*(will-change|translateZ)/i],
    ['global transform:none breaking burn-in shift', /transform\s*:\s*none/i],
  ];
  for (const [label, re] of forbiddenCss) {
    assert.equal(re.test(CSS_CODE), false, `html/tv/tv.css must not use unsafe ${label}`);
  }
  assert.ok(/\.tv-main\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-main must have definite absolute top & bottom bounds');
  assert.ok(/\.tv-dev-matrix\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-dev-matrix must have definite absolute top & bottom bounds');
  assert.ok(TV_HTML.includes('tv-theme-dark') && CSS_CODE.includes('body.tv-theme-light'), 'Supports dark default and light theme class overrides');
  assert.ok(CSS_CODE.includes('body.tv-theme-light .tv-svg-dn') && CSS_CODE.includes('body.tv-theme-light .tv-svg-up'), 'Adapts SVG chart colors purely via CSS classes');
  assert.ok(TV_HTML.includes('overscan-std') && CSS_CODE.includes('overscan-tight') && CSS_CODE.includes('overscan-wide'), 'Includes all 3 overscan classes');
  assert.ok(CSS_CODE.includes('tv-vp-hd') && CSS_CODE.includes('tv-vp-fhd') && CSS_CODE.includes('tv-vp-4k'), 'Includes multi-viewport tier classes');
});

test('html/tv/index.html enforces strict CSP, static rate spans & topbar Refresh/Theme controls', () => {
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(TV_HTML), false, 'Zero inline <script> allowed');
  assert.equal(/\sstyle\s*=/i.test(TV_HTML), false, 'Zero inline style= attributes allowed');
  assert.equal(/\son[a-z]+\s*=/i.test(TV_HTML), false, 'Zero inline event handlers allowed');
  assert.ok(TV_HTML.includes('tv.css?v=2.36.1'), 'Loads v2.36.1 tv.css');
  assert.ok(TV_HTML.includes('tv.js?v=2.36.1'), 'Loads v2.36.1 tv.js');
  assert.ok(TV_HTML.includes('id="tvTopRefreshBtn"') && TV_HTML.includes('id="tvTopThemeBtn"'), 'Includes topbar Refresh and Theme controls');
  assert.ok(TV_HTML.includes('id="tvDownVal"') && TV_HTML.includes('id="tvDownUnit"') && TV_HTML.includes('id="tvUpVal"') && TV_HTML.includes('id="tvUpUnit"'), 'Uses permanent static rate value & unit spans');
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
  for (const dropped of ['start_mode', 'ok_action', 'openDeviceUrl', 'homelab_card_size_v1', 'homelab_portal_theme_mode']) {
    assert.equal(TV_JS.includes(dropped), false, `Must not retain removed or cross-platform symbol: ${dropped}`);
  }
});

test('v2.36.1 contracts: stale-data fix, 5-min traffic history, inet.plan, 2-button focus, v0.1.2 APK bridge & HQ WebPs', () => {
  assert.ok(TV_JS.includes('STALE_THRESHOLD_SEC  = 180'), 'Uses real 180s probe age threshold instead of 10s SWR flag');
  assert.equal(TV_JS.includes('state.status.probeStale === true'), false, 'Must NEVER treat 10s SWR probeStale flag as global expiration');
  assert.ok(TV_JS.includes('TRAFFIC_WINDOW_MS    = 300000'), 'Maintains 5-minute rolling real traffic window');
  assert.ok(TV_JS.includes('inetCfg.plan || inetCfg.bandwidth'), 'Reads authentic config inet.plan (and bandwidth fallback)');
  assert.ok(TV_JS.includes('function patchRateNodes('), 'Updates rate value & unit in-place via textContent');
  assert.ok(TV_JS.includes('function parseIsoMs('), 'Uses Chromium 56 safe ISO timestamp parser');
  assert.ok(TV_JS.includes('function triggerManualRefresh('), 'Implements coalesced in-place manual refresh');
  assert.ok(TV_JS.includes('onHostKey:') && TV_JS.includes('onHostPause:') && TV_JS.includes('onHostResume:') && TV_JS.includes('setHostInfo:'), 'Preserves full v0.1.2 APK window.HomelabTV Native Bridge');

  const tvDevDir = path.join(REPO, 'html', 'tv', 'devices');
  for (const fn of ['xiaomi-be6500-pro.webp', 'fnos-oect.webp', 'jdcloud-ax1800-pro.webp', 'synology-ds220-plus.webp', 'zte-ax3000.webp', 'brother-dcp-1519.webp']) {
    const p = path.join(tvDevDir, fn);
    assert.ok(fs.existsSync(p), `Missing TV device asset: ${fn}`);
    assert.ok(fs.statSync(p).size < 24576, `TV device asset ${fn} stays compact (<24KiB)`);
  }
});

console.log(`\nTV 3.0 v2.36.1 (Zero-Animation / Dual-Theme / Chromium 56) tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
