/*
 * The first-run setup screen for a new client's install (v2.61.0).
 *
 * Dinesh: "step 3 start karo" - the setup screen from the selling list - with
 * "booknfly jo bana he usko wese hi rakhna" still standing. So the half pinned
 * hardest is that an install already running never sees it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-run-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const here = path.dirname(fileURLToPath(import.meta.url));
const front = (f) => fs.readFileSync(path.join(here, '../../frontend/src', f), 'utf8');
const back = (f) => fs.readFileSync(path.join(here, '../src', f), 'utf8');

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

function session() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

const admin = session();
const hr = session();

test('an empty install is not marked done on load', () => {
  assert.equal(db.ensureSetupDone(), null);
  assert.equal(db.setupPending(), true);
});

test('a new install: only an admin is told, and only until it is finished', async () => {
  // Wide open with no logins: nobody is told - there is nobody for the brand
  // and finish routes to act as, so the screen could never be closed.
  const before = (await session()('GET', '/api/auth/state')).body;
  assert.equal(before.open, true);
  assert.equal(before.setup_pending, false);

  assert.equal((await admin('POST', '/api/auth/setup', { name: 'Ann', username: 'ann', password: 'pass-word-123' })).status, 201);
  assert.equal((await admin('GET', '/api/auth/state')).body.setup_pending, true);
  assert.equal((await session()('GET', '/api/auth/state')).body.setup_pending, false);

  const made = await admin('POST', '/api/auth/users', { name: 'Hema', username: 'hema', password: 'pass-word-456', role: 'hr' });
  assert.equal(made.status, 201, JSON.stringify(made.body));
  assert.equal((await hr('POST', '/api/auth/login', { username: 'hema', password: 'pass-word-456' })).status, 200);
  assert.equal((await hr('GET', '/api/auth/state')).body.setup_pending, false);
  // and cannot close it for the admin either
  assert.equal((await hr('POST', '/api/auth/setup-done', {})).status, 403);
});

test('the steps work through the routes their own screens use', async () => {
  const company = await admin('POST', '/api/companies', { name: 'ACME LTD' });
  assert.equal(company.status, 201);
  assert.equal((await admin('POST', '/api/companies/branches', { company_id: company.body.id, name: 'Head office' })).status, 201);
  const off = JSON.stringify({ days: [0], alternate: { day: 6, weeks: [2, 4] } });
  assert.equal((await admin('PATCH', `/api/companies/${company.body.id}`, { weekly_off: off })).status, 200);
  const month = await admin('POST', '/api/periods', {
    year: 2026, month: 12, hours_per_day: 8, shift_in: '10:00', shift_out: '18:00',
    shift_lunch_out: '13:30', shift_lunch_in: '14:00', lunch_paid: true, pt_threshold: 0, pt_amount: 0,
  });
  assert.equal(month.status, 201, JSON.stringify(month.body));
  assert.equal(month.body.hours_per_day, 8);
  assert.equal(month.body.shift_in, '10:00');
  assert.equal(month.body.lunch_paid, 1);
  assert.equal(month.body.pt_amount, 0);
  assert.equal(month.body.working_days, 26);
  // A month now exists, but the screen stays until the admin finishes it -
  // the staff step comes after the month.
  assert.equal((await admin('GET', '/api/auth/state')).body.setup_pending, true);
});

test('finishing (or skipping) closes it for good', async () => {
  const done = await admin('POST', '/api/auth/setup-done', { skipped: true });
  assert.equal(done.status, 200);
  assert.equal(done.body.setup.done, true);
  assert.equal(done.body.setup.skipped, true);
  assert.equal((await admin('GET', '/api/auth/state')).body.setup_pending, false);
  assert.equal(db.setupPending(), false);
});

test('BOOKNFLY’s install - one with months or staff - is marked done on load and never sees it', () => {
  // Reproduce "an install being updated": take the stored answer away, keep the month.
  db.db.prepare(`DELETE FROM settings WHERE key = ?`).run(db.SETUP_KEY);
  assert.equal(db.setupPending(), true);
  const marked = db.ensureSetupDone();
  assert.equal(marked.done, true);
  assert.equal(marked.already_running, true);
  assert.equal(db.setupPending(), false);
  // and a stored answer is never replaced
  db.finishSetup({ skipped: false }, 'Ann');
  assert.equal(db.ensureSetupDone().already_running, undefined);
  // It runs at load, after the tables exist.
  assert.match(back('db.js'), /ensureBranding\(\);\nensureSetupDone\(\);/);
});

test('the screen decides nothing of its own: every step is an existing route', () => {
  const src = front('components/Setup.jsx');
  const calls = [...src.matchAll(/api\.(get|post|put|patch|delete)\(\s*[`'"]([^`'"$?]+)/g)].map((m) => `${m[1]} ${m[2]}`);
  const allowed = new Set([
    'get /companies', 'get /companies/branches', 'post /companies', 'post /companies/branches',
    'patch /companies/', 'get /periods', 'post /periods', 'post /auth/setup-done',
    // A typed state of its own - Admin → Professional tax's own route (v2.64.0).
    'post /companies/pt-rules',
  ]);
  for (const c of calls) assert.ok(allowed.has(c), `Setup.jsx calls ${c}, which is not an existing screen's route`);
  // The brand and the rules are the Admin panels themselves, not copies.
  assert.match(src, /<Brand onError/);
  assert.match(src, /<OfficeRules onError/);
  assert.match(src, /<PolicyEditor /);
  // The working days stay the constant 26: the screen offers no box for them.
  assert.doesNotMatch(src, /working_days/);
});

test('the app shows it in front of the office, never to a staff login, never in the single file', () => {
  const app = front('App.jsx');
  assert.match(app, /!STANDALONE && setupPending && me\?\.role !== 'employee'/);
  assert.match(app, /setSetupPending\(!!state\.setup_pending\)/);
  // Without onGo the rules panel draws no dead "Open" buttons.
  assert.match(front('components/admin/OfficeRules.jsx'), /\{onGo \?/);
});
