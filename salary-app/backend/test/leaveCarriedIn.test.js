/**
 * Leave taken before the app (v2.76.0). Dinesh sent a sheet - "Person" /
 * "Leave till November" - and asked: "need to add old month leave in
 * booknfly". One figure per person per year, January to a month; the grid's
 * own months in that span stop counting for that person, so nothing is
 * counted twice; and it moves nobody's pay.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'leave-carried-'));
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.ALLOW_OPEN = 'true';
delete process.env.APP_PASSWORD;

const { readCarriedSheet, planCarriedIn, monthInHeading } = await import('../../shared/leaveCarriedIn.js');
const { usedOf } = await import('../../shared/leavePolicy.js');
const { yearBonusFor } = await import('../../shared/leaveBonusYear.js');

const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const call = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const upload = async (url, fields, buffer) => {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, String(v));
  form.append('file', new Blob([buffer]), 'leave.xlsx');
  const res = await fetch(`${base}${url}`, { method: 'POST', body: form });
  return { status: res.status, body: await res.json() };
};
const sheet = async (rows) => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
};

test('the sheet is read as he sent it: the month off the heading, decimals kept, a total skipped', () => {
  const read = readCarriedSheet([
    ['Person', 'Leave till November'],
    ['ABDULHAK BHENSWALA', 15.5],
    ['AJEETKUMAR UPDHYAY', 8.29],
    ['Muffadal', 15.5],
    ['NOBODY', 'lots'],
    [null, null],
    ['TOTAL', 39.29],
  ]);
  assert.equal(read.up_to_month, 11);
  assert.equal(read.heading, 'Leave till November');
  assert.deepEqual(read.lines.map((l) => [l.name, l.days]), [
    ['ABDULHAK BHENSWALA', 15.5],
    ['AJEETKUMAR UPDHYAY', 8.29],
    ['Muffadal', 15.5],
  ]);
  assert.equal(read.problems.length, 1, 'a figure that is not a number is named, not guessed');
  assert.match(read.problems[0].why, /not a number/);
  assert.equal(monthInHeading('Leave upto Sept'), 9);
  assert.equal(monthInHeading('Leave taken'), null, 'no month named is not a month guessed');
  assert.ok(readCarriedSheet([['x', 'y']]).error);
});

test('only an exact name arrives ticked; a near miss waits for a person; two lines on one person tick neither', () => {
  const employees = [
    { id: 1, name: 'MUFFADAL BOOKWALA' },
    { id: 2, name: 'AJEETKUMAR UPADHYAY' },
    { id: 3, name: 'ANCHAL TIWARI' },
    { id: 4, name: 'LEFT LONG AGO', active: 0 },
  ];
  const plan = planCarriedIn({
    lines: [
      { row: 2, name: 'ANCHAL TIWARI', days: 1.5 },
      { row: 3, name: 'AJEETKUMAR UPDHYAY', days: 8.29 },
      { row: 4, name: 'ANCHAL TIWARY', days: 2 },
      { row: 5, name: 'Muffadal', days: 15.5 },
      { row: 6, name: 'SOMEBODY ELSE', days: 3 },
      { row: 7, name: 'LEFT LONG AGO', days: 4 },
    ],
    employees,
    usedOf,
  });
  const by = Object.fromEntries(plan.pairs.map((p) => [p.row, p]));
  assert.equal(by[2].exact, true);
  assert.equal(by[3].employee_id, 2);
  assert.equal(by[3].suggest, false, 'a surname a letter out is shown, not ticked');
  // ANCHAL TIWARI and ANCHAL TIWARY both point at one person: neither is ticked.
  assert.equal(by[2].suggest, false);
  assert.equal(by[2].conflict, true);
  assert.equal(by[4].conflict, true);
  // A single first name is too thin to propose - it is listed with the
  // nearest name, and the screen lets a person choose who it is.
  const muff = plan.unmatched.find((u) => u.name === 'Muffadal');
  assert.equal(muff.nearest, 'MUFFADAL BOOKWALA');
  assert.ok(plan.unmatched.some((u) => u.name === 'SOMEBODY ELSE'));
  assert.ok(plan.unmatched.some((u) => u.name === 'LEFT LONG AGO'), 'somebody inactive is never proposed');
  assert.ok(plan.staff.some((e) => e.id === 1) && !plan.staff.some((e) => e.id === 4), 'the picker offers the active staff');
});

test('the figure counts towards the limit in place of the months it covers - never twice, and no pay moves', async () => {
  const company = (await call('POST', '/api/companies', { name: 'Acme' })).body;
  const ajeet = (await call('POST', '/api/employees', { company_id: company.id, name: 'AJEETKUMAR UPDHYAY', monthly_salary: 26000 })).body;
  const other = (await call('POST', '/api/employees', { company_id: company.id, name: 'ANCHAL TIWARI', monthly_salary: 20000 })).body;
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 20 });
  const nov = (await call('POST', '/api/periods', { year: 2026, month: 11 })).body.id;
  const dec = (await call('POST', '/api/periods', { year: 2026, month: 12 })).body.id;
  await call('GET', `/api/periods/${nov}/payroll`);
  await call('GET', `/api/periods/${dec}/payroll`);
  await call('POST', `/api/periods/${nov}/attendance`, {
    entries: [2, 3].map((day) => ({ employee_id: ajeet.id, day, code: 'A', approved: true })),
  });
  await call('POST', `/api/periods/${dec}/attendance`, {
    entries: [{ employee_id: ajeet.id, day: 1, code: 'CL', approved: true }],
  });
  const netBefore = (await call('GET', `/api/periods/${nov}/payroll`)).body.rows.find((r) => r.employee_id === ajeet.id);

  const before = (await call('GET', '/api/leave?year=2026')).body.rows.find((r) => r.employee_id === ajeet.id);
  assert.equal(before.yearly.used, 3, 'two November absences and a December CL');

  // Look first: nothing is written by reading.
  const file = await sheet([['Person', 'Leave till November'], ['AJEETKUMAR UPDHYAY', 8.29], ['Stranger', 4]]);
  const look = await upload('/api/leave/carried-in/read', { year: 2026 }, file);
  assert.equal(look.status, 200, JSON.stringify(look.body));
  assert.equal(look.body.up_to_month, 11);
  const pair = look.body.pairs.find((p) => p.employee_id === ajeet.id);
  assert.equal(pair.suggest, true);
  assert.equal(pair.grid_days, 2, "the grid's own count for the same months is shown beside the sheet's");
  assert.equal(look.body.unmatched[0].name, 'Stranger');
  assert.deepEqual((await call('GET', '/api/leave/carried-in?year=2026')).body.rows, []);

  const wrote = await call('POST', '/api/leave/carried-in', {
    year: 2026,
    up_to_month: 11,
    lines: [{ employee_id: ajeet.id, days: 8.29 }],
  });
  assert.equal(wrote.status, 200, JSON.stringify(wrote.body));

  const reg = (await call('GET', '/api/leave?year=2026')).body.rows;
  const row = reg.find((r) => r.employee_id === ajeet.id);
  assert.equal(row.yearly.before, 8.29);
  assert.equal(row.yearly.before_up_to, 11);
  assert.equal(row.yearly.used, 9.29, "8.29 brought in + December's CL; November's two absences are not counted again");
  assert.equal(row.yearly.left, 10.71);
  assert.equal(row.yearly.months[11], undefined, 'the covered month is not counted for them');
  // Somebody not on the sheet keeps their grid months exactly as before.
  const anchal = reg.find((r) => r.employee_id === other.id);
  assert.equal(anchal.yearly.before, null);

  // No pay moves.
  const netAfter = (await call('GET', `/api/periods/${nov}/payroll`)).body.rows.find((r) => r.employee_id === ajeet.id);
  assert.equal(netAfter.net_salary, netBefore.net_salary);
  assert.equal(netAfter.gross_salary, netBefore.gross_salary);

  // The limit is enforced on it: 9.29 used of 10 leaves room for 0.71, not two days.
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 10 });
  const ask = await call('POST', '/api/attendance/requests', {
    employee_id: ajeet.id, period_id: dec, day: 20, to_day: 21, kind: 'leave', code: 'UL', reason: 'family',
  });
  assert.equal(ask.status, 400, JSON.stringify(ask.body));
  assert.match(ask.body.error, /left|used up/);
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 20 });

  // The bonus year counts it too, in place of the same months.
  const bonus = (await call('GET', '/api/leave/bonus-year/2026')).body.lines.find((l) => l.employee_id === ajeet.id);
  assert.equal(bonus.before, 8.29);
  assert.equal(bonus.leaves, 8.29 + 1, "the sheet's figure plus December's CL");

  // A figure is refused for somebody not on the staff list, and for a silly number.
  assert.equal((await call('POST', '/api/leave/carried-in', { year: 2026, up_to_month: 11, lines: [{ employee_id: 99999, days: 2 }] })).status, 400);
  assert.equal((await call('POST', '/api/leave/carried-in', { year: 2026, up_to_month: 11, lines: [{ employee_id: ajeet.id, days: -3 }] })).status, 400);
  assert.equal((await call('POST', '/api/leave/carried-in', { year: 2026, up_to_month: 13, lines: [] })).status, 400);

  // Removing it hands the grid's months back.
  const gone = await call('DELETE', `/api/leave/carried-in/2026/${ajeet.id}`);
  assert.equal(gone.status, 200);
  const back = (await call('GET', '/api/leave?year=2026')).body.rows.find((r) => r.employee_id === ajeet.id);
  assert.equal(back.yearly.used, 3);
  assert.equal(back.yearly.before, null);
});

test('the bonus year adds the figure and leaves the months it covers blank', () => {
  const line = yearBonusFor(
    { id: 1, name: 'A', monthly_salary: 30000, joined_on: '2020-01-01' },
    { CL: 1 },
    {},
    { year: 2026, marked_days: 1, by_month: { 12: { CL: 1 } }, before: 15.5, before_up_to: 11 }
  );
  assert.equal(line.leaves, 16.5);
  assert.equal(line.before, 15.5);
  assert.match(line.why, /15\.5 of them before the app/);
  // Nothing marked on the grid at all, but a figure brought in: not "held".
  const only = yearBonusFor(
    { id: 2, name: 'B', monthly_salary: 30000, joined_on: '2020-01-01' },
    {},
    {},
    { year: 2026, marked_days: 0, before: 4, before_up_to: 11 }
  );
  assert.equal(only.held, false);
});

test('the Balances screen has the way in, beside the year', () => {
  const leave = fs.readFileSync(new URL('../../frontend/src/components/Leave.jsx', import.meta.url), 'utf8');
  assert.match(leave, /Leave from before the app/);
  assert.match(leave, /<LeaveCarriedIn\s/);
  const yearly = fs.readFileSync(new URL('../../frontend/src/components/LeaveYearly.jsx', import.meta.url), 'utf8');
  assert.match(yearly, /Before app/);
});

test('month by month: the months the old sheet covers are one cell, not a dash each (v2.79.1)', async () => {
  const fsm = await import('node:fs');
  const src = fsm.readFileSync(new URL('../../frontend/src/components/LeaveYearly.jsx', import.meta.url), 'utf8');
  assert.match(src, /colSpan=\{coveredUpTo\(row\)\}/, 'one cell spans the covered months');
  assert.match(src, /ALL_MONTHS\.filter\(\(m\) => m > coveredUpTo\(row\)\)/, 'and only the months after it get their own cell');
  assert.match(src, /m <= coveredUpTo\(r\) \? '·'/, 'the print marks covered months instead of a dash');
});
