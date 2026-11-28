/**
 * The four asset and licence items Dinesh picked (v2.55.0): saved asset
 * reports, branch transfer slips, and a licence renewal sent to a named
 * approver who is then told on their own dashboard. (The phone scan is a
 * screen over the existing by-code lookup - see the interface test.)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-extras-'));
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
delete process.env.ALLOW_OPEN;

const { createServer } = await import('../src/server.js');
const users = await import('../src/users.js');
const db = await import('../src/db.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const call = async (cookie, method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const signIn = async (username, password) => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `could not sign in as ${username}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};

users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
const krishna = users.createUser({ name: 'Krishna', username: 'krishna', role: 'manager', password: 'manager-pass-123' });
users.createUser({ name: 'Meera', username: 'meera', role: 'manager', password: 'manager-pass-456' });
users.createUser({ name: 'Hetal', username: 'hetal', role: 'hr', password: 'hr-pass-12345' });
db.db.prepare(`UPDATE users SET must_change = 0`).run();
const company = db.createCompany({ name: 'BOOKNFLY PVT LTD' });
const head = db.createBranch({ company_id: company.id, name: 'Head Office' });
const vesu = db.createBranch({ company_id: company.id, name: 'Vesu Branch' });
const amit = db.createEmployee({ company_id: company.id, name: 'Amit Shah', monthly_salary: 26000 });
const admin = await signIn('dinesh', 'first-pass-123');
const manager = await signIn('krishna', 'manager-pass-123');
const other = await signIn('meera', 'manager-pass-456');
const hr = await signIn('hetal', 'hr-pass-12345');

const addAsset = async (over = {}) =>
  (await call(admin, 'POST', '/api/people/assets', { company_id: company.id, branch_id: head.id, location: 'Head Office', kind: 'Laptop', label: 'ThinkPad', purchase_cost: 40000, ...over })).body;

/* ---------------- saved reports ---------------- */

test('a saved report keeps its name, columns and filters, and runs to what the export builds', async () => {
  const lap = await addAsset();
  await addAsset({ kind: 'Chair', label: 'Chair', purchase_cost: 2000 });
  await call(admin, 'POST', `/api/people/assets/${lap.id}/issue`, { employee_id: amit.id });

  const bad = await call(admin, 'POST', '/api/people/assets/saved-reports', { name: '', fields: ['code'] });
  assert.equal(bad.status, 400);
  assert.equal((await call(admin, 'POST', '/api/people/assets/saved-reports', { name: 'X', fields: [] })).status, 400);

  const saved = await call(admin, 'POST', '/api/people/assets/saved-reports', {
    name: 'Laptops with somebody',
    fields: ['code', 'label', 'holder', 'purchase_cost', 'nonsense'],
    filters: { kind: 'laptop', holder: 'anyone' },
  });
  assert.equal(saved.status, 201);
  assert.deepEqual(saved.body.fields, ['code', 'label', 'holder', 'purchase_cost'], 'an unknown column is dropped');

  const again = await call(admin, 'POST', '/api/people/assets/saved-reports', { name: 'laptops WITH somebody', fields: ['code'] });
  assert.equal(again.status, 400, 'two reports cannot share a name');

  const run = await call(manager, 'GET', `/api/people/assets/saved-reports/${saved.body.id}/run`);
  assert.equal(run.status, 200, 'anybody with the asset register can open it');
  assert.deepEqual(run.body.headers, ['Code', 'What', 'With whom', 'Cost to buy']);
  assert.equal(run.body.rows.length, 1);
  assert.equal(run.body.rows[0][2], 'Amit Shah');

  const list = await call(manager, 'GET', '/api/people/assets/saved-reports');
  assert.equal(list.body.reports.length, 1);

  const preview = await call(admin, 'POST', '/api/people/assets/saved-reports/preview', { fields: ['code'], filters: { holder: 'nobody' } });
  assert.equal(preview.body.rows.length, 1, 'the chair, in the office');

  const changed = await call(admin, 'PATCH', `/api/people/assets/saved-reports/${saved.body.id}`, { filters: {} });
  assert.deepEqual(changed.body.filters, {});
  assert.equal((await call(admin, 'DELETE', `/api/people/assets/saved-reports/${saved.body.id}`)).status, 204);
});

/* ---------------- branch transfers ---------------- */

