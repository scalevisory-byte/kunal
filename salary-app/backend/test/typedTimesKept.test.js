/*
 * A time a person typed survives the punch import (v2.79.4).
 *
 * HR, about a man who forgot to punch: "hmne add kiya toh wo 1min ke liye
 * show hua, phir show nahi ho rha hai". The next automatic pull wrote the
 * machine's one punch (in, no departure) back over the out time they had
 * just typed. A day whose times a person set is now theirs: the import leaves
 * its times, its minutes and its mark alone, and clearing the times hands the
 * day back to the machine.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseLogText } from '../../shared/bizcompassLogs.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-times-'));
process.env.DATA_DIR = dir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const db = await import('../src/db.js');
const { applyPunches } = await import('../src/punchApply.js');

const company = db.createCompany({ name: 'ACME' });
const person = db.createEmployee({
  company_id: company.id,
  name: 'RAHUL MEHTA',
  code: 'E-0007',
  device_code: '7',
  monthly_salary: 26000,
  joined_on: '2024-01-01',
});
const period = db.createPeriod({ year: 2026, month: 11 });
const punch = (ddmmyyyy, time) => `7\t${ddmmyyyy} ${time}\t255\tG1\t0`;
const pull = (raw) => applyPunches(db.getPeriod(period.id), parseLogText(raw).punches, { dryRun: false });
const cell = (d) => db.listAttendance(period.id).find((r) => r.employee_id === person.id && r.day === d) || null;

test('an out time typed by hand is still there after the next pull', () => {
  pull(punch('11-11-2026', '10:05:00'));
  assert.equal(cell(11).in_time, '10:05');
  assert.equal(cell(11).out_time, null, 'one punch, no departure');

  db.setAttendance(period.id, [{ employee_id: person.id, day: 11, out_time: '19:10', by: 'HR' }]);
  assert.equal(cell(11).out_time, '19:10');
  assert.equal(cell(11).times_by_hand, 1);
  const minutes = cell(11).minutes;

  const out = pull(punch('11-11-2026', '10:05:00'));
  assert.equal(cell(11).out_time, '19:10', 'the pull did not write the blank departure back');
  assert.equal(cell(11).in_time, '10:05');
  assert.equal(cell(11).minutes, minutes, 'nor the minutes worked out without it');
  assert.equal(out.handKept, 1, 'and it says it left one alone');
});

test('a corrected arrival is kept too, and so is the mark beside it', () => {
  pull(punch('12-11-2026', '20:18:00'));
  db.setAttendance(period.id, [
    { employee_id: person.id, day: 12, in_time: '10:00', out_time: '20:18', code: 'P', by: 'HR' },
  ]);
  pull(punch('12-11-2026', '20:18:00'));
  assert.equal(cell(12).in_time, '10:00');
  assert.equal(cell(12).out_time, '20:18');
  assert.equal(cell(12).code, 'P');
});

test('the grid saving a mark with the same times does not claim the day', () => {
  pull(punch('13-11-2026', '09:30:00') + '\n' + punch('13-11-2026', '18:30:00'));
  const row = cell(13);
  db.setAttendance(period.id, [
    { employee_id: person.id, day: 13, code: 'CL', in_time: row.in_time, out_time: row.out_time },
  ]);
  assert.equal(cell(13).times_by_hand, null, 'only CHANGING a time makes it a person’s');
  pull(punch('13-11-2026', '09:30:00') + '\n' + punch('13-11-2026', '19:45:00'));
  assert.equal(cell(13).out_time, '19:45', 'so a later punch still lands');
  assert.equal(cell(13).code, 'CL', 'and the leave stays, as it always did');
});

test('clearing the typed times gives the day back to the machine', () => {
  db.setAttendance(period.id, [{ employee_id: person.id, day: 14, in_time: '10:00', out_time: '18:00' }]);
  assert.equal(cell(14).times_by_hand, 1);
  db.setAttendance(period.id, [{ employee_id: person.id, day: 14, in_time: '', out_time: '' }]);
  pull(punch('14-11-2026', '09:15:00') + '\n' + punch('14-11-2026', '18:40:00'));
  assert.equal(cell(14).in_time, '09:15');
  assert.equal(cell(14).out_time, '18:40');
  assert.equal(cell(14).times_by_hand, null);
});

test('a day nobody typed on is filled by the machine exactly as before', () => {
  pull(punch('16-11-2026', '09:31:00') + '\n' + punch('16-11-2026', '18:33:00'));
  assert.equal(cell(16).in_time, '09:31');
  assert.equal(cell(16).out_time, '18:33');
  assert.equal(cell(16).times_by_hand, null, 'an import never claims a day');
});

test('the grid carries the flag so the day menu can say so', () => {
  const day = db.attendanceByEmployee(period.id).get(person.id)[11];
  assert.equal(day.times_by_hand, 1);
  assert.equal(db.attendanceByEmployee(period.id).get(person.id)[16].times_by_hand, undefined);
});
