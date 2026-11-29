import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { calculateRow } from '../../shared/calc.js';
import { leaveRegister, leaveRegisterCsv } from '../../shared/leaveRegister.js';

/*
 * The leave register.
 *
 * The rule the whole thing hangs on: it REPORTS what the salary sheet already
 * did. It never re-prices a day. A register that worked the amounts out for
 * itself would disagree with the payslip the first time somebody typed a net
 * salary over the formula, and then nobody could say which was right.
 */

const period = { year: 2026, month: 11, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200 };

const person = (name, salary, attendance) => {
  const row = { employee_id: name.length, employee_name: name, salary, pf: 0, esi: 0, attendance };
  return { ...row, ...calculateRow(row, period, attendance) };
};

const STAFF = [
  person('TOOK PAID LEAVE', 26000, { 3: 'CL', 4: 'CL', 10: 'SL' }),
  person('TOOK UNPAID', 26000, { 5: 'UL', 6: 'UL' }),
  person('BOTH', 13000, { 7: 'PL', 8: 'UL' }),
  person('JUST ABSENT', 26000, { 9: 'A', 11: 'A' }),
  person('NOTHING', 26000, { 1: 'P', 2: 'P' }),
];

test('only the people who took leave or were absent are on it', () => {
  const { lines } = leaveRegister(STAFF);
  // Most days away first; a tie falls back to the name, so the order is the
  // same every time rather than whatever the rows happened to arrive in.
  assert.deepEqual(lines.map((l) => l.employee_name), [
    'TOOK PAID LEAVE', // 3 days
    'BOTH', // 2, and B before J before T
    'JUST ABSENT', // 2 days absent
    'TOOK UNPAID', // 2
  ]);
  // v2.57.0, rewritten to state the rule: somebody only absent IS listed -
  // "sari absent leave nahi aa rahi" was exactly that person missing - but
  // their absence stays in its own column and is never counted as leave.
  const absent = lines.find((l) => l.employee_name === 'JUST ABSENT');
  assert.equal(absent.paid_days + absent.unpaid_days, 0);
  assert.equal(absent.absent_days, 2);
  // A line of nought still is not.
  assert.ok(!lines.some((l) => l.employee_name === 'NOTHING'));
});

test('paid and unpaid are counted apart, never added together', () => {
  const { lines, totals } = leaveRegister(STAFF);
  const both = lines.find((l) => l.employee_name === 'BOTH');
  assert.equal(both.paid_days, 1);
  assert.equal(both.unpaid_days, 1);
  assert.equal(both.paid_amount, 500, '13000 / 26 days');
  assert.equal(both.unpaid_amount, 500);

  assert.equal(totals.paid_days, 4, '2 CL + 1 SL + 1 PL');
  assert.equal(totals.unpaid_days, 3);
  assert.equal(totals.by_kind.CL.days, 2);
  assert.equal(totals.by_kind.SL.days, 1);
  assert.equal(totals.by_kind.PL.days, 1);
});

test('plain absence is kept out of both, and shown on its own', () => {
  const { lines } = leaveRegister([...STAFF, person('ABSENT AND LEAVE', 26000, { 2: 'A', 3: 'CL' })]);
  const mixed = lines.find((l) => l.employee_name === 'ABSENT AND LEAVE');
  assert.equal(mixed.paid_days, 1);
  assert.equal(mixed.unpaid_days, 0, 'an absence is not unpaid LEAVE');
  assert.equal(mixed.absent_days, 1);
});

/*
 * The one that matters most: the register must agree with the payslip.
 */
test('the amounts are the salary sheet’s own, not worked out again', () => {
  const row = person('ODD SALARY', 27777, { 3: 'UL', 4: 'CL' });
  const { lines } = leaveRegister([row]);
  const line = lines[0];

  // Per day is the figure calculateRow produced, and the amounts are days
  // times that - so what the sheet deducted and what this reports cannot
  // differ by a rupee of rounding.
  assert.equal(line.per_day, Math.round(row.per_day));
  assert.equal(line.unpaid_amount, Math.round(row.per_day));

  // The unpaid day is already out of the salary: the sheet docked exactly one
  // day for it, and the paid day cost nothing.
  const none = person('ODD SALARY', 27777, {});
  assert.equal(
    Math.round(none.gross_after_absent - row.gross_after_absent),
    Math.round(row.per_day),
    'one day docked for the UL, nothing for the CL'
  );
});

