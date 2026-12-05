/**
 * The leave register shows the days away too (v2.51.2). Dinesh: "attendance
 * me itni sari absent and leave he, leave report me aa hi nahi raha" - it only
 * read CL and SL. Absences, unpaid leave and half days are counted beside the
 * limit, never inside it.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'leave-away-'));
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.ALLOW_OPEN = 'true';
delete process.env.APP_PASSWORD;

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

test('absent, unpaid, no-approval and half days are on the register, beside the limit', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF' })).body;
  const emp = (await call('POST', '/api/employees', { company_id: company.id, name: 'Ajeet', monthly_salary: 26000 })).body;
  // The rule first: a month opened before it is switched on keeps paying CL.
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 20 });
  const period = (await call('POST', '/api/periods', { year: 2026, month: 11 })).body.id;
  await call('GET', `/api/periods/${period}/payroll`);
  const w = await call('POST', `/api/periods/${period}/attendance`, {
    entries: [
      { employee_id: emp.id, day: 2, code: 'A', approved: true },
      { employee_id: emp.id, day: 3, code: 'A', approved: true },
      { employee_id: emp.id, day: 4, code: 'HF' },
      { employee_id: emp.id, day: 5, code: 'UL' },
      { employee_id: emp.id, day: 6, code: 'CL' },
    ],
  });
  assert.equal(w.status, 200, JSON.stringify(w.body));
  const reg = await call('GET', '/api/leave?year=2026');
  const row = reg.body.rows.find((r) => r.employee_id === emp.id);
  assert.equal(row.yearly.off.A, 2);
  assert.equal(row.yearly.off.HF, 1);
  assert.equal(row.yearly.off.UL, 1);
  // v2.52.0, Dinesh: "absent aur UL bhi 20 me gino". CL 1 + UL 1 + A 2;
  // a half day is shown but not counted.
  assert.equal(row.yearly.used, 4, 'CL, UL and absences all count towards the limit');
  assert.equal(row.yearly.left, 16);
  assert.equal(row.yearly.away, 4 + 0.5);
  // v2.55.4, "monthwise leave dekhni he to": the month's slice is there, and
  // it adds up to the year (only November is on the rule here).
  assert.deepEqual(row.yearly.months[11], { CL: 1, SL: 0, UL: 1, A: 2, AD: 0, HF: 1 });
  const { usedOf } = await import('../../shared/leavePolicy.js');
  const sum = Object.values(row.yearly.months).reduce((t, m) => t + usedOf(m), 0);
  assert.equal(sum, row.yearly.used, 'the months add up to the year');

  // v2.55.5: the employee's own page reads the same months, theirs only.
  const { leaveBalanceFor } = await import('../src/leaveBalance.js');
  const mine = leaveBalanceFor({ ...emp }, 2026);
  assert.deepEqual(mine.yearly.months, row.yearly.months);
});

test('an application is refused once absences have used the twenty up, and UL is limited too', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF2' })).body;
  const emp = (await call('POST', '/api/employees', { company_id: company.id, name: 'Often Away', monthly_salary: 26000 })).body;
  const months = (await call('GET', '/api/periods')).body;
  const period = (months.periods || months).find((p) => p.year === 2026 && p.month === 11)?.id;
  await call('GET', `/api/periods/${period}/payroll`);
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 3 });
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [2, 3, 4].map((day) => ({ employee_id: emp.id, day, code: 'A', approved: true })),
  });
  const ul = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: period, day: 20, kind: 'leave', code: 'UL', reason: 'family',
  });
  assert.equal(ul.status, 400, 'three absences used a limit of three, so unpaid leave is refused');
  assert.match(ul.body.error, /used up/);
});

test('an absence without approval counts as two towards the yearly limit (v2.55.1)', async () => {
  const { usedOf } = await import('../../shared/leavePolicy.js');
  assert.equal(usedOf({ CL: 1, SL: 1, UL: 1, A: 1, AD: 1 }), 6);
  assert.equal(usedOf({ AD: 3 }), 6);
  assert.equal(usedOf({ A: 3 }), 3, 'a plain absence is still one');
});

/*
 * v2.57.3 - "employee leave balance report me bhi same karo". The report's
 * screen showed the Leave tab's register; its Download still handed over the
 * old CL/SL/PL quota file. On the rule the file is the same register.
 */
