/*
 * A forgotten staff password, reset from Staff access.
 *
 * HR: "abdul and harish ka password ka kuch krke do na", and then, off the
 * Logins screen, "ye pure staff ka login show nhi kr rha hai". Staff logins
 * are deliberately not on Logins (that screen is the office's), but Staff
 * access had no way to reset one - so there was no button anywhere. These
 * tests pin the new route and the two ways in.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'staff-reset-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const here = path.dirname(fileURLToPath(import.meta.url));
const front = (f) => fs.readFileSync(path.join(here, '../../frontend/src/components/admin', f), 'utf8');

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
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'manual',
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

const admin = session();
let abdul;
let harish;
let slip;

test('set the scene: two people, one with a login', async () => {
  assert.equal(
    (await admin('POST', '/api/auth/setup', { username: 'dinesh', name: 'Dinesh', password: 'a-long-enough-password' })).status,
    201
  );
  const company = (await admin('POST', '/api/companies', { name: 'BOOKNFLY' })).body;
  abdul = (await admin('POST', '/api/employees', { company_id: company.id, name: 'Abdulhak Bhenswala', monthly_salary: 24000 })).body;
  harish = (await admin('POST', '/api/employees', { company_id: company.id, name: 'Harish Gupta', monthly_salary: 22000 })).body;
  slip = (await admin('POST', '/api/auth/staff', { employee_ids: [abdul.id] })).body.made[0];
  assert.ok(slip.password);
});

test('a new password is made, handed back once, and the old one stops working', async () => {
  const reset = await admin('POST', `/api/auth/staff/${abdul.id}/password`, {});
  assert.equal(reset.status, 200);
  // Sayable, the same shape as a first password, because it is read out.
  assert.match(reset.body.password, /^[a-z]+-[a-z]+-\d{3}$/);
  assert.equal(reset.body.username, slip.username);
  assert.equal(reset.body.employee_id, abdul.id);
  assert.notEqual(reset.body.password, slip.password);

  const old = await session()('POST', '/api/auth/login', { username: slip.username, password: slip.password });
  assert.equal(old.status, 401, 'the old password still works');

  const fresh = await session()('POST', '/api/auth/login', { username: slip.username, password: reset.body.password });
  assert.equal(fresh.status, 200);
  // Temporary by construction: they must choose their own on first use.
  assert.equal(fresh.body.user.must_change, true);

  const listed = (await admin('GET', '/api/auth/staff')).body.staff.find((s) => s.employee_id === abdul.id);
  assert.equal(listed.must_change, true);
  assert.ok(!JSON.stringify(listed).includes(reset.body.password), 'the list must never carry a password');
});

test('somebody with no login is told to make one, and nobody unknown is reset', async () => {
  const none = await admin('POST', `/api/auth/staff/${harish.id}/password`, {});
  assert.equal(none.status, 400);
  assert.match(none.body.error, /no login yet/);
  assert.equal((await admin('POST', '/api/auth/staff/99999/password', {})).status, 404);
});

test('a staff login cannot reset anybody, itself included', async () => {
  const reset = (await admin('POST', `/api/auth/staff/${abdul.id}/password`, {})).body;
  const staff = session();
  assert.equal((await staff('POST', '/api/auth/login', { username: reset.username, password: reset.password })).status, 200);
  assert.equal((await staff('POST', `/api/auth/staff/${abdul.id}/password`, {})).status, 403);
});

test('Staff access offers New password and Switch off on every row with a login', () => {
  const src = front('StaffLogins.jsx');
  assert.match(src, /\/auth\/staff\/\$\{s\.employee_id\}\/password/);
  assert.match(src, />\s*New password\s*</);
  assert.match(src, /'Switch on' : 'Switch off'/);
  // The footnote used to send people to Logins, which does not list staff.
  assert.ok(!/switch theirs off under Logins/.test(src), 'the footnote still points at the wrong screen');
});

test('Logins says where the staff logins are, as a way in rather than a sentence', () => {
  const users = front('Users.jsx');
  assert.match(users, /onClick=\{onOpenStaff\}/);
  const panel = front('Admin.jsx');
  assert.match(panel, /onOpenStaff=\{\(\) => setPanel\('staff'\)\}/);
});
