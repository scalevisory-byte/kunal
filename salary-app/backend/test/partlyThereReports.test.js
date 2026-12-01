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

test('the holiday working register says why it is empty, and names holidays people came in on that are still PH', async () => {
  const { sundayHolidayPay } = await import('../../shared/moreReports.js');
  const period = { year: 2026, month: 11, hours_per_day: 9 };
  const built = sundayHolidayPay(
    {
      period,
      rows: [
        { employee_id: 1, employee_name: 'Came In', salary: 26000, attendance: { 8: { code: 'PH', in_time: '10:00', out_time: '18:00' } } },
        { employee_id: 2, employee_name: 'Stayed Home', salary: 26000, attendance: { 8: { code: 'PH' } } },
      ],
    },
    { only: 'holiday' }
  );
  // "blank aa raha he": somebody who came in on a PH day is listed, not hidden.
  assert.deepEqual(built.rows.map((r) => [r.name, r.unsettled_dates]), [['Came In', '8']]);
  assert.ok(built.notes.some((n) => /still marked PH/.test(n)));
  // A holiday taken off is still not listed - it costs nothing.
  const none = sundayHolidayPay({ period, rows: [{ employee_id: 3, employee_name: 'X', salary: 1, attendance: { 2: { code: 'P' } } }] }, { only: 'holiday' });
  assert.equal(none.rows.length, 0);
  assert.ok(none.notes.some((n) => /No paid holiday is marked/.test(n)));
});

test('Reports → Salary slip shows the slips themselves, from the one Payslip', () => {
  const read = (rel) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf8');
  // "salary slip yaha nahi dikha raha he": it was a pointer to another tab.
  const reports = read('../../frontend/src/components/Reports.jsx');
  assert.match(reports, /payslip: \(\) => \(shown \? <SlipReport payroll=\{shown\} \/> : null\)/);
  const slip = read('../../frontend/src/components/SlipReport.jsx');
  assert.match(slip, /import Payslip, \{ slipFor \} from '\.\/Payslip\.jsx'/);
  assert.match(slip, /printSlips\(/);
  assert.ok(!/function Payslip/.test(slip), 'no second slip of its own');
});

test('the salary register is ONE column list for the Excel and the CSV, with no Sunday', () => {
  const read = (rel) => fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), rel), 'utf8');
  const wb = read('../../shared/workbook.js');
  assert.ok(!/head: 'Sunday'/.test(wb), 'Sunday is shown only on the Sunday tab');
  const route = read('../src/routes/reports.js');
  assert.match(route, /\.\.\.CALC_COLUMNS/);
  assert.ok(!/\['Sunday', 'sundays_worked'\]/.test(route), 'no second hand-written list');
});

test('the monthly leave register follows the month\'s rule and lists absences too', async () => {
  const { leaveRegister } = await import('../../shared/leaveRegister.js');
  // "yaha pe bhi sari absent leave nahi aa rahi": somebody absent and nothing
  // else was not listed, and a CL on an unpaid-leave month read as paid.
  const rows = [
    { employee_id: 1, employee_name: 'Barsha', per_day: 577, attendance: { 3: 'CL', 4: 'CL' } },
    { employee_id: 2, employee_name: 'Anish', per_day: 1730, attendance: { 3: 'A', 4: 'A', 5: 'HF', 6: 'AD' } },
    { employee_id: 3, employee_name: 'Present', per_day: 600, attendance: { 3: 'P' } },
  ];
  const unpaidMonth = leaveRegister(rows, { leave_unpaid: 1 });
  const barsha = unpaidMonth.lines.find((l) => l.employee_name === 'Barsha');
  assert.equal(barsha.paid_days, 0, 'CL is unpaid on a month that runs the 20-a-year rule');
  assert.equal(barsha.unpaid_days, 2);
  assert.equal(barsha.paid_amount, 0);
  const anish = unpaidMonth.lines.find((l) => l.employee_name === 'Anish');
  assert.ok(anish, 'somebody only absent is listed');
  assert.equal(anish.absent_days, 4.5, 'A + A + HF (half) + AD (two)');
  assert.ok(!unpaidMonth.lines.some((l) => l.employee_name === 'Present'));
  // On a month without the rule, CL is still paid leave.
  const paidMonth = leaveRegister(rows, { leave_unpaid: 0 });
  assert.equal(paidMonth.lines.find((l) => l.employee_name === 'Barsha').paid_days, 2);
});

