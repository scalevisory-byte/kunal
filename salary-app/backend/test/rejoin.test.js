/*
 * Somebody who left, coming back (v2.79.0).
 *
 * Asked how to bring back somebody who had left: "allready left tha
 * usko rejoin kese karna he". The Add form only warned and then made a second
 * record. A rejoin puts the SAME record back: same code, same statutory
 * numbers. The joining date becomes the rejoining date, and the stint that
 * ended (with its exit) is kept apart.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rejoin-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.ALLOW_OPEN = 'true';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const people = await import('../src/people.js');
const { createServer } = await import('../src/server.js');
const { rejoinProblem, hasLeftNow } = await import('../../shared/rejoin.js');

const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

async function call(method, url, body) {
  const res = await fetch(`${base}/api${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const company = db.upsertCompany('ACME LTD');
function leaver(name, extra = {}) {
  const emp = db.createEmployee({
    name,
    company_id: company.id,
    code: `E-${name.length}${Math.floor(Math.random() * 1e6)}`,
    monthly_salary: 20000,
    joined_on: '2024-04-01',
    pan: 'ABCDE1234F',
    uan: '100200300400',
    ...extra,
  });
  return db.updateEmployee(emp.id, { left_on: '2026-08-31' });
}

test('the rule: only somebody who has left, and only after they left', () => {
  const gone = { name: 'A', active: 0, left_on: '2026-08-31' };
  assert.equal(hasLeftNow(gone, '2026-12-12'), true);
  assert.equal(rejoinProblem(gone, { joined_on: '2026-12-12', today: '2026-12-12' }), null);
  assert.match(rejoinProblem(gone, { joined_on: '2026-08-31', today: '2026-12-12' }), /after 2026-08-31/);
  assert.match(rejoinProblem(gone, { joined_on: '', today: '2026-12-12' }), /date they rejoin/);
  assert.match(rejoinProblem({ name: 'B', active: 1 }, { joined_on: '2026-12-12', today: '2026-12-12' }), /still on the staff list/);
  // serving notice is still here
  assert.equal(hasLeftNow({ active: 1, left_on: '2099-01-01' }, '2026-12-12'), false);
});

test('a rejoin puts the same record back, keeps its numbers, and moves the joining date', async () => {
  const emp = leaver('PRIYA SHARMA');
  assert.equal(emp.active, 0);
  const before = db.listEmployees({}).length;

  const res = await call('POST', `/employees/${emp.id}/rejoin`, { joined_on: '2026-12-10', monthly_salary: 24000 });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const back = res.body.employee;
  assert.equal(back.id, emp.id);
  assert.equal(back.code, emp.code);
  assert.equal(back.pan, 'ABCDE1234F');
  assert.equal(back.uan, '100200300400');
  assert.equal(back.active, 1);
  assert.ok(!back.left_on, 'the leaving date is cleared, or the next sweep takes them off again');
  assert.equal(back.joined_on, '2026-12-10');
  assert.equal(back.monthly_salary, 24000);
  assert.equal(db.listEmployees({}).length, before, 'no second record');

  // the stint that ended is kept, and the history says so
  assert.equal(res.body.stints.length, 1);
  assert.equal(res.body.stints[0].joined_on, '2024-04-01');
  assert.equal(res.body.stints[0].left_on, '2026-08-31');
  const history = db.listEmployeeHistory(emp.id);
  assert.ok(history.some((h) => /Rejoined on 2026-12-10/.test(h.note || '')));

  // and the payroll's sweep does not take them straight off again
  const period = db.createPeriod({ year: 2026, month: 12 });
  db.syncPayrollRows(period.id);
  assert.equal(db.getEmployee(emp.id).active, 1);
});

test('an unsettled full and final is named and asks; a settled one moves with the stint', async () => {
  const open = leaver('RAVI OPEN');
  people.saveExit(open.id, { type: 'resigned', last_working_day: '2026-08-31' });
  const asked = await call('POST', `/employees/${open.id}/rejoin`, { joined_on: '2026-12-01' });
  assert.equal(asked.status, 409);
  assert.match(asked.body.error, /never settled/);
  assert.equal(db.getEmployee(open.id).active, 0, 'nothing changed by asking');

  const went = await call('POST', `/employees/${open.id}/rejoin`, { joined_on: '2026-12-01', confirm: true });
  assert.equal(went.status, 200);
  assert.equal(people.getExit(open.id) || null, null, 'the exit no longer reads as notice for the new stint');
  assert.equal(went.body.stints[0].exit.last_working_day, '2026-08-31');

  const paid = leaver('SITA PAID');
  people.saveExit(paid.id, { type: 'resigned', last_working_day: '2026-08-31' });
  people.markSettled(paid.id, { amount: 15000, settled_on: '2026-09-10' });
  const res = await call('POST', `/employees/${paid.id}/rejoin`, { joined_on: '2026-12-01' });
  assert.equal(res.status, 200);
  assert.equal(res.body.stints[0].exit.settled_amount, 15000);
});

test('refused for somebody still working, and for a date before they left', async () => {
  const here = db.createEmployee({ name: 'STILL HERE', company_id: company.id, monthly_salary: 1000 });
  const a = await call('POST', `/employees/${here.id}/rejoin`, { joined_on: '2026-12-01' });
  assert.equal(a.status, 400);
  const gone = leaver('EARLY DATE');
  const b = await call('POST', `/employees/${gone.id}/rejoin`, { joined_on: '2026-08-01' });
  assert.equal(b.status, 400);
  assert.equal(db.getEmployee(gone.id).active, 0);
  assert.equal((await call('POST', '/employees/999999/rejoin', { joined_on: '2026-12-01' })).status, 404);
});
