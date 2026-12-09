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

/* ---------------- face recognition (v2.68.0) ---------------- */

const faceRules = await import('../../shared/faceMatch.js');
const { default: crypto } = await import('node:crypto');
const unit = () => {
  const v = Array.from({ length: 128 }, () => crypto.randomInt(-1000, 1000) / 1000);
  const len = Math.hypot(...v);
  return v.map((n) => n / len);
};
const near = (v, by = 0.01) => v.map((n) => n + (crypto.randomInt(-1000, 1000) / 1000) * by);
const FACE_A = unit();
/* A head turn and a blink, as a tablet reports them (v2.69.0, v2.70.0). */
const BLINKED = { closed: { eye: 0.18, face: 0.03 }, reopened: { eye: 0.02, face: 0.01 } };
const LIVE = { challenge: 'left', front_yaw: 0.03, turn_yaw: 0.31, blink: BLINKED };
const FACE_B = unit();
let faceLink;
const ft = () => faceLink.split('/').pop();

test('face rules: only 128 real numbers are a face; a match must be close AND clearly ahead', () => {
  assert.equal(faceRules.cleanDescriptor([1, 2, 3]), null);
  assert.equal(faceRules.cleanDescriptor(Array(128).fill(0)), null);
  assert.equal(faceRules.cleanDescriptor(Array(128).fill('x')), null);
  assert.equal(faceRules.cleanDescriptor('not json'), null);
  assert.equal(faceRules.cleanDescriptor(JSON.stringify(FACE_A)).length, 128);
  const samples = [
    { employee_id: 1, descriptor: FACE_A },
    { employee_id: 2, descriptor: FACE_B },
  ];
  assert.equal(faceRules.bestMatch(near(FACE_A), samples).match.employee_id, 1);
  assert.equal(faceRules.bestMatch(unit(), samples).match, null); // a stranger
  // Two people nearly the same distance away is a coin toss, not a match.
  const twin = near(FACE_A, 0.002);
  const tight = faceRules.bestMatch(near(FACE_A, 0.002), [
    { employee_id: 1, descriptor: FACE_A },
    { employee_id: 3, descriptor: twin },
  ]);
  assert.equal(tight.match, null);
  assert.equal(tight.why, 'too_close');
  assert.equal(faceRules.bestMatch(FACE_A, []).why, 'nobody');
});

test('faces are off until the office ticks them on a device', async () => {
  const made = await admin('POST', '/api/attendance/kiosks', { name: 'Face tablet', company_id: company.id });
  faceLink = made.body.link;
  assert.equal(made.body.kiosk.face, false);
  assert.equal((await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: FACE_A, live: LIVE })).status, 400);
  const on = await admin('PATCH', `/api/attendance/kiosks/${made.body.kiosk.id}`, { face: true });
  assert.equal(on.body.face, true);
  assert.equal((await anon('GET', `/api/kiosk/${ft()}`)).body.device.face, true);
  const none = await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: FACE_A, live: LIVE });
  assert.equal(none.status, 200);
  assert.equal(none.body.match, null);
  assert.equal(none.body.why, 'nobody');
});

async function pinPunch(person, descriptor) {
  const check = await anon('POST', `/api/kiosk/${ft()}/check`, { employee_id: person.id, pin: pins[person.id] });
  assert.equal(check.status, 200);
  const form = punchForm({ pass: check.body.pass, ...(descriptor ? { descriptor: JSON.stringify(descriptor) } : {}) });
  const res = await anon('POST', `/api/kiosk/${ft()}/punch`, form);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body;
}

