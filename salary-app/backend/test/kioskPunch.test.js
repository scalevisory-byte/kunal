/*
 * The office's shared punch device (v2.67.0).
 *
 * Dinesh: "what other option if essl not vaiable / pagr bok jesa ek device me
 * photo se punch karewesa" - one tablet at the gate, each person picks their
 * name, types their PIN, and is photographed. No face recognition.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kiosk-punch-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
delete process.env.PUNCH_ENABLED;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
const kioskRules = await import('../../shared/kiosk.js');
const { allowedWhileReadOnly } = await import('../../shared/licence.js');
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
    const form = body instanceof FormData;
    const res = await fetch(`${base}${url}`, {
      method,
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(body && !form ? { 'content-type': 'application/json' } : {}),
      },
      body: form ? body : body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const raw = Buffer.from(await res.arrayBuffer());
    return { status: res.status, raw, body: type.includes('json') && raw.length ? JSON.parse(raw.toString()) : null };
  };
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, 7)]);
const punchForm = (fields, photo = JPEG) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
  if (photo) form.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'punch.jpg');
  return form;
};

const admin = session();
const anon = session();
let company, other, branch, amit, kiran, neha, rahul;
let link; // "/kiosk/<id>.<key>"
let pins = {};

const tok = () => link.split('/').pop();

test('set the scene: two companies, a branch, four people', async () => {
  users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
  company = db.createCompany({ name: 'BOOKNFLY' });
  other = db.createCompany({ name: 'SCALE' });
  branch = db.createBranch({ company_id: company.id, name: 'Surat' });
  amit = db.createEmployee({ company_id: company.id, name: 'RAHUL MEHTA', monthly_salary: 48000 });
  kiran = db.createEmployee({ company_id: company.id, name: 'NEHA JOSHI', monthly_salary: 22000 });
  neha = db.createEmployee({ company_id: other.id, name: 'KIRAN DESAI', monthly_salary: 30000 });
  rahul = db.createEmployee({ company_id: company.id, name: 'AMIT SHAH', monthly_salary: 25000 });
  db.updateEmployee(rahul.id, { branch_id: branch.id });
  assert.equal((await admin('POST', '/api/auth/login', { username: 'dinesh', password: 'first-pass-123' })).status, 200);
});

test('PIN rules: four digits, never a repeat or a straight run', () => {
  for (const weak of ['1111', '1234', '9876', '0000', '4321']) assert.equal(kioskRules.weakPin(weak), true, weak);
  for (const fine of ['1357', '8024', '5091']) assert.equal(kioskRules.weakPin(fine), false, fine);
  for (let i = 0; i < 200; i++) {
    const pin = kioskRules.newPin();
    assert.ok(kioskRules.pinShapeOk(pin), pin);
    assert.equal(kioskRules.weakPin(pin), false, pin);
  }
});

test('a device is made by the office; the link is shown once and its key is never stored', async () => {
  const made = await admin('POST', '/api/attendance/kiosks', { name: 'Gate tablet', company_id: company.id });
  assert.equal(made.status, 201);
  link = made.body.link;
  assert.match(link, /^\/kiosk\/\d+\.[A-Za-z0-9_-]{20,}$/);
  const key = link.split('.').pop();
  const row = db.db.prepare(`SELECT * FROM punch_kiosks`).get();
  assert.ok(!JSON.stringify(row).includes(key), 'the key itself was stored');
  const list = await admin('GET', '/api/attendance/kiosks');
  assert.equal(list.body.kiosks.length, 1);
  assert.ok(!list.raw.toString().includes(key), 'a list gave the key back');
  assert.ok(!('key_hash' in list.body.kiosks[0]), 'the hash travelled');
});

test('PINs are handed out once, stored scrambled, and never come back', async () => {
  const given = await admin('POST', '/api/attendance/kiosk-pins', { employee_ids: [amit.id, kiran.id, rahul.id, neha.id] });
  assert.equal(given.status, 201);
  for (const g of given.body.given) pins[g.id] = g.pin;
  assert.equal(Object.keys(pins).length, 4);
  const stored = db.db.prepare(`SELECT pin_hash FROM kiosk_pins WHERE employee_id = ?`).get(amit.id).pin_hash;
  assert.ok(!stored.includes(pins[amit.id]));
  assert.match(stored, /^scrypt:/);
  // "Everybody without one" again changes nobody's PIN.
  const again = await admin('POST', '/api/attendance/kiosk-pins', { employee_ids: [amit.id, kiran.id], only_missing: true });
  assert.deepEqual(again.body.given, []);
  // No read anywhere carries a PIN.
  for (const url of ['/api/attendance/kiosks', '/api/attendance/kiosk-pins', '/api/employees', `/api/kiosk/${tok()}`]) {
    const res = url.startsWith('/api/kiosk') ? await anon('GET', url) : await admin('GET', url);
    for (const pin of Object.values(pins)) assert.ok(!res.raw.toString().includes(`"${pin}"`), `${url} carried a PIN`);
  }
});

test('the device lists only its own company, with no salary or anything else', async () => {
  const res = await anon('GET', `/api/kiosk/${tok()}`);
  assert.equal(res.status, 200);
  const names = res.body.people.map((p) => p.name).sort();
  assert.deepEqual(names, ['AMIT SHAH', 'NEHA JOSHI', 'RAHUL MEHTA']);
  assert.ok(!res.raw.toString().includes('48000'));
  for (const p of res.body.people) assert.deepEqual(Object.keys(p).sort(), ['code', 'designation', 'has_pin', 'id', 'name']);
});

test('somebody the device does not offer is refused, even with the right PIN', async () => {
  const res = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: neha.id, pin: pins[neha.id] });
  assert.equal(res.status, 404);
});

test('right PIN, then a photo: the punch lands as the office device, IN then OUT', async () => {
  const check = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: amit.id, pin: pins[amit.id] });
  assert.equal(check.status, 200);
  assert.equal(check.body.next, 'in');
  const punch = await anon('POST', `/api/kiosk/${tok()}/punch`, punchForm({ pass: check.body.pass }));
  assert.equal(punch.status, 201);
  assert.equal(punch.body.kind, 'in');
  const row = db.db.prepare(`SELECT * FROM punch_events WHERE employee_id = ?`).get(amit.id);
  assert.equal(row.source, 'kiosk');
  assert.ok(row.kiosk_id);
  assert.ok(row.photo);

  // The same pass cannot file a second punch.
  const twice = await anon('POST', `/api/kiosk/${tok()}/punch`, punchForm({ pass: check.body.pass }));
  assert.equal(twice.status, 409);

  const out = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: amit.id, pin: pins[amit.id] });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  assert.equal(out.body.next, 'out');
  const p2 = await anon('POST', `/api/kiosk/${tok()}/punch`, punchForm({ pass: out.body.pass }));
  assert.equal(p2.status, 201, JSON.stringify(p2.body));
  assert.equal(p2.body.kind, 'out');
});

test('no photo, no punch - and nothing is filed', async () => {
  const check = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: kiran.id, pin: pins[kiran.id] });
  const before = db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events`).get().n;
  const res = await anon('POST', `/api/kiosk/${tok()}/punch`, punchForm({ pass: check.body.pass }, null));
  assert.equal(res.status, 400);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events`).get().n, before);
});

test('a pass is bound to its own device and to a real signature', async () => {
  const bad = await anon('POST', `/api/kiosk/${tok()}/punch`, punchForm({ pass: 'made.up' }));
  assert.equal(bad.status, 403);
  const second = await admin('POST', '/api/attendance/kiosks', { name: 'Back door', company_id: company.id });
  const check = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: kiran.id, pin: pins[kiran.id] });
  const other = second.body.link.split('/').pop();
  const res = await anon('POST', `/api/kiosk/${other}/punch`, punchForm({ pass: check.body.pass }));
  assert.equal(res.status, 403);
});

test('five wrong PINs lock that person - not anybody else', async () => {
  const wrong = pins[kiran.id] === '5091' ? '8024' : '5091';
  let last;
  for (let i = 0; i < 5; i++) last = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: kiran.id, pin: wrong });
  assert.equal(last.status, 423);
  const right = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: kiran.id, pin: pins[kiran.id] });
  assert.equal(right.status, 423, 'the right PIN went through during the lock');
  const otherPerson = await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: amit.id, pin: pins[amit.id] });
  assert.equal(otherPerson.status, 200);
  // A new PIN from the office lifts the lock.
  const fresh = await admin('POST', '/api/attendance/kiosk-pins', { employee_ids: [kiran.id] });
  pins[kiran.id] = fresh.body.given[0].pin;
  assert.equal((await anon('POST', `/api/kiosk/${tok()}/check`, { employee_id: kiran.id, pin: pins[kiran.id] })).status, 200);
});

test('a branch device offers only that branch, and people with no branch', async () => {
  const made = await admin('POST', '/api/attendance/kiosks', { name: 'Surat gate', company_id: company.id, branch_id: branch.id });
  const res = await anon('GET', `/api/kiosk/${made.body.link.split('/').pop()}`);
  assert.deepEqual(res.body.people.map((p) => p.name).sort(), ['AMIT SHAH', 'NEHA JOSHI', 'RAHUL MEHTA']);
  db.updateEmployee(amit.id, { branch_id: null });
  const elsewhere = db.createBranch({ company_id: company.id, name: 'Vadodara' });
  db.updateEmployee(kiran.id, { branch_id: elsewhere.id });
  const after = await anon('GET', `/api/kiosk/${made.body.link.split('/').pop()}`);
  assert.ok(!after.body.people.some((p) => p.name === 'NEHA JOSHI'), 'another branch was offered');
});

test('a new link stops the old one; switching it off stops it too', async () => {
  const id = Number(tok().split('.')[0]);
  const fresh = await admin('POST', `/api/attendance/kiosks/${id}/link`);
  assert.equal(fresh.status, 200);
  assert.equal((await anon('GET', `/api/kiosk/${tok()}`)).status, 403);
  link = fresh.body.link;
  assert.equal((await anon('GET', `/api/kiosk/${tok()}`)).status, 200);
  await admin('PATCH', `/api/attendance/kiosks/${id}`, { active: false });
  assert.equal((await anon('GET', `/api/kiosk/${tok()}`)).status, 403);
  await admin('PATCH', `/api/attendance/kiosks/${id}`, { active: true });
  assert.equal((await anon('GET', `/api/kiosk/${tok()}`)).status, 200);
});

test('removing a device keeps every punch it took', async () => {
  const id = Number(tok().split('.')[0]);
  const before = db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events WHERE kiosk_id = ?`).get(id).n;
  assert.ok(before > 0);
  assert.equal((await admin('DELETE', `/api/attendance/kiosks/${id}`)).status, 200);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events WHERE kiosk_id = ?`).get(id).n, before);
});

test('a read-only licence still lets the device punch', () => {
  assert.equal(allowedWhileReadOnly('POST', '/api/kiosk/3.abc/check'), true);
  assert.equal(allowedWhileReadOnly('POST', '/api/kiosk/3.abc/punch'), true);
  assert.equal(allowedWhileReadOnly('POST', '/api/attendance/kiosks'), false);
});

test('the office routes need the office', async () => {
  assert.equal((await anon('GET', '/api/attendance/kiosks')).status, 401);
  assert.equal((await anon('POST', '/api/attendance/kiosk-pins', { employee_ids: [amit.id] })).status, 401);
});
