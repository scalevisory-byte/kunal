/*
 * A branch machine that sends its punches to us over the internet (v2.59.0).
 *
 * Dinesh: "ab branch ka essl machine bhi jodna he". The machine's own Cloud
 * Server / ADMS setting points it at /iclock; it is known only by its serial.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'adms-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.ADMS_APPLY_SECONDS = '0';
process.env.PUBLIC_URL = 'https://hrms.example.test';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
const devices = await import('../src/devices.js');
const adms = await import('../src/adms.js');
const proto = await import('../../shared/adms.js');
const { createServer } = await import('../src/server.js');

const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let cookie = '';
async function office(method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

/* What the machine does: plain text both ways, no cookie, no password. */
async function machine(method, url, body, type = 'text/plain') {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': type } : {},
    body,
  });
  return { status: res.status, text: await res.text() };
}

const SN = 'CQZ7232460321';
const LINES = [
  '37\t2026-11-05 09:12:04\t0\t1\t0\t0',
  '37\t2026-11-05 18:05:41\t1\t1\t0\t0',
].join('\n');
const punchCount = () => db.db.prepare('SELECT COUNT(*) AS n FROM device_punches').get().n;

/* ---------------- the protocol, on its own ---------------- */

test('a punch line is read off tabs, or off runs of spaces, and a bad line is named', () => {
  const got = proto.parseAttlog([
    '37\t2026-11-05 09:12:04\t0\t1',
    '45  2026-11-05 9:05  0  15',
    '\t2026-11-05 09:00:00',
    '12\t2000-01-01 00:00:00\t0\t1',
    '12\t2026-02-30 10:00:00',
    '',
  ].join('\r\n'));
  assert.deepEqual(got.punches.map((p) => [p.user, p.at, p.state, p.verify]), [
    ['37', '2026-11-05 09:12:04', 0, 1],
    ['45', '2026-11-05 09:05:00', 0, 15],
  ]);
  assert.equal(got.skipped.length, 3, 'no ID, a clock never set, a day that does not exist');
  assert.equal(got.lines, 5, 'the blank line is not a line');
});

test('a serial is letters and digits or it is nothing', () => {
  assert.equal(proto.cleanSerial(' cqz7232460321 '), SN);
  assert.equal(proto.cleanSerial("1'; DROP TABLE x"), '');
  assert.equal(proto.cleanSerial('ab'), '');
});

test('the hello reply asks for punches from where the machine left off, and nothing else', () => {
  const fresh = proto.optionsReply(SN);
  assert.match(fresh, /^GET OPTION FROM: CQZ7232460321$/m);
  assert.match(fresh, /^ATTLOGStamp=None$/m, 'a new machine sends everything it holds');
  assert.match(fresh, /^TransFlag=TransData AttLog$/m);
  assert.match(proto.optionsReply(SN, { stamp: '9912' }), /^ATTLOGStamp=9912$/m);
  assert.match(proto.optionsReply(SN, { stamp: 'x; drop' }), /^ATTLOGStamp=None$/m);
});

test('nothing in this feature can send a machine a command', () => {
  const here = path.dirname(new URL(import.meta.url).pathname);
  const sources = [
    '../../shared/adms.js',
    '../src/adms.js',
    '../src/routes/adms.js',
  ].map((p) => fs.readFileSync(path.join(here, p), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''));
  for (const src of sources) {
    assert.doesNotMatch(src, /\bC:\d+:|\bCLEAR\b|DATA DELETE|DATA UPDATE|REBOOT|SET OPTION/);
  }
});

/* ---------------- a machine nobody has set up ---------------- */

test('set the scene: an admin, a company, and the person on punch ID 37', async () => {
  users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
  assert.equal((await office('POST', '/api/auth/login', { username: 'dinesh', password: 'first-pass-123' })).status, 200);
  const company = db.createCompany({ name: 'BOOKNFLY' });
  db.createEmployee({ company_id: company.id, name: 'Kiran Desai', monthly_salary: 22000, device_code: '37' });
});

test('an unknown machine is REFUSED, keeps its punches, and its knock is recorded for the office', async () => {
  const hello = await machine('GET', `/iclock/cdata?SN=${SN}&options=all&pushver=2.4.1`);
  assert.equal(hello.status, 403);
  assert.equal(hello.text, proto.NOT_SET_UP);

  const sent = await machine('POST', `/iclock/cdata?SN=${SN}&table=ATTLOG&Stamp=9999`, LINES);
  assert.equal(sent.status, 403);
  assert.doesNotMatch(sent.text, /^OK/, 'anything but OK, so the machine keeps them and tries again');
  assert.equal(punchCount(), 0, 'nothing filed from a machine nobody set up');

  const list = await office('GET', '/api/devices');
  const knock = list.body.knocks.find((k) => k.serial === SN);
  assert.ok(knock, 'the knock is on the screen');
  assert.equal(knock.waiting, 2, 'and how many punches are waiting on it');
  assert.equal(list.body.push.host, 'hrms.example.test');
  assert.equal(list.body.push.port, 443);
});

/* ---------------- setting it up ---------------- */

