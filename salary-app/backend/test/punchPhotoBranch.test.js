/*
 * A photograph with every phone punch, and a branch's own punch location
 * (v2.58.0).
 *
 * Dinesh, opening a second branch: "MOBILE SE PHOTO KHICH K PUNHC KARE TO",
 * "BINA PHOTO PUNCH NA HO", and "ENPLOYEE KONSI COMNAYME KONSI BRANCH USKA
 * BHI BANANA".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-photo-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.PUNCH_ENABLED = 'true';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const users = await import('../src/users.js');
const self = await import('../src/attendanceSelf.js');
const photos = await import('../src/punchPhotos.js');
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
    return {
      status: res.status,
      type,
      headers: res.headers,
      raw,
      body: type.includes('json') && raw.length ? JSON.parse(raw.toString()) : null,
    };
  };
}

/* The smallest real JPEG header the server will accept, and a "JPEG" that is not one. */
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.alloc(200, 7)]);
const FAKE = Buffer.from('<script>alert(1)</script> this is not a photograph at all');

const punchForm = (fields, photo) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.set(k, String(v));
  if (photo) form.set('photo', new Blob([photo], { type: 'image/jpeg' }), 'punch.jpg');
  return form;
};

const HO = { lat: 22.3073, lng: 73.1813 }; // Vadodara
const SURAT = { lat: 21.1702, lng: 72.8311 }; // the new branch

const admin = session();
const staff = session();
let company;
let other;
let branch;
let amit;
let kiran;

test('set the scene: two companies, a branch, two people, and a staff login', async () => {
  users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
  company = db.createCompany({ name: 'BOOKNFLY' });
  other = db.createCompany({ name: 'SCALE' });
  branch = db.createBranch({ company_id: company.id, name: 'Surat' });
  amit = db.createEmployee({ company_id: company.id, name: 'Amit Shah', monthly_salary: 26000 });
  kiran = db.createEmployee({ company_id: company.id, name: 'Kiran Desai', monthly_salary: 22000 });
  const made = users.createStaffLogin(amit.id, {});
  db.db.prepare(`UPDATE users SET must_change = 0`).run();
  assert.equal((await admin('POST', '/api/auth/login', { username: 'dinesh', password: 'first-pass-123' })).status, 200);
  assert.equal(
    (await staff('POST', '/api/auth/login', { username: made.user.username, password: made.password })).status,
    200
  );
});

test('a fresh install does not require a photo; switching it on is a setting', async () => {
  // An empty database at start-up: off, so no older fixture is refused.
  assert.equal((await admin('GET', '/api/attendance/punch-photo-rule')).body.required, false);
  const on = await admin('PUT', '/api/attendance/punch-photo-rule', { required: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.required, true);
  assert.equal(on.body.keep_days, 90);
  // And the staff side is told, so the button opens the camera.
  assert.equal((await staff('GET', '/api/me/punch')).body.settings.photoRequired, true);
});

test('BINA PHOTO PUNCH NA HO: a punch with no photo is refused, and nothing is filed', async () => {
  const before = db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events`).get().n;
  const res = await staff('POST', '/api/me/punch', { kind: 'in', ...HO, accuracy: 10 });
  assert.equal(res.status, 400);
  assert.match(res.body.error, /photo is needed/);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events`).get().n, before);
});

test('something that is not a photograph is refused by its bytes, not its label', async () => {
  const res = await staff('POST', '/api/me/punch', punchForm({ kind: 'in', ...HO, accuracy: 10 }, FAKE));
  assert.equal(res.status, 400);
  assert.match(res.body.error, /not a photograph/);
  assert.deepEqual(fs.readdirSync(photos.punchPhotoDir), []);
});

test('a punch with a photo goes through, and the file name never reaches a browser', async () => {
  const res = await staff('POST', '/api/me/punch', punchForm({ kind: 'in', ...HO, accuracy: 10 }, JPEG));
  assert.equal(res.status, 201);
  const files = fs.readdirSync(photos.punchPhotoDir);
  assert.equal(files.length, 1);
  const name = files[0];
  assert.match(name, /^punch-[a-z0-9]+-[a-f0-9]{10}\.jpg$/);

  const mine = await staff('GET', '/api/me/punch');
  assert.equal(mine.body.punches[0].has_photo, true);
  const office = await admin('GET', '/api/attendance/punches');
  assert.equal(office.body.punches[0].has_photo, true);
  for (const payload of [res.raw, mine.raw, office.raw]) {
    assert.ok(!payload.toString().includes(name), 'the stored file name travelled');
    assert.ok(!payload.toString().includes('"photo":'), 'a raw photo column travelled');
  }
});

