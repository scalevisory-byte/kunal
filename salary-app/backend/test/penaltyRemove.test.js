/**
 * Removing a penalty ENTRY, in one go - Dinesh, asked whether to undo one
 * month's recovery: "month wise nahi entry wise".
 *
 *   - what came out of an OPEN month goes back on that payslip, by removing
 *     its ledger row;
 *   - what came out of a CLOSED month stays taken and is named - that salary
 *     has been paid, and giving it back is an Add in the month it is made;
 *   - with nothing like that, the entry is deleted entirely; otherwise it
 *     stays as a waived record carrying the reason;
 *   - a look (dry_run) writes nothing, and a reason is required.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'penalty-remove-'));
process.env.DATA_DIR = dir;
process.env.APP_PASSWORD = '';
process.env.SERVE_FRONTEND = 'false';
process.env.LINK_SECRET = 'test-secret';

const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  /*
   * These fixtures open months in the past (2026-04, 2026-11...). A penalty or
   * loan recorded "now" is correctly never taken from a month before the one
   * it was recorded in (shared/recoveryStart.js, v2.79.9), so each one made
   * here is dated as recorded long ago - which is what the fixture means.
   */
  if (method === 'POST' && /\/api\/(people\/penalties|loans)$/.test(url) && res.ok) {
    const { db } = await import('../src/db.js');
    db.exec(`UPDATE penalties SET created_at = '2020-01-01 00:00:00';
             UPDATE loans SET created_at = '2020-01-01 00:00:00';`);
  }
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

let amit, riya, nov, dec;
const rowOf = async (periodId, id) => {
  const { body } = await api('GET', `/api/periods/${periodId}/payroll`);
  return body.rows.find((r) => r.employee_id === id);
};
const penalty = (employee, amount, months) =>
  api('POST', '/api/people/penalties', {
    employee_id: employee.id,
    kind: 'fine',
    amount,
    note: 'Late to the client meeting',
    happened_on: '2026-11-02',
    months,
  });

test('set the scene', async () => {
  const company = await api('POST', '/api/companies', { name: 'DEMO' });
  amit = (await api('POST', '/api/employees', { company_id: company.body.id, name: 'Amit Shah', monthly_salary: 26000 })).body;
  riya = (await api('POST', '/api/employees', { company_id: company.body.id, name: 'Riya Pal', monthly_salary: 26000 })).body;
  nov = (await api('POST', '/api/periods', { year: 2026, month: 11 })).body.id;
});

test('an entry taken only in an open month comes off whole, and the pay goes back', async () => {
  const before = await rowOf(nov, riya.id);
  const made = await penalty(riya, 1500, 1);
  assert.equal(made.status, 201);
  const taken = await rowOf(nov, riya.id);
  assert.equal(taken.penalty_deduction, 1500);

  // A look first: it says what would happen and writes nothing.
  const look = await api('POST', `/api/people/penalties/${made.body.id}/remove`, { dry_run: true });
  assert.equal(look.status, 200);
  assert.equal(look.body.deleted, true);
  assert.equal(look.body.handed_back_total, 1500);
  assert.equal((await rowOf(nov, riya.id)).penalty_deduction, 1500, 'a look takes nothing back');

  // No reason, no removal.
  const bare = await api('POST', `/api/people/penalties/${made.body.id}/remove`, {});
  assert.equal(bare.status, 400);

  const gone = await api('POST', `/api/people/penalties/${made.body.id}/remove`, { note: 'given by mistake' });
  assert.equal(gone.status, 200);
  assert.equal(gone.body.deleted, true);
  assert.equal(gone.body.penalty, null);
  assert.equal((await api('GET', `/api/people/penalties/${made.body.id}`)).status, 404);

  const after = await rowOf(nov, riya.id);
  assert.equal(after.penalty_deduction, 0);
  assert.equal(after.net_salary, before.net_salary, 'the payslip is back where it was');
  // Reading the month again does not post it afresh - the entry is gone.
  assert.equal((await rowOf(nov, riya.id)).penalty_deduction, 0);
});

test('a closed month stays taken and is named; the open month goes back; the entry stays waived', async () => {
  const made = await penalty(amit, 3000, 3);
  assert.equal((await rowOf(nov, amit.id)).penalty_deduction, 1000);
  // November is paid and closed.
  assert.equal((await api('PATCH', `/api/periods/${nov}`, { locked: true })).status, 200);
  dec = (await api('POST', '/api/periods', { year: 2026, month: 12 })).body.id;
  const before = await rowOf(dec, amit.id);
  assert.equal(before.penalty_deduction, 1000, 'December took its instalment by itself');

  const look = await api('POST', `/api/people/penalties/${made.body.id}/remove`, { dry_run: true });
  assert.equal(look.body.deleted, false);
  assert.equal(look.body.handed_back_total, 1000);
  assert.equal(look.body.kept_total, 1000);
  assert.equal(look.body.kept[0].why, 'closed month');

  const done = await api('POST', `/api/people/penalties/${made.body.id}/remove`, { note: 'manager says it was not his fault' });
  assert.equal(done.status, 200);
  assert.equal(done.body.penalty.status, 'waived');
  assert.match(done.body.penalty.waived_note, /not his fault/);

  const after = await rowOf(dec, amit.id);
  assert.equal(after.penalty_deduction, 0, 'December gives it back');
  assert.equal(after.net_salary, before.net_salary + 1000);
  // A waived entry posts nothing in a month opened later.
  const jan = (await api('POST', '/api/periods', { year: 2027, month: 1 })).body.id;
  assert.equal((await rowOf(jan, amit.id)).penalty_deduction, 0);

  // The closed month's ledger row is still there - the money that was paid stays on file.
  const { body } = await api('GET', `/api/people/penalties/${made.body.id}`);
  assert.equal(body.recoveries.filter((r) => r.amount > 0).length, 1);
  assert.equal(body.penalty.recovered, 1000);
});

test('it is on the audit trail with the reason', async () => {
  const { body } = await api('GET', '/api/people/audit?entity=penalties');
  const lines = body.entries.filter((l) => /removed:/.test(l.note || ''));
  assert.ok(lines.length >= 2, 'both removals are recorded');
});
