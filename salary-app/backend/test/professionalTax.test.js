/*
 * Professional tax, state by state - selling step 6 (v2.64.0).
 *
 * Dinesh's answers: the main states ready-made plus a typed one; per branch
 * with the company as default; and the employee's gender where the state
 * says so, naming anybody with none recorded. Gujarat must not move, and no
 * month already run may move - those are pinned first.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PT_STATES, chargeOn, cleanCustomRule, describeSlabs, genderOf, ptForRow, rulesOf, snapshotRules, yearOf,
} from '../../shared/professionalTax.js';
import { calculateRow } from '../../shared/calc.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-states-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const db = await import('../src/db.js');
const { buildPayroll } = await import('../src/payroll.js');
const { statutoryReport } = await import('../../shared/statutory.js');
const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

function session() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}

const rule = (code) => PT_STATES.find((s) => s.code === code);
const snap = snapshotRules([]);
const month = (m, extra = {}) => ({ month: m, pt_threshold: 12000, pt_amount: 200, pt_rules: snap, ...extra });

/* ---------------- Gujarat, and every month already run ---------------- */

test('Gujarat charges exactly what the month line always charged, on any month and any line', () => {
  for (const line of [{ pt_threshold: 12000, pt_amount: 200 }, { pt_threshold: 15000, pt_amount: 250 }]) {
    for (const gross of [0, 5000, 11999, 12000, 12001, 20000, 99999]) {
      const old = gross > line.pt_threshold ? line.pt_amount : 0;
      for (const m of [1, 2, 3, 9]) {
        assert.equal(ptForRow(gross, { pt_state: 'GJ' }, { ...line, month: m, pt_rules: snap }).pt, old);
        // Nothing recorded for where they work is Gujarat.
        assert.equal(ptForRow(gross, {}, { ...line, month: m, pt_rules: snap }).pt, old);
      }
    }
  }
});

test('a month with no snapshot charges everybody on its own line, whatever state they are in', () => {
  for (const code of ['MH', 'KA', 'WB', 'NONE']) {
    const r = ptForRow(30000, { pt_state: code, gender: 'Female' }, { month: 2, pt_threshold: 12000, pt_amount: 200 });
    assert.equal(r.pt, 200);
    assert.equal(r.state, 'month');
  }
});

test('calculateRow gives a Gujarat month the same PT and net with and without state rules', () => {
  const row = { salary: 26000, pt_state: 'GJ' };
  for (const salary of [9000, 12000, 12500, 26000, 48000]) {
    const a = calculateRow({ ...row, salary }, { month: 11, pt_threshold: 12000, pt_amount: 200 }, {});
    const b = calculateRow({ ...row, salary }, month(11), {});
    assert.equal(a.pt, b.pt);
    assert.equal(a.net_salary, b.net_salary);
    assert.equal(a.gross_salary, b.gross_salary);
  }
});

/* ---------------- each state's lines ---------------- */

test('Maharashtra: three lines for men, 300 in February', () => {
  const at = (g, m = 6) => ptForRow(g, { pt_state: 'MH', gender: 'Male' }, month(m)).pt;
  assert.deepEqual([at(7500), at(7501), at(10000), at(10001), at(10001, 2), at(9000, 2)], [0, 175, 175, 200, 300, 175]);
  assert.equal(yearOf(20000, rule('MH')), 2500);
});

test('Maharashtra: women pay nothing up to 25,000, and gender decides it', () => {
  const at = (g, gender, m = 6) => ptForRow(g, { pt_state: 'MH', gender }, month(m));
  assert.equal(at(20000, 'Female').pt, 0);
  assert.equal(at(25000, 'Female').pt, 0);
  assert.equal(at(25001, 'Female').pt, 200);
  assert.equal(at(25001, 'Female', 2).pt, 300);
  assert.equal(at(20000, 'Male').pt, 200);
  // Nothing recorded: the general schedule, and flagged so it is named.
  const unknown = at(20000, '');
  assert.equal(unknown.pt, 200);
  assert.equal(unknown.gender_unknown, true);
  // Recorded as something else: general schedule, nothing missing to name.
  assert.equal(at(20000, 'Other').gender_unknown, false);
  // A state that does not split by gender never flags anybody.
  assert.equal(ptForRow(30000, { pt_state: 'KA' }, month(6)).gender_unknown, false);
});

test('Karnataka: from 25,000 inclusive, 300 in February, 2,500 a year', () => {
  const at = (g, m = 6) => ptForRow(g, { pt_state: 'KA' }, month(m)).pt;
  assert.deepEqual([at(24999), at(25000), at(25000, 2)], [0, 200, 300]);
  assert.equal(yearOf(30000, rule('KA')), 2500);
});

