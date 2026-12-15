/**
 * Strict Android 6.0 (API 23 / Chromium 56) & Homelab TV 2.0 Compatibility Guard
 * Enforces:
 * 1. Pure ES5 syntax in html/tv/tv.js (zero Android 6.0 WebView SyntaxError constructs)
 * 2. Zero Chromium 56 incompatible CSS + ZERO Blink 56 flex:N 1 0 collapse patterns
 * 3. Definite-box app shell (.tv-app fixed + .tv-main absolute top/bottom)
 * 4. Strict CSP compliance in html/tv/index.html
 * 5. Isolated homelab_tv_* localStorage keys
 * 6. Runtime layout diagnostics, anti-blank guard, and legacy Chromium auto low-motion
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
  ];
  for (const [label, re] of forbiddenJs) {
    assert.equal(re.test(JS_CODE), false, `html/tv/tv.js must not use Android 6.0 unsafe ${label}`);
  }
  new vm.Script(TV_JS, { filename: 'html/tv/tv.js' });
});

test('html/tv/tv.css forbids Chromium 56 incompatible CSS AND Blink 56 flex:N 1 0 collapse patterns', () => {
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
    ['radial-gradient card bloat', /radial-gradient\(/i],
    ['focus scale zoom', /scale\(1\.03\)/i],
    ['Blink 56 flex-basis:0 collapse (flex: N 1 0)', /flex\s*:\s*\d+\s+\d+\s+0\b/i],
    ['Blink 56 min-height:0 flex collapse', /min-height\s*:\s*0\b/i],
  ];
  for (const [label, re] of forbiddenCss) {
    assert.equal(re.test(CSS_CODE), false, `html/tv/tv.css must not use unsafe ${label}`);
  }
  // Definite box geometry checks
  assert.ok(/\.tv-main\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-main must have definite absolute top & bottom bounds');
  assert.ok(/\.tv-dev-matrix\s*\{[^}]*position\s*:\s*absolute[^}]*top\s*:[^}]*bottom\s*:/i.test(CSS_CODE), '.tv-dev-matrix must have definite absolute top & bottom bounds');
  assert.ok(CSS_CODE.includes('overscan-tight') && CSS_CODE.includes('overscan-std') && CSS_CODE.includes('overscan-wide'), 'Includes all 3 overscan classes');
  assert.ok(CSS_CODE.includes('tv-vp-compact') && CSS_CODE.includes('tv-vp-fhd') && CSS_CODE.includes('tv-vp-4k'), 'Includes multi-viewport tier classes');
  assert.ok(CSS_CODE.includes('tv-legacy-fallback'), 'Includes emergency legacy fallback CSS class');

  const lowMotionBlock = CSS_CODE.match(/body\.tv-low-motion[\s\S]*?\}/);
  assert.ok(lowMotionBlock, 'Low-motion CSS rule exists');
  assert.equal(/transform\s*:\s*none/i.test(lowMotionBlock[0]), false, 'Low-motion must NOT strip transform (preserves burn-in micro-shift)');
});

test('html/tv/index.html enforces strict CSP and v2.35.1 definite-box & diagnostic structure', () => {
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(TV_HTML), false, 'Zero inline <script> allowed');
  assert.equal(/\sstyle\s*=/i.test(TV_HTML), false, 'Zero inline style= attributes allowed');
  assert.equal(/\son[a-z]+\s*=/i.test(TV_HTML), false, 'Zero inline event handlers allowed');
  assert.ok(TV_HTML.includes('tv.css?v='), 'Loads versioned tv.css');
  assert.ok(TV_HTML.includes('tv.js?v='), 'Loads versioned tv.js');
  assert.equal(TV_HTML.includes('tv-badge-tv'), false, 'Removes redundant TV capsule badge from header');
  assert.ok(TV_HTML.includes('id="tvCalibModal"'), 'Includes Screen Calibration overlay');
  assert.ok(TV_HTML.includes('id="tvDiagModal"'), 'Includes on-demand Layout Diagnostics modal');
  assert.ok(TV_HTML.includes('id="tvRunLayoutDiagBtn"'), 'Exposes Layout Diagnostics button in Settings');
});

test('TV localStorage keys are strictly isolated under homelab_tv_* prefix', () => {
  assert.ok(TV_JS.includes('var TV_PREFIX = "homelab_tv_";'), 'Uses isolated homelab_tv_ prefix');
  assert.ok(TV_JS.includes('STORAGE_DENSITY = TV_PREFIX + "density_v1"'), 'Stores display density under homelab_tv_');
  assert.equal(TV_JS.includes('homelab_card_size_v1'), false, 'Must never touch Mobile/PC card size key');
  assert.equal(TV_JS.includes('homelab_portal_theme_mode'), false, 'Must never overwrite Mobile/PC theme key');
});

test('v2.35.1 Legacy WebView contracts: diagnostics, anti-blank guard, zero-size chart guard & auto low-motion', () => {
  assert.ok(TV_JS.includes('function getDeviceFilterSites()'), 'Has dynamic getDeviceFilterSites()');
  assert.ok(TV_JS.includes('function getConfiguredSites()'), 'Separates authentic getConfiguredSites() for Internet panel');
  assert.ok(TV_JS.includes('ts_derp_relay') && TV_JS.includes('ts_peer_relay') && TV_JS.includes('link_idle'), 'Handles authentic Tailscale states');
  assert.ok(TV_JS.includes('function renderTrafficLiveOnly()'), 'Uses dedicated renderTrafficLiveOnly() for 5s traffic updates');
  assert.ok(TV_JS.includes('function collectLayoutDiagnostics()'), 'Includes on-demand layout node measurement diagnostics');
  assert.ok(TV_JS.includes('function scheduleLayoutGuard()'), 'Includes one-shot anti-blank runtime guard');
  assert.ok(TV_JS.includes('window.onerror = function'), 'Includes bounded window.onerror capture');
  assert.ok(TV_JS.includes('state.chromeMajor <= 60'), 'Defaults legacy Chromium <= 60 to low-motion mode');
  assert.ok(TV_JS.includes('hostEl.clientWidth <= 10 || hostEl.clientHeight <= 10'), 'Guards SVG chart against zero-size container init');
  assert.equal(TV_JS.includes('紧凑 960p'), false, 'Removes inaccurate "紧凑 960p" label in favor of dynamic WxH');
  assert.ok(TV_JS.includes('onHostKey:') && TV_JS.includes('onHostPause:') && TV_JS.includes('onHostResume:') && TV_JS.includes('setHostInfo:'), 'Preserves full window.HomelabTV Native Bridge contract');
});

console.log(`\nTV Android 6.0 ES5 & Legacy WebView v2.35.1 tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
