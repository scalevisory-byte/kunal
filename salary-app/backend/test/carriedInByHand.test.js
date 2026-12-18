import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/*
 * v2.79.6 - HR: "yaha pe manually leave dalne ka option bhi do" (the Before
 * app figure on Leave -> Balances). Typing one person's figure goes through
 * the SAME POST the sheet uses, so the one-figure-per-person rule holds.
 */
const here = path.dirname(fileURLToPath(import.meta.url));
const src = (f) => fs.readFileSync(path.join(here, '../../frontend/src/components', f), 'utf8');

test('the panel types one person through the same route as the sheet', () => {
  const s = src('LeaveCarriedIn.jsx');
  const hand = s.slice(s.indexOf('const saveHand'), s.indexOf('const saveHand') + 1500);
  assert.match(hand, /api\.post\('\/leave\/carried-in'/);
  assert.match(hand, /lines: \[\{ employee_id: Number\(hand\.employee_id\), days: n \}\]/);
  assert.match(hand, /window\.confirm/, 'it asks before it writes');
  assert.match(s, /onClick=\{\(\) => handFor\(r\)\}/, 'every stored line has a Change button');
});

test('the Before app figure on the register opens the panel on that person', () => {
  const y = src('LeaveYearly.jsx');
  assert.match(y, /onBefore\(row\)/);
  assert.doesNotMatch(y, /<td className="num" title=\{beforeTitle\(row\)\}>\{dash\(beforeOf\(row\)\)\}<\/td> : null/,
    'both register views draw the figure through beforeCell');
  const l = src('Leave.jsx');
  assert.match(l, /editFor=\{carriedFor\}/);
  assert.match(l, /employees=\{employees\}/);
});