test('a branch machine is added by name and serial, with no network address', async () => {
  const noSerial = await office('POST', '/api/devices', { name: 'Surat branch', mode: 'push' });
  assert.equal(noSerial.status, 400);
  assert.match(noSerial.body.error, /serial/);

  const added = await office('POST', '/api/devices', { name: 'Surat branch', mode: 'push', serial: SN.toLowerCase() });
  assert.equal(added.status, 201);
  assert.equal(added.body.mode, 'push');
  assert.equal(added.body.serial, SN);
  assert.equal(added.body.host, '');

  const twin = await office('POST', '/api/devices', { name: 'Again', mode: 'push', serial: SN });
  assert.equal(twin.status, 400);
  assert.match(twin.body.error, /already set up as Surat branch/);

  // The ordinary reader still needs its address.
  const lan = await office('POST', '/api/devices', { name: 'HO gate' });
  assert.equal(lan.status, 400);
  assert.match(lan.body.error, /address/);

  const list = await office('GET', '/api/devices');
  assert.equal(list.body.knocks.length, 0, 'a knock disappears once it is set up');
});

test('set up, the machine is told where it left off and its punches are filed once', async () => {
  const hello = await machine('GET', `/iclock/cdata?SN=${SN}&options=all`);
  assert.equal(hello.status, 200);
  assert.match(hello.text, /^GET OPTION FROM: CQZ7232460321$/m);
  assert.match(hello.text, /^ATTLOGStamp=None$/m);

  const sent = await machine('POST', `/iclock/cdata?SN=${SN}&table=ATTLOG&Stamp=9912`, LINES);
  assert.equal(sent.status, 200);
  assert.equal(sent.text, 'OK: 2');
  assert.equal(punchCount(), 2);
  const row = db.db.prepare('SELECT * FROM device_punches ORDER BY punched_at LIMIT 1').get();
  assert.equal(row.device_code, '37');
  assert.equal(row.punched_at, '2026-11-05 09:12:04');
  assert.ok(row.device_id, 'filed against the machine it came in on');

  // The same lines again - a machine resending its log - add nothing.
  const again = await machine('POST', `/iclock/cdata?SN=${SN}&table=ATTLOG&Stamp=9912`, LINES);
  assert.equal(again.text, 'OK: 2');
  assert.equal(punchCount(), 2);

  // Next hello carries the stamp, so it does not send everything again.
  assert.match((await machine('GET', `/iclock/cdata?SN=${SN}`)).text, /^ATTLOGStamp=9912$/m);

  const device = adms.deviceBySerial(SN);
  assert.ok(device.last_seen_at);
  assert.equal(device.last_added, 0);
});

test('a firmware that labels its punches as a form is still read as lines', async () => {
  const line = '37\t2026-11-06 09:20:00\t0\t1';
  const sent = await machine('POST', `/iclock/cdata?SN=${SN}&table=ATTLOG`, line, 'application/x-www-form-urlencoded');
  assert.equal(sent.text, 'OK: 1');
  assert.equal(punchCount(), 3);
});

test('anything but punches is acknowledged and dropped; "anything for me?" is always no', async () => {
  const users_ = await machine('POST', `/iclock/cdata?SN=${SN}&table=OPERLOG`, 'USER PIN=37\tName=Kiran');
  assert.equal(users_.text, 'OK');
  assert.equal(punchCount(), 3);
  assert.equal((await machine('GET', `/iclock/getrequest?SN=${SN}`)).text, 'OK');
  assert.equal((await machine('GET', `/iclock/getrequest.aspx?SN=${SN}`)).text, 'OK');
  assert.equal((await machine('GET', '/iclock/anything-else')).status, 404);
});

test('a switched-off machine is refused again', async () => {
  const id = adms.deviceBySerial(SN).id;
  assert.equal((await office('PATCH', `/api/devices/${id}`, { active: 0 })).status, 200);
  assert.equal((await machine('POST', `/iclock/cdata?SN=${SN}&table=ATTLOG`, LINES)).status, 403);
  assert.equal((await office('PATCH', `/api/devices/${id}`, { active: 1 })).status, 200);
});

test('a branch machine is never "collected" from, and Test says when it last got in touch', async () => {
  const id = adms.deviceBySerial(SN).id;
  const collect = await office('POST', `/api/devices/${id}/pull`);
  assert.equal(collect.status, 400);
  assert.match(collect.body.error, /sends its punches to us/);
  const all = await devices.pullAll();
  assert.equal(all.devices.length, 0, 'collect-from-every-reader leaves it alone');
  const t = await office('POST', `/api/devices/${id}/test`);
  assert.equal(t.body.ok, true);
  assert.ok(t.body.last_seen_at);
});

test('the punches reach the grid through the same guarded step, and only into an open month', async () => {
  const at = new Date(2026, 10, 20, 12, 0, 0);
  const closed = adms.applyNow(at);
  assert.equal(closed.written, 0);
  assert.match(closed.note, /not open/);

  const period = db.createPeriod({ year: 2026, month: 11, label: 'November 2026' });
  const done = adms.applyNow(at);
  assert.ok(done.written >= 1, JSON.stringify(done));
  const kiran = db.listEmployees().find((e) => e.name === 'Kiran Desai');
  const day = db.attendanceByEmployee(period.id).get(kiran.id)[5];
  assert.equal(day.in_time, '09:12');
  assert.equal(day.out_time, '18:05');
});