test("the leave balance file is the Leave tab's register, figure for figure", async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF-file' })).body;
  const other = (await call('POST', '/api/companies', { name: 'Elsewhere' })).body;
  const emp = (await call('POST', '/api/employees', { company_id: company.id, name: 'File Person', monthly_salary: 26000 })).body;
  await call('POST', '/api/employees', { company_id: other.id, name: 'Not In This Company', monthly_salary: 20000 });
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 20 });
  const got = (await call('GET', '/api/periods')).body;
  const periods = Array.isArray(got) ? got : got.periods;
  const list = periods.periods || periods;
  const period = (list.find((p) => p.year === 2026 && p.month === 11) || (await call('POST', '/api/periods', { year: 2026, month: 11 })).body).id;
  await call('GET', `/api/periods/${period}/payroll`);
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [
      { employee_id: emp.id, day: 9, code: 'A', approved: true },
      { employee_id: emp.id, day: 10, code: 'CL' },
      { employee_id: emp.id, day: 11, code: 'HF' },
    ],
  });
  const reg = (await call('GET', '/api/leave?year=2026')).body.rows.find((r) => r.employee_id === emp.id);
  const res = await fetch(`${base}/api/leave.csv?year=2026&company_id=${company.id}`);
  assert.equal(res.status, 200);
  const text = (await res.text()).replace(/^﻿/, '');
  const [head, ...lines] = text.trim().split('\n');
  // v2.57.54: one Leave column, as the screen has it.
  assert.match(head, /Department,Leave,Absent,No approval \(AD counts 2\),Used,Left of 20,Half day/);
  assert.doesNotMatch(head, /allowed|PL/, 'not the old quota file');
  const mine = lines.find((l) => l.includes('File Person'));
  assert.ok(mine, 'the person is in the file');
  assert.ok(!lines.some((l) => l.includes('Not In This Company')), 'the company filter narrows the file');
  const cells = mine.split(',');
  const at = (name) => cells[head.split(',').indexOf(name)];
  assert.equal(Number(at('Leave')), reg.yearly.CL + reg.yearly.SL + (reg.yearly.off.UL || 0));
  assert.equal(Number(at('Absent')), reg.yearly.off.A);
  assert.equal(Number(at('Used')), reg.yearly.used);
  assert.equal(Number(at('Left of 20')), reg.yearly.left);
  assert.equal(Number(at('Half day (not counted)')), reg.yearly.off.HF);
});

/*
 * v2.57.4 - "leave application status report me bhi same karo". Each
 * application carries the Leave tab's yearly figure - left now and left after
 * - the very one the approval queue shows beside its Approve button.
 */
test('the application status report shows the same yearly balance the approval queue does', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF-apps' })).body;
  const emp = (await call('POST', '/api/employees', { company_id: company.id, name: 'Applies Often', monthly_salary: 26000 })).body;
  await call('PUT', '/api/leave/policy', { on: true, from: '2026-11', yearly_limit: 20 });
  const list = (await call('GET', '/api/periods')).body;
  const period = ((list.periods || list).find((p) => p.year === 2026 && p.month === 11)).id;
  await call('GET', `/api/periods/${period}/payroll`);
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [{ employee_id: emp.id, day: 2, code: 'A', approved: true }],
  });
  const asked = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: period, day: 24, to_day: 26, kind: 'leave', code: 'CL', reason: 'wedding',
  });
  assert.ok(asked.status < 300, JSON.stringify(asked.body));
  const wfh = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: period, day: 27, kind: 'remote', reason: 'plumber',
  });
  assert.ok(wfh.status < 300, JSON.stringify(wfh.body));

  const report = (await call('GET', `/api/leave/applications?period_id=${period}&company_id=${company.id}`)).body;
  const cl = report.lines.find((l) => l.employee_id === emp.id && l.mark === 'CL');
  // One absence used; three days asked for.
  assert.equal(cl.limit, 20);
  assert.equal(cl.left_now, 19);
  assert.equal(cl.left_after, 16);
  const queue = (await call('GET', `/api/attendance/requests?period_id=${period}`)).body;
  const same = (queue.requests || queue).find((r) => r.id === cl.id);
  assert.equal(same.leave_balance.left, cl.left_now, 'the report and the Approve button read one figure');
  assert.equal(same.leave_balance.after, cl.left_after);
  // Working from home does not count towards the limit: a dash, never 0.
  const home = report.lines.find((l) => l.employee_id === emp.id && l.mark !== 'CL');
  assert.equal(home.left_now, null);
  assert.equal(home.left_after, null);
});

