/*
 * The slim asset sticker, the A4 sheet, and what a scanned sticker shows to
 * whom (v2.66.0).
 *
 * The brief: a 70 x 30 mm horizontal strip, QR on the right, many on one A4,
 * configurable; a QR that opens the asset; three levels - a stranger, a staff
 * login, the office - decided ON THE SERVER, never by the page hiding a box.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import qr from 'qrcode-generator';
import {
  STICKER_DEFAULTS,
  normaliseStickerSettings,
  pagesFor,
  stickerLayout,
  stickerSheet,
} from '../../shared/assetSticker.js';
import { PUBLIC_FIELDS, STAFF_FIELDS, basicMaintenance, publicView, scanStatus } from '../../shared/assetScan.js';

const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');

/* ------------------------------ the layout ------------------------------ */

test('the default is a 70 x 30 mm strip, two across and eight down on A4', () => {
  assert.equal(STICKER_DEFAULTS.width, 70);
  assert.equal(STICKER_DEFAULTS.height, 30);
  const l = stickerLayout(STICKER_DEFAULTS);
  assert.deepEqual(l.problems, []);
  assert.equal(l.columns, 2);
  assert.equal(l.rows, 8);
  assert.equal(l.per_page, 16);
  assert.equal(pagesFor(17, STICKER_DEFAULTS), 2);
  assert.equal(pagesFor(16, STICKER_DEFAULTS), 1);
});

test('settings that do not fit on A4 are named with the arithmetic, never laid out', () => {
  const three = stickerLayout({ ...STICKER_DEFAULTS, columns: 3 });
  assert.equal(three.per_page, 0);
  assert.match(three.problems[0], /A4 is 210 mm wide/);
  assert.match(three.problems[0], /2 columns fit/);
  // Three of 70 do fit with no margin and no gap.
  assert.deepEqual(stickerLayout({ ...STICKER_DEFAULTS, columns: 3, margin: 0, gap_x: 0 }).problems, []);
  assert.match(stickerLayout({ ...STICKER_DEFAULTS, qr: 29 }).problems.join(' '), /taller than the sticker/);
  assert.match(stickerLayout({ ...STICKER_DEFAULTS, width: 40, qr: 24 }).problems.join(' '), /for the writing/);
});

test('settings are clamped and tidied, and cut lines are on unless switched off', () => {
  const s = normaliseStickerSettings({ width: '500', height: 'abc', columns: 2.6, cut_lines: 'false' });
  assert.equal(s.width, 200);
  assert.equal(s.height, 30);
  assert.equal(s.columns, 3);
  assert.equal(s.cut_lines, false);
  assert.equal(normaliseStickerSettings({}).cut_lines, true);
});

const asset = (i, extra = {}) => ({
  id: i,
  code: `BPL-ASSETS-${String(i).padStart(6, '0')}`,
  label: 'Desktop Computer',
  kind: 'Desktop',
  identifier: `AC${i}`,
  company_name: 'TEST PRIVATE LIMITED',
  ...extra,
});