test('the office opens the photo by the punch id, as an image; staff cannot', async () => {
  const id = db.db.prepare(`SELECT id FROM punch_events WHERE photo IS NOT NULL`).get().id;
  const res = await admin('GET', `/api/attendance/punches/${id}/photo`);
  assert.equal(res.status, 200);
  assert.equal(res.type, 'image/jpeg');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(res.raw.equals(JPEG));
  assert.equal((await staff('GET', `/api/attendance/punches/${id}/photo`)).status, 403);
  assert.equal((await admin('GET', `/api/attendance/punches/999999/photo`)).status, 404);
});

test('the punch log carries the photo by id and the branch, never the file', async () => {
  const now = new Date();
  const res = await admin('GET', `/api/punch-log?year=${now.getFullYear()}&month=${now.getMonth() + 1}`);
  assert.equal(res.status, 200);
  const row = res.body.rows.find((r) => r.employee_id === amit.id);
  assert.ok(row.photo_id, 'a phone punch with a photo names it by id');
  assert.ok(!res.raw.toString().includes('punch-photos'));
});

test('a punch link obeys the same rule: no photo, no punch', async () => {
  const link = await admin('GET', `/api/employees/${kiran.id}/punch-link`);
  const token = link.body.path.split('/punch/')[1];
  const anon = session();
  const bare = await anon('POST', `/api/punch/${token}/punch`, { kind: 'in', ...HO });
  assert.equal(bare.status, 400);
  assert.match(bare.body.error, /photo is needed/);
  const ok = await anon('POST', `/api/punch/${token}/punch`, punchForm({ kind: 'in', ...HO }, JPEG));
  assert.equal(ok.status, 201);
});

test('only somebody who may approve can change the rule', async () => {
  users.createUser({ name: 'Riya', username: 'hr.login', role: 'hr', password: 'hr-pass-12345' });
  db.db.prepare(`UPDATE users SET must_change = 0`).run();
  const hr = session();
  await hr('POST', '/api/auth/login', { username: 'hr.login', password: 'hr-pass-12345' });
  assert.equal((await hr('PUT', '/api/attendance/punch-photo-rule', { required: false })).status, 403);
  assert.equal((await staff('PUT', '/api/attendance/punch-photo-rule', { required: false })).status, 403);
});

/* ---------------- the branch ---------------- */

test('a punch location can belong to a branch, and the branch decides the company', () => {
  const ho = self.createOffice({ name: 'Head office', company_id: company.id, ...HO, radius_m: 200 });
  assert.equal(ho.branch_id, null);
  const surat = self.createOffice({ name: 'Surat office', branch_id: branch.id, ...SURAT, radius_m: 200 });
  assert.equal(surat.company_id, company.id, 'the branch filled in its own company');
  assert.throws(
    () => self.createOffice({ name: 'Wrong', company_id: other.id, branch_id: branch.id, ...SURAT }),
    /Surat is a branch of BOOKNFLY/
  );
});

test('somebody in the branch is measured against THEIR branch, not the nearest office', () => {
  const inBranch = db.updateEmployee(kiran.id, { branch_id: branch.id });
  assert.equal(inBranch.branch_name, 'Surat');
  // Standing at head office: for somebody in Surat that is not where they work.
  const away = self.officesFor(inBranch);
  assert.deepEqual(away.map((o) => o.name), ['Surat office']);
  // Somebody in no branch gets every location of the company, nearest wins.
  assert.deepEqual(
    self.officesFor(db.getEmployee(amit.id)).map((o) => o.name).sort(),
    ['Head office', 'Surat office']
  );
  assert.deepEqual(self.placeFor(inBranch), { company: 'BOOKNFLY', branch: 'Surat', offices: ['Surat office'] });
});

