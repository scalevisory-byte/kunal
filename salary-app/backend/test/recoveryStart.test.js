/*
 * "saalery me effect a rahi he chek karo" (v2.79.9).
 *
 * A penalty or a loan is recovered automatically: reading a month's sheet
 * posts the instalment into it. It went into WHICHEVER open month was read
 * first, so a fine recorded on 18 December came off October's salary when
 * October was opened, and never reached December. Nothing is taken from a
 * month before the one it was recorded in now.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recstart-'));
process.env.DATA_DIR = dir;
process.env.APP_PASSWORD = '';
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const { mayRecoverIn, recordedMonth } = await import('../../shared/recoveryStart.js');
const db = await import('../src/db.js');
const people = await import('../src/people.js');
const { buildPayroll } = await import('../src/payroll.js');

test('the rule: never a month before it was recorded; an unreadable stamp holds nothing back', () => {
  const stamp = '2026-12-18 08:36:04';
  assert.equal(recordedMonth(stamp), 2026 * 12 + 12);
  assert.equal(mayRecoverIn({ year: 2026, month: 10 }, stamp), false);
  assert.equal(mayRecoverIn({ year: 2026, month: 12 }, stamp), true);
  assert.equal(mayRecoverIn({ year: 2027, month: 1 }, stamp), true);
  assert.equal(mayRecoverIn({ year: 2026, month: 10 }, null), true);
  assert.equal(mayRecoverIn({ year: 2026, month: 10 }, 'nonsense'), true);
});

test('a fine recorded now is not taken from an older open month read first; it reaches this month', () => {
  const co = db.createCompany({ name: 'ACME' });
  const emp = db.createEmployee({ name: 'AMIT', company_id: co.id ?? co, monthly_salary: 26000 });
  const eid = emp.id ?? emp;
  const now = new Date();
  const ym = (back) => {
    const d = new Date(now.getFullYear(), now.getMonth() - back, 1);
    return { year: d.getFullYear(), month: d.getMonth() + 1 };
  };
  const older = db.createPeriod(ym(2));
  const current = db.createPeriod(ym(0));
  people.createPenalty({ employee_id: eid, kind: 'fine', amount: 1000, note: 'late', months: 1 });
  db.createLoan
    ? db.createLoan({ employee_id: eid, amount: 3000, instalment: 1000 })
    : db.db.prepare(`INSERT INTO loans (employee_id, amount, instalment) VALUES (?, 3000, 1000)`).run(eid);

  const row = (p) => buildPayroll(p.id ?? p).rows.find((r) => r.employee_id === eid);
  const before = row(older);
  assert.equal(before.penalty_deduction, 0);
  assert.equal(before.loan_deduction, 0);
  const now_ = row(current);
  assert.equal(now_.penalty_deduction, 1000);
  assert.equal(now_.loan_deduction, 1000);
});

test('the offline build follows the same rule', () => {
  const src = fs.readFileSync(new URL('../../frontend/src/localStore.js', import.meta.url), 'utf8');
  const pen = src.slice(src.indexOf('function postPenaltyRecoveries'), src.indexOf('function penaltyDeductions'));
  const loan = src.slice(src.indexOf('function postRepayments'), src.indexOf('function postPenaltyRecoveries'));
  assert.match(pen, /mayRecoverIn\(period, pen\.created_at\)/);
  assert.match(loan, /mayRecoverIn\(period, loan\.created_at\)/);
});