test('a month where nobody took leave is an empty register, not a crash', () => {
  const { lines, totals } = leaveRegister([person('NOBODY', 20000, { 1: 'P' })]);
  assert.deepEqual(lines, []);
  assert.equal(totals.people, 0);
  assert.equal(totals.paid_amount, 0);
});

test('the CSV carries a total row and opens in Excel', () => {
  const csv = leaveRegisterCsv(STAFF);
  assert.ok(csv.startsWith('﻿'), 'a BOM, or Excel mangles the rupee column');
  const lines = csv.trim().split('\n');
  assert.match(lines[0], /Casual days,Casual ₹/);
  assert.match(lines[lines.length - 1], /^,TOTAL,/);
  assert.equal(lines.length, 2 + 4, 'header, four people (one only absent), total');
});

/*
 * v2.57.2 - "IN LEAVE TAB / IN REPORTS": the two screens must read alike. On a
 * month under the twenty-a-year rule the report carries the days MARKED, as
 * the Leave tab counts them, and `counted` is the Leave tab's own `usedOf`.
 */
test('on a rule month the report counts the marks exactly as the Leave tab does', async () => {
  const { usedOf } = await import('../../shared/leavePolicy.js');
  const rule = { ...period, leave_unpaid: 1 };
  const attendance = { 1: { code: 'A' }, 2: { code: 'HF' }, 3: { code: 'AD' }, 4: { code: 'CL' }, 5: { code: 'UL' } };
  const row = { employee_id: 7, employee_name: 'Ajay', salary: 26000, pf: 0, esi: 0, attendance, department: 'Operation' };
  const calc = { ...row, ...calculateRow(row, rule, attendance) };
  const { lines, totals } = leaveRegister([calc], rule);
  const l = lines[0];
  assert.deepEqual(l.marks, { CL: 1, SL: 0, UL: 1, A: 1, AD: 1, HF: 1 });
  assert.equal(l.counted, usedOf({ CL: 1, UL: 1, A: 1, AD: 1 }));
  assert.equal(l.counted, 5, 'AD counts two, a half day none');
  assert.equal(l.department, 'Operation');
  // Pay lost is the sheet's own figure, not worked out again.
  assert.equal(l.pay_lost, Math.round(calc.absent_salary));
  assert.equal(totals.counted, 5);
  assert.equal(totals.marks.HF, 1);
  // Somebody with only a half day is still listed, as the Leave tab lists them.
  const half = { employee_id: 8, employee_name: 'Gun', salary: 20000, pf: 0, esi: 0, attendance: { 3: { code: 'HF' } } };
  const r2 = leaveRegister([{ ...half, ...calculateRow(half, rule, half.attendance) }], rule);
  assert.equal(r2.lines.length, 1);
  assert.equal(r2.lines[0].counted, 0);
});

test('a month not under the rule has no "counted" figure at all', () => {
  const p = person('Old', 26000, { 1: { code: 'CL' } });
  const { lines } = leaveRegister([p], period);
  assert.equal(lines[0].counted, null);
});

test('the report draws the Leave tab columns on a rule month', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../../frontend/src/components/LeaveRegister.jsx', import.meta.url), 'utf8');
  assert.match(src, /onRule \? \(\s*<RuleMonth/);
  for (const head of ['>CL<', '>SL<', '>UL<', '>Absent<', '>No approval<', '>Counted<', '>Half day<']) assert.ok(src.includes(head), head);
});

test('a sticky table header keeps its corner cell above the scrolling names', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../frontend/src/styles.css', import.meta.url), 'utf8');
  const m = css.match(/table\.sheet thead th\.sticky-name, table\.sheet thead th\.row-no \{ z-index: (\d+)/);
  assert.ok(m, 'rule present');
  // The body's sticky names sit at 3; the corner must be above them.
  assert.ok(Number(m[1]) > 3);
});