test('a face is saved only when the person says yes after their own PIN punch, and only once per offer', async () => {
  const quiet = await pinPunch(amit, null);
  assert.equal(quiet.enrol, null, 'an offer with no face read');
  const offered = await pinPunch(amit, FACE_A);
  assert.ok(offered.enrol);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM kiosk_faces`).get().n, 0, 'saved before anybody said yes');
  const yes = await anon('POST', `/api/kiosk/${ft()}/enrol`, { enrol: offered.enrol });
  assert.equal(yes.status, 200);
  assert.equal(yes.body.face_samples, 1);
  assert.equal((await anon('POST', `/api/kiosk/${ft()}/enrol`, { enrol: offered.enrol })).status, 409);
  // An offer made on one device cannot be taken up on another.
  const again = await pinPunch(amit, FACE_A);
  const second = await admin('POST', '/api/attendance/kiosks', { name: 'Other tablet', company_id: company.id });
  await admin('PATCH', `/api/attendance/kiosks/${second.body.kiosk.id}`, { face: true });
  const elsewhere = await anon('POST', `/api/kiosk/${second.body.link.split('/').pop()}/enrol`, { enrol: again.enrol });
  assert.equal(elsewhere.status, 403);
});

test('a recognised face punches as that person, recorded as a face punch with its distance', async () => {
  const seen = await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: LIVE });
  assert.equal(seen.status, 200);
  assert.equal(seen.body.match.id, amit.id);
  assert.ok(seen.body.distance < 0.5);
  assert.ok(!seen.raw.toString().includes('48000'));
  const res = await anon('POST', `/api/kiosk/${ft()}/punch`, punchForm({ pass: seen.body.pass }));
  assert.equal(res.status, 201);
  assert.equal(res.body.method, 'face');
  const row = db.db.prepare(`SELECT * FROM punch_events ORDER BY id DESC LIMIT 1`).get();
  assert.equal(row.employee_id, amit.id);
  assert.equal(row.kiosk_method, 'face');
  assert.ok(row.face_distance >= 0 && row.face_distance < 0.5);
  const where = await admin('GET', `/api/attendance/punches/${row.id}/where`);
  assert.equal(where.body.kiosk.method, 'face');
  assert.equal(where.body.kiosk.name, 'Face tablet');
});

test('a stranger is not recognised - never the nearest person', async () => {
  const res = await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: FACE_B, live: LIVE });
  assert.equal(res.body.match, null);
  assert.equal(res.body.pass, undefined);
});

test('a saved face never travels - the office sees counts only', async () => {
  const list = await admin('GET', '/api/attendance/kiosks');
  assert.equal(list.body.faces[amit.id], 1);
  const stored = JSON.parse(db.db.prepare(`SELECT descriptor FROM kiosk_faces LIMIT 1`).get().descriptor);
  for (const res of [list, await anon('GET', `/api/kiosk/${ft()}`), await admin('GET', '/api/employees')]) {
    assert.ok(!res.raw.toString().includes(String(stored[0])), 'a saved face travelled');
    assert.ok(!res.raw.toString().includes('descriptor'), 'a descriptor field travelled');
  }
});

test('the privacy notice names the saved faces once a device recognises them', async () => {
  const notice = await anon('GET', '/api/auth/privacy');
  assert.match(JSON.stringify(notice.body), /worked out from your face/);
});

test('the office can delete a saved face; somebody who leaves loses theirs', async () => {
  assert.equal((await admin('DELETE', `/api/attendance/kiosk-faces/${amit.id}`)).status, 200);
  assert.equal((await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: LIVE })).body.match, null);
  const offer = await pinPunch(rahul, FACE_B);
  await anon('POST', `/api/kiosk/${ft()}/enrol`, { enrol: offer.enrol });
  assert.equal((await admin('GET', '/api/attendance/kiosks')).body.faces[rahul.id], 1);
  db.db.prepare(`UPDATE employees SET active = 0 WHERE id = ?`).run(rahul.id);
  assert.equal((await admin('GET', '/api/attendance/kiosks')).body.faces[rahul.id], undefined);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM kiosk_faces WHERE employee_id = ?`).get(rahul.id).n, 0);
  db.db.prepare(`UPDATE employees SET active = 1 WHERE id = ?`).run(rahul.id);
});

test('identify and enrol still work while a licence is read-only', () => {
  assert.equal(allowedWhileReadOnly('POST', '/api/kiosk/3.abc/identify'), true);
  assert.equal(allowedWhileReadOnly('POST', '/api/kiosk/3.abc/enrol'), true);
});

/* ---------------- liveness (v2.69.0) ---------------- */

const live = await import('../../shared/liveness.js');
/* 68 landmark points, only the three the measure reads filled in. */
const face = ({ nose = 100, left = 60, right = 140, y = 80, squeeze = 1 } = {}) => {
  const pts = Array.from({ length: 68 }, () => ({ x: 0, y: 0 }));
  pts[36] = { x: left * squeeze, y };
  pts[45] = { x: right * squeeze, y };
  pts[30] = { x: nose * squeeze, y: y + 30 };
  return pts;
};

test('liveness: straight on is zero, and the sign says which way the head turned', () => {
  assert.equal(live.yawOf(face()), 0);
  assert.ok(live.yawOf(face({ nose: 130 })) > 0.3); // nose to the camera's right = their own left
  assert.ok(live.yawOf(face({ nose: 70 })) < -0.3);
  assert.equal(live.yawOf([]), null);
});