test('the leave bonus register carries the Leave tab figure beside the bonus count, and the bonus does not move', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF Bonus' })).body;
  const emp = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Kiran Bonus', monthly_salary: 30000, joined_on: '2020-01-01',
  })).body;
  const got = (await call('GET', '/api/periods')).body;
  const periods = Array.isArray(got) ? got : got.periods;
  const period = (periods.find((p) => p.year === 2026 && p.month === 11) || {}).id;
  assert.ok(period, 'the November month from the first test');
  await call('GET', `/api/periods/${period}/payroll`);
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [
      { employee_id: emp.id, day: 2, code: 'CL' },
      { employee_id: emp.id, day: 3, code: 'SL' },
      { employee_id: emp.id, day: 4, code: 'AD' },
      { employee_id: emp.id, day: 5, code: 'HF' },
      { employee_id: emp.id, day: 6, code: 'P' },
    ],
  });
  const bonus = await call('GET', '/api/leave/bonus-year/2026');
  assert.equal(bonus.status, 200);
  const line = bonus.body.lines.find((l) => l.employee_id === emp.id);
  // The contract's count: CL 1 + SL 1 + AD 2 + HF 1/2 = 4.5 - unchanged by this release.
  assert.equal(line.leaves, 4.5);
  assert.equal(line.amount, Math.round((20 * 30000) / 30));
  // The Leave tab's own figure: CL 1 + SL 1 + AD 2, the half day shown and not counted.
  const reg = (await call('GET', '/api/leave?year=2026')).body.rows.find((r) => r.employee_id === emp.id);
  assert.deepEqual(line.leave_tab, {
    CL: 1, SL: 1, UL: 0, A: 0, AD: 1, HF: 1, used: reg.yearly.used, left: reg.yearly.left, limit: 20,
  });
  assert.equal(line.leave_tab.used, 4);
});

test('the register screen shows the Leave tab column and says why the two counts differ', () => {
  const screen = fs.readFileSync(new URL('../../frontend/src/components/LeaveBonus.jsx', import.meta.url), 'utf8');
  assert.match(screen, /Leave tab<\/th>/);
  assert.match(screen, /They answer different questions/);
  assert.match(screen, /'Leave tab Used', 'tab_used'/);
});

test('everybody who has left is off the bonus register, marks or not, and named', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF Gone' })).body;
  const gone = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Long Gone', monthly_salary: 20000, joined_on: '2019-01-01',
  })).body;
  const leftMidYear = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Left In November', monthly_salary: 20000, joined_on: '2019-01-01',
  })).body;
  const got = (await call('GET', '/api/periods')).body;
  const periods = Array.isArray(got) ? got : got.periods;
  const period = periods.find((p) => p.year === 2026 && p.month === 11).id;
  await call('GET', `/api/periods/${period}/payroll`);
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [{ employee_id: leftMidYear.id, day: 2, code: 'P' }],
  });
  assert.equal((await call('PATCH', `/api/employees/${gone.id}`, { active: 0 })).status, 200);
  assert.equal((await call('PATCH', `/api/employees/${leftMidYear.id}`, { active: 0 })).status, 200);

  const bonus = (await call('GET', `/api/leave/bonus-year/2026?company_id=${company.id}`)).body;
  const names = bonus.lines.map((l) => l.name);
  assert.ok(!names.includes('Long Gone'), 'gone long ago, nothing in the year: not listed');
  assert.ok(!names.includes('Left In November'), 'worked part of the year and left: still off');
  assert.deepEqual([...bonus.left_off].sort(), ['Left In November', 'Long Gone']);
});

test('the year-end report reads the Leave tab register and nothing lapses into a carry or a payment', async () => {
  const screen = fs.readFileSync(new URL('../../frontend/src/components/LeaveYearEnd.jsx', import.meta.url), 'utf8');
  assert.match(screen, /api\s*\.get\(`\/leave\?year=\$\{year\}`\)/, 'reads the Leave tab register');
  assert.match(screen, /lapses/);
  // It posts nothing on the rule path: the only posts are the old carry-forward's.
  const rulePart = screen.slice(screen.indexOf('function RuleYearEnd'), screen.indexOf('function CarryForward'));
  assert.doesNotMatch(rulePart, /api\.post/);
  const reg = (await call('GET', '/api/leave?year=2026')).body;
  assert.equal(reg.policy.on, true);
  for (const r of reg.rows) assert.equal(r.yearly.left, r.yearly.limit - r.yearly.used);
});

