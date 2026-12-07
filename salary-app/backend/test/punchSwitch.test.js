/*
 * Phone punching switched on from the screen, and an address that does not
 * exist (v2.59.1).
 *
 * HR, through Dinesh: "nhi arha hai" / "mere personal mai bhi top right corner
 * mai nhi hai" - no Punch IN anywhere, because PUNCH_ENABLED was never set on
 * the server. And hrms.booknfly.travel came back DNS_PROBE_FINISHED_NXDOMAIN.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-switch-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.PUNCH_ENABLED;
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
const addr = await import('../src/publicAddress.js');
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
const staff = session();

test('set the scene', async () => {
  users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
  const company = db.createCompany({ name: 'BOOKNFLY' });
  const amit = db.createEmployee({ company_id: company.id, name: 'Amit Shah', monthly_salary: 26000 });
  const made = users.createStaffLogin(amit.id, {});
  db.db.prepare('UPDATE users SET must_change = 0').run();
  assert.equal((await admin('POST', '/api/auth/login', { username: 'dinesh', password: 'first-pass-123' })).status, 200);
  assert.equal((await staff('POST', '/api/auth/login', { username: made.user.username, password: made.password })).status, 200);
});

test('with nothing in the settings file and nothing chosen, phone punching is off - and says where that came from', async () => {
  const now = await admin('GET', '/api/attendance/punch-switch');
  assert.deepEqual(now.body, { on: false, from: 'default' });
  assert.equal((await staff('GET', '/api/me/punch')).body.settings.enabled, false);
});

test('the office switches it on from the screen, and the staff login is told at once', async () => {
  const on = await admin('PUT', '/api/attendance/punch-switch', { on: true });
  assert.equal(on.status, 200);
  assert.deepEqual(on.body, { on: true, from: 'screen' });
  assert.equal((await staff('GET', '/api/me/punch')).body.settings.enabled, true);
  // A punch now gets past "switched off" (it may still be judged on the fence).
  const punched = await staff('POST', '/api/me/punch', { kind: 'in', lat: 22.3, lng: 73.18, accuracy: 10 });
  assert.notEqual(punched.status, 403);
  assert.doesNotMatch(JSON.stringify(punched.body), /switched off/i);
});

test('a staff login cannot switch it, and nonsense is refused', async () => {
  assert.equal((await staff('PUT', '/api/attendance/punch-switch', { on: false })).status, 403);
  assert.equal((await admin('PUT', '/api/attendance/punch-switch', { on: 'yes' })).status, 400);
  assert.equal((await admin('PUT', '/api/attendance/punch-switch', { on: false })).body.on, false);
  assert.equal((await staff('GET', '/api/me/punch')).body.settings.enabled, false);
});

test('a name that does not exist is false; one that cannot be checked is null, never false', async () => {
  addr.forgetResolves();
  const gone = Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
  // Missing, while a name that certainly exists IS found: it really does not exist.
  const onlyThatOne = async (h) => { if (h === 'hrms.booknfly.travel') throw gone; return { address: '1.1.1.1' }; };
  assert.equal(await addr.resolves('hrms.booknfly.travel', { lookup: onlyThatOne }), false);
  addr.forgetResolves();
  // Missing, and so is everything else: this server's DNS is broken - cannot tell.
  assert.equal(await addr.resolves('hrms.booknfly.travel', { lookup: async () => { throw gone; } }), null);
  addr.forgetResolves();
  const noDns = Object.assign(new Error('again'), { code: 'EAI_AGAIN' });
  assert.equal(await addr.resolves('hrms.booknfly.travel', { lookup: async () => { throw noDns; } }), null);
  addr.forgetResolves();
  assert.equal(await addr.resolves('bnfhrms.example.in', { lookup: async () => ({ address: '1.2.3.4' }) }), true);
  addr.forgetResolves();
  // localhost and an IP are not names anybody elsewhere could reach.
  assert.equal(await addr.resolves('localhost'), null);
  assert.equal(await addr.resolves('192.168.1.7'), null);
});

test('a link is never built on an address known not to exist - the one the office is on is used instead', async () => {
  const { config } = await import('../src/config.js');
  const was = config.publicUrl;
  config.publicUrl = 'https://hrms.booknfly.travel';
  addr.forgetResolves();
  const gone = Object.assign(new Error('nx'), { code: 'ENOTFOUND' });
  await addr.resolves('hrms.booknfly.travel', {
    lookup: async (h) => { if (h === 'hrms.booknfly.travel') throw gone; return { address: '1.1.1.1' }; },
  });
  const out = await addr.linkBase({ hostname: 'bnfhrms.scalevisory.in' });
  assert.equal(out.base, 'https://bnfhrms.scalevisory.in');
  assert.equal(out.resolves, false);
  assert.match(out.note, /does not exist/);
  // Reached on localhost there is nothing better to offer: the configured one, said to be dead.
  const local = await addr.linkBase({ hostname: '127.0.0.1' });
  assert.equal(local.base, 'https://hrms.booknfly.travel');
  assert.match(local.note, /will not open/);
  config.publicUrl = was;
  addr.forgetResolves();
});
