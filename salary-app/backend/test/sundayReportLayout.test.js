import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { REPORTS } from '../../shared/reportCatalog.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');

test('the Sunday working register report is drawn in the Sunday tab layout, not the flat CSV', () => {
  const entry = REPORTS.find((r) => r.id === 'sunday-register');
  assert.equal(entry.at, 'panel:sunday-register');
  const reports = read('../../frontend/src/components/Reports.jsx');
  assert.match(reports, /'sunday-register': \(\) => monthly\(\(p\) => <SundayReport payroll=\{p\} \/>\)/);
});

test('the report reads the same figures as the Sunday tab and changes nothing', () => {
  const src = strip(read('../../frontend/src/components/SundayReport.jsx'));
  for (const fn of ['calculateRow', 'sundayDutyFor', 'sundayLeavers']) assert.match(src, new RegExp(`${fn}\\(`));
  assert.doesNotMatch(src, /api\.(post|patch|put|delete)|onPatchRow/);
  // A column per Sunday / holiday, with the hours under the tick.
  assert.match(src, /dates\.map\(\(d\) =>/);
  assert.match(src, /sun-hrs/);
});