test('liveness: a flat photo squeezed sideways (tilted paper) gives the SAME reading', () => {
  const straight = live.yawOf(face({ nose: 104 }));
  for (const squeeze of [0.9, 0.7, 0.5]) {
    assert.ok(Math.abs(live.yawOf(face({ nose: 104, squeeze })) - straight) < 1e-9, `squeeze ${squeeze} moved it`);
  }
  assert.equal(live.isFront(straight), true);
  assert.equal(live.turnedAsAsked('left', straight), false);
  assert.equal(live.turnedAsAsked('right', straight), false);
});

test('liveness: only the direction asked counts, and the head must stay in place', () => {
  assert.equal(live.turnedAsAsked('left', 0.3), true);
  assert.equal(live.turnedAsAsked('left', -0.3), false);
  assert.equal(live.turnedAsAsked('right', -0.3), true);
  assert.equal(live.turnedAsAsked('up', 0.9), false);
  const box = { x: 100, y: 100, width: 200, height: 200 };
  assert.equal(live.sameSpot(box, { ...box, x: 150 }), true);
  assert.equal(live.sameSpot(box, { ...box, x: 400 }), false);
  const seen = new Set(Array.from({ length: 40 }, (_, i) => live.pickChallenge(() => (i % 2 ? 0.7 : 0.2))));
  assert.deepEqual([...seen].sort(), ['left', 'right']);
});

test('the server refuses a face with no turn, the wrong turn, or no straight look first', async () => {
  const offer = await pinPunch(amit, FACE_A);
  await anon('POST', `/api/kiosk/${ft()}/enrol`, { enrol: offer.enrol });
  for (const bad of [
    undefined,
    { challenge: 'left', front_yaw: 0.02, turn_yaw: -0.4 },
    { challenge: 'right', front_yaw: 0.02, turn_yaw: 0.4 },
    { challenge: 'left', front_yaw: 0.3, turn_yaw: 0.4 },
    { challenge: 'left', front_yaw: 0.02, turn_yaw: 0.05 },
  ]) {
    const res = await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: bad });
    assert.equal(res.status, 400, JSON.stringify(bad));
    assert.equal(res.body.pass, undefined);
  }
});

test('a live face punch records which way the head was asked to turn', async () => {
  const seen = await anon('POST', `/api/kiosk/${ft()}/identify`, {
    descriptor: near(FACE_A),
    live: { challenge: 'right', front_yaw: -0.02, turn_yaw: -0.35, blink: BLINKED },
  });
  assert.equal(seen.body.match.id, amit.id);
  const res = await anon('POST', `/api/kiosk/${ft()}/punch`, punchForm({ pass: seen.body.pass }));
  assert.equal(res.status, 201);
  const row = db.db.prepare(`SELECT * FROM punch_events ORDER BY id DESC LIMIT 1`).get();
  assert.equal(row.face_turn, 'right');
  assert.equal(row.face_blink, 1);
  const where = (await admin('GET', `/api/attendance/punches/${row.id}/where`)).body.kiosk;
  assert.equal(where.turned, 'right');
  assert.equal(where.blinked, true);
});

/* ---------------- the blink (v2.70.0) ---------------- */

const { BLINK } = live;
const GRID = BLINK.w * BLINK.h;
/* A grey grid with some texture, the way an eye area looks. */
const grid = (seed, base = 1) => Array.from({ length: GRID }, (_, i) => base + 0.4 * Math.sin(i * 0.7 + seed) * Math.cos(i * 0.13 + seed * 2));
/* The same grid moved one cell right - the box wobbling with the landmarks. */
const shifted = (g) => g.map((_, i) => (i % BLINK.w === 0 ? g[i] : g[i - 1]));
const OPEN = { eyes: [...grid(1), ...grid(2)], face: grid(3) };

test('blink: the same picture, or the box wobbling a cell, is no change at all', () => {
  assert.equal(live.patchDiff(OPEN.eyes, OPEN.eyes), 0);
  assert.equal(live.patchDiff(grid(1), shifted(grid(1))), 0);
  assert.equal(live.patchDiff([1, 2], [1, 2]), null); // not a grid
  assert.equal(live.patchDiff(grid(1), grid(1).slice(1)), null);
});