test('the sheet is real A4 pages in millimetres, filled in order, no blank page at the end', () => {
  const html = stickerSheet(
    Array.from({ length: 20 }, (_, i) => asset(i + 1)),
    { qr, settings: STICKER_DEFAULTS, linkFor: (a) => `https://x.test/a/${a.code}?k=abc` }
  );
  assert.match(html, /@page \{ size: A4 portrait; margin: 0; \}/);
  assert.match(html, /width: 210mm; height: 297mm/);
  assert.match(html, /width: 70mm; height: 30mm/);
  assert.equal((html.match(/<section class="page">/g) || []).length, 2);
  assert.equal((html.match(/<div class="stk">/g) || []).length, 20);
  assert.match(html, /\.page:last-child \{ break-after: auto/);
  // Every sticker carries its own code, name, serial and company.
  for (const i of [1, 16, 20]) assert.ok(html.includes(`BPL-ASSETS-${String(i).padStart(6, '0')}`));
  assert.ok(html.includes('S/N AC20'));
  assert.ok(html.includes('TEST PRIVATE LIMITED'));
  assert.match(html, /outline: 0\.15mm dashed/);
  assert.doesNotMatch(stickerSheet([asset(1)], { qr, settings: { cut_lines: false } }), /outline: 0\.15mm dashed/);
});

test('every sticker gets its own QR, and one with no code is left off', () => {
  const html = stickerSheet([asset(1), asset(2), { id: 3, label: 'No code yet' }], {
    qr,
    settings: STICKER_DEFAULTS,
    linkFor: (a) => `https://x.test/a/${a.code}?k=k${a.id}`,
  });
  const svgs = html.match(/<svg[\s\S]*?<\/svg>/g) || [];
  assert.equal(svgs.length, 2);
  assert.notEqual(svgs[0], svgs[1]);
  assert.ok(!html.includes('No code yet'));
  // The QR is the size the settings say, quiet zone included.
  assert.match(html, /<div class="stk-qr" style="width:24mm;height:24mm">/);
});

test('the sheet is in code order and centred across the page, whatever order the register sent', () => {
  const html = stickerSheet([asset(12), asset(3), asset(100)], { qr, settings: STICKER_DEFAULTS });
  const order = [...html.matchAll(/BPL-ASSETS-(\d{6})/g)].map((m) => Number(m[1]));
  assert.deepEqual(order, [3, 12, 100]);
  assert.match(html, /justify-content: center/);
});

test('a name with markup in it is written as text', () => {
  const html = stickerSheet([asset(1, { label: '<script>alert(1)</script>' })], { qr });
  assert.ok(!html.includes('<script>alert'));
  assert.ok(html.includes('&lt;script&gt;'));
});

/* ------------------------------ the levels ------------------------------ */

test('the public view is exactly the five fields, and the statuses read as the brief names them', () => {
  const view = publicView({ ...asset(1), purchase_cost: 54000, vendor: 'Some Vendor', employee_id: 4, employee_name: 'RAHUL MEHTA' });
  assert.deepEqual(Object.keys(view).sort(), [...PUBLIC_FIELDS].sort());
  assert.ok(!JSON.stringify(view).includes('54000'));
  assert.ok(!JSON.stringify(view).includes('RAHUL'));
  assert.equal(scanStatus({}).label, 'Active');
  assert.equal(scanStatus({ state: 'maintenance' }).label, 'Under maintenance');
  assert.equal(scanStatus({ state: 'damaged' }).label, 'Damaged');
  assert.equal(scanStatus({ state: 'disposed' }).label, 'Disposed');
  assert.equal(scanStatus({ state: 'disposed' }).active, false);
  assert.equal(scanStatus({ written_off_on: '2026-01-01' }).active, false);
  assert.match(scanStatus({ state: 'missing' }).note, /hand it to the office/);
});

test('basic maintenance carries no money and no supplier, and counts only finished work', () => {
  const m = basicMaintenance([
    { serviced_on: '2026-01-05', kind: 'Repair', work: 'Fan', vendor: 'X Repairs', cost: 900 },
    { serviced_on: '2026-03-01', kind: 'Service', status: 'scheduled', cost: 500, next_service_on: '2026-09-01' },
  ]);
  assert.equal(m.last.on, '2026-01-05');
  assert.equal(m.open.length, 1);
  assert.equal(m.next_due, '2026-09-01');
  assert.ok(!JSON.stringify(m).includes('900'));
  assert.ok(!JSON.stringify(m).includes('X Repairs'));
});

/* -------------------------------- the API -------------------------------- */

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-sticker-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
const people = await import('../src/people.js');
const { assetScanKey, assetKeyValid } = await import('../src/assetScan.js');
const { createServer } = await import('../src/server.js');

const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function session() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const raw = await res.text();
    return { status: res.status, raw, body: raw && raw.startsWith('{') ? JSON.parse(raw) : null };
  };
}

const office = session();
const staff = session();
const narrowed = session();
const stranger = session();
let pc;
let gone;