test('somebody whose leaving date has passed is off the leave balance register, and named', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF Balance Gone' })).body;
  const stays = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Still Here', monthly_salary: 20000, joined_on: '2019-01-01',
  })).body;
  const gone = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Left Last Week', monthly_salary: 20000, joined_on: '2019-01-01',
  })).body;
  const notice = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Serving Notice', monthly_salary: 20000, joined_on: '2019-01-01',
  })).body;
  // The record still reads active - the date passed after it was typed.
  assert.equal((await call('PATCH', `/api/employees/${gone.id}`, { left_on: '2026-11-20', active: 1 })).status, 200);
  assert.equal((await call('PATCH', `/api/employees/${notice.id}`, { left_on: '2099-01-31' })).status, 200);

  const reg = (await call('GET', '/api/leave?year=2026')).body;
  const names = reg.rows.map((r) => r.name);
  assert.ok(names.includes('Still Here'));
  assert.ok(names.includes('Serving Notice'), 'a leaving date still to come keeps them on');
  assert.ok(!names.includes('Left Last Week'));
  assert.ok(reg.left_off.some((p) => p.name === 'Left Last Week' && p.company_id === company.id));

  const balances = (await call('GET', `/api/leave/balances?year=2026&company_id=${company.id}`)).body;
  assert.deepEqual(balances.rows.map((r) => r.name).sort(), ['Serving Notice', 'Still Here']);
  assert.deepEqual(balances.left_off.map((p) => p.name), ['Left Last Week']);
  assert.ok(stays.id);
});

test('the leave ledger report offers no leaver among its names, and says who it left out', () => {
  const src = fs.readFileSync(new URL('../../frontend/src/components/Reports.jsx', import.meta.url), 'utf8');
  const start = src.indexOf("'leave-ledger': () =>");
  const panel = src.slice(start, src.indexOf("'leave-year-end'", start));
  assert.ok(start > 0 && panel.length > 0);
  assert.match(panel, /\.filter\(\(e\) => !hasLeft\(e, today\)\)/, 'the chips are the people still here');
  assert.match(panel, /not listed/, 'the leavers are named, not silently dropped');
  assert.doesNotMatch(panel, /e\.active !== 0/, 'the old switched-off-only test is gone');
  assert.match(src, /import \{ hasLeft[^}]*\} from '\.\.\/\.\.\/\.\.\/shared\/leaveRegister\.js'/);
});

test('an application from somebody who has left is off the application status report, and named', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF-apps-gone' })).body;
  const stays = (await call('POST', '/api/employees', { company_id: company.id, name: 'Still Applying', monthly_salary: 26000 })).body;
  const gone = (await call('POST', '/api/employees', { company_id: company.id, name: 'Applied Then Left', monthly_salary: 26000 })).body;
  const list = (await call('GET', '/api/periods')).body;
  const period = ((list.periods || list).find((p) => p.year === 2026 && p.month === 11)).id;
  for (const emp of [stays, gone]) {
    const asked = await call('POST', '/api/attendance/requests', {
      employee_id: emp.id, period_id: period, day: 25, kind: 'remote', reason: 'home',
    });
    assert.ok(asked.status < 300, JSON.stringify(asked.body));
  }
  assert.equal((await call('PATCH', `/api/employees/${gone.id}`, { left_on: '2026-11-20', active: 1 })).status, 200);

  const report = (await call('GET', `/api/leave/applications?period_id=${period}&company_id=${company.id}`)).body;
  const names = report.lines.map((l) => l.name);
  assert.ok(names.includes('Still Applying'));
  assert.ok(!names.includes('Applied Then Left'));
  assert.deepEqual(report.left_off.map((p) => p.name), ['Applied Then Left']);
  // The request itself is not deleted: the approval queue still holds it.
  const queue = (await call('GET', `/api/attendance/requests?period_id=${period}`)).body;
  assert.ok((queue.requests || queue).some((r) => r.employee_id === gone.id));
});

test('the year end leaves out anybody who has left - on the preview, on the post and on the rule screen - and names them', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF Year End Gone' })).body;
  const stays = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Carries On', monthly_salary: 20000, joined_on: '2019-01-01', pl_quota: 12,
  })).body;
  const gone = (await call('POST', '/api/employees', {
    company_id: company.id, name: 'Gone Before Year End', monthly_salary: 20000, joined_on: '2019-01-01', pl_quota: 12,
  })).body;
  assert.equal((await call('PATCH', `/api/employees/${gone.id}`, { left_on: '2026-11-20', active: 1 })).status, 200);

  const plan = (await call('GET', `/api/leave/year-end/2026?company_id=${company.id}`)).body;
  assert.ok(!plan.rows.some((r) => r.employee_id === gone.id), 'a leaver is not on the plan');
  assert.ok(plan.rows.some((r) => r.employee_id === stays.id), 'somebody still here is');
  assert.deepEqual(plan.left_off.map((p) => p.name), ['Gone Before Year End']);

  const posted = (await call('POST', '/api/leave/year-end/2026', { company_id: company.id })).body;
  assert.ok(!posted.plan.rows.some((r) => r.employee_id === gone.id), 'nothing is posted to a leaver');

  const screen = fs.readFileSync(new URL('../../frontend/src/components/LeaveYearEnd.jsx', import.meta.url), 'utf8');
  assert.match(screen, /<LeftOffNote people=\{leftOff\} \/>/, 'the rule screen names them');
  assert.match(screen, /<LeftOffNote people=\{plan\.left_off\} \/>/, 'the carry-forward plan names them');
});

