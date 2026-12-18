import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../../frontend/src/App.jsx', import.meta.url), 'utf8');
const sheet = readFileSync(new URL('../../frontend/src/components/SalarySheet.jsx', import.meta.url), 'utf8');

test('loans sit under the salary sheet, not on the rail', () => {
  assert.match(app, /const OFF_RAIL = \{ loans: 'sheet' \}/);
  // the rail is drawn from visibleTabs, which drops an off-rail tab only when its parent can be seen
  assert.match(app, /visibleTabs = allowedTabs\.filter\(\(\[key\]\) => !\(OFF_RAIL\[key\] && canSee\(OFF_RAIL\[key\]\)\)\)/);
  assert.match(app, /\{visibleTabs\.map\(/);
  // the parent stays lit while loans are open
  assert.match(app, /tab === key \|\| OFF_RAIL\[tab\] === key/);
  // the page heading still names Loans
  assert.match(app, /allowedTabs\.find\(\(\[k\]\) => k === tab\)/);
});

test('the salary sheet offers the way in, only to a login that may see loans', () => {
  assert.match(app, /onLoans=\{canSee\('loans'\) \? \(\) => setTab\('loans'\) : null\}/);
  assert.match(sheet, /\{onLoans \? <button onClick=\{onLoans\}>Loans &amp; advances<\/button> : null\}/);
});

test('the new state hook is declared before Shell returns early', () => {
  const hook = app.indexOf("const [sheetView, setSheetView] = useState('sheet')");
  const early = app.indexOf('if (!ready) return');
  assert.ok(hook > 0 && early > 0 && hook < early);
});