test('Madhya Pradesh: the annual slabs come to the state total over twelve months', () => {
  assert.equal(yearOf(18750, rule('MP')), 0);
  assert.equal(yearOf(20000, rule('MP')), 1500);
  assert.equal(yearOf(30000, rule('MP')), 2000);
  assert.equal(yearOf(40000, rule('MP')), 2500);
  assert.equal(ptForRow(40000, { pt_state: 'MP' }, month(3)).pt, 212);
});

test('West Bengal, Telangana and Andhra Pradesh lines', () => {
  const wb = (g) => ptForRow(g, { pt_state: 'WB' }, month(6)).pt;
  assert.deepEqual([wb(10000), wb(10001), wb(15001), wb(25001), wb(40000), wb(40001)], [0, 110, 130, 150, 150, 200]);
  for (const code of ['TG', 'AP']) {
    const at = (g) => ptForRow(g, { pt_state: code }, month(6)).pt;
    assert.deepEqual([at(15000), at(15001), at(20000), at(20001)], [0, 150, 150, 200]);
  }
});

test('Tamil Nadu (Chennai): six months come to the half-year figure', () => {
  const half = (g, months) => months.reduce((sum, m) => sum + chargeOn(g, rule('TN').slabs, m), 0);
  const first = [4, 5, 6, 7, 8, 9];
  const second = [10, 11, 12, 1, 2, 3];
  for (const [monthly, due] of [[3500, 0], [4000, 180], [6000, 425], [9000, 930], [11000, 1025], [14000, 1250]]) {
    assert.equal(half(monthly, first), due, `${monthly} first half`);
    assert.equal(half(monthly, second), due, `${monthly} second half`);
  }
});

test('No professional tax charges nobody', () => {
  assert.equal(ptForRow(500000, { pt_state: 'NONE' }, month(2)).pt, 0);
});

test('a state typed in after a month was opened is not reached into that month', () => {
  const r = ptForRow(30000, { pt_state: 'C9' }, month(6));
  assert.equal(r.missing, true);
  assert.equal(r.pt, 200); // the month's own line
});

test('genderOf, rulesOf and the readable slab lines', () => {
  assert.deepEqual(['F', 'female', 'Male', 'm', '', null, 'Other'].map(genderOf), ['female', 'female', 'male', 'male', '', '', 'other']);
  assert.equal(rulesOf({}), null);
  assert.equal(rulesOf({ pt_rules: 'not json' }), null);
  assert.ok(rulesOf({ pt_rules: JSON.stringify(snap) }).states.MH);
  assert.deepEqual(describeSlabs(rule('KA').slabs), ['Below 25,000 - nothing', '25,000 and above - 200 (300 in February)']);
  assert.deepEqual(describeSlabs([]), ['Nothing charged']);
});

test('every ready-made state names where its figures come from', () => {
  for (const s of PT_STATES) {
    assert.ok(s.source && s.source.length > 20, `${s.code} has no source`);
    for (const list of [s.slabs, s.women].filter(Boolean)) {
      for (let i = 1; i < list.length; i++) assert.ok((list[i].over ?? list[i].from) > (list[i - 1].over ?? list[i - 1].from));
    }
  }
});

test('a typed state refuses what cannot be charged, and names the line', () => {
  assert.throws(() => cleanCustomRule({ slabs: [] }), /name/);
  assert.throws(() => cleanCustomRule({ name: 'X', slabs: [{ over: 10000, amount: -1 }] }), /line 1/);
  assert.throws(() => cleanCustomRule({ name: 'X', slabs: [{ over: 'abc', amount: 10 }] }), /line 1/);
  assert.throws(() => cleanCustomRule({ name: 'X', slabs: [{ over: 5, amount: 1 }, { over: 5, amount: 2 }] }), /two lines/);
  const ok = cleanCustomRule({ name: 'Kerala', slabs: [{ over: 20000, amount: 200, february: 300 }, { over: 12000, amount: 120 }, { over: '', amount: '' }] });
  assert.deepEqual(ok.slabs, [{ over: 12000, amount: 120 }, { over: 20000, amount: 200, months: { 2: 300 } }]);
});

/* ---------------- through the server ---------------- */

