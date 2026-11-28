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