test('the leave balance report shows the yearly rule when it is on', () => {
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/src/components/LeaveReports.jsx'), 'utf8');
  assert.match(src, /if \(yearly\.policy\?\.on\)/);
  assert.match(src, /<LeaveYearly rows=\{own\}/);
});

test('no report is only a pointer to another tab any more', async () => {
  // "yaha pe bhi kuch nahi aa raha": settlement, leave ledger and year end
  // each said "it opens on the X tab" and showed nothing.
  const { REPORTS } = await import('../../shared/reportCatalog.js');
  const pointers = REPORTS.filter((r) => String(r.at || '').startsWith('tab:')).map((r) => r.id);
  assert.deepEqual(pointers, []);
  const src = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '../../frontend/src/components/Reports.jsx'), 'utf8');
  for (const id of ['settlement', "'leave-ledger'", "'leave-year-end'", "'leave-bonus-register'"]) assert.match(src, new RegExp(`\\n    ${id}: \\(\\) =>`), id);
});

test('daily attendance: a leaver is listed up to their last day and named, not listed, after it', () => {
  const y = period.year;
  const m = String(period.month).padStart(2, '0');
  const leaver = row({ employee_id: 3, employee_name: 'Left Midmonth', active: 0, left_on: `${y}-${m}-04`, attendance: { 2: P('09:30'), 4: P('09:30') } });
  const undated = row({ employee_id: 4, employee_name: 'Gone Undated', active: 0, attendance: { 2: P('09:30') } });
  const staff = row();
  // On their last day the leaver is still due in, so still listed.
  const onLast = dailyAttendance(payroll([staff, leaver, undated]), 4);
  assert.ok(onLast.rows.some((r) => r.name === 'Left Midmonth' || r.employee_name === 'Left Midmonth'));
  // The day after, they are off the list and named in a note.
  const after = dailyAttendance(payroll([staff, leaver, undated]), 5);
  const names = after.rows.map((r) => r.name || r.employee_name);
  assert.ok(!names.includes('Left Midmonth'));
  assert.ok(!names.includes('Gone Undated'));
  assert.ok(names.includes('Amit Shah'));
  assert.deepEqual(after.left_off.map((p) => p.name).sort(), ['Gone Undated', 'Left Midmonth']);
  assert.ok(after.notes.some((l) => /not listed: .*Left Midmonth \(left on /.test(l)));
  // Nobody gone: no note line at all.
  assert.ok(!dailyAttendance(payroll([staff]), 5).notes.some((l) => /not listed/.test(l)));
});

test('late coming leaves out people who have left and names them; without today nothing changes', () => {
  const late = { 2: P('10:30'), 3: P('10:15') };
  const staff = row({ attendance: late });
  const leaver = row({ employee_id: 5, employee_name: 'Left Late', active: 0, left_on: '2026-11-10', attendance: late });
  const out = lateOrEarly(payroll([staff, leaver]), 'late', { today: '2026-11-30' });
  const names = out.rows.map((r) => r.name || r.employee_name);
  assert.deepEqual(names, ['Amit Shah']);
  assert.deepEqual(out.left_off.map((p) => p.name), ['Left Late']);
  assert.ok(out.notes.some((l) => /1 who has left not listed: Left Late/.test(l)));
  // The summary and older callers pass no today, so they still count everybody.
  assert.equal(lateOrEarly(payroll([staff, leaver]), 'late').rows.length, 2);
  const src = read('frontend/src/components/PartReports.jsx');
  assert.match(src, /lateOrEarly\(payroll, kind, \{ today \}\)/, 'late and early both');
  const box = read('frontend/src/components/ReportFilters.jsx');
  assert.match(box, /'late-coming', 'early-leaving'/);
  assert.match(box, /'missing-punch'/);
  const early = { 2: P('09:30', '17:00') };
  const out2 = lateOrEarly(payroll([row({ attendance: early }), row({ employee_id: 6, employee_name: 'Left Early', active: 0, attendance: early })]), 'early', { today: '2026-11-30' });
  assert.deepEqual(out2.rows.map((r) => r.name || r.employee_name), ['Amit Shah']);
  assert.ok(out2.notes.some((l) => /not listed: Left Early/.test(l)));
});

test('asset groups: a type or subgroup chip has a remove button, and a group takes its empty types with it', () => {
  const src = read('frontend/src/components/people/AssetMasters.jsx');
  assert.equal((src.match(/className="chip-x"/g) || []).length, 2, 'types and subgroups both');
  assert.match(src, /disabled=\{Number\(t\.assets\) > 0\}/, 'a type still carrying assets cannot be removed');
  assert.match(src, /for \(const c of going\) await api\.del/);
  assert.match(src, /still carry assets — switch/);
  assert.match(read('frontend/src/styles.css'), /\.chip \.chip-x \{/);
});

test('missing punch leaves out people who have left, names them, and the print says so', () => {
  const src = read('frontend/src/components/MissingPunch.jsx');
  assert.match(src, /missingPunches\(\(payroll\.rows \|\| \[\]\)\.filter\(\(r\) => !hasLeft\(r, today\)\)/);
  assert.match(src, /<LeftOffNote people=\{leftOff\} \/>/);
  assert.match(src, /leftOffMeta\(leftOff\)/);
  assert.match(read('frontend/src/components/ReportFilters.jsx'), /'missing-punch'/);
});

test('the working hours register leaves out people who have left and names them, on screen and on paper', () => {
  const src = read('frontend/src/components/InOutRegister.jsx');
  assert.match(src, /rows: all\.filter\(\(r\) => !hasLeft\(r, today\)\)/);
  assert.match(src, /<LeftOffNote people=\{leftOff\} \/>/);
  assert.match(src, /meta: \[leftOffMeta\(leftOff\)\]\.filter\(Boolean\)/);
  assert.match(read('frontend/src/components/ReportFilters.jsx'), /'working-hours'/);
});

test('the asset register stacks brand and model so the second box cannot run into the serial column', () => {
  assert.match(read('frontend/src/components/people/Assets.jsx'), /<td className="brand-cell">/);
  assert.match(read('frontend/src/styles.css'), /td\.brand-cell \.cell-input \{ display: block;/);
});

test('overtime keeps a leaver it still pays overtime to, tagged, and names the leavers it pays nothing', () => {
  const ot = { 2: { code: 'P', in_time: '09:30', out_time: '20:30', minutes: 120 } };
  const staff = row({ attendance: ot });
  const leaverPaid = row({ employee_id: 7, employee_name: 'Left Overtime', active: 0, left_on: '2026-11-10', attendance: ot });
  const leaverNone = row({ employee_id: 8, employee_name: 'Left Nothing', active: 0, left_on: '2026-11-10', attendance: { 2: P() } });
  const out = overtime(payroll([staff, leaverPaid, leaverNone]), { today: '2026-11-30' });
  assert.deepEqual(out.rows.map((r) => r.name), ['Amit Shah', 'Left Overtime (left)']);
  assert.equal(out.rows[1].left, true);
  assert.ok(out.rows[1].ot_salary > 0, 'the overtime the payslip pays is still on the report');
  assert.deepEqual(out.left_off.map((p) => p.name), ['Left Nothing']);
  assert.ok(out.notes.some((l) => /1 who has left not listed .*: Left Nothing/.test(l)));
  assert.ok(out.notes.some((l) => /still pays them overtime: Left Overtime$/.test(l)));
  assert.equal(overtime(payroll([staff, leaverPaid, leaverNone])).rows.length, 2, 'no today, nothing dropped or tagged');
  assert.match(read('frontend/src/components/PartReports.jsx'), /overtime\(payroll, \{ today \}\)/);
  assert.match(read('frontend/src/components/ReportFilters.jsx'), /'overtime'[,\]]/);
});

test('Sunday and holiday payment leaves out people who have left and names them; the holiday register is unchanged', () => {
  const att = { 1: { code: 'SP', in_time: '09:30', out_time: '17:30' } };
  const staff = row({ attendance: att });
  const leaver = row({ employee_id: 8, employee_name: 'Left Sunday', active: 0, left_on: '2026-11-10', attendance: att });
  const out = sundayHolidayPay(payroll([staff, leaver]), { today: '2026-11-30' });
  assert.deepEqual(out.rows.map((r) => r.name || r.employee_name), ['Amit Shah']);
  assert.deepEqual(out.left_off.map((p) => p.name), ['Left Sunday']);
  assert.ok(out.notes.some((l) => /1 who has left not listed: Left Sunday/.test(l)));
  assert.equal(sundayHolidayPay(payroll([staff, leaver])).rows.length, 2, 'no today, nobody dropped');
  const src = read('frontend/src/components/PartReports.jsx');
  assert.match(src, /const today = todayIso\(\);\s*const built = useMemo\(\(\) => sundayHolidayPay\(payroll, \{ only, today \}\)/);
  assert.match(read('frontend/src/components/ReportFilters.jsx'), /'sunday-holiday-pay'[,\]]/);
});

test('the holiday working register leaves out people who have left and names them', () => {
  const att = { 4: { code: 'HP', in_time: '09:30', out_time: '17:30' } };
  const staff = row({ attendance: att });
  const leaver = row({ employee_id: 9, employee_name: 'Left Holiday', active: 0, left_on: '2026-11-10', attendance: att });
  const out = sundayHolidayPay(payroll([staff, leaver]), { only: 'holiday', today: '2026-11-30' });
  assert.deepEqual(out.rows.map((r) => r.name || r.employee_name), ['Amit Shah']);
  assert.ok(out.notes.some((l) => /1 who has left not listed: Left Holiday/.test(l)));
  assert.equal(sundayHolidayPay(payroll([staff, leaver]), { only: 'holiday' }).rows.length, 2, 'no today, nobody dropped');
  assert.match(read('frontend/src/components/ReportFilters.jsx'), /'holiday-register'[,\]]/);
});

test('the Sunday register drops leavers, but keeps one still owed Sunday pay', async () => {
  const { sundayLeavers } = await import('../../shared/sundayDuty.js');
  const today = '2026-11-30';
  const rows = [
    { employee_name: 'STAYS', active: 1, sunday_salary: 900, sunday_status: 'pending' },
    { employee_name: 'GONE PAID', active: 0, sunday_salary: 900, sunday_status: 'paid' },
    { employee_name: 'GONE OWED', active: 0, sunday_salary: 900, sunday_status: 'pending' },
    { employee_name: 'GONE DATED', left_on: '2026-11-10', sunday_salary: 0 },
  ];
  const { rows: kept, left_off } = sundayLeavers(rows, today);
  assert.deepEqual(kept.map((r) => r.employee_name), ['STAYS', 'GONE OWED']);
  assert.equal(kept[1].left, true);
  assert.equal(kept[1].sunday_salary, 900, 'pay untouched');
  assert.deepEqual(left_off.map((p) => p.name), ['GONE PAID', 'GONE DATED']);
  assert.equal(sundayLeavers(rows).rows.length, 4, 'no today, nothing dropped');
  const fs = await import('node:fs');
  const jsx = fs.readFileSync(new URL('../../frontend/src/components/SundayRegister.jsx', import.meta.url), 'utf8');
  assert.match(jsx, /sundayLeavers\(computed, today\)/);
  assert.match(jsx, /<LeftOffNote people=\{leavers\.left_off\}/);
  const route = fs.readFileSync(new URL('../src/routes/reports.js', import.meta.url), 'utf8');
  assert.match(route, /sundayLeavers\(payroll\.rows/);
  const filters = fs.readFileSync(new URL('../../frontend/src/components/ReportFilters.jsx', import.meta.url), 'utf8');
  assert.match(filters, /'sunday-register'[,\]]/);
});

test('the salary register drops leavers the month pays nothing, and keeps the ones it pays', async () => {
  const { salaryLeavers } = await import('../../shared/leaveRegister.js');
  const today = '2026-11-30';
  const rows = [
    { employee_name: 'STAYS', active: 1, final_payable: 26000, gross_salary: 26000 },
    { employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12', final_payable: 10000, gross_salary: 10000 },
    { employee_name: 'LEFT NOTHING', active: 0, final_payable: 0, gross_salary: 0 },
  ];
  const { rows: kept, left_off } = salaryLeavers(rows, today);
  assert.deepEqual(kept.map((r) => r.employee_name), ['STAYS', 'LEFT PAID']);
  assert.equal(kept[1].left, true);
  assert.equal(kept[1].final_payable, 10000, 'pay untouched');
  assert.deepEqual(left_off.map((p) => p.name), ['LEFT NOTHING']);
  const route = read('backend/src/routes/reports.js');
  assert.match(route, /salaryLeavers\(payroll\.rows, todayIso\(\)\)/);
  // The workbook is re-imported on company + name, so its names are never tagged.
  assert.match(route, /rows\.map\(\(\{ left, \.\.\.r \}\) => r\)/);
  const reports = read('frontend/src/components/Reports.jsx');
  assert.match(reports, /notes=\{leaverNotes\}/);
});

test('the bank register drops leavers the month pays nothing, and flags the ones it still pays', async () => {
  const { bankRegister } = await import('../../shared/moreReports.js');
  const period = { year: 2026, month: 11, working_days: 26, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200 };
  const base = { company_name: 'B', payment_mode: 'Bank', bank_account: '1', ifsc: 'X', salary: 26000 };
  const payroll = {
    period,
    rows: [
      { ...base, id: 1, employee_id: 1, employee_name: 'STAYS', active: 1 },
      { ...base, id: 2, employee_id: 2, employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12' },
      { ...base, id: 3, employee_id: 3, employee_name: 'LEFT NOTHING', active: 0, salary: 0 },
    ],
  };
  const built = bankRegister(payroll, { today: '2026-11-30' });
  const names = built.rows.map((r) => r.name);
  assert.ok(names.includes('STAYS') && names.includes('LEFT PAID'));
  assert.ok(!names.includes('LEFT NOTHING'));
  assert.match(built.rows.find((r) => r.name === 'LEFT PAID').check, /Has left/);
  assert.deepEqual(built.left_off.map((p) => p.name), ['LEFT NOTHING']);
  assert.match(built.notes.join(' '), /left not listed: LEFT NOTHING/);
  assert.equal(bankRegister(payroll).rows.length, 3, 'no today, nothing dropped');
});

test('the cash register drops leavers the month pays nothing, and marks the ones it still pays', async () => {
  const { cashRegister } = await import('../../shared/moreReports.js');
  const period = { year: 2026, month: 11, working_days: 26, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200 };
  const base = { company_name: 'B', payment_mode: 'Cash', salary: 26000 };
  const payroll = {
    period,
    rows: [
      { ...base, id: 1, employee_id: 1, employee_name: 'STAYS', active: 1 },
      { ...base, id: 2, employee_id: 2, employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12' },
      { ...base, id: 3, employee_id: 3, employee_name: 'LEFT NOTHING', active: 0, salary: 0 },
    ],
  };
  const built = cashRegister(payroll, { today: '2026-11-30' });
  assert.deepEqual(built.rows.map((r) => r.name), ['STAYS', 'LEFT PAID']);
  assert.match(built.rows[1].paid, /Has left/);
  assert.deepEqual(built.left_off.map((p) => p.name), ['LEFT NOTHING']);
  assert.match(built.notes.join(' '), /left not listed: LEFT NOTHING/);
  assert.equal(cashRegister(payroll).rows.length, 3, 'no today, nothing dropped');
  assert.match(read('frontend/src/components/PartReports.jsx'), /cashRegister\(payroll, \{ today \}\)/);
});

test('the PF register drops leavers PF was not deducted from, and keeps the ones it was', async () => {
  const { statutoryReport } = await import('../../shared/statutory.js');
  const base = { company_name: 'B', gross_salary: 15000, absent_days: 0 };
  const payroll = {
    period: { label: 'November 2026' },
    rows: [
      { ...base, employee_name: 'STAYS', active: 1, pf: 1800, uan: '1' },
      { ...base, employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12', pf: 900, uan: '2' },
      { ...base, employee_name: 'LEFT NOTHING', active: 0, pf: 0, uan: '3' },
    ],
  };
  const report = statutoryReport(payroll, { today: '2026-11-30' });
  assert.deepEqual(report.pf.rows.map((r) => r.name), ['STAYS', 'LEFT PAID']);
  assert.equal(report.pf.rows[1].left, true);
  assert.equal(report.pf.rows[1].employee_share, 900, 'what was deducted is untouched');
  assert.deepEqual(report.pf.left_off.map((p) => p.name), ['LEFT NOTHING']);
  assert.equal(report.pf.total_employee, 2700);
  assert.equal(statutoryReport(payroll).pf.rows.length, 3, 'no today, nothing dropped');
  assert.equal(report.wages.length, 3, 'all three were paid this month, so all three stay on the wage register');
  assert.match(read('backend/src/routes/reports.js'), /statutoryReport\(payroll, \{ today: todayIso\(\) \}\)/);
});

test('the ESI register drops leavers ESI was not deducted from, and keeps the ones it was', async () => {
  const { statutoryReport } = await import('../../shared/statutory.js');
  const base = { company_name: 'B', gross_salary: 15000, present_days: 20 };
  const payroll = {
    period: { label: 'November 2026' },
    rows: [
      { ...base, employee_name: 'STAYS', active: 1, esi: 113, esic_no: '1' },
      { ...base, employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12', esi: 60, esic_no: '2' },
      // On the register only for the ESIC number - a share is worked out, nothing was deducted.
      { ...base, employee_name: 'LEFT NOTHING', active: 0, esi: 0, esic_no: '3' },
    ],
  };
  const report = statutoryReport(payroll, { today: '2026-11-30' });
  assert.deepEqual(report.esi.rows.map((r) => r.name), ['STAYS', 'LEFT PAID']);
  assert.equal(report.esi.rows[1].left, true);
  assert.equal(report.esi.rows[1].employee_share, 60, 'what was deducted is untouched');
  assert.deepEqual(report.esi.left_off.map((p) => p.name), ['LEFT NOTHING']);
  assert.equal(statutoryReport(payroll).esi.rows.length, 3, 'no today, nothing dropped');
  assert.equal(report.pt.rows.length, statutoryReport(payroll).pt.rows.length, 'PT is not narrowed');
});

test('the PT register keeps a leaver PT was deducted from, and stops counting the rest as below the slab', async () => {
  const { statutoryReport } = await import('../../shared/statutory.js');
  const base = { company_name: 'B', gross_salary: 15000 };
  const payroll = {
    period: { label: 'November 2026' },
    rows: [
      { ...base, employee_name: 'STAYS', active: 1, pt: 200 },
      { ...base, employee_name: 'LOW PAY', active: 1, pt: 0 },
      { ...base, employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12', pt: 200 },
      { ...base, employee_name: 'LEFT NOTHING', active: 0, pt: 0 },
    ],
  };
  const report = statutoryReport(payroll, { today: '2026-11-30' });
  assert.deepEqual(report.pt.rows.map((r) => r.name), ['STAYS', 'LEFT PAID']);
  assert.equal(report.pt.rows[1].left, true);
  assert.equal(report.pt.total, 400, 'the challan total cannot move');
  assert.equal(report.pt.exempt, 1, 'only LOW PAY is below the slab');
  assert.deepEqual(report.pt.left_off.map((p) => p.name), ['LEFT NOTHING']);
  assert.equal(statutoryReport(payroll).pt.exempt, 2, 'no today, counted as before');
});

test('the wage register drops leavers paid nothing, and keeps the ones the month still pays', async () => {
  const { statutoryReport } = await import('../../shared/statutory.js');
  const base = { company_name: 'B', present_days: 20, pt: 0 };
  const payroll = {
    period: { label: 'November 2026' },
    rows: [
      { ...base, employee_name: 'STAYS', gross_salary: 15000, net_salary: 15000 },
      { ...base, employee_name: 'LEFT PAID', active: 0, left_on: '2026-11-12', gross_salary: 6000, net_salary: 6000 },
      { ...base, employee_name: 'LEFT SUNDAY ONLY', active: 0, left_on: '2026-11-12', gross_salary: 0, net_salary: 0, sunday_salary: 500 },
      { ...base, employee_name: 'LEFT NOTHING', active: 0, left_on: '2026-10-31', gross_salary: 0, net_salary: 0 },
    ],
  };
  const report = statutoryReport(payroll, { today: '2026-11-30' });
  assert.deepEqual(report.wages.map((r) => r.name), ['STAYS', 'LEFT PAID', 'LEFT SUNDAY ONLY']);
  assert.deepEqual(report.wages.map((r) => r.sr), [1, 2, 3]);
  assert.equal(report.wages[0].left, undefined);
  assert.equal(report.wages[1].left, true);
  assert.equal(report.wages[2].payable, 500, 'Sunday duty paid is still wages paid');
  assert.deepEqual(report.wages_left_off.map((p) => p.name), ['LEFT NOTHING']);
  assert.equal(statutoryReport(payroll).wages.length, 4, 'no today, nothing dropped');
  const jsx = read('frontend/src/components/Statutory.jsx');
  assert.match(jsx, /wages_left_off/);
});

test('the late coming summary leaves out people who have left, everywhere it counts, and names them', async () => {
  const { lateSummary } = await import('../../shared/moreReports.js');
  const late = { 2: { code: 'P', in_time: '10:30', out_time: '19:30', minutes: 0 }, 3: { code: 'P', in_time: '10:30', out_time: '19:30', minutes: 0 } };
  const staff = row({ attendance: late });
  const leaver = row({ employee_id: 9, employee_name: 'Left Late', active: 0, left_on: '2026-11-10', attendance: late });
  const out = lateSummary(payroll([staff, leaver]), { today: '2026-11-30' });
  assert.equal(out.rows.reduce((t, r) => t + r.staff, 0), 1, 'the leaver is not on the headcount');
  assert.equal(out.rows.reduce((t, r) => t + r.late_people, 0), 1);
  assert.deepEqual(out.left_off.map((p) => p.name), ['Left Late']);
  assert.ok(out.notes.some((l) => /1 who has left not counted: Left Late/.test(l)));
  const before = lateSummary(payroll([staff, leaver]));
  assert.equal(before.rows.reduce((t, r) => t + r.staff, 0), 2, 'no today, everybody counted');
  assert.match(read('frontend/src/components/PartReports.jsx'), /lateSummary\(payroll, \{ today \}\)/);
});

test('the month picker offers to open the calendar month when it has not been opened', () => {
  const bar = read('frontend/src/components/PeriodBar.jsx');
  assert.match(bar, /calendarMonthMissing/);
  assert.match(bar, /\{mayOpen && calendarMonthMissing && \(/, 'only when missing and the login may write');
  assert.match(bar, /window\.confirm\(/, 'it asks before opening');
  assert.match(bar, /hours_per_day: Number\(newest\?\.hours_per_day\) \|\| 9/, 'carries the hours from the newest month');
  const app = read('frontend/src/App.jsx');
  assert.match(app, /mayOpen=\{STANDALONE \|\| !Array\.isArray\(me\?\.abilities\) \|\| me\.abilities\.includes\('write'\)\}/);
});
