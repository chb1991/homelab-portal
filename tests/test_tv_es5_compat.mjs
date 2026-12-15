/**
 * Strict Android 6.0 (API 23 / Chromium 56) & Homelab TV 2.0 Obsidian Compatibility Guard
 * Enforces:
 * 1. Pure ES5 syntax in html/tv/tv.js (zero Android 6.0 WebView SyntaxError constructs)
 * 2. Zero Chromium 56 incompatible CSS in html/tv/tv.css (no Grid, gap, var(--*), inset, clamp, etc.)
 * 3. Strict CSP compliance in html/tv/index.html (zero inline script, style, or event handlers)
 * 4. Isolated homelab_tv_* localStorage keys (zero Mobile/PC key pollution)
 * 5. Obsidian 2.0 behavioral contracts: 4 viewport tiers, 3x2 pagination, dynamic site union,
 *    authentic Tailscale states, low-motion burn-in preservation, and screen calibration.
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
  // Must parse cleanly in V8/ES5 script mode
  new vm.Script(TV_JS, { filename: 'html/tv/tv.js' });
});

test('html/tv/tv.css uses zero Android 6.0 / Chromium 56 incompatible CSS features', () => {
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
  ];
  for (const [label, re] of forbiddenCss) {
    assert.equal(re.test(CSS_CODE), false, `html/tv/tv.css must not use unsafe/disallowed ${label}`);
  }
  assert.ok(CSS_CODE.includes('-webkit-flex'), 'Includes -webkit-flex vendor prefix for legacy WebKit');
  assert.ok(CSS_CODE.includes('overscan-tight') && CSS_CODE.includes('overscan-std') && CSS_CODE.includes('overscan-wide'), 'Includes all 3 overscan classes');
  assert.ok(CSS_CODE.includes('tv-vp-compact') && CSS_CODE.includes('tv-vp-fhd') && CSS_CODE.includes('tv-vp-4k'), 'Includes multi-viewport tier classes');
  assert.ok(CSS_CODE.includes('tv-dens-large'), 'Includes large display density class');

  // Low-motion block must NOT strip transform (would break burn-in pixel shift!)
  const lowMotionBlock = CSS_CODE.match(/body\.tv-low-motion[\s\S]*?\}/);
  assert.ok(lowMotionBlock, 'Low-motion CSS rule exists');
  assert.equal(/transform\s*:\s*none/i.test(lowMotionBlock[0]), false, 'Low-motion must NOT strip transform (preserves burn-in micro-shift)');
});

test('html/tv/index.html enforces strict CSP and Obsidian 2.0 structure', () => {
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(TV_HTML), false, 'Zero inline <script> allowed');
  assert.equal(/\sstyle\s*=/i.test(TV_HTML), false, 'Zero inline style= attributes allowed');
  assert.equal(/\son[a-z]+\s*=/i.test(TV_HTML), false, 'Zero inline event handlers allowed');
  assert.ok(TV_HTML.includes('tv.css?v='), 'Loads versioned tv.css');
  assert.ok(TV_HTML.includes('tv.js?v='), 'Loads versioned tv.js');
  assert.equal(TV_HTML.includes('tv-badge-tv'), false, 'Removes redundant TV capsule badge from header');
  assert.ok(TV_HTML.includes('id="tvCalibModal"'), 'Includes Screen Calibration overlay');
  assert.ok(TV_HTML.includes('id="tvDevPager"'), 'Includes 6-per-page TV pagination controls');
  assert.ok(TV_HTML.includes('id="tvTopoStage"'), 'Includes visual site interconnection stage');
});

test('TV localStorage keys are strictly isolated under homelab_tv_* prefix', () => {
  assert.ok(TV_JS.includes('var TV_PREFIX = "homelab_tv_";'), 'Uses isolated homelab_tv_ prefix');
  assert.ok(TV_JS.includes('STORAGE_DENSITY = TV_PREFIX + "density_v1"'), 'Stores display density under homelab_tv_');
  assert.equal(TV_JS.includes('homelab_card_size_v1'), false, 'Must never touch Mobile/PC card size key');
  assert.equal(TV_JS.includes('homelab_portal_theme_mode'), false, 'Must never overwrite Mobile/PC theme key');
});

test('Obsidian 2.0 contracts: dynamic site union, authentic Tailscale states, fast-path live traffic & region D-Pad', () => {
  // Dynamic device filter sites unioning config + devices
  assert.ok(TV_JS.includes('function getDeviceFilterSites()'), 'Has dynamic getDeviceFilterSites()');
  assert.ok(TV_JS.includes('function getConfiguredSites()'), 'Separates authentic getConfiguredSites() for Internet panel');
  // Authentic Tailscale backend states (fixes old ts_relay bug)
  assert.ok(TV_JS.includes('ts_derp_relay'), 'Handles authentic ts_derp_relay state');
  assert.ok(TV_JS.includes('ts_peer_relay'), 'Handles authentic ts_peer_relay state');
  assert.ok(TV_JS.includes('link_idle'), 'Handles authentic link_idle state');
  assert.ok(TV_JS.includes('device_offline'), 'Handles authentic device_offline state');
  // Fast-path 5s live traffic updater (avoids target chip DOM churn)
  assert.ok(TV_JS.includes('function renderTrafficLiveOnly()'), 'Uses dedicated renderTrafficLiveOnly() for 5s traffic updates');
  // Multi-viewport + 3x2 pagination + region D-Pad
  assert.ok(TV_JS.includes('function computeViewportMetrics()'), 'Computes width+height+DPR viewport metrics');
  assert.ok(TV_JS.includes('var PAGE_SIZE = 6;'), 'Paginates devices at 6 per page (3x2)');
  assert.ok(TV_JS.includes('function moveRegionFocus(dir)'), 'Uses deterministic region-aware D-Pad engine');
  assert.ok(TV_JS.includes('function openCalibrationModal()'), 'Provides interactive screen calibration');
  // Native bridge contract preserved
  assert.ok(TV_JS.includes('onHostKey:') && TV_JS.includes('onHostPause:') && TV_JS.includes('onHostResume:') && TV_JS.includes('setHostInfo:'), 'Preserves full window.HomelabTV Native Bridge contract');
});

console.log(`\nTV Android 6.0 ES5 & Obsidian 2.0 compatibility tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
