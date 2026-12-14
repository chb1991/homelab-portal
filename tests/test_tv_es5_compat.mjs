/**
 * Strict Android 6.0 (API 23 / Chromium 44+) Compatibility Guard for /tv/ Portal
 * Enforces pure ES5 syntax in html/tv/tv.js, zero modern-only CSS in html/tv/tv.css,
 * strict CSP compliance in html/tv/index.html, and isolated homelab_tv_* storage keys.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const TV_HTML = fs.readFileSync(path.join(REPO, 'html', 'tv', 'index.html'), 'utf8');
const TV_CSS = fs.readFileSync(path.join(REPO, 'html', 'tv', 'tv.css'), 'utf8');
const TV_JS = fs.readFileSync(path.join(REPO, 'html', 'tv', 'tv.js'), 'utf8');

// Strip single-line and block comments so comment text doesn't false-positive syntax checks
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
    ['Promise.finally', /\.finally\s*\(/],
    ['Object.entries/values', /\bObject\.(entries|values)\s*\(/],
    ['String.padStart', /\.padStart\s*\(/],
    ['Array.includes', /\.includes\s*\(/],
    ['Element.append', /\.append\s*\(/],
    ['Element.closest', /\.closest\s*\(/],
  ];
  for (const [label, re] of forbiddenJs) {
    assert.equal(re.test(JS_CODE), false, `html/tv/tv.js must not use Android 6.0 unsafe ${label}`);
  }
  // Confirm valid syntax via vm.Script
  new vm.Script(TV_JS, { filename: 'html/tv/tv.js' });
});

test('html/tv/tv.css uses zero Android 6.0 incompatible CSS features', () => {
  const forbiddenCss = [
    ['CSS var(--*)', /var\(--/],
    ['CSS Grid display: grid', /display\s*:\s*grid\b/i],
    ['Flex/Grid gap:', /(^|[{;\s])(gap|row-gap|column-gap)\s*:/i],
    ['@container query', /@container\b/i],
    [':has() selector', /:has\(/i],
    ['clamp()/min()/max()', /\b(clamp|min|max)\(/i],
    ['backdrop-filter', /backdrop-filter\s*:/i],
    ['aspect-ratio', /aspect-ratio\s*:/i],
    ['dvh unit', /\bdvh\b/i],
  ];
  for (const [label, re] of forbiddenCss) {
    assert.equal(re.test(CSS_CODE), false, `html/tv/tv.css must not use Android 6.0 unsafe ${label}`);
  }
  assert.ok(CSS_CODE.includes('-webkit-flex'), 'Includes -webkit-flex vendor prefix for legacy WebKit');
  assert.ok(CSS_CODE.includes('overscan-std'), 'Includes TV overscan safe margin classes');
});

test('html/tv/index.html enforces strict CSP (zero inline script, style, or event handlers)', () => {
  assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(TV_HTML), false, 'Zero inline <script> allowed');
  assert.equal(/\sstyle\s*=/i.test(TV_HTML), false, 'Zero inline style= attributes allowed');
  assert.equal(/\son[a-z]+\s*=/i.test(TV_HTML), false, 'Zero inline event handlers allowed');
  assert.ok(TV_HTML.includes('tv.css?v='), 'Loads versioned tv.css');
  assert.ok(TV_HTML.includes('tv.js?v='), 'Loads versioned tv.js');
});

test('TV localStorage keys are strictly isolated under homelab_tv_* prefix', () => {
  assert.ok(TV_JS.includes('var TV_PREFIX = "homelab_tv_";'), 'Uses isolated homelab_tv_ prefix');
  assert.equal(TV_JS.includes('homelab_card_size_v1'), false, 'Must never touch Mobile/PC card size key');
  assert.equal(TV_JS.includes('homelab_portal_theme_mode'), false, 'Must never overwrite Mobile/PC theme key');
});

console.log(`\nTV Android 6.0 ES5 compatibility tests summary: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