test('a transfer moves the register at once, keeps where it came from, and is signed for at the other end', async () => {
  const a = await addAsset({ label: 'Printer' });
  const b = await addAsset({ label: 'Monitor' });

  assert.equal((await call(admin, 'POST', '/api/people/assets/transfers', { asset_ids: [a.id] })).status, 400, 'somewhere to go');
  assert.equal((await call(admin, 'POST', '/api/people/assets/transfers', { asset_ids: [a.id], to_branch_id: head.id, to_location: 'Head Office' })).status, 400, 'already there');

  const slip = await call(admin, 'POST', '/api/people/assets/transfers', {
    codes: [a.code],
    asset_ids: [b.id],
    to_branch_id: vesu.id,
    to_location: 'Vesu Branch',
    reason: 'new counter',
    sent_by: 'Dinesh',
    carried_by: 'Ramesh',
  });
  assert.equal(slip.status, 201, JSON.stringify(slip.body));
  assert.match(slip.body.number, /^TR-0001$/);
  assert.equal(slip.body.status, 'in_transit');
  assert.equal(slip.body.items.length, 2);
  assert.equal(slip.body.items[0].from_branch_name, 'Head Office');

  const moved = (await call(admin, 'GET', '/api/people/assets')).body.assets.find((x) => x.id === a.id);
  assert.equal(moved.branch_id, vesu.id);
  assert.equal(moved.location, 'Vesu Branch');

  const history = await call(admin, 'GET', `/api/people/assets/${a.id}/history`);
  assert.ok(history.body.events.some((e) => e.what === 'Moved branch' && /TR-0001/.test(e.detail)));

  assert.equal((await call(admin, 'POST', `/api/people/assets/transfers/${slip.body.id}/receive`, {})).status, 400, 'say who received it');
  const got = await call(admin, 'POST', `/api/people/assets/transfers/${slip.body.id}/receive`, { received_by: 'Priya' });
  assert.equal(got.body.status, 'received');
  assert.equal((await call(admin, 'POST', `/api/people/assets/transfers/${slip.body.id}/cancel`, { note: 'oops' })).status, 400, 'received cannot be cancelled');
});

test('cancelling a slip in transit puts things back - but not something moved again since', async () => {
  const a = await addAsset({ label: 'Router' });
  const b = await addAsset({ label: 'Phone' });
  const first = (await call(admin, 'POST', '/api/people/assets/transfers', { asset_ids: [a.id, b.id], to_branch_id: vesu.id })).body;
  assert.equal(first.number, 'TR-0002', 'numbers read the highest used');
  await call(admin, 'POST', '/api/people/assets/transfers', { asset_ids: [b.id], to_location: 'Store room' });
  assert.equal((await call(admin, 'POST', `/api/people/assets/transfers/${first.id}/cancel`, {})).status, 400, 'say why');
  const off = await call(admin, 'POST', `/api/people/assets/transfers/${first.id}/cancel`, { note: 'not needed' });
  assert.equal(off.body.status, 'cancelled');
  const all = (await call(admin, 'GET', '/api/people/assets')).body.assets;
  assert.equal(all.find((x) => x.id === a.id).branch_id, head.id, 'back where it came from');
  assert.equal(all.find((x) => x.id === b.id).branch_id, vesu.id, 'moved again since - left alone');
});

test('nothing written off can be sent', async () => {
  const a = await addAsset({ label: 'Old CPU' });
  await call(admin, 'POST', `/api/people/assets/${a.id}/write-off`, { reason: 'dead' });
  const res = await call(admin, 'POST', '/api/people/assets/transfers', { asset_ids: [a.id], to_branch_id: vesu.id });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /off the register/);
});

/* ---------------- licence approver ---------------- */