test('blink: shut only when the EYES change and the rest of the face does not', () => {
  const lids = { eyes: [...grid(9, 1.2), ...grid(8, 1.2)], face: OPEN.face };
  const shut = live.blinkFrame(OPEN, lids);
  assert.ok(shut.eye >= BLINK.closed, JSON.stringify(shut));
  assert.equal(live.isShut(shut), true);
  // The whole picture moving - a photo waved about - changes both alike.
  const waved = live.blinkFrame(OPEN, { eyes: lids.eyes, face: grid(7, 1.2) });
  assert.equal(live.isShut(waved), false, JSON.stringify(waved));
  // Back to the open eyes is open again; a still photo is never shut.
  assert.equal(live.isOpenAgain(live.blinkFrame(OPEN, OPEN)), true);
  assert.equal(live.isShut(live.blinkFrame(OPEN, OPEN)), false);
  assert.equal(live.isShut({ eye: 0.05, face: 0 }), false); // too small a change
  assert.equal(live.isShut(null), false);
});

test('blink: a report needs a shut frame AND an open one after it', () => {
  assert.equal(live.blinkPassed(BLINKED), true);
  assert.equal(live.blinkPassed({ closed: BLINKED.closed }), false); // never opened again
  assert.equal(live.blinkPassed({ reopened: BLINKED.reopened }), false); // never shut
  assert.equal(live.blinkPassed({ closed: { eye: 0.18, face: 0.15 }, reopened: BLINKED.reopened }), false); // the face moved too
  assert.equal(live.blinkPassed({ closed: BLINKED.closed, reopened: { eye: 0.2, face: 0 } }), false); // still shut
  const turn = { challenge: 'left', front_yaw: 0.03, turn_yaw: 0.31 };
  assert.equal(live.livenessProblem(turn), null); // a device that does not ask
  assert.equal(live.livenessProblem(turn, { blink: true }), 'blink');
  assert.equal(live.livenessProblem({ ...turn, blink: BLINKED }, { blink: true }), null);
  assert.equal(live.livenessProblem({ ...turn, turn_yaw: 0, blink: BLINKED }, { blink: true }), 'turn');
});

test('the server asks for a blink by default, and the office can stop asking on one device', async () => {
  const id = (await anon('GET', `/api/kiosk/${ft()}`)).body.device.id;
  assert.equal((await anon('GET', `/api/kiosk/${ft()}`)).body.device.blink, true);
  const turnOnly = { challenge: 'left', front_yaw: 0.03, turn_yaw: 0.31 };
  const refused = await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: turnOnly });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /eyes/);
  assert.equal(refused.body.pass, undefined);
  for (const bad of [{ closed: { eye: 0.18, face: 0.15 }, reopened: BLINKED.reopened }, { closed: BLINKED.closed }]) {
    assert.equal((await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: { ...turnOnly, blink: bad } })).status, 400);
  }

  const off = await admin('PATCH', `/api/attendance/kiosks/${id}`, { blink: false });
  assert.equal(off.body.blink, false);
  assert.equal(off.body.face, true); // the face switch is untouched
  assert.equal((await anon('GET', `/api/kiosk/${ft()}`)).body.device.blink, false);
  const seen = await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: turnOnly });
  assert.equal(seen.body.match.id, amit.id);
  // ...but the turn is still asked for.
  assert.equal((await anon('POST', `/api/kiosk/${ft()}/identify`, { descriptor: near(FACE_A), live: { ...turnOnly, turn_yaw: 0 } })).status, 400);
  const res = await anon('POST', `/api/kiosk/${ft()}/punch`, punchForm({ pass: seen.body.pass }));
  assert.equal(res.status, 201);
  const row = db.db.prepare(`SELECT * FROM punch_events ORDER BY id DESC LIMIT 1`).get();
  assert.equal(row.face_blink, null); // nothing was asked, so nothing is claimed
  assert.equal(row.face_turn, 'left');

  assert.ok(db.db.prepare(`SELECT 1 FROM audit_log WHERE action LIKE '%blink check off%'`).get());
  assert.equal((await admin('PATCH', `/api/attendance/kiosks/${id}`, { blink: true })).body.blink, true);
});

test('the tablet sends the blink it saw, and the office can switch it per device', () => {
  const page = fs.readFileSync(new URL('../../frontend/src/components/KioskPage.jsx', import.meta.url), 'utf8');
  assert.match(page, /blinkFrame\(front\.patches/);
  assert.match(page, /blink: blinked/);
  assert.match(page, /Close your eyes, then open them/);
  const setup = fs.readFileSync(new URL('../../frontend/src/components/KioskSetup.jsx', import.meta.url), 'utf8');
  assert.match(setup, /Ask for a blink/);
  assert.match(setup, /\{ blink: on \}/);
});
