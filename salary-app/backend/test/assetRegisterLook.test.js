import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the five KPI cards are the status chips: their counts, and pressing one sets the chip', () => {
  const a = read('frontend/src/components/people/Assets.jsx');
  for (const key of ['all', 'out', 'office', 'maintenance', 'damaged']) {
    assert.match(a, new RegExp(`\\['${key}', '[a-z]+', '`), key);
  }
  assert.match(a, /<span className="n">\{statusCounts\[key\] \?\? 0\}<\/span>/, 'a card counts what its chip lists');
  assert.match(a, /onClick=\{\(\) => setFilter\(filter === key && key !== 'all' \? 'all' : key\)\}/);
});

test('location, condition and purchase year filter the list through the one passes()', () => {
  const a = read('frontend/src/components/people/Assets.jsx');
  const passes = a.slice(a.indexOf('const passes = (a, skip'), a.indexOf('const shown = useMemo'));
  assert.match(passes, /pick\.location/);
  assert.match(passes, /pick\.condition/);
  assert.match(passes, /pick\.bought/);
  // One empty filter set, used by every Clear - a new box cannot be missed.
  assert.match(a, /const NO_PICK = \{[^}]*location: ''[^}]*condition: ''[^}]*bought: ''/);
  assert.equal((strip(a).match(/setPick\(\{ company_id: ''/g) || []).length, 0, 'no hand-written empty pick left');
  // The less-used filters open by themselves when one is set.
  assert.match(a, /const moreOpen = moreFilters \|\| moreSet > 0;/);
});

test('one row menu for the app: Admin and the register share it', () => {
  const users = read('frontend/src/components/admin/Users.jsx');
  const assets = read('frontend/src/components/people/Assets.jsx');
  assert.match(users, /import RowMenu from '\.\.\/RowMenu\.jsx';/);
  assert.match(assets, /import RowMenu from '\.\.\/RowMenu\.jsx';/);
  assert.ok(!/function RowMenu/.test(users), 'no second copy left in Users.jsx');
  // Every action the row had is still reachable from it.
  // A disposal goes through its approval - never a state set from the row.
  assert.match(assets, /ASSET_STATES\.filter\(\(\[key\]\) => key !== 'disposed'\)/);
  for (const words of ['Dispose of it…', 'View details', 'Print label', 'Purchase voucher', 'Back in use', 'Write off…', "'Remove'", 'take it back', 'issue to…']) {
    assert.ok(assets.includes(words), words);
  }
});

test('the whole row opens the asset, but a click on a control stays that control\'s', () => {
  const a = read('frontend/src/components/people/Assets.jsx');
  assert.match(a, /if \(e\.target\.closest\('input, select, textarea, button, a, label, \[role="menu"\]'\)\) return;/);
  assert.match(a, /className="ar-row"/);
});

test('an empty register and a filter that matches nothing say different things', () => {
  const a = read('frontend/src/components/people/Assets.jsx');
  assert.ok(a.includes('Your asset register is empty'));
  assert.ok(a.includes('Add first asset'));
  assert.ok(a.includes('No assets match these filters'));
  assert.ok(!strip(a).includes('Nothing here.'));
});

test('every class the redesigned register uses has a rule', () => {
  const css = read('frontend/src/styles.css');
  for (const cls of ['ar-head', 'ar-head-icon', 'ar-asof', 'ar-kpis', 'ar-filters-btn', 'ar-more-filters', 'ar-add', 'ar-empty', 'ar-empty-icon', 'ar-empty-acts', 'ar-row', 'ar-acts', 'ar-cond', 'ad-kebab', 'ad-menu']) {
    assert.ok(css.includes(`.${cls}`), cls);
  }
  const icons = read('frontend/src/icons.jsx');
  for (const g of ['filter:', 'plus:']) assert.ok(icons.includes(g), g);
});

test('status, fixed or movable and group are dropdowns on the search row, not chip rows', () => {
  const src = read('frontend/src/components/people/Assets.jsx');
  for (const cls of ['status-chips', 'nature-chips', 'group-chips', 'subgroup-chips']) {
    assert.ok(!src.includes(`className="sub-tabs toolbar ${cls}`) && !src.includes(`toolbar group-chips ${cls}`), cls);
  }
  for (const label of ['Status', 'Fixed or movable', 'Group', 'Subgroup']) assert.match(src, new RegExp(`aria-label="${label}"`));
  // Each option still says how many it lists.
  assert.match(src, /\{text\} \(\{statusCounts\[key\] \?\? 0\}\)/);
  assert.match(src, /\{label\} \(\{natures\[key\]\}\)/);
  // Adding a group and managing them are the Group box's own last options.
  assert.match(src, /if \(v === '__add'\) \{ setNewGroup\(''\); return; \}/);
  assert.match(src, /if \(v === '__manage'\) \{ setView\('masters'\); return; \}/);
});

test('the Add asset form attaches the invoice copy and photos through the asset page routes', () => {
  const src = read('frontend/src/components/people/Assets.jsx');
  assert.match(src, /Invoice copy/);
  assert.match(src, /Photos of it/);
  assert.match(src, /api\.upload\(`\/people\/assets\/\$\{assetId\}\/documents`/);
  assert.match(src, /form\.set\('kind', 'invoice'\)/);
  assert.match(src, /api\.upload\(`\/people\/assets\/\$\{assetId\}\/photos`/);
  // The asset is saved first; a failed file says so and keeps the asset.
  assert.match(src, /The asset was added, but/);
  assert.doesNotMatch(src, /attach the PDF from the register once it is added/);
});
