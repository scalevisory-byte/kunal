/**
 * v2.73.0 - Sunday and holiday duty, set per month.
 *
 * The first office pays it apart, on its own register, at one day's pay for
 * six hours. Other offices pay it with the salary, at double, or call a
 * Sunday full at a different hour. Each default is what every month already
 * run was paid on, so nothing already paid can move.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateRow, sundayInSalary, sundayRate } from '../../shared/calc.js';
import { payslipLines } from '../../shared/payslipLines.js';
import { wageRegister } from '../../shared/statutory.js';
import { offDayVerdict, sundayHoursFor, owedSundayPay } from '../../shared/sundayDuty.js';

const period = { working_days: 26, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200, late_policy: 'none' };
const att = { 1: 'SP', 8: 'SP', 2: 'P' };
const row = { salary: 26000 };

test('nothing set reads as before: one day each, paid apart, six hours', () => {
  const a = calculateRow(row, period, att);
  const b = calculateRow(row, { ...period, sunday_rate: 1, sunday_in_salary: 0, sunday_hours: 6 }, att);
  assert.deepEqual(a, b);
  assert.equal(a.sunday_salary, 2000);
  assert.equal(a.net_salary, 25800, 'Sunday pay is not in the net');
  assert.equal(a.final_payable, a.net_salary);
  assert.equal(a.sunday_in_salary, 0);
  assert.equal(sundayHoursFor({}), 6);
});

test('double pays two days for each Sunday worked', () => {
  const r = calculateRow(row, { ...period, sunday_rate: 2 }, att);
  assert.equal(r.sunday_salary, 4000);
  assert.equal(r.net_salary, 25800, 'still paid apart');
});

test('paid with the salary: in the gross, the net and PT; the slip shows where it came from', () => {
  const p = { ...period, sunday_in_salary: 1 };
  const apart = calculateRow(row, period, att);
  const r = calculateRow(row, p, att);
  assert.equal(r.gross_salary, apart.gross_salary + 2000);
  assert.equal(r.net_salary, apart.net_salary + 2000);
  assert.equal(r.final_payable, r.net_salary);
  const lines = payslipLines({}, r);
  assert.ok(lines.earnings.some(([label, amount]) => /Sunday/.test(label) && amount === 2000));
  assert.equal(lines.sunday, 0, 'not stated again as paid separately');
  assert.equal(lines.earned - lines.totalDeductions, lines.net, 'the slip still balances');
});

test('a typed Sunday amount is taken as typed, whatever the rate', () => {
  const r = calculateRow({ ...row, sunday_salary_override: 1500 }, { ...period, sunday_rate: 2, sunday_in_salary: 1 }, att);
  assert.equal(r.sunday_salary, 1500);
  assert.equal(r.net_salary, 25800 + 1500);
});

test('the wage register does not count it twice when it is already in the net', () => {
  const p = { ...period, sunday_in_salary: 1 };
  const r = { ...calculateRow(row, p, att), employee_name: 'X' };
  const [line] = wageRegister([r]);
  assert.equal(line.payable, r.net_salary);
  const s = { ...calculateRow(row, period, att), employee_name: 'Y' };
  const [apart] = wageRegister([s]);
  assert.equal(apart.payable, s.net_salary + s.sunday_salary);
});

test('a Sunday paid with the salary is not owed from the register', () => {
  assert.equal(owedSundayPay({ sunday_salary: 2000, sunday_status: 'pending', sunday_in_salary: 1 }), false);
  assert.equal(owedSundayPay({ sunday_salary: 2000, sunday_status: 'pending' }), true);
});

test('the hours line follows the month', () => {
  const times = { in_time: '10:00', out_time: '14:30' };
  assert.equal(offDayVerdict(times, {}).code, 'S', '4.5h is under six');
  assert.equal(offDayVerdict(times, { sunday_hours: 4 }).code, 'SP', 'but over four');
  for (const bad of [0, -1, 30, 'x']) assert.equal(sundayHoursFor({ sunday_hours: bad }), 6);
  assert.equal(sundayRate({ sunday_rate: 9 }), 1);
  assert.equal(sundayInSalary({ sunday_in_salary: '1' }), true);
});

test('the setup screen starts a new office on "with the salary"; Settings and Office rules offer all three', () => {
  const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
  assert.match(read('frontend/src/components/Setup.jsx'), /sunday_in_salary: 1,/);
  for (const f of ['frontend/src/components/admin/Settings.jsx', 'frontend/src/components/admin/OfficeRules.jsx']) {
    const src = read(f);
    assert.match(src, /sunday_in_salary/, f);
    assert.match(src, /SUNDAY_RATES\.map/, f);
    assert.match(src, /sunday_hours/, f);
  }
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sundayset-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
async function call(method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const periodOf = (r) => r.body.period || r.body;

test('a month opened as before keeps the register; the settings are stored, cleaned and carried', async () => {
  const nov = periodOf(await call('POST', '/api/periods', { year: 2026, month: 11 }));
  assert.equal(nov.sunday_in_salary, 0, 'paid apart unless somebody chooses otherwise');
  assert.equal(nov.sunday_rate, 1);
  assert.equal(nov.sunday_hours, 6);
  const set = periodOf(await call('PATCH', `/api/periods/${nov.id}`, { sunday_in_salary: 1, sunday_rate: 2, sunday_hours: 5 }));
  assert.equal(set.sunday_in_salary, 1);
  assert.equal(set.sunday_rate, 2);
  assert.equal(set.sunday_hours, 5);
  const bad = periodOf(await call('PATCH', `/api/periods/${nov.id}`, { sunday_rate: 40, sunday_hours: 99 }));
  assert.equal(bad.sunday_rate, 1);
  assert.equal(bad.sunday_hours, 6);
  await call('PATCH', `/api/periods/${nov.id}`, { sunday_rate: 2, sunday_hours: 5 });
  const dec = periodOf(await call('POST', '/api/periods', { year: 2026, month: 12 }));
  assert.equal(dec.sunday_in_salary, 1, 'the next month pays it the same way');
  assert.equal(dec.sunday_rate, 2);
  assert.equal(dec.sunday_hours, 5);
});
