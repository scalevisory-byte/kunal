/*
 * Where a phone punch was made, in the photo box (v2.66.2).
 *
 * Dinesh, on the photo box of a phone punch: "location dkha sakta he isme ?"
 * Every phone punch already stored the phone's position and the office it was
 * judged against; this reads it back for the office, and says so in words.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-where-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.PUNCH_ENABLED = 'true';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
const { createServer } = await import('../src/server.js');
const { whereLine, mapLink, distanceWords } = await import('../../shared/punchWhere.js');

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
    return { status: res.status, text, body: text && text.startsWith('{') ? JSON.parse(text) : null };
  };
}

const HO = { lat: 22.3073, lng: 73.1813 };
const admin = session();
const staff = session();
let amit;

test('set the scene: an office location, a person with a login', async () => {
  users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
  const company = db.createCompany({ name: 'BOOKNFLY' });
  amit = db.createEmployee({ company_id: company.id, name: 'Amit Shah', monthly_salary: 26000 });
  db.db.prepare(`INSERT INTO office_locations (company_id, name, lat, lng, radius_m) VALUES (?, 'Head office', ?, ?, 200)`)
    .run(company.id, HO.lat, HO.lng);
  const made = users.createStaffLogin(amit.id, {});
  db.db.prepare(`UPDATE users SET must_change = 0`).run();
  assert.equal((await admin('POST', '/api/auth/login', { username: 'dinesh', password: 'first-pass-123' })).status, 200);
  assert.equal((await staff('POST', '/api/auth/login', { username: made.user.username, password: made.password })).status, 200);
});

test('a punch at the office reads back as at the office, with how far and how sure', async () => {
  const p = await staff('POST', '/api/me/punch', { kind: 'in', lat: HO.lat + 0.0003, lng: HO.lng, accuracy: 12 });
  assert.equal(p.status, 201);
  const id = db.db.prepare(`SELECT MAX(id) AS id FROM punch_events`).get().id;
  const w = await admin('GET', `/api/attendance/punches/${id}/where`);
  assert.equal(w.status, 200);
  assert.equal(w.body.located, true);
  assert.equal(w.body.office, 'Head office');
  assert.equal(w.body.inside_fence, true);
  assert.ok(w.body.distance_m > 20 && w.body.distance_m < 50);
  assert.equal(w.body.accuracy_m, 12);
  const line = whereLine(w.body);
  assert.match(line.headline, /^At Head office \(\d+ m away\)$/);
  assert.equal(line.tone, 'ok');
  assert.match(mapLink(w.body), /^https:\/\/www\.google\.com\/maps\?q=22\.30/);
});

test('a punch 4 km away reads as outside, in km', async () => {
  await staff('POST', '/api/me/punch', { kind: 'out', lat: HO.lat + 0.04, lng: HO.lng, accuracy: 15 });
  const id = db.db.prepare(`SELECT MAX(id) AS id FROM punch_events`).get().id;
  const w = await admin('GET', `/api/attendance/punches/${id}/where`);
  assert.equal(w.body.inside_fence, false);
  const line = whereLine(w.body);
  assert.match(line.headline, /^Outside the office — 4\.\d km from Head office$/);
  assert.equal(line.tone, 'warn');
});

test('no position is "not known", never 0 m from the office, and offers no map', () => {
  const line = whereLine({ located: false, lat: null, lng: null });
  assert.equal(line.headline, 'No location with this punch');
  assert.equal(mapLink({ located: false }), null);
  // A fix too vague to judge is "not judged", which is not "outside".
  const vague = whereLine({ located: true, lat: 1, lng: 1, inside_fence: null, office: 'Head office', distance_m: 900, accuracy_m: 800 });
  assert.equal(vague.tone, 'muted');
  assert.match(vague.headline, /not judged/);
  assert.equal(distanceWords(null), '');
  assert.equal(distanceWords(1500), '1.5 km');
});

test('the route is the office only: a staff login cannot read anybody\'s location, and nothing private travels', async () => {
  const id = db.db.prepare(`SELECT MAX(id) AS id FROM punch_events`).get().id;
  assert.equal((await staff('GET', `/api/attendance/punches/${id}/where`)).status, 403);
  const w = await admin('GET', `/api/attendance/punches/${id}/where`);
  for (const k of ['ip', 'photo', 'employee_id', 'monthly_salary']) assert.ok(!(k in w.body), `${k} travelled`);
  assert.equal((await admin('GET', '/api/attendance/punches/999999/where')).status, 404);
});

test('the photo box asks for it and shows it; it links to a map, never embeds one', () => {
  const src = fs.readFileSync(new URL('../../frontend/src/components/PunchPhotoView.jsx', import.meta.url), 'utf8');
  assert.match(src, /\/attendance\/punches\/\$\{punchId\}\/where/);
  assert.match(src, /<PunchWhere where=\{where\} \/>/);
  assert.ok(!/<iframe|<img[^>]*maps/.test(src), 'a map is loaded from outside on open');
  assert.match(src, /target="_blank" rel="noopener noreferrer"/);
});