test('a renewal sent to a named approver reaches only them, and only they (or an admin) decide it', async () => {
  const lic = (await call(admin, 'POST', '/api/people/licenses', { company_id: company.id, name: 'Tally Prime', kind: 'software', expires_on: '2026-12-10', cost: 18000 })).body;
  const id = lic.id || lic.license?.id;

  const approvers = (await call(hr, 'GET', '/api/people/licenses/approvers')).body.approvers;
  assert.deepEqual(approvers.map((a) => a.name).sort(), ['Dinesh', 'Krishna', 'Meera'], 'only logins that may approve');

  const notAllowed = await call(hr, 'POST', `/api/people/licenses/${id}/stage`, { step: 'submit', proposed_until: '2027-12-10', approver_user_id: (await call(hr, 'GET', '/api/auth/users')).body?.users?.find?.((u) => u.username === 'hetal')?.id || 99999 });
  assert.equal(notAllowed.status, 400, 'an HR login cannot be named as approver');

  const sent = await call(hr, 'POST', `/api/people/licenses/${id}/stage`, { step: 'submit', proposed_until: '2027-12-10', approver_user_id: krishna.id });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.equal(sent.body.approver_name, 'Krishna');

  const mine = (await call(manager, 'GET', '/api/people/digest')).body.items.filter((i) => i.go === 'license' && i.mine);
  assert.equal(mine.length, 1, 'Krishna is told');
  assert.match(mine[0].text, /waiting for your approval: Tally Prime/);
  const theirs = (await call(other, 'GET', '/api/people/digest')).body.items.filter((i) => i.mine);
  assert.equal(theirs.length, 0, 'Meera is not');

  const blocked = await call(other, 'POST', `/api/people/licenses/${id}/stage`, { step: 'approve' });
  assert.equal(blocked.status, 403);
  assert.match(blocked.body.error, /only Krishna/);

  const ok = await call(manager, 'POST', `/api/people/licenses/${id}/stage`, { step: 'approve' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.renewal_stage, 'pending_payment');
  assert.equal((await call(manager, 'GET', '/api/people/digest')).body.items.filter((i) => i.mine).length, 0, 'decided - no longer waiting');
});

test('sent to nobody in particular, any approver sees it; an admin can always decide', async () => {
  const lic = (await call(admin, 'POST', '/api/people/licenses', { company_id: company.id, name: 'MS Office', kind: 'software', expires_on: '2026-12-20', cost: 6000 })).body;
  const id = lic.id || lic.license?.id;
  await call(hr, 'POST', `/api/people/licenses/${id}/stage`, { step: 'submit', proposed_until: '2027-12-20' });
  const seen = (await call(other, 'GET', '/api/people/digest')).body.items.filter((i) => i.mine);
  assert.match(seen[0].text, /waiting for an approval: MS Office/);
  assert.equal((await call(hr, 'GET', '/api/people/digest')).body.items.filter((i) => i.mine).length, 0, 'HR cannot approve, so is not asked');

  const lic2 = (await call(admin, 'POST', '/api/people/licenses', { company_id: company.id, name: 'Antivirus', kind: 'software', expires_on: '2026-12-25', cost: 3000 })).body;
  const id2 = lic2.id || lic2.license?.id;
  await call(hr, 'POST', `/api/people/licenses/${id2}/stage`, { step: 'submit', proposed_until: '2027-12-25', approver_user_id: krishna.id });
  const byAdmin = await call(admin, 'POST', `/api/people/licenses/${id2}/stage`, { step: 'reject', note: 'cheaper elsewhere' });
  assert.equal(byAdmin.status, 200, 'an admin is never locked out');
  assert.equal(byAdmin.body.approver_user_id, null, 'sent back: nobody is waiting on it now');
});

/* ---------------- phone scan ---------------- */

const { codeFromScan } = await import('../../shared/scanCode.js');
const here = path.dirname(new URL(import.meta.url).pathname);
const src = (p) => fs.readFileSync(path.join(here, '..', '..', p), 'utf8');

test('a QR sticker carries a link and a barcode carries the code - both read as the code', () => {
  assert.equal(codeFromScan('https://bnfhrms.scalevisory.in/asset/BPL-LAP-014'), 'BPL-LAP-014');
  assert.equal(codeFromScan('http://x/asset/BNF-ASSETS%2F001?from=qr'), 'BNF-ASSETS/001');
  assert.equal(codeFromScan('  BPL-LAP-014  '), 'BPL-LAP-014');
  assert.equal(codeFromScan(''), '');
});

test('the scanner is on the register, the stock take and the transfer form, and never dead-ends', () => {
  const scan = src('frontend/src/components/people/ScanAsset.jsx');
  assert.ok(scan.includes('BarcodeDetector'), 'reads with the browser’s own detector');
  assert.ok(scan.includes('isSecureContext'), 'says so on plain http');
  assert.ok(/type the code/i.test(scan), 'a typed code always works');
  assert.ok(!/fetch\(|api\./.test(scan), 'the picture never leaves the phone');
  for (const f of ['Assets.jsx', 'StockTake.jsx', 'AssetTransfers.jsx']) {
    assert.ok(src(`frontend/src/components/people/${f}`).includes('<ScanAsset'), `${f} offers the scan`);
  }
});

test('the reminder pops up for a renewal sent to you, like a staff request', () => {
  assert.ok(src('frontend/src/components/RequestReminder.jsx').includes('i.staff || i.mine'));
});