test('a branch with no location yet falls back to the company, so nobody is left with nothing', () => {
  const empty = db.createBranch({ company_id: company.id, name: 'Anand' });
  const person = db.updateEmployee(amit.id, { branch_id: empty.id });
  assert.deepEqual(self.officesFor(person).map((o) => o.name).sort(), ['Head office', 'Surat office']);
  db.updateEmployee(amit.id, { branch_id: null });
});

test('a branch of another company is refused by name; moving company leaves the old branch', () => {
  const scaleBranch = db.createBranch({ company_id: other.id, name: 'Rajkot' });
  assert.throws(() => db.updateEmployee(amit.id, { branch_id: scaleBranch.id }), /Rajkot is a branch of SCALE/);
  const moved = db.updateEmployee(kiran.id, { company_id: other.id });
  assert.equal(moved.branch_id, null, 'still sitting in a BOOKNFLY branch after moving to SCALE');
  // And the same patch naming a branch of the new company is fine.
  const both = db.updateEmployee(kiran.id, { company_id: company.id, branch_id: branch.id });
  assert.equal(both.branch_id, branch.id);
});

test('the punch screens say which company and branch somebody punches for', async () => {
  const me = await staff('GET', '/api/me/punch');
  assert.equal(me.body.place.company, 'BOOKNFLY');
  const link = await admin('GET', `/api/employees/${kiran.id}/punch-link`);
  const page = await session()('GET', `/api/punch/${link.body.path.split('/punch/')[1]}`);
  assert.equal(page.body.employee.branch_name, 'Surat');
  assert.deepEqual(page.body.place.offices, ['Surat office']);
});

test('old photos go after the keep period; the punch itself stays', () => {
  const before = db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events`).get().n;
  // Push every punch a year back, then prune as if today.
  db.db.prepare(`UPDATE punch_events SET day = '2025-01-01'`).run();
  const removed = photos.prunePunchPhotos({ keepDays: 90, force: true });
  assert.ok(removed >= 2);
  assert.deepEqual(fs.readdirSync(photos.punchPhotoDir), []);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events`).get().n, before);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM punch_events WHERE photo IS NOT NULL`).get().n, 0);
});

test('the screens: a live camera, not a file picker; the office sees photo, company and branch', () => {
  const read = (f) => fs.readFileSync(new URL(`../../frontend/src/${f}`, import.meta.url), 'utf8');
  const punch = read('components/PunchNow.jsx');
  assert.match(punch, /getUserMedia/);
  assert.match(punch, /facingMode: 'user'/);
  assert.ok(!/type="file"/.test(punch), 'a file picker offers the gallery - yesterday\'s photo is no photo');
  assert.match(punch, /stop\(\)/, 'the camera is switched off after the picture');
  const office = read('components/AttendanceRequests.jsx');
  assert.match(office, /PunchPhotoButton/);
  // The office locations moved to Attendance -> Punching setup (v2.59.2).
  assert.match(read('components/PunchSetup.jsx'), /aria-label="Branch"/);
  assert.match(read('components/PunchLog.jsx'), /PunchPhotoButton/);
  const staffList = read('components/Employees.jsx');
  assert.match(staffList, /Set their branch/);
  assert.match(staffList, /aria-label=\{`Branch of \$\{emp\.name\}`\}/);
  const css = read('styles.css');
  for (const cls of ['punch-camera', 'ppv-pair', 'punch-photo-view']) assert.ok(css.includes(`.${cls}`), `${cls} has a rule`);
});

test('a new joiner with no payroll month still gets the punch button, and the photo view escapes its table cell', async () => {
  const fs = await import('node:fs');
  const url = (p) => new URL(`../../frontend/src/components/${p}`, import.meta.url);
  const dash = fs.readFileSync(url('my/MyDashboard.jsx'), 'utf8');
  const empty = dash.slice(dash.indexOf('if (!latest || !current)'), dash.indexOf('Nothing on your record yet'));
  assert.match(empty, /<MyPunch /, 'the empty state must still offer the punch');
  const view = fs.readFileSync(url('PunchPhotoView.jsx'), 'utf8');
  assert.match(view, /createPortal\(/);
  assert.match(view, /document\.body/);
  const css = fs.readFileSync(new URL('../../frontend/src/styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.punch-photo-view \{[^}]*white-space: normal/);
  assert.doesNotMatch(view, /className="spacer"/, '.spacer has no rule outside two screens');
});