test('companies and branches carry a state; a new month is opened on the rules; an old month does not move', async () => {
  const admin = session();
  assert.equal((await admin('POST', '/api/auth/setup', { name: 'Ann', username: 'ann', password: 'pass-word-123' })).status, 201);

  // An old month, before state rules: the column is null.
  const gj = db.createCompany({ name: 'NORTH CO' });
  assert.equal(gj.state, 'GJ');
  const old = db.createPeriod({ year: 2026, month: 2 });
  db.db.prepare(`UPDATE periods SET pt_rules = NULL WHERE id = ?`).run(old.id);

  const pune = (await admin('POST', '/api/companies', { name: 'WEST CO', state: 'MH' })).body;
  assert.equal(pune.state, 'MH');
  assert.equal((await admin('PATCH', `/api/companies/${pune.id}`, { state: 'XX' })).status, 400);
  assert.equal((await admin('PATCH', `/api/companies/${pune.id}`, { state: '' })).status, 400);

  // A Gujarat company with a Bengaluru branch.
  const branch = (await admin('POST', '/api/companies/branches', { company_id: gj.id, name: 'Bengaluru', state: 'KA' })).body;
  assert.equal(branch.state, 'KA');

  const a = db.createEmployee({ company_id: gj.id, name: 'RAHUL MEHTA', monthly_salary: 30000 });
  const b = db.createEmployee({ company_id: gj.id, branch_id: branch.id, name: 'NEHA JOSHI', monthly_salary: 30000 });
  const c = db.createEmployee({ company_id: pune.id, name: 'KAVYA RAO', monthly_salary: 20000, gender: 'Female' });
  const d = db.createEmployee({ company_id: pune.id, name: 'ARJUN DESAI', monthly_salary: 20000 });

  const feb = db.createPeriod({ year: 2027, month: 2 });
  assert.ok(rulesOf(feb), 'a new month carries the rules');

  const pt = (periodId) => Object.fromEntries(buildPayroll(periodId).rows.map((r) => [r.employee_name, r.pt]));
  // The old month: everybody on its own line, whatever state.
  assert.deepEqual(pt(old.id), { 'RAHUL MEHTA': 200, 'NEHA JOSHI': 200, 'KAVYA RAO': 200, 'ARJUN DESAI': 200 });
  // The new month: Gujarat on the line, the branch on Karnataka's February,
  // a woman under 25,000 in Maharashtra nothing, a man with no gender recorded the general schedule.
  assert.deepEqual(pt(feb.id), { 'RAHUL MEHTA': 200, 'NEHA JOSHI': 300, 'KAVYA RAO': 0, 'ARJUN DESAI': 300 });

  // The register splits by state and names the one with no gender.
  const report = statutoryReport(buildPayroll(feb.id));
  assert.deepEqual(report.pt.byState.map((s) => s.state), ['GJ', 'KA', 'MH']);
  assert.deepEqual(report.pt.gender_unknown.map((p) => p.name), ['ARJUN DESAI']);

  // A branch handed back to its company follows the company.
  await admin('PATCH', `/api/companies/branches/${branch.id}`, { state: '' });
  assert.equal(pt(feb.id)['NEHA JOSHI'], 200);

  // Taking the current rules onto the old month - an admin's decision.
  const took = await admin('POST', `/api/periods/${old.id}/pt-rules`, {});
  assert.equal(took.status, 200);
  assert.equal(pt(old.id)['KAVYA RAO'], 0);
  // Never a closed month.
  db.db.prepare(`UPDATE periods SET locked = 1 WHERE id = ?`).run(old.id);
  assert.equal((await admin('POST', `/api/periods/${old.id}/pt-rules`, {})).status, 400);
  void a; void c; void d;
});

test('a typed state: saved, used, and not removable while a company is in it', async () => {
  const admin = session();
  assert.equal((await admin('POST', '/api/auth/login', { username: 'ann', password: 'pass-word-123' })).status, 200);
  const made = await admin('POST', '/api/companies/pt-rules', {
    name: 'Kerala', slabs: [{ over: 12000, amount: 120 }, { over: 20000, amount: 200 }],
  });
  assert.equal(made.status, 201);
  assert.equal(made.body.code, 'C1');
  assert.equal((await admin('POST', '/api/companies/pt-rules', { name: 'kerala', slabs: [] })).status, 400);
  assert.equal((await admin('POST', '/api/companies/pt-rules', { name: 'Gujarat', slabs: [] })).status, 400);

  const co = (await admin('POST', '/api/companies', { name: 'SOUTH CO', state: 'C1' })).body;
  assert.equal(co.state, 'C1');
  const list = (await admin('GET', '/api/companies/pt-rules')).body;
  assert.deepEqual(list.usage.C1.companies, ['SOUTH CO']);
  assert.ok(list.states.some((s) => s.code === 'TN'));

  const gone = await admin('DELETE', '/api/companies/pt-rules/C1');
  assert.equal(gone.status, 400);
  assert.match(gone.body.error, /SOUTH CO/);

  db.createEmployee({ company_id: co.id, name: 'MEERA NAIR', monthly_salary: 15000 });
  const mar = db.createPeriod({ year: 2027, month: 3 });
  const row = buildPayroll(mar.id).rows.find((r) => r.employee_name === 'MEERA NAIR');
  assert.equal(row.pt, 120);

  await admin('PATCH', `/api/companies/${co.id}`, { state: 'NONE' });
  assert.equal((await admin('DELETE', '/api/companies/pt-rules/C1')).status, 204);
  // The company moved, so its people follow; the month opened on Kerala
  // still holds Kerala's slabs in its own snapshot.
  assert.equal(buildPayroll(mar.id).rows.find((r) => r.employee_name === 'MEERA NAIR').pt, 0);
  assert.ok(rulesOf(db.getPeriod(mar.id)).states.C1);
});
