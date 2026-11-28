/**
 * A paid holiday somebody worked goes on the Sunday register (v2.53.0).
 * Dinesh: "sunday ke sath paid holiday ka bhi add hoga isme". The register
 * always paid HP, but nothing wrote it: a festival writes PH and a punch may
 * not overrule a PH. So a PH day with a clock-in is judged by the Sunday's
 * own six-hour line - six hours is HP, less stays PH.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateRow } from '../../shared/calc.js';
import { offDayEntries, offDayKind, offDaysNotOnRegister, offDayVerdict, settleOffDays } from '../../shared/sundayDuty.js';

const PERIOD = { year: 2026, month: 11, hours_per_day: 9, lunch_paid: 1, pt_threshold: 12000, pt_amount: 200, late_policy: 'none' };

test('a PH day with six hours is HP; under six, or no out time, stays PH', () => {
  assert.equal(offDayKind('PH', {}, PERIOD, 12), 'holiday');
  assert.equal(offDayVerdict({ in_time: '09:00', out_time: '15:00' }, PERIOD, 'holiday').code, 'HP');
  assert.equal(offDayVerdict({ in_time: '09:00', out_time: '13:00' }, PERIOD, 'holiday').code, 'PH');
  assert.equal(offDayVerdict({ in_time: '09:00', out_time: '' }, PERIOD, 'holiday').code, 'PH');
  // A Sunday is still a Sunday.
  assert.equal(offDayVerdict({ in_time: '09:00', out_time: '15:00' }, PERIOD).code, 'SP');
});

test('the punch import lifts a stored PH to HP, and never touches anything else', () => {
  const person = { id: 1 };
  const { entries, settled, summary } = settleOffDays(
    [
      { employee_id: 1, day: 12, code: 'P', in_time: '09:30', out_time: '18:30', minutes: 0 },
      { employee_id: 1, day: 13, code: 'P', in_time: '09:30', out_time: '11:00', minutes: -300 },
      { employee_id: 1, day: 14, code: 'P', in_time: '09:30', out_time: '18:30', minutes: 0 },
    ],
    { period: PERIOD, personOf: () => person, stored: (_id, day) => (day === 14 ? 'CL' : 'PH') }
  );
  assert.equal(entries[0].code, 'HP');
  assert.equal(entries[1].code, 'PH', 'under six hours is still the paid holiday');
  assert.equal(entries[1].minutes, 0, 'paid by the day - never by the minute');
  assert.equal(entries[2].code, 'P', 'leave is not a holiday; the import leaves it to the usual guard');
  assert.ok(settled.has('1:12') && settled.has('1:13') && !settled.has('1:14'));
  assert.equal(summary.holidayWorked, 1);
});

test('the catch-up list offers a worked PH as HP, and its button writes HP', () => {
  const rows = [{
    id: 9, employee_id: 1, employee_name: 'Asha', salary: 26000,
    attendance: { 12: { code: 'PH', in_time: '09:30', out_time: '18:30' }, 13: { code: 'PH' } },
  }];
  const found = offDaysNotOnRegister(rows, PERIOD, { punches: { 1: { 12: ['09:30', '18:30'] } } });
  assert.equal(found.full.length, 1);
  assert.equal(found.full[0].work, 'HP');
  assert.equal(found.full[0].rest, 'PH');
  assert.deepEqual(offDayEntries(found.full, 'SP'), [{ employee_id: 1, day: 12, code: 'HP', minutes: 0 }]);
  // And HP really is paid on the register, apart from the month's net.
  const before = calculateRow(rows[0], PERIOD, rows[0].attendance);
  const after = calculateRow(rows[0], PERIOD, { ...rows[0].attendance, 12: { code: 'HP', minutes: 0 } });
  assert.ok(after.sunday_salary > before.sunday_salary, 'HP adds a day on the register');
  assert.equal(after.net_salary, before.net_salary, 'and does not move the month’s net');
});

/* ------------------------------ through the API ------------------------------ */

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'holiday-worked-'));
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

test('applying a festival over a day somebody worked writes HP, not PH; a phone-style write lifts PH too', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BNF' })).body;
  const worked = (await call('POST', '/api/employees', { company_id: company.id, name: 'Came In', monthly_salary: 26000 })).body;
  const home = (await call('POST', '/api/employees', { company_id: company.id, name: 'Stayed Home', monthly_salary: 26000 })).body;
  const later = (await call('POST', '/api/employees', { company_id: company.id, name: 'Came Later', monthly_salary: 26000 })).body;
  const period = (await call('POST', '/api/periods', { year: 2026, month: 11 })).body.id;
  await call('GET', `/api/periods/${period}/payroll`);
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [{ employee_id: worked.id, day: 12, in_time: '09:30', out_time: '18:30' }],
  });
  const holiday = (await call('POST', `/api/periods/${period}/holidays`, { day: 12, name: 'Diwali' })).body;
  const applied = await call('POST', `/api/periods/${period}/holidays/${holiday.id}/apply`);
  assert.equal(applied.status, 200, JSON.stringify(applied.body));
  const marks = async () => {
    const got = (await call('GET', `/api/periods/${period}/attendance`)).body;
    const list = got.employees || got;
    return Object.fromEntries(list.map((e) => [e.employee_id, e.attendance?.[12] || {}]));
  };
  let day = await marks();
  assert.equal(day[worked.id].code, 'HP', 'six clocked hours on the festival: holiday worked');
  assert.equal(day[worked.id].in_time, '09:30', 'the times are kept');
  assert.equal(day[home.id].code, 'PH');

  // Somebody who punches in on the holiday after it was applied.
  await call('POST', `/api/periods/${period}/attendance`, {
    entries: [{ employee_id: later.id, day: 12, in_time: '10:00', out_time: '17:00' }],
  });
  day = await marks();
  assert.equal(day[later.id].code, 'HP', 'a clock-in landing on a PH day lifts it to HP');

  const pay = (await call('GET', `/api/periods/${period}/payroll?sync=false`)).body.rows;
  const row = pay.find((r) => r.employee_id === worked.id);
  assert.ok(Number(row.sunday_salary) > 0 || (row.attendance?.[12]?.code === 'HP'), 'on the Sunday register');
});
