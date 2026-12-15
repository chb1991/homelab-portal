/**
 * Strict Android 6.0 (API 23 / Chromium 56) & Homelab TV 3.0 Obsidian Dashboard Guard
 * Enforces:
 * 1. Pure ES5 syntax in html/tv/tv.js (zero Android 6.0 WebView SyntaxError constructs)
 * 2. Zero Chromium 56 incompatible CSS + ZERO Blink 56 flex:N 1 0 collapse patterns
 * 3. True single-page subtraction (zero 4-page tabs, zero bottom nav, zero device modal,
 *    zero card focus/click handlers, zero pre-created modal DOM at boot)
 * 4. Strict CSP compliance in html/tv/index.html
 * 5. Isolated homelab_tv_* localStorage keys (removed legacy startMode/okAction)
 * 6. Unified low-frequency polling, honest Tailscale states, v0.1.2 APK contract & lightweight TV WebP assets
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

test('html/tv/tv.js is 100% pure ES5 (zero Android 6.0 WebView SyntaxError constructs)', () => {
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

test('html/tv/tv.css enforces Chromium 56 definite-box safety and Obsidian Dashboard purity', () => {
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
    ['aspect-ratio', /aspect-ratio\s*:/i],
    ['dvh unit', /\bdvh\b/i],
    ['radial-gradient bloat', /radial-gradient\(/i],
    ['Blink 56 flex-basis:0 collapse (flex: N 1 0)', /flex\s*:\s*\d+\s+\d+\s+0\b/i],
    ['Blink 56 min-height:0 flex collapse', /min-height\s*:\s*0\b/i],
    ['device card hover/focus chrome', /\.tv-dev-card[^}]*(:hover|:focus|\.tv-focused)/i],
    ['forced GPU layer bloat on all cards', /\.tv-dev-card[^}]*(will-change|translateZ)/i],
  ];
  for (const [label, re] of forbiddenCss) {
    assert.equal(re.test(CSS_CODE), false, `html/tv/tv.css must not use unsafe ${label}`);
  }
  assert.ok(/\.tv-main\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-main must have definite absolute top & bottom bounds');
  assert.ok(/\.tv-dev-matrix\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-dev-matrix must have definite absolute top & bottom bounds');
  assert.ok(TV_HTML.includes('overscan-std') && CSS_CODE.includes('overscan-tight') && CSS_CODE.includes('overscan-wide'), 'Includes all 3 overscan classes');
  assert.ok(CSS_CODE.includes('tv-vp-hd') && CSS_CODE.includes('tv-vp-fhd') && CSS_CODE.includes('tv-vp-4k'), 'Includes multi-viewport tier classes');
  assert.ok(CSS_CODE.includes('tv-legacy-fallback'), 'Includes emergency legacy fallback CSS class');

  const lowResBlock = CSS_CODE.match(/body\.tv-low-resource[\s\S]*?\}/);
  assert.ok(lowResBlock, 'Low-resource CSS rule exists');
  assert.equal(/transform\s*:\s*none/i.test(lowResBlock[0]), false, 'Low-resource mode must NOT strip transform (preserves burn-in micro-shift)');
});

test('html/tv/index.html enforces strict CSP and true single-page subtraction', () => {
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(TV_HTML), false, 'Zero inline <script> allowed');
  assert.equal(/\sstyle\s*=/i.test(TV_HTML), false, 'Zero inline style= attributes allowed');
  assert.equal(/\son[a-z]+\s*=/i.test(TV_HTML), false, 'Zero inline event handlers allowed');
  assert.ok(TV_HTML.includes('tv.css?v=2.36.0'), 'Loads v2.36.0 tv.css');
  assert.ok(TV_HTML.includes('tv.js?v=2.36.0'), 'Loads v2.36.0 tv.js');
  // Verify complete deletion of legacy 4-page views, bottom nav, and pre-created modals
  for (const removedId of ['tvViewDashboard', 'tvViewLinks', 'tvViewSettings', 'tvBottomNav', 'tvDeviceModal', 'tvCalibModal', 'tvSiteBar']) {
    assert.equal(TV_HTML.includes(removedId), false, `Legacy element ${removedId} must be genuinely removed, not merely hidden`);
  }
  assert.ok(TV_HTML.includes('<div id="tvOverlayRoot"></div>'), 'Provides empty on-demand overlay mount (zero pre-created modal DOM)');
  assert.ok(TV_HTML.includes('id="tvFooter"'), 'Includes lightweight bottom sites & Tailscale summary strip');
});

test('TV localStorage keys are strictly isolated and pruned of legacy multi-page preferences', () => {
  assert.ok(TV_JS.includes('homelab_tv_overscan_v1'), 'Retains overscan pref');
  assert.ok(TV_JS.includes('homelab_tv_density_v1'), 'Retains density pref');
  assert.ok(TV_JS.includes('homelab_tv_low_resource_v1'), 'Retains low-resource pref');
  assert.ok(TV_JS.includes('homelab_tv_burnin_v1'), 'Retains burn-in pref');
  assert.ok(TV_JS.includes('homelab_tv_mask_ip_v1'), 'Retains mask-ip pref');
  for (const dropped of ['start_mode', 'ok_action', 'openDeviceUrl', 'homelab_card_size_v1', 'homelab_portal_theme_mode']) {
    assert.equal(TV_JS.includes(dropped), false, `Must not retain removed or cross-platform symbol: ${dropped}`);
  }
});

test('TV 3.0 contracts: unified low-freq polling, pure display cards, honest Tailscale, v0.1.2 APK bridge & lightweight WebPs', () => {
  assert.ok(TV_JS.includes('INTERVAL_TRAFFIC_MS  = 10000'), 'Traffic polling set to 10s');
  assert.ok(TV_JS.includes('INTERVAL_STATUS_MS   = 30000'), 'Status polling set to 30s');
  assert.ok(TV_JS.includes('INTERVAL_INTERNET_MS = 60000'), 'Internet polling set to 60s');
  assert.ok(TV_JS.includes('ts_direct') && TV_JS.includes('ts_derp_relay') && TV_JS.includes('ts_peer_relay') && TV_JS.includes('link_idle') && TV_JS.includes('device_offline'), 'Handles all authentic Tailscale states honestly');
  assert.ok(TV_JS.includes('state.chromeMajor <= 60'), 'Auto-enables low-resource mode on legacy Chromium <= 60');
  assert.ok(TV_JS.includes('hostEl.clientWidth <= 10 || hostEl.clientHeight <= 10'), 'Guards SVG chart against zero-size init');
  assert.ok(TV_JS.includes('onHostKey:') && TV_JS.includes('onHostPause:') && TV_JS.includes('onHostResume:') && TV_JS.includes('setHostInfo:'), 'Preserves full v0.1.2 APK window.HomelabTV Native Bridge');
  assert.equal(/tv-dev-card[^>]*tabindex|card\.setAttribute\(\s*["']tabindex["']/i.test(TV_JS), false, 'Device cards must have zero tabindex');

  // Verify all 6 TV-optimized trimmed WebP device assets exist and are compact
  const tvDevDir = path.join(REPO, 'html', 'tv', 'devices');
  const expectedAssets = [
    'xiaomi-be6500-pro.webp',
    'fnos-oect.webp',
    'jdcloud-ax1800-pro.webp',
    'synology-ds220-plus.webp',
    'zte-ax3000.webp',
    'brother-dcp-1519.webp',
  ];
  for (const fn of expectedAssets) {
    const p = path.join(tvDevDir, fn);
    assert.ok(fs.existsSync(p), `Missing TV-optimized device asset: ${fn}`);
    assert.ok(fs.statSync(p).size < 16384, `TV-optimized asset ${fn} should stay lightweight (<16KiB)`);
  }
});

console.log(`\nTV 3.0 Obsidian Dashboard (Android 6.0 ES5 / Chromium 56) tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
