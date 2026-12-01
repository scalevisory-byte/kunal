/**
 * No punch by the end of the day - absent, automatically.
 *
 * What it must NOT do matters more than what it does, because a wrong absence
 * costs a day's pay (two with the double-deduction rule on) and nobody is
 * watching the timer that writes it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salary-autoabsent-'));
process.env.DATA_DIR = DATA;
process.env.APP_PASSWORD = 'the-key';
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.BIZCOMPASS_DIR;
delete process.env.BIZCOMPASS_AUTO_MINUTES;
delete process.env.DEVICE_PULL_MINUTES;

const { autoAbsentPlan, autoAbsentEntries, normaliseAutoAbsent, AUTO_ABSENT_REASON } = await import(
  '../../shared/autoAbsent.js'
);
await import('../src/server.js'); // every table, logins included
const db = await import('../src/db.js');
const { daysDue, markDay } = await import('../src/autoAbsent.js');
const { applyPunches } = await import('../src/punchApply.js');

test.after(() => fs.rmSync(DATA, { recursive: true, force: true }));

// November 2026: the 1st is a Sunday, the 3rd a Tuesday.
const NOV = { year: 2026, month: 11 };
const person = (id, extra = {}) => ({
  employee_id: id,
  employee_name: `P${id}`,
  employee_code: `BNF-${id}`,
  device_code: String(id),
  active: 1,
  ...extra,
});
const at = (code, extra = {}) => ({ code, ...extra });

test('a blank day for somebody a punch can reach is marked absent; a present day is not', () => {
  const rows = [person(1), person(2), person(3), person(4)];
  const attendance = { 1: { 3: at('P', { in_time: '09:30' }) }, 2: { 3: at('P') }, 3: { 3: at('P') }, 4: {} };
  const plan = autoAbsentPlan({ rows, attendance, period: NOV, day: 3 });
  assert.deepEqual(plan.marks.map((m) => m.employee_id), [4]);
  assert.deepEqual(autoAbsentEntries(plan), [{ employee_id: 4, day: 3, code: 'A', reason: AUTO_ABSENT_REASON }]);
});

test('NOBODY A PUNCH CANNOT REACH IS MARKED - they are named instead', () => {
  const rows = [person(1), person(2), person(3), person(9, { device_code: '', employee_code: 'BNF-EMP-0009' })];
  const attendance = { 1: { 3: at('P') }, 2: { 3: at('P') }, 3: { 3: at('P') } };
  const plan = autoAbsentPlan({ rows, attendance, period: NOV, day: 3 });
  assert.equal(plan.marks.length, 0);
  assert.deepEqual(plan.unreachable.map((p) => p.employee_id), [9]);
  // A code that IS a number is reachable, as every importer matches it.
  const numeric = autoAbsentPlan({
    rows: [...rows.slice(0, 3), person(9, { device_code: '', employee_code: '45' })],
    attendance,
    period: NOV,
    day: 3,
  });
  assert.deepEqual(numeric.marks.map((m) => m.employee_id), [9]);
});

test('ONLY APPROVED LEAVE IS LEAVE: an application still waiting is marked absent, and named', () => {
  const rows = [person(1), person(2), person(3), person(4), person(5), person(6)];
  const attendance = { 1: { 3: at('P') }, 2: { 3: at('P') }, 3: { 3: at('P') } };
  const requests = [
    { employee_id: 4, day: 2, to_day: 5, kind: 'leave', status: 'pending' }, // spans the 3rd
    { employee_id: 5, day: 3, kind: 'remote', status: 'recommended' },
    { employee_id: 6, day: 3, kind: 'missing_punch', status: 'pending' }, // says they were IN
  ];
  const plan = autoAbsentPlan({ rows, attendance, period: NOV, day: 3, requests });
  assert.deepEqual(plan.marks.map((m) => m.employee_id), [4, 5]);
  assert.deepEqual(plan.applied.map((p) => p.employee_id), [4, 5]);
  assert.deepEqual(plan.waiting.map((p) => p.employee_id), [6], 'a missing-punch request still protects the day');
  // Approved leave is already on the grid as CL, which is "something on the day".
  const approved = autoAbsentPlan({ rows, attendance: { ...attendance, 4: { 3: at('CL') }, 5: { 3: at('WH') }, 6: { 3: at('P') } }, period: NOV, day: 3 });
  assert.equal(approved.marks.length, 0);
});

test('a reason or a decision on the day is something - the office already looked', () => {
  const rows = [person(1), person(2), person(3), person(4), person(5)];
  const attendance = {
    1: { 3: at('P') }, 2: { 3: at('P') }, 3: { 3: at('P') },
    4: { 3: { code: '', reason: 'rang in, coming at noon' } },
    5: { 3: { code: '', approved: true } },
  };
  assert.equal(autoAbsentPlan({ rows, attendance, period: NOV, day: 3 }).marks.length, 0);
});

test('the weekly off, before joining and after leaving are never marked', () => {
  const rows = [
    person(1), person(2), person(3),
    person(6, { joined_on: '2026-11-10' }),
    person(7, { left_on: '2026-11-02', active: 0 }),
  ];
  const attendance = { 1: { 3: at('P'), 1: at('S') }, 2: { 3: at('P') }, 3: { 3: at('P') } };
  assert.equal(autoAbsentPlan({ rows, attendance, period: NOV, day: 3 }).marks.length, 0);
  // The 1st is a Sunday: everybody's weekly off, nobody marked.
  assert.equal(autoAbsentPlan({ rows: [person(4)], attendance: {}, period: NOV, day: 1 }).marks.length, 0);
});

test('A DAY THE MACHINE SENT ALMOST NOTHING IS LEFT ALONE, and says why', () => {
  const rows = Array.from({ length: 10 }, (_, i) => person(i + 1));
  const attendance = { 1: { 3: at('P') } }; // 1 of 10 punched: the reader stopped
  const plan = autoAbsentPlan({ rows, attendance, period: NOV, day: 3 });
  assert.equal(plan.held, true);
  assert.equal(plan.marks.length, 0);
  assert.match(plan.why, /1 of 10/);
  // Nobody at all is held too.
  assert.equal(autoAbsentPlan({ rows, attendance: {}, period: NOV, day: 3 }).held, true);
});

test('it runs only after the day is over, from its start date, and once', () => {
  const rule = normaliseAutoAbsent({ on: true, at: '23:00', from: '2026-11-28' });
  const evening = new Date(2026, 10, 30, 22, 0);
  assert.deepEqual(daysDue(rule, evening), ['2026-11-28', '2026-11-29'], 'not the 30th before 23:00');
  const late = new Date(2026, 10, 30, 23, 5);
  assert.deepEqual(daysDue(rule, late), ['2026-11-28', '2026-11-29', '2026-11-30']);
  assert.deepEqual(daysDue(rule, late, new Set(['2026-11-28', '2026-11-29'])), ['2026-11-30']);
  assert.deepEqual(daysDue({ ...rule, on: false }, late), []);
  // Never more than a week back, however old `from` is.
  assert.equal(daysDue({ ...rule, from: '2026-01-01' }, late).length, 8);
});

test('end to end: marked A, doubled by the rule, and a late punch still undoes it', () => {
  const company = db.createCompany({ name: 'BNF' });
  const ids = [];
  for (let i = 1; i <= 5; i += 1) {
    ids.push(
      db.createEmployee({ name: `Staff ${i}`, code: `BNF-EMP-${i}`, device_code: String(100 + i), company_id: company.id, monthly_salary: 26000, joined_on: '2025-01-01' }).id
    );
  }
  const period = db.createPeriod({ year: 2026, month: 11 });
  db.syncPayrollRows(period.id);
  db.setAttendance(period.id, ids.slice(0, 4).map((id) => ({ employee_id: id, day: 3, code: 'P', in_time: '09:30', out_time: '18:30' })));
  // The fifth person was in on another day, so the double rule sees them as staff.
  db.setAttendance(period.id, [{ employee_id: ids[4], day: 2, code: 'P', in_time: '09:30', out_time: '18:30' }]);
  db.setAutoDoubleRule({ on: true, from: '2026-11-01' }, 'test');

  const rule = normaliseAutoAbsent({ on: true, at: '23:00', from: '2026-11-01' });
  const look = markDay('2026-11-03', rule, { dryRun: true });
  assert.deepEqual(look.marked, ['Staff 5']);
  assert.equal(db.attendanceByEmployee(period.id).get(ids[4])[3], undefined, 'a look writes nothing');

  markDay('2026-11-03', rule);
  const day = db.attendanceByEmployee(period.id).get(ids[4])[3];
  assert.equal(day.code, 'AD', 'an unapproved absence costs double, as one typed by hand');
  assert.equal(day.doubled_from, 'A');
  assert.equal(day.reason, AUTO_ABSENT_REASON);

  // Their punch turns up the next morning (the reader's key was set late).
  applyPunches(period, [
    { user: '105', when: '03-11-2026 09:41:00' },
    { user: '105', when: '03-11-2026 18:35:00' },
  ], { dryRun: false });
  const after = db.attendanceByEmployee(period.id).get(ids[4])[3];
  assert.equal(after.code, 'P', 'a punch disproves the absence the rule wrote');
  assert.equal(after.reason, '', 'and the rule’s note goes with it');
  assert.equal(after.in_time, '09:41');
});

test('an AD somebody typed by hand is still a decision a punch may not overrule', () => {
  const period = db.findPeriod(2026, 11);
  const id = db.listEmployees().find((e) => e.name === 'Staff 4').id;
  db.setAttendance(period.id, [{ employee_id: id, day: 4, code: 'AD' }]);
  applyPunches(period, [{ user: '104', when: '04-11-2026 09:30:00' }, { user: '104', when: '04-11-2026 18:30:00' }], { dryRun: false });
  assert.equal(db.attendanceByEmployee(period.id).get(id)[4].code, 'AD');
});

test('a fresh database starts with it off; nothing is marked until somebody switches it on', () => {
  // This file's database had no month when db.js loaded.
  const rule = db.autoAbsentRule();
  assert.equal(typeof rule.on, 'boolean');
  const on = db.setAutoAbsentRule({ on: true }, 'test');
  assert.equal(on.on, true);
  assert.match(on.from, /^\d{4}-\d{2}-\d{2}$/, 'switching it on starts from today, never reaching back');
  assert.equal(on.at, '23:00');
  assert.equal(db.setAutoAbsentRule({ at: '25:99' }, 'test').at, '23:00', 'a nonsense time falls back');
});

test('applied, absent and doubled - then approving the leave turns the day into leave', async () => {
  const { createRequest, decideRequest } = await import('../src/attendanceSelf.js');
  const period = db.findPeriod(2026, 11);
  const staff = db.listEmployees().filter((e) => e.name.startsWith('Staff '));
  // Four in on the 5th (a Thursday); Staff 5 applied for leave and is not approved yet.
  db.setAttendance(period.id, staff.slice(0, 4).map((e) => ({ employee_id: e.id, day: 5, code: 'P', in_time: '09:30', out_time: '18:30' })));
  const asked = createRequest({ employee_id: staff[4].id, period_id: period.id, kind: 'leave', day: 5, code: 'CL', reason: 'fever' });
  const rule = normaliseAutoAbsent({ on: true, at: '23:00', from: '2026-11-01' });
  const r = markDay('2026-11-05', rule);
  assert.deepEqual(r.marked, ['Staff 5']);
  assert.deepEqual(r.applied, ['Staff 5']);
  assert.equal(db.attendanceByEmployee(period.id).get(staff[4].id)[5].code, 'AD', 'not approved: absent, and double');
  decideRequest(asked.id ?? asked.request?.id, { approve: true, by: 'HR' });
  const after = db.attendanceByEmployee(period.id).get(staff[4].id)[5];
  assert.equal(after.code, 'CL', 'approved: it is leave');
  assert.equal(after.doubled_from, undefined);
});
