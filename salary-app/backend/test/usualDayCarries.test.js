/**
 * v2.57.54 - the office's usual day carries into a new month.
 *
 * Dinesh, on Vishal Katariya's 1 December (10:17-19:14, 30-minute lunch,
 * "-33 minutes"): "is this ok". November had "Lunch is inside the day"
 * ticked; opening December named only the hours and the PT slab, so the
 * lunch rule and the usual timings fell back to their defaults.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'usualday-'));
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
const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const periodOf = (r) => r.body.period || r.body;

test('a month opened the way the picker opens it keeps the lunch rule and the usual timings', async () => {
  const nov = periodOf(await call('POST', '/api/periods', { year: 2026, month: 11, hours_per_day: 9 }));
  await call('PATCH', `/api/periods/${nov.id}`, {
    lunch_paid: 1, shift_in: '10:00', shift_out: '19:00', shift_lunch_out: '14:00', shift_lunch_in: '14:30',
  });
  // Exactly what PeriodBar's "Open December 2026" sends.
  const dec = periodOf(await call('POST', '/api/periods', { year: 2026, month: 12, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200 }));
  assert.equal(dec.lunch_paid, 1, 'lunch stays inside the day');
  assert.equal(dec.shift_in, '10:00');
  assert.equal(dec.shift_out, '19:00');
  assert.equal(dec.shift_lunch_out, '14:00');
  assert.equal(dec.shift_lunch_in, '14:30');
});

test('a value the caller names still wins, and no month already in the table moves', async () => {
  const jan = periodOf(await call('POST', '/api/periods', { year: 2027, month: 1, lunch_paid: 0, shift_in: '09:00' }));
  assert.equal(jan.lunch_paid, 0);
  assert.equal(jan.shift_in, '09:00');
  assert.equal(jan.shift_out, '19:00', 'what was not named still carries');
  const periods = (await call('GET', '/api/periods')).body.periods;
  const nov = periods.find((p) => p.year === 2026 && p.month === 11);
  assert.equal(nov.lunch_paid, 1, 'opening January touched nothing before it');
  // A month back-filled before the others takes the rule of the latest month before it, or the newest if none.
  const oct = periodOf(await call('POST', '/api/periods', { year: 2026, month: 10 }));
  assert.equal(oct.lunch_paid, 0, 'nothing before October, so it reads off the newest month (January)');
});

test('the very first month opens on the old defaults', async () => {
  const src = read('backend/src/db.js');
  assert.match(src, /USUAL_DAY_FIELDS = \['lunch_paid', 'shift_in', 'shift_out', 'shift_lunch_out', 'shift_lunch_in'\]/);
  assert.match(src, /shift_in: input\.shift_in \|\| before\?\.shift_in \|\| '09:30'/);
});

test('the late/early rule, the grace and the leave rule are NOT carried - each has its own new-month default', () => {
  const src = read('backend/src/db.js');
  const usual = src.slice(src.indexOf('export const USUAL_DAY_FIELDS'), src.indexOf('export function createPeriod'));
  for (const f of ['late_policy', 'day_grace_minutes', 'leave_unpaid']) {
    assert.ok(!usual.includes(`'${f}'`), `${f} must not ride along`);
  }
});

test('the offline build carries the same five', () => {
  const src = read('frontend/src/localStore.js');
  assert.match(src, /lunch_paid: body\.lunch_paid !== undefined \? \(body\.lunch_paid \? 1 : 0\) : before\?\.lunch_paid \? 1 : 0/);
  assert.match(src, /shift_lunch_in: body\.shift_lunch_in \?\? before\?\.shift_lunch_in \?\? ''/);
});

test('ticking the lunch rule re-works the clocked days, and leaves a typed figure alone', () => {
  const src = read('frontend/src/components/TimeSheet.jsx');
  assert.match(src, /const lunchRework = \(nextDeduct\)/);
  const fn = src.slice(src.indexOf('const lunchRework'), src.indexOf('const countEveryMinute'));
  assert.match(fn, /if \(now !== was\) \{\s*typed \+= 1;\s*continue;/, 'a typed figure is counted, not overwritten');
  const toggle = src.slice(src.indexOf('lunchRework(!on)'), src.lastIndexOf('Lunch is inside the day'));
  assert.match(toggle, /onPatchPeriod\(\{ lunch_paid: on \? 1 : 0 \}\)/);
  assert.match(toggle, /await onSave\(change\)/);
});

/*
 * Leave -> Balances (v2.57.54). Dinesh: "isme cl sl ul ka bifucation nahi
 * chioaye / wese hi month wise ka option bhi chiaye / april may june july wese".
 */
test('the leave register shows ONE Leave column, never CL / SL / UL apart', () => {
  const src = read('frontend/src/components/LeaveYearly.jsx');
  for (const head of ['>CL<', '>SL<', '>UL<', "num('CL'", "num('SL'", "num('UL'", "num('Unpaid (UL)'"]) {
    assert.ok(!src.includes(head), `${head} is gone from the register and its prints`);
  }
  assert.match(src, /const leaveOf = \(x\) => \(Number\(x\.CL\) \|\| 0\) \+ \(Number\(x\.SL\) \|\| 0\) \+ \(Number\(x\.UL\) \|\| 0\);/);
  // The split is still one hover away rather than lost.
  assert.match(src, /title=\{leaveSplit\(src\)\}/);
});

test('month by month is a button, and it has a column for every month of the year', () => {
  const src = read('frontend/src/components/LeaveYearly.jsx');
  assert.match(src, /const ALL_MONTHS = \[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12\];/);
  const view = src.slice(src.indexOf("show === 'months' ? ("), src.indexOf('Nobody on the list.'));
  assert.ok(view.includes('ALL_MONTHS.map'), 'the months view draws all twelve');
  assert.ok(!view.includes('monthsWithData.map'), 'not only the months that happen to have something');
  assert.match(src, /<span className="time-seg"[^>]*>[\s\S]*?Whole year[\s\S]*?Month by month/);
  assert.ok(read('frontend/src/styles.css').includes('.time-seg {'), 'the toggle uses a class that has a rule');
});
