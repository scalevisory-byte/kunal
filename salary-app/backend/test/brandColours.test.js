/*
 * The side bar's colours (v2.74.0): "side bar k colour change karne ka option
 * / jisse logo k sath match ho sake kisi bhi company ka".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOOKNFLY_BRAND, BUILT_IN_RAIL, RAIL_PRESETS, cleanHex, contrast, inkOn, isLight, logoColour,
  normaliseBrand, railTheme, readableOnDark, readableRail,
} from '../../shared/branding.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brand-colours-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const here = path.dirname(fileURLToPath(import.meta.url));
const front = (f) => fs.readFileSync(path.join(here, '../../frontend/src', f), 'utf8');

const db = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test('nothing chosen is the built-in look, and BOOKNFLY carries nothing', () => {
  assert.equal(railTheme(normaliseBrand(null)), null);
  assert.equal(railTheme(normaliseBrand(BOOKNFLY_BRAND)), null);
  assert.equal(normaliseBrand(BOOKNFLY_BRAND).rail, null);
});

test('a colour is tidied to #rrggbb, and anything else is not a colour', () => {
  assert.equal(cleanHex('#ABC'), '#aabbcc');
  assert.equal(cleanHex('1D3A8A'), '#1d3a8a');
  assert.equal(cleanHex('red'), null);
  assert.equal(cleanHex('#12345'), null);
  assert.equal(cleanHex('url(x)'), null);
  assert.equal(normaliseBrand({ rail: 'javascript:1', accent: '#ff0' }).rail, null);
  assert.equal(normaliseBrand({ rail: 'javascript:1', accent: '#ff0' }).accent, '#ffff00');
});

test('a rail of any colour is drawn as chosen, with writing that reads on it', () => {
  // v2.75.0: a light side bar is allowed - it gets dark writing instead of being darkened.
  for (const p of RAIL_PRESETS) {
    if (!p.rail) continue;
    const t = railTheme({ rail: p.rail });
    assert.equal(t.vars['--rail'], p.rail, `${p.name} is drawn as chosen`);
    assert.ok(contrast(p.rail, t.vars['--rail-ink']) >= 4.5, `${p.name}: its writing reads`);
    assert.equal(t.railLight, isLight(p.rail));
  }
  const white = railTheme({ rail: '#ffffff' });
  assert.equal(white.railLight, true);
  assert.equal(white.vars['--rail-ink'], '#111827');
  // The rest of the page that borrows the navy carries WHITE writing, so there it is darkened.
  assert.ok(contrast(white.vars['--navy'], '#ffffff') >= 4.5);
  assert.equal(readableRail('#1d3a8a'), '#1d3a8a');
});

test('the top bar follows the side bar unless it is given its own', () => {
  const same = railTheme({ rail: '#5b1a24' });
  assert.equal(same.vars['--topbar'], '#5b1a24');
  const own = railTheme({ rail: '#5b1a24', topbar: '#e0f2fe' });
  assert.equal(own.vars['--topbar'], '#e0f2fe');
  assert.equal(own.topbarLight, true);
  assert.equal(own.railLight, false);
});

test('buttons: darkened for their white writing, lightened for links in dark mode, untouched when not chosen', () => {
  assert.equal(railTheme({ rail: '#5b1a24' }).vars['--brand'], undefined);
  const t = railTheme({ button: '#fde047' });
  assert.ok(contrast(t.vars['--brand'], '#ffffff') >= 4.5);
  assert.ok(contrast(t.dark['--brand'], '#15181d') >= 4.5);
  assert.ok(contrast(readableOnDark('#1d3a8a'), '#15181d') >= 4.5);
});

test('the highlight carries its own text colour', () => {
  assert.equal(inkOn('#f5a524'), '#2a1c00');
  assert.equal(inkOn('#1d3a8a'), '#ffffff');
  const t = railTheme({ rail: '#5b1a24', accent: '#0a2a5a' }).vars;
  assert.equal(t['--navy'], '#5b1a24');
  assert.equal(t['--gold'], '#0a2a5a');
  assert.equal(t['--gold-ink'], '#ffffff');
  assert.ok(t['--navy-2'] && t['--navy-line']);
});

test('the logo colour skips white, black, grey and see-through, and finds the colour', () => {
  const px = [];
  const put = (r, g, b, a, n) => { for (let i = 0; i < n; i += 1) px.push(r, g, b, a); };
  put(255, 255, 255, 255, 500); // background
  put(0, 0, 0, 255, 300); // lettering
  put(128, 128, 128, 255, 200); // grey
  put(200, 20, 30, 0, 400); // see-through
  put(200, 20, 30, 255, 150); // the red mark
  put(20, 60, 200, 255, 40); // a little blue
  const found = logoColour(px);
  assert.equal(found, '#c8141e');
  assert.equal(logoColour([255, 255, 255, 255, 0, 0, 0, 255]), null);
});

test('the server keeps the colours, cleans them, refuses a bad one, and blank hands back the navy', async () => {
  const made = await fetch(`${base}/api/auth/setup`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Ann', username: 'ann', password: 'pass-word-123' }),
  });
  assert.equal(made.status, 201);
  const cookie = (made.headers.getSetCookie?.() || [])[0]?.split(';')[0] || '';
  const put = (body) => fetch(`${base}/api/auth/brand`, {
    method: 'PUT', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body),
  });
  // Nobody signed in cannot change it.
  assert.equal((await fetch(`${base}/api/auth/brand`, {
    method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rail: '#000000' }),
  })).status, 401);
  let res = await put({ rail: '#5B1A24', accent: '#F2C14E' });
  assert.equal(res.status, 200);
  let { brand } = await res.json();
  assert.equal(brand.rail, '#5b1a24');
  assert.equal(brand.accent, '#f2c14e');
  // A name change leaves the colours alone.
  res = await put({ name: 'ACME HRMS' });
  ({ brand } = await res.json());
  assert.equal(brand.rail, '#5b1a24');
  // Everybody, signed in or not, gets them with the brand.
  const state = await (await fetch(`${base}/api/auth/state`)).json();
  assert.equal(state.brand.rail, '#5b1a24');
  res = await put({ rail: 'red' });
  assert.equal(res.status, 400);
  assert.equal(db.branding().rail, '#5b1a24');
  res = await put({ topbar: '#E0F2FE', button: '#047857' });
  ({ brand } = await res.json());
  assert.equal(brand.topbar, '#e0f2fe');
  assert.equal(brand.button, '#047857');
  assert.equal(brand.rail, '#5b1a24');
  assert.equal((await put({ button: 'blue' })).status, 400);
  res = await put({ rail: null, accent: '', topbar: null, button: null });
  ({ brand } = await res.json());
  assert.equal(brand.rail, null);
  assert.equal(brand.accent, null);
  assert.equal(brand.topbar, null);
  assert.equal(brand.button, null);
});

test('the screens read the variables, so the colours reach them', () => {
  const css = front('styles.css');
  assert.match(css, /\.sidebar\s*\{[^}]*background:\s*var\(--rail, var\(--navy\)\)/);
  assert.match(css, /\.my-rail\s*\{[^}]*background:\s*var\(--rail, var\(--navy\)\)/);
  assert.match(css, /\.page > header\s*\{[^}]*background:\s*var\(--topbar, var\(--navy\)\)/);
  assert.match(css, /html\.rail-light/);
  assert.match(css, /html\.topbar-light/);
  assert.match(css, /\.side-nav button\.active\s*\{[^}]*color:\s*var\(--gold-ink/);
  const brand = front('brand.js');
  assert.match(brand, /paintRail\(current\)/);
  assert.match(brand, /brand-colours/);
  assert.match(brand, /rail-light/);
  assert.equal(BUILT_IN_RAIL, '#16264a');
  assert.match(css, /--navy:\s*#16264a/);
});