test('set the scene: an asset with a cost, a holder and a service; three kinds of login', async () => {
  users.createFirstAdmin({ name: 'Owner', username: 'owner', password: 'first-pass-123' });
  const company = db.createCompany({ name: 'TEST PRIVATE LIMITED' });
  const emp = db.createEmployee({ company_id: company.id, name: 'Rahul Mehta', monthly_salary: 26000 });
  pc = people.createAsset({
    company_id: company.id,
    kind: 'Desktop',
    label: 'Desktop Computer',
    identifier: 'AC02',
    brand: 'Dell',
    model: 'OptiPlex 3080',
    purchase_cost: 54321,
    vendor: 'Secret Vendor Pvt Ltd',
    invoice_no: 'INV-7788',
    location: 'Second floor',
  });
  people.issueAsset(pc.id, { employee_id: emp.id, by: 'Owner' });
  people.logService(pc.id, { serviced_on: '2026-02-01', kind: 'Repair', work: 'Power supply', vendor: 'Fixit', cost: 1800 });
  gone = people.createAsset({ company_id: company.id, kind: 'Printer', label: 'Old printer', purchase_cost: 9000 });
  people.writeOffAsset(gone.id, { why: 'dead', by: 'Owner' });

  const made = users.createStaffLogin(emp.id, {});
  users.createUser({ username: 'frontdesk', name: 'Front desk', password: 'front-pass-123', role: 'hr', areas: ['attendance'] });
  db.db.prepare(`UPDATE users SET must_change = 0`).run();
  assert.equal((await office('POST', '/api/auth/login', { username: 'owner', password: 'first-pass-123' })).status, 200);
  assert.equal((await staff('POST', '/api/auth/login', { username: made.user.username, password: made.password })).status, 200);
  assert.equal((await narrowed('POST', '/api/auth/login', { username: 'frontdesk', password: 'front-pass-123' })).status, 200);
});

test('the key is the same for the same code for ever, and a wrong one is refused', () => {
  const k = assetScanKey(pc.code);
  assert.equal(k.length, 10);
  assert.equal(assetScanKey(pc.code), k);
  assert.equal(assetScanKey(pc.code.toLowerCase()), k);
  assert.notEqual(assetScanKey(gone.code), k);
  assert.ok(assetKeyValid(pc.code, k));
  assert.ok(!assetKeyValid(pc.code, 'AAAAAAAAAA'));
  assert.ok(!assetKeyValid(pc.code, ''));
});