test('Unpaid leave / LOP lists only who lost pay, counted the Leave tab way, with the sheet own docking', async () => {
  const { lopRegister, lopRegisterCsv } = await import('../../shared/leaveRegister.js');
  const rule = { ...period, leave_unpaid: 1 };
  const on = (name, salary, attendance) => {
    const row = { employee_id: name.length * 7, employee_name: name, salary, pf: 0, esi: 0, attendance };
    return { ...row, ...calculateRow(row, rule, attendance) };
  };
  const rows = [
    on('MIXED', 26000, { 2: 'CL', 3: 'SL', 4: 'A', 5: 'AD', 6: 'HF' }),
    on('ONLY PRESENT', 26000, { 2: 'P', 3: 'P' }),
  ];
  const { lines, totals, rule: isRule } = lopRegister(rows, rule);
  assert.equal(isRule, true);
  assert.deepEqual(lines.map((l) => l.employee_name), ['MIXED'], 'only who lost pay');
  const l = lines[0];
  assert.deepEqual(l.marks, { CL: 1, SL: 1, UL: 0, A: 1, AD: 1, HF: 1 });
  assert.equal(l.counted, 5, 'CL 1 + SL 1 + A 1 + AD 2; the half day is not counted');
  assert.equal(l.lop_days, rows[0].absent_days, "days lost are the sheet's own");
  assert.equal(l.pay_lost, Math.round(rows[0].absent_salary), "pay lost is the sheet's own");
  assert.equal(l.lop_days, 5.5, 'CL+SL+A unpaid on a rule month, AD two, HF half');
  assert.equal(totals.pay_lost, l.pay_lost);
  const csv = lopRegisterCsv(rows, rule);
  assert.match(csv, /Counted towards the yearly limit/);
  assert.doesNotMatch(csv, /ONLY PRESENT/);
  // Off the rule there is no Counted column.
  assert.doesNotMatch(lopRegisterCsv([person('UL TWO', 26000, { 5: 'UL', 6: 'UL' })], period), /Counted/);
});

test('Reports sends the LOP report to its own view', () => {
  const reports = fs.readFileSync(new URL('../../frontend/src/components/Reports.jsx', import.meta.url), 'utf8');
  assert.match(reports, /'leave-lop':[^\n]*<LeaveRegister payroll=\{shown\} lop \/>/);
});

test('the monthly leave register leaves out people who have left, and names them', () => {
  const rule = { ...period, leave_unpaid: 1 };
  const on = (id, name, extra, attendance) => {
    const row = { employee_id: id, employee_name: name, salary: 26000, pf: 0, esi: 0, attendance, ...extra };
    return { ...row, ...calculateRow(row, rule, attendance) };
  };
  const rows = [
    on(901, 'STILL HERE', { active: 1 }, { 2: 'CL' }),
    on(902, 'MARKED LEFT', { active: 0 }, { 2: 'A' }),
    on(903, 'DATE PASSED', { active: 1, left_on: '2026-11-10' }, { 20: 'A' }),
    on(904, 'ON NOTICE', { active: 1, left_on: '2026-12-15' }, { 3: 'SL' }),
  ];
  const out = leaveRegister(rows, rule, { today: '2026-11-29' });
  assert.deepEqual(out.left_off, ['MARKED LEFT', 'DATE PASSED']);
  assert.deepEqual(out.lines.map((l) => l.employee_name).sort(), ['ON NOTICE', 'STILL HERE']);
  // Without a today nothing is dropped - every older caller is unchanged.
  assert.equal(leaveRegister(rows, rule).lines.length, 4);
  assert.doesNotMatch(leaveRegisterCsv(rows, rule, { today: '2026-11-29' }), /MARKED LEFT/);
});

test('the LOP report leaves out people who have left too, and names them', async () => {
  const { lopRegister, lopRegisterCsv } = await import('../../shared/leaveRegister.js');
  const rule = { ...period, leave_unpaid: 1 };
  const on = (id, name, extra, attendance) => {
    const row = { employee_id: id, employee_name: name, salary: 26000, pf: 0, esi: 0, attendance, ...extra };
    return { ...row, ...calculateRow(row, rule, attendance) };
  };
  const rows = [
    on(911, 'STILL HERE', { active: 1 }, { 2: 'A' }),
    on(912, 'GONE', { active: 0 }, { 2: 'A' }),
  ];
  const out = lopRegister(rows, rule, { today: '2026-11-29' });
  assert.deepEqual(out.left_off, ['GONE']);
  assert.deepEqual(out.lines.map((l) => l.employee_name), ['STILL HERE']);
  assert.equal(lopRegister(rows, rule).lines.length, 2, 'without today nothing is dropped');
  assert.doesNotMatch(lopRegisterCsv(rows, rule, { today: '2026-11-29' }), /GONE/);
});
