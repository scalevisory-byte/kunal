/**
 * v2.72.0 - overtime paid at a rate of the month's choosing.
 *
 * A client office pays overtime at double. Only overtime PAID is multiplied;
 * hours short are still deducted at the ordinary rate, and a month with no
 * rate set (every month ever run) comes out exactly as before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { calculateRow, otRate, OT_RATES } from '../../shared/calc.js';

const period = { working_days: 26, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200, late_policy: 'hours' };
const row = (extra = {}) => ({ salary: 26000, ...extra });

test('no rate set is the ordinary rate, and a month comes out exactly as before', () => {
  assert.equal(otRate({}), 1);
  assert.equal(otRate(null), 1);
  for (const typed of [120, -120, 0]) {
    const a = calculateRow(row({ ot_minutes_override: typed }), period, {});
    const b = calculateRow(row({ ot_minutes_override: typed }), { ...period, ot_rate: 1 }, {});
    assert.deepEqual(a, b);
  }
});

test('double pays overtime twice over, and only overtime', () => {
  const p2 = { ...period, ot_rate: 2 };
  const once = calculateRow(row({ ot_minutes_override: 120 }), period, {});
  const twice = calculateRow(row({ ot_minutes_override: 120 }), p2, {});
  assert.equal(twice.ot_salary, Math.round(once.ot_salary * 2 * 100) / 100);
  assert.ok(twice.net_salary > once.net_salary);
  assert.equal(twice.ot_rate, 2);
  // 120 minutes at 26,000 / 26 / 9 / 60 = 222.22, doubled.
  assert.equal(twice.ot_salary, 444.44);
});

test('hours short are deducted at the ordinary rate, never doubled', () => {
  const short1 = calculateRow(row({ ot_minutes_override: -120 }), period, {});
  const short2 = calculateRow(row({ ot_minutes_override: -120 }), { ...period, ot_rate: 2 }, {});
  assert.equal(short2.ot_salary, short1.ot_salary);
  assert.equal(short2.net_salary, short1.net_salary);
});

test('overtime from the clock is doubled too, and a rupee figure typed over it is not', () => {
  const att = { 3: { code: 'P', minutes: 90 } };
  const a = calculateRow(row(), period, att);
  const b = calculateRow(row(), { ...period, ot_rate: 2 }, att);
  // 90 minutes at 26,000 / 26 / 9 / 60, doubled.
  assert.ok(Math.abs(b.ot_salary - 90 * (1000 / 9 / 60) * 2) < 0.01);
  assert.ok(Math.abs(b.ot_salary - a.ot_salary * 2) < 0.02);
  const typed = calculateRow(row({ ot_amount_override: 500 }), { ...period, ot_rate: 2 }, att);
  assert.equal(typed.ot_salary, 500);
});

test('the monthly hours preview prices overtime at the rate too', () => {
  const att = {};
  for (let d = 1; d <= 3; d++) att[d] = { code: 'P', in_time: '09:00', out_time: '20:00', minutes: 120 };
  const p = { ...period, late_policy: 'monthly' };
  const a = calculateRow(row(), p, att);
  const b = calculateRow(row(), { ...p, ot_rate: 2 }, att);
  assert.ok(a.monthly_hours_amount > 0);
  assert.ok(Math.abs(b.monthly_hours_amount - a.monthly_hours_amount * 2) < 0.02);
});

test('a rate nobody could mean reads as the ordinary one', () => {
  for (const bad of [0, -2, 10, 'x', '']) assert.equal(otRate({ ot_rate: bad }), 1);
  assert.deepEqual(OT_RATES, [1, 1.5, 2]);
});

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'otrate-'));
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

test('the server stores the rate, refuses nonsense, and a new month carries it', async () => {
  const nov = periodOf(await call('POST', '/api/periods', { year: 2026, month: 11 }));
  assert.equal(nov.ot_rate, 1, 'a month opens on the ordinary rate');
  const set = periodOf(await call('PATCH', `/api/periods/${nov.id}`, { ot_rate: 2 }));
  assert.equal(set.ot_rate, 2);
  const bad = periodOf(await call('PATCH', `/api/periods/${nov.id}`, { ot_rate: 50 }));
  assert.equal(bad.ot_rate, 1);
  await call('PATCH', `/api/periods/${nov.id}`, { ot_rate: 2 });
  const dec = periodOf(await call('POST', '/api/periods', { year: 2026, month: 12 }));
  assert.equal(dec.ot_rate, 2, 'the next month starts on the same rate');
  const jan = periodOf(await call('POST', '/api/periods', { year: 2027, month: 1, ot_rate: 1.5 }));
  assert.equal(jan.ot_rate, 1.5, 'a rate the caller names wins');
});

test('every screen that sets it reads the one list', () => {
  const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
  for (const f of ['frontend/src/components/admin/Settings.jsx', 'frontend/src/components/admin/OfficeRules.jsx', 'frontend/src/components/Setup.jsx']) {
    assert.match(read(f), /OT_RATES\.map/, f);
  }
  assert.match(read('frontend/src/localStore.js'), /'ot_rate'/);
});
