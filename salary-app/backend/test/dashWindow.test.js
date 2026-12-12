import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  WINDOWS, averageOf, bestAndWorst, changeOf, chipTone, cleanWindow, totalOf, windowDates,
} from '../../shared/dashWindow.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const strip = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('the window is 7, 30 or 90 days, and anything else is the default', () => {
  assert.deepEqual(WINDOWS, [7, 30, 90]);
  assert.equal(cleanWindow('7'), 7);
  assert.equal(cleanWindow(null), 30);
  assert.equal(cleanWindow(45), 30);
});

test('the dates are the window and the window before, oldest first, across a month end', () => {
  const d = windowDates(new Date(2026, 11, 3), 7);
  assert.equal(d.length, 14);
  assert.deepEqual(d[d.length - 1], { year: 2026, month: 12, day: 3 });
  assert.deepEqual(d[0], { year: 2026, month: 11, day: 20 });
});

test('a day nothing was marked on is left out of an average, never counted as nought', () => {
  const pts = [{ known: true, late: 4 }, { known: false }, { known: true, late: 2 }];
  assert.equal(averageOf(pts, 'late'), 3);
  assert.equal(averageOf([{ known: false }], 'late'), null);
  assert.equal(totalOf(pts, 'late'), 6);
});

test('a change is only stated when there is something to compare against', () => {
  const now = [{ known: true, late: 6 }];
  assert.equal(changeOf(now, [{ known: true, late: 4 }], 'late'), 50);
  assert.equal(changeOf(now, [{ known: false }], 'late'), null, 'no marked day before');
  assert.equal(changeOf(now, [{ known: true, late: 0 }], 'late'), null, 'not against a made-up nought');
});

test('up is good news for attendance and bad news for absence and lateness', () => {
  assert.equal(chipTone('present', 5), 'good');
  assert.equal(chipTone('present', -5), 'bad');
  assert.equal(chipTone('absent', 5), 'bad');
  assert.equal(chipTone('late', -10), 'good');
  assert.equal(chipTone('overtime', 20), 'flat');
  assert.equal(chipTone('late', 0), 'flat');
});

test('best and lowest days come only from days that were marked', () => {
  const { best, worst } = bestAndWorst([
    { known: true, rate: 90, label: 'a' }, { known: false, rate: 0 }, { known: true, rate: 70, label: 'b' },
  ]);
  assert.equal(best.label, 'a');
  assert.equal(worst.label, 'b');
  assert.deepEqual(bestAndWorst([{ known: false }]), { best: null, worst: null });
});

test('the roll call and the window read ONE day rule', () => {
  const d = strip(read('../../frontend/src/components/Dashboard.jsx'));
  assert.match(d, /function classifyDay\(rows, period, shownDay\)/);
  assert.match(d, /classifyDay\(rows, period, shownDay\)/, 'the roll call asks it');
  assert.match(d, /classifyDay\(m\.rows, m\.period, d\.day\)/, 'the window asks it, in that day\'s own month');
  assert.match(d, /out\.accounted =/);
});

test('the dashboard asks for no icon that does not exist', () => {
  const d = read('../../frontend/src/components/Dashboard.jsx');
  const icons = read('../../frontend/src/icons.jsx');
  const used = new Set([...d.matchAll(/Glyph name="([a-z]+)"/g), ...d.matchAll(/icon: '([a-z]+)'/g)].map((m) => m[1]));
  for (const name of used) assert.match(icons, new RegExp(`\\n  ${name}:`), `icon "${name}" is drawn blank`);
});

test('a leave type with no entitlement set is never "over" it', () => {
  const d = strip(read('../../frontend/src/components/Dashboard.jsx'));
  assert.match(d, /\(r\.quotas\?\.\[t\.code\] \|\| 0\) > 0 &&/);
});

test('the glass look stays on the dashboard and carries a dark variant', () => {
  const css = read('../../frontend/src/styles.css');
  assert.match(css, /section\.stack\.dashboard \{/);
  assert.match(css, /:root\[data-theme='dark'\] section\.stack\.dashboard/);
  assert.equal((css.match(/@media print/g) || []).length, 1);
});
