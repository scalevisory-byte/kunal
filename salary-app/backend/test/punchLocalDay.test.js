/*
 * A phone punch is filed on the day it was made HERE, not in UTC (v2.65.1).
 *
 * Dinesh, on a day with no In/Out after punching from a phone: "PH SE PUNCH
 * KIYA HE TO YAHA PE DIKHNA HCIAYE NA IN OUT ME". `punch_events.day` was the
 * UTC date and everything reading it asked for the local one, so a punch
 * between midnight and 05:30 in India sat under yesterday.
 *
 * Runs in Asia/Kolkata on purpose: in UTC the two dates are the same and the
 * bug cannot be seen.
 */
process.env.TZ = 'Asia/Kolkata';

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'punch-day-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.PUNCH_ENABLED = 'true';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const self = await import('../src/attendanceSelf.js');
test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

test('the zone really is the one this file needs', () => {
  assert.equal(new Date('2026-12-07T18:50:00Z').getDate(), 8, 'TZ is not Asia/Kolkata');
});

let rahul;
let period;
test('set the scene: December open, one person', () => {
  const company = db.createCompany({ name: 'TEST CO' });
  rahul = db.createEmployee({ company_id: company.id, name: 'Rahul Mehta', monthly_salary: 26000 });
  period = db.createPeriod({ year: 2026, month: 12 });
});

test('a punch at twenty past midnight lands on THAT day, not the one before', () => {
  // 00:20 on 8 December in India is 18:50 on 7 December in UTC.
  const at = new Date('2026-12-07T18:50:00Z');
  const got = self.recordPunch({ employee: rahul, kind: 'in', point: { lat: 22.3, lng: 73.18 }, accuracy: 10, restrictions: { enabled: true }, at });
  assert.equal(got.ok, true, got.reason);
  const row = db.db.prepare(`SELECT day FROM punch_events ORDER BY id DESC`).get();
  assert.equal(row.day, '2026-12-08');
  assert.equal(got.punches.length, 1, 'the punch screen finds it on today');

  const on8 = db.db.prepare(`SELECT in_time FROM attendance WHERE period_id = ? AND employee_id = ? AND day = 8`).get(period.id, rahul.id);
  const on7 = db.db.prepare(`SELECT in_time FROM attendance WHERE period_id = ? AND employee_id = ? AND day = 7`).get(period.id, rahul.id);
  assert.equal(on8?.in_time, '00:20', 'the In is written on the 8th');
  assert.ok(!on7?.in_time, 'and nothing on the 7th');
});

test('a daytime punch is on its day, as it always was', () => {
  const at = new Date('2026-12-09T04:12:00Z'); // 09:42 on the 9th
  self.recordPunch({ employee: rahul, kind: 'in', point: { lat: 22.3, lng: 73.18 }, accuracy: 10, restrictions: { enabled: true }, at });
  const row = db.db.prepare(`SELECT day FROM punch_events ORDER BY id DESC`).get();
  assert.equal(row.day, '2026-12-09');
});

test('punches already filed under the UTC day are re-keyed once, and no attendance moves', () => {
  // An old row as v2.65.0 wrote it.
  db.db.prepare(`INSERT INTO punch_events (employee_id, at, day, kind, located, source) VALUES (?, ?, ?, 'in', 0, 'portal')`)
    .run(rahul.id, '2026-12-10T19:05:00.000Z', '2026-12-10');
  const before = db.db.prepare(`SELECT * FROM attendance ORDER BY period_id, employee_id, day`).all();
  db.db.prepare(`DELETE FROM settings WHERE key = 'punch_day_local'`).run();
  const moved = db.rekeyPunchDays();
  assert.equal(moved, 1);
  const row = db.db.prepare(`SELECT day FROM punch_events WHERE at = '2026-12-10T19:05:00.000Z'`).get();
  assert.equal(row.day, '2026-12-11');
  assert.deepEqual(db.db.prepare(`SELECT * FROM attendance ORDER BY period_id, employee_id, day`).all(), before, 'no attendance row changed');
  assert.equal(db.rekeyPunchDays(), 0, 'and it runs once');
});

test('the day menu says when a punch is held but the day shows no In/Out, and offers to put it on', () => {
  const src = fs.readFileSync(path.join(here, '../../frontend/src/components/Attendance.jsx'), 'utf8');
  assert.ok(src.includes('Put them on the day'));
  assert.ok(/no phone punch/.test(src), 'an empty day says it looked at phone punches too');
  assert.ok(!src.includes('No reader punches held for this day'), 'not "reader" alone');
});