test('every leave register says on screen AND on paper who has left and is not listed', () => {
  const read = (f) => fs.readFileSync(new URL(`../../frontend/src/components/${f}`, import.meta.url), 'utf8');
  const yearly = read('LeaveYearly.jsx');
  // All three prints of the Leave tab register (whole year, month by month, one month) carry the count.
  assert.equal((yearly.match(/leftOffMeta\(leftOff\)/g) || []).length, 3);
  const leave = read('Leave.jsx');
  assert.match(leave, /<LeftOffNote people=\{leftOff\} \/>/, 'the older per-type register names them too');
  assert.match(leave, /leftOffMeta\(leftOff\)/, 'and its print says so');
  assert.match(read('LeaveRegister.jsx'), /leftOffMeta\(leftOff\)/, 'the LOP print says so');
  assert.match(read('LeaveBonus.jsx'), /leftOffMeta\(data\.left_off\)/, 'the printed bonus register says so');
  assert.doesNotMatch(read('LeaveReports.jsx'), /monthly leave register and the LOP report still show them/,
    'a stale sentence - both have left leavers out since v2.57.10/11');
});

test('the Employee box offers nobody who has left on a LEAVE report, and keeps them everywhere else', () => {
  const read = (f) => fs.readFileSync(new URL(`../../frontend/src/components/${f}`, import.meta.url), 'utf8');
  const box = read('ReportFilters.jsx');
  // Since v2.57.21 the rule lives in dropsLeavers(): every leave report, plus the absent / present register.
  assert.match(box, /return report\?\.category === 'leave' \|\| LEAVER_FREE\.has\(report\?\.id\);/);
  assert.match(box, /const dropLeft = dropsLeavers\(report\);/);
  assert.match(box, /\.filter\(\(e\) => !dropLeft \|\| !hasLeft\(e, today\)\)/);
  const reports = read('Reports.jsx');
  // A leaver picked on another report is let go on arriving at a leave one.
  assert.match(reports, /if \(picked && hasLeft\(picked, todayIso\(\)\)\) setFilters/);
  assert.doesNotMatch(reports, /Their ledger still opens from the Employee box/, 'the old promise is gone');
});

test('the absent / present report leaves out anybody who has left, names them, and the payroll keeps them', async () => {
  const src = fs.readFileSync(new URL('../../frontend/src/components/AttendanceReport.jsx', import.meta.url), 'utf8');
  assert.match(src, /rows: payroll\.rows\.filter\(\(r\) => !hasLeft\(r, today\)\)/, 'the report narrows its own copy');
  assert.match(src, /attendanceSummary\(kept\)/);
  assert.match(src, /attendanceDaywise\(kept\)/);
  assert.match(src, /<LeftOffNote people=\{leftOff\} \/>/);
  assert.equal((src.match(/leftOffMeta\(leftOff\)/g) || []).length, 2, 'both prints say so');
  const box = fs.readFileSync(new URL('../../frontend/src/components/ReportFilters.jsx', import.meta.url), 'utf8');
  assert.match(box, /new Set\(\['attendance-register', 'attendance-percent'[^\]]*\]\)/);

  // The rows the report reads still carry what hasLeft needs - and the month keeps the leaver.
  const company = (await call('POST', '/api/companies', { name: 'BNF Attendance Gone' })).body;
  const gone = (await call('POST', '/api/employees', { company_id: company.id, name: 'Left Attendance', monthly_salary: 20000 })).body;
  const list = (await call('GET', '/api/periods')).body;
  const period = ((list.periods || list).find((p) => p.year === 2026 && p.month === 11)).id;
  await call('GET', `/api/periods/${period}/payroll`);
  assert.equal((await call('PATCH', `/api/employees/${gone.id}`, { left_on: '2026-11-12', active: 1 })).status, 200);
  const payroll = (await call('GET', `/api/periods/${period}/payroll?sync=false&company_id=${company.id}`)).body;
  const row = payroll.rows.find((r) => r.employee_id === gone.id);
  assert.ok(row, 'still on the month: they are owed for the days they worked');
  assert.equal(row.left_on, '2026-11-12');
  const { hasLeft } = await import('../../shared/leaveRegister.js');
  assert.equal(hasLeft(row, '2026-11-30'), true);
});
