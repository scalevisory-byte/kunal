/**
 * Starting the asset register again, empty (v2.54.0). Dinesh: "asset register
 * ek bar pura zero karna he / sari entry fir se karenge". Admin only, ERASE
 * typed, a full backup first, everything asset-related goes, the settings and
 * the money records stay.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-erase-'));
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
users.createUser({ name: 'Krishna', username: 'manager.login', role: 'manager', password: 'manager-pass-123' });
db.db.prepare(`UPDATE users SET must_change = 0`).run();
const company = db.createCompany({ name: 'BOOKNFLY PVT LTD' });
const amit = db.createEmployee({ company_id: company.id, name: 'Amit Shah', monthly_salary: 26000 });
const admin = await signIn('dinesh', 'first-pass-123');
const manager = await signIn('manager.login', 'manager-pass-123');

test('only an admin, only with ERASE, and a backup first; everything asset goes, the settings stay', async () => {
  const one = (await call(admin, 'POST', '/api/people/assets', { company_id: company.id, kind: 'Laptop', label: 'ThinkPad', purchase_cost: 40000 })).body;
  await call(admin, 'POST', '/api/people/assets', { company_id: company.id, kind: 'Chair', label: 'Chair', purchase_cost: 2000 });
  await call(admin, 'POST', `/api/people/assets/${one.id}/issue`, { employee_id: amit.id });
  const masters = (await call(admin, 'GET', '/api/people/asset-masters')).body.masters?.length ?? 0;

  const look = await call(admin, 'GET', '/api/people/asset-register/erase');
  assert.equal(look.body.assets, 2);
  assert.equal(look.body.issued, 1);

  assert.equal((await call(manager, 'POST', '/api/people/asset-register/erase', { confirm: 'ERASE' })).status, 403, 'a manager cannot');
  const noWord = await call(admin, 'POST', '/api/people/asset-register/erase', { confirm: 'yes' });
  assert.equal(noWord.status, 400);
  assert.equal((await call(admin, 'GET', '/api/people/assets')).body.assets.length, 2, 'without the word nothing changes');

  const done = await call(admin, 'POST', '/api/people/asset-register/erase', { confirm: 'erase' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.erased.assets, 2);
  assert.ok(fs.existsSync(path.join(process.env.DATA_DIR, 'backups', done.body.backup.name)), 'the backup is on disk');

  const after = await call(admin, 'GET', '/api/people/assets?written_off=true');
  assert.equal(after.body.assets.length, 0, 'the register is empty');
  assert.equal(db.db.prepare('SELECT COUNT(*) AS n FROM asset_handovers').get().n, 0, 'and its history with it');
  assert.equal(((await call(admin, 'GET', '/api/people/asset-masters')).body.masters?.length ?? 0), masters, 'the lists stay');
  assert.ok(db.getEmployee(amit.id), 'nobody on the staff is touched');

  // The numbering carries on unless asked to restart: an old sticker must not
  // come to mean a different thing.
  const fresh = (await call(admin, 'POST', '/api/people/assets', { company_id: company.id, kind: 'Laptop', label: 'New one' })).body;
  assert.notEqual(fresh.code, one.code, 'a new entry does not take an old code');
});