test('a stranger with no key learns nothing - not even that the code exists', async () => {
  for (const q of ['', '?k=AAAAAAAAAA']) {
    const r = await stranger('GET', `/api/scan/asset/${pc.code}${q}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.level, 'signin');
    assert.ok(!r.raw.includes('Desktop'));
  }
  // A code that does not exist answers the same way.
  const none = await stranger('GET', '/api/scan/asset/NOPE-000001');
  assert.equal(none.body.level, 'signin');
});

test('a stranger holding the sticker sees only company, code, name, category and status', async () => {
  const r = await stranger('GET', `/api/scan/asset/${pc.code}?k=${assetScanKey(pc.code)}`);
  assert.equal(r.status, 200);
  assert.equal(r.body.level, 'public');
  assert.deepEqual(Object.keys(r.body.asset).sort(), [...PUBLIC_FIELDS].sort());
  assert.equal(r.body.asset.code, pc.code);
  assert.equal(r.body.asset.status.label, 'Active');
  for (const secret of ['54321', 'Secret Vendor', 'INV-7788', 'Rahul', 'AC02', 'Fixit', '1800']) {
    assert.ok(!r.raw.includes(secret), `${secret} reached a stranger`);
  }
  const off = await stranger('GET', `/api/scan/asset/${gone.code}?k=${assetScanKey(gone.code)}`);
  assert.equal(off.body.asset.status.label, 'Written off');
  assert.equal(off.body.asset.status.active, false);
});

test('a staff login sees where it is and who has it, and no money, supplier or invoice', async () => {
  const r = await staff('GET', `/api/scan/asset/${pc.code}`);
  assert.equal(r.body.level, 'staff');
  assert.deepEqual(Object.keys(r.body.asset).sort(), [...STAFF_FIELDS].sort());
  assert.equal(r.body.asset.holder, 'Rahul Mehta');
  assert.equal(r.body.asset.serial, 'AC02');
  assert.equal(r.body.asset.brand, 'Dell');
  assert.equal(r.body.asset.maintenance.last.what, 'Repair');
  for (const secret of ['54321', 'Secret Vendor', 'INV-7788', 'Fixit', '1800']) {
    assert.ok(!r.raw.includes(secret), `${secret} reached a staff login`);
  }
});

test('an office login whose rights do not cover assets gets the staff level, not the register', async () => {
  const r = await narrowed('GET', `/api/scan/asset/${pc.code}`);
  assert.equal(r.body.level, 'staff');
  assert.ok(!r.raw.includes('54321'));
});

test('the office sees everything: cost, vendor, invoice, the service bill and the history', async () => {
  const r = await office('GET', `/api/scan/asset/${pc.code}`);
  assert.equal(r.body.level, 'full');
  const a = r.body.asset;
  assert.equal(a.purchase.cost, 54321);
  assert.equal(a.purchase.vendor, 'Secret Vendor Pvt Ltd');
  assert.equal(a.purchase.invoice_no, 'INV-7788');
  assert.equal(a.services[0].cost, 1800);
  assert.ok(a.events.some((e) => e.what === 'Issued'));
  assert.equal(a.depreciation, null);
  const nf = await office('GET', '/api/scan/asset/NOPE-000001');
  assert.equal(nf.status, 404);
  // The office's own History tab still reads the same timeline.
  const h = await office('GET', `/api/people/assets/${pc.id}/history`);
  assert.equal(h.status, 200);
  assert.ok(h.body.events.some((e) => e.what === 'Issued'));
});

test('the sticker settings are the office’s, refused when they do not fit, and used by the sheet', async () => {
  const first = await office('GET', '/api/people/assets/sticker-settings');
  assert.equal(first.body.settings.width, 70);
  const bad = await office('PUT', '/api/people/assets/sticker-settings', { ...first.body.settings, columns: 4 });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /A4 is 210 mm wide/);
  const good = await office('PUT', '/api/people/assets/sticker-settings', { ...first.body.settings, height: 25, qr: 20 });
  assert.equal(good.status, 200);
  assert.equal(good.body.settings.height, 25);
  const sheet = await office('GET', `/api/people/assets/stickers.html?ids=${pc.id}`);
  assert.equal(sheet.status, 200);
  assert.match(sheet.raw, /width: 70mm; height: 25mm/);
  assert.ok(sheet.raw.includes(pc.code));
  // A query value tries a size without saving it.
  const tried = await office('GET', `/api/people/assets/stickers.html?ids=${pc.id}&height=32&qr=26`);
  assert.match(tried.raw, /height: 32mm/);
  assert.equal((await office('GET', '/api/people/assets/sticker-settings')).body.settings.height, 25);
  // A staff login cannot reach the office's sheet at all.
  assert.equal((await staff('GET', `/api/people/assets/stickers.html?ids=${pc.id}`)).status, 403);
});

/* ------------------------------ the screens ------------------------------ */

test('a scanned sticker opens its own page before the sign-in, and the labels have a section', () => {
  const app = read('../../frontend/src/App.jsx');
  const scan = app.indexOf('<AssetScanPage');
  assert.ok(scan > 0 && scan < app.indexOf('return <Shell />'));
  const assets = read('../../frontend/src/components/people/Assets.jsx');
  assert.ok(assets.includes("['labels', 'Asset Labels']"));
  // The page draws what the server sent and fetches one thing - the scan route.
  const page = read('../../frontend/src/components/AssetScanPage.jsx');
  assert.equal((page.match(/fetch\(/g) || []).length, 1);
  assert.ok(page.includes('/api/scan/asset/'));
  // Every new class has a rule.
  const css = read('../../frontend/src/styles.css');
  for (const cls of new Set([...page.matchAll(/className="([^"{]+)"/g)].flatMap((m) => m[1].split(/\s+/)))) {
    if (/^(scan|al)-/.test(cls)) assert.ok(css.includes(`.${cls}`), `.${cls} has no rule`);
  }
});
