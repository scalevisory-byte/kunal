/*
 * Which punches came from a phone with a photo - on the Attendance grid
 * itself (v2.65.1).
 *
 * Dinesh, on the grid: "PHOTO WALE PUNCH KESE PATA CHALENGE". The photos
 * were only in Reports -> Punch log. The month's punches now say which came
 * from a phone and carry the photo by the punch's id, so the grid can put a
 * camera on the day and the day menu can open it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'photo-grid-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.PUNCH_ENABLED = 'true';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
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
    const raw = await res.text();
    return { status: res.status, raw, body: raw && raw.startsWith('{') ? JSON.parse(raw) : null };
  };
}

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, 7)]);
const punchForm = (fields, photo) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
  if (photo) form.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'punch.jpg');
  return form;
};

const admin = session();
const staff = session();
let amit;
let period;
const now = new Date();
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

test('set the scene: a month, a person with a login, one phone punch with a photo', async () => {
  users.createFirstAdmin({ name: 'Owner', username: 'owner', password: 'first-pass-123' });
  const company = db.createCompany({ name: 'TEST CO' });
  amit = db.createEmployee({ company_id: company.id, name: 'Rahul Mehta', monthly_salary: 26000 });
  period = db.createPeriod({ year: now.getFullYear(), month: now.getMonth() + 1 });
  const made = users.createStaffLogin(amit.id, {});
  db.db.prepare(`UPDATE users SET must_change = 0`).run();
  assert.equal((await admin('POST', '/api/auth/login', { username: 'owner', password: 'first-pass-123' })).status, 200);
  assert.equal(
    (await staff('POST', '/api/auth/login', { username: made.user.username, password: made.password })).status,
    200
  );
  const res = await staff('POST', '/api/me/punch', punchForm({ kind: 'in', lat: 22.3, lng: 73.18, accuracy: 10 }, JPEG));
  assert.equal(res.status, 201);
});

test('the month-wide punches mark a phone punch and name its photo by id', async () => {
  const { status, body, raw } = await admin('GET', `/api/punches/month?month=${month}`);
  assert.equal(status, 200);
  const days = body.punches[amit.id];
  assert.ok(days, 'the phone punch is filed against its person');
  const all = Object.values(days).flat();
  assert.equal(all.length, 1);
  assert.equal(all[0].phone, true);
  const id = db.db.prepare(`SELECT id FROM punch_events`).get().id;
  assert.equal(all[0].photo_id, id);
  assert.ok(!raw.includes('punch-photos') && !/punch-[a-z0-9]+-[a-f0-9]{10}\.jpg/.test(raw), 'no file name travels');
});

test('one person’s punches carry it too, so the day menu can open the photo', async () => {
  const { status, body } = await admin('GET', `/api/employees/${amit.id}/punches?period_id=${period.id}`);
  assert.equal(status, 200);
  const all = Object.values(body.days).flat();
  assert.equal(all.length, 1);
  assert.equal(all[0].phone, true);
  assert.ok(all[0].photo_id);
  // And the photo is there to open, behind the office login.
  const photo = await fetch(`${base}/api/attendance/punches/${all[0].photo_id}/photo`);
  assert.equal(photo.status, 401, 'not without a login');
});

test('the grid reads it and puts the photo in the day menu', () => {
  const src = fs.readFileSync(path.join(here, '../../frontend/src/components/Attendance.jsx'), 'utf8');
  assert.ok(src.includes("import PunchPhotoButton from './PunchPhotoView.jsx'"));
  assert.ok(/punches\/month\?month=/.test(src), 'one request for the month');
  assert.ok(src.includes('mark-phone'), 'a mark on the day');
  assert.ok(/<PunchPhotoButton[\s\S]{0,80}punchId=\{p\.photo_id\}/.test(src), 'the photo opens from the day menu');
  assert.ok(/STANDALONE \|\| !period/.test(src), 'the single file does not ask');
  const css = fs.readFileSync(path.join(here, '../../frontend/src/styles.css'), 'utf8');
  for (const cls of ['mark-phone', 'phone-key', 'picker-phone']) assert.ok(css.includes(`.${cls}`), `${cls} has a rule`);
});

test('the photo opens ABOVE the day menu it is opened from, not behind it', () => {
  const css = fs.readFileSync(path.join(here, '../../frontend/src/styles.css'), 'utf8');
  const z = (re) => Number((css.match(re) || [])[1]);
  const picker = z(/\.picker-backdrop\s*\{[^}]*?z-index:\s*(\d+)/);
  const photo = z(/\.modal-backdrop\.ppv-over\s*\{[^}]*?z-index:\s*(\d+)/);
  assert.ok(picker > 0 && photo > picker, `photo ${photo} must sit above the day menu ${picker}`);
  const view = fs.readFileSync(path.join(here, '../../frontend/src/components/PunchPhotoView.jsx'), 'utf8');
  assert.ok(view.includes('modal-backdrop ppv-over'));
});
