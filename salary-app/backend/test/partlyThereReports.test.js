/**
 * The "Partly there" reports, made into reports (v2.55.0). Dinesh: "partly
 * wale sare report baki he abhi" and "data view hi nahi ho rahe".
 *
 * The builders ASSEMBLE: every money figure must be the one calculateRow
 * gives, so a report and a payslip cannot disagree.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { calculateRow } from '../../shared/calc.js';
import {
  absenteeism,
  bankRegister,
  cashRegister,
  cellText,
  dailyAttendance,
  damagedOrMissing,
  employeeCost,
  joiners,
  lateOrEarly,
  leavers,
  loanOutstanding,
  loanRegister,
  monthOnMonth,
  movement,
  overtime,
  payrollTrend,
  ptStatement,
  sundayHolidayPay,
  totalsOf,
  verificationRound,
} from '../../shared/moreReports.js';
import { REPORTS } from '../../shared/reportCatalog.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (p) => fs.readFileSync(path.join(here, '..', '..', p), 'utf8');

const period = { id: 1, year: 2026, month: 11, label: 'November 2026', hours_per_day: 9, late_policy: 'hours' };
const P = (in_time = '09:30', out_time = '18:30') => ({ code: 'P', in_time, out_time });
const row = (over = {}) => ({
  employee_id: 1,
  employee_name: 'Amit Shah',
  employee_code: 'E1',
  company_name: 'BNF',
  department: 'Accounts',
  salary: 26000,
  payment_mode: 'Bank',
  bank_account: '123',
  ifsc: 'HDFC0001',
  attendance: { 2: P('09:55'), 3: P('09:30', '17:30'), 4: 'A', 5: 'SP', 6: 'HP' },
  ...over,
});
const payroll = (rows) => ({ period, rows });

test('every report the catalogue lists is built now - nothing is "partly there"', () => {
  assert.equal(REPORTS.filter((r) => r.status === 'partial').length, 0);
});

test('every new panel id the catalogue points at is drawn by the Reports screen', () => {
  const reports = read('frontend/src/components/Reports.jsx');
  for (const r of REPORTS.filter((x) => x.at === `panel:${x.id}`)) {
    assert.ok(
      reports.includes(`'${r.id}': () =>`) || reports.includes(`${r.id}: () =>`),
      `${r.id} has no panel`
    );
  }
});

test('a download-only report now shows its data on the screen', () => {
  const reports = read('frontend/src/components/Reports.jsx');
  assert.ok(reports.includes('<CsvView'), 'file reports draw through CsvView');
  assert.ok(!reports.includes('Downloads as a CSV, which opens in Excel'), 'no more "download only" sentence');
});

test('daily attendance: one day, everybody, with the mark and the clock', () => {
  const out = dailyAttendance(payroll([row(), row({ employee_id: 2, employee_name: 'Riya', attendance: {} })]), 2);
  const amit = out.rows.find((r) => r.name === 'Amit Shah');
  assert.equal(amit.mark, 'P');
  assert.equal(amit.in_time, '09:55');
  assert.equal(amit.late, 25);
  const riya = out.rows.find((r) => r.name === 'Riya');
  assert.equal(riya.what, 'Not marked');
  assert.equal(riya.worked, null, 'nobody clocked is not nought hours');
});

test('a Sunday or holiday worked shows as the grid shows it', () => {
  const out = dailyAttendance(payroll([row()]), 5);
  assert.equal(out.rows[0].mark, 'S');
});

test('late coming and early leaving are judged by the rule the sheet charges from', () => {
  const late = lateOrEarly(payroll([row()]), 'late');
  assert.equal(late.rows.length, 1);
  assert.equal(late.rows[0].days, 1);
  assert.equal(late.rows[0].minutes, 25);
  assert.match(late.rows[0].which, /^2 \(25m\)$/);
  const early = lateOrEarly(payroll([row()]), 'early');
  assert.equal(early.rows[0].minutes, 60);
  const clean = lateOrEarly(payroll([row({ attendance: { 2: P() } })]), 'late');
  assert.equal(clean.rows.length, 0, 'a clean month is not a line');
});

test('overtime pays what the payslip pays', () => {
  const r = row({ attendance: { 2: { code: 'P', in_time: '09:30', out_time: '20:30', minutes: 120 } } });
  const out = overtime(payroll([r]));
  const calc = calculateRow(r, period, r.attendance);
  assert.equal(out.rows[0].ot_salary, calc.ot_salary);
  assert.ok(out.rows[0].ot_salary > 0);
});

test('Sunday and holiday work are split, and add up to the register', () => {
  const r = row();
  const out = sundayHolidayPay(payroll([r]));
  const calc = calculateRow(r, period, r.attendance);
  const line = out.rows[0];
  assert.equal(line.sunday_dates, '5');
  assert.equal(line.holiday_dates, '6');
  assert.equal(line.sunday_amount + line.holiday_amount, Math.round(calc.sunday_salary));
  const holidayOnly = sundayHolidayPay(payroll([r, row({ employee_id: 2, attendance: { 5: 'SP' } })]), { only: 'holiday' });
  assert.equal(holidayOnly.rows.length, 1, 'somebody with only Sundays is not on the holiday register');
});

test('a typed Sunday amount is shown, and its split is not guessed', () => {
  const out = sundayHolidayPay(payroll([row({ sunday_salary_override: 500 })]));
  assert.equal(out.rows[0].total, 500);
  assert.equal(out.rows[0].sunday_amount, null);
});

test('bank and cash registers split on the payment mode and carry the net', () => {
  const rows = [row(), row({ employee_id: 2, employee_name: 'Cash Kumar', payment_mode: 'Cash' }), row({ employee_id: 3, employee_name: 'No Account', bank_account: '' })];
  const bank = bankRegister(payroll(rows));
  const cash = cashRegister(payroll(rows));
  assert.equal(bank.rows.length, 2);
  assert.equal(cash.rows.length, 1);
  assert.equal(cash.rows[0].name, 'Cash Kumar');
  assert.equal(cash.rows[0].net, calculateRow(rows[1], period, rows[1].attendance).net_salary);
  assert.equal(bank.rows.find((r) => r.name === 'No Account').check, 'Account or IFSC missing');
});

test('month on month says what moved', () => {
  const before = payroll([row({ attendance: {} }), row({ employee_id: 9, employee_name: 'Gone' })]);
  before.period = { ...period, id: 0, month: 10, label: 'October 2026' };
  const now = payroll([row({ salary: 28000 }), row({ employee_id: 5, employee_name: 'New' })]);
  const out = monthOnMonth(now, before);
  const amit = out.rows.find((r) => r.name === 'Amit Shah');
  assert.match(amit.why, /salary 26000 → 28000/);
  assert.match(amit.why, /absent/);
  assert.equal(out.rows.find((r) => r.name === 'New').why, 'new this month');
  assert.equal(out.rows.find((r) => r.name === 'Gone').why, 'not on this month');
});

test('payroll by month and absenteeism read each month as calculated', () => {
  const oct = { period: { ...period, label: 'Oct' }, rows: [row({ attendance: {} })] };
  const nov = payroll([row()]);
  const trend = payrollTrend([oct, nov]);
  assert.equal(trend.rows.length, 2);
  assert.equal(trend.rows[0].change, null);
  assert.equal(trend.rows[1].net, calculateRow(nov.rows[0], period, nov.rows[0].attendance).net_salary);
  const abs = absenteeism([oct, nov]);
  assert.equal(abs.rows[0].m0, 0);
  assert.equal(abs.rows[0].m1, 1);
  assert.equal(abs.rows[0].total, 1);
});

test('PT statement adds up to the PT deducted', () => {
  const rows = [row(), row({ employee_id: 2, salary: 9000 })];
  const out = ptStatement(payroll(rows));
  const pt = rows.reduce((t, r) => t + calculateRow(r, period, r.attendance).pt, 0);
  assert.equal(out.rows.reduce((t, r) => t + r.amount, 0), pt);
  assert.equal(out.rows.reduce((t, r) => t + r.people, 0), 2);
});

test('employee cost is gross plus the employer’s own share and the Sunday register', () => {
  const r = row({ pf: 1800, pf_mode: 'auto', esi_mode: 'auto' });
  const c = calculateRow(r, period, r.attendance);
  const out = employeeCost(payroll([r])).rows[0];
  assert.equal(out.ctc, c.gross_salary + (c.pf_employer_cost || c.pf_employer) + c.esi_employer + c.sunday_salary);
});

test('joiners, leavers and movement read the dates on the record', () => {
  const staff = [
    { id: 1, name: 'A', joined_on: '2026-11-03', active: 1 },
    { id: 2, name: 'B', joined_on: '2025-01-01', left_on: '2026-11-20', active: 0 },
    { id: 3, name: 'C', joined_on: '2026-10-01', active: 1 },
  ];
  assert.deepEqual(joiners(staff, { from: '2026-11-01', to: '2026-11-30' }).rows.map((r) => r.name), ['A']);
  const left = leavers(staff, [{ employee_id: 2, type: 'resigned', reason: 'moved city', settled_on: null }], { from: '2026-11-01' });
  assert.equal(left.rows.length, 1);
  assert.equal(left.rows[0].reason, 'moved city');
  assert.equal(left.rows[0].settled, 'Not settled');
  const nov = movement(staff, { from: '2026-11-01', to: '2026-11-30' }).rows[0];
  assert.equal(nov.joined, 1);
  assert.equal(nov.left, 1);
});

test('loans and advances are told apart, and outstanding is aged', () => {
  const settlement = {
    running: [
      { loan_id: 1, name: 'A', kind: 'loan', amount: 10000, repaid: 2000, outstanding: 8000, given_on: '2026-01-10', status: 'active' },
      { loan_id: 2, name: 'B', kind: 'advance', amount: 3000, repaid: 0, outstanding: 3000, given_on: '2026-11-01', status: 'held' },
    ],
    closed: [{ loan_id: 3, name: 'C', kind: 'loan', amount: 500, repaid: 500, outstanding: 0, closed: true }],
  };
  assert.equal(loanRegister(settlement).rows.length, 3);
  assert.deepEqual(loanRegister(settlement, { kind: 'advance' }).rows.map((r) => r.name), ['B']);
  const out = loanOutstanding(settlement, '2026-11-28');
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[0].age, '6–12 months');
  assert.equal(out.rows[1].status, 'Held');
});

test('a stock take keeps "not checked" apart from "not found"', () => {
  const out = verificationRound([
    { code: 'A1', verified_found: 1 },
    { code: 'A2', verified_found: 0 },
    { code: 'A3', verified_found: null },
  ]);
  assert.deepEqual(out.rows.map((r) => r.verdict), ['Found', 'Not found', 'Not checked']);
});

test('damaged or missing lists only those, and names the ones with no note', () => {
  const out = damagedOrMissing([
    { code: 'A1', state: 'damaged', state_note: 'screen cracked' },
    { code: 'A2', state: 'missing' },
    { code: 'A3', state: 'damaged', written_off_on: '2026-01-01' },
    { code: 'A4' },
  ]);
  assert.deepEqual(out.rows.map((r) => r.code), ['A1', 'A2']);
  assert.match(out.notes[0], /1 with no note/);
});

test('totals add only the figures, and an unknown reads as a dash', () => {
  const cols = [['Name', 'name'], ['Days', 'days', 'num'], ['Pay', 'pay', 'money']];
  assert.deepEqual(totalsOf(cols, [{ days: 2, pay: 100 }, { days: 1, pay: null }]), { days: 3, pay: 100 });
  assert.equal(cellText(null, 'mins'), '—');
  assert.equal(cellText(125, 'mins'), '2h 05m');
  assert.equal(cellText(150000, 'money'), '1,50,000');
});

test('a blank day on the grid says what it does, and never "counted as worked" (v2.55.2)', () => {
  const grid = read('frontend/src/components/Attendance.jsx');
  assert.ok(!grid.includes('counted as worked'), 'the old wording read as Sunday pay');
  assert.ok(grid.includes('their weekly off: nothing extra paid, nothing cut'));
  assert.ok(grid.includes('paid as a normal day until marked'));
  assert.ok(grid.includes('this day has not come yet'));
});

test('every paid holiday has a column on the Sunday register, worked or not (v2.55.3)', () => {
  const reg = read('frontend/src/components/SundayRegister.jsx');
  assert.ok(/code === 'PH' \|\| code === 'HP'/.test(reg), 'a day anybody carries PH or HP is a holiday column');
  assert.ok(reg.includes('new Set(holidayDays)'), 'the holiday days seed the columns');
  assert.ok(reg.includes('a Sunday or a paid holiday as an ordinary day'));
});

test('the employee login shows their own leave month by month, behind a button (v2.55.5)', () => {
  const my = read('frontend/src/components/MyPage.jsx');
  assert.ok(/<MyLeaveMonths yearly=\{leave\.balance\.yearly\}/.test(my));
  assert.ok(my.includes("'Month by month'"), 'closed until pressed');
  assert.ok(my.includes('usedOf(line)'), 'counted by the same rule as the limit');
});

test('a manager sees their team’s leave month by month, behind a button (v2.55.6)', () => {
  const my = read('frontend/src/components/MyPage.jsx');
  assert.ok(/<TeamLeaveMonths team=\{team\}/.test(my));
  const team = my.slice(my.indexOf('function TeamLeaveMonths'));
  assert.ok(team.includes('usedOf(line)'), 'the same rule as the limit');
  assert.ok(!/salary|net_|gross/.test(team), 'leave only, never pay');
});

test('the month-by-month leave prints, for the employee and for the manager (v2.55.7)', () => {
  const my = read('frontend/src/components/MyPage.jsx');
  const own = my.slice(my.indexOf('function MyLeaveMonths'), my.indexOf('function TeamLeaveMonths'));
  const team = my.slice(my.indexOf('function TeamLeaveMonths'));
  assert.ok(own.includes('printReport({'), 'the employee can print their own');
  assert.ok(team.includes('printReport({'), 'the manager can print the team');
  assert.ok(read('frontend/src/components/LeaveYearly.jsx').includes("title: 'Leave register — month by month'"), 'the office prints the months view');
});
