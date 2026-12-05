/**
 * v2.57.49 - lists to pick from instead of boxes to type into, and a search
 * box on every tab.
 *
 * Dinesh: "cycle me, by me, rating me" (pick, don't type); "sare tab me
 * search ka option do"; and on Add a login, "kiska login banna he o bhi kese
 * pata chalega / name mistake spelling mistake hua to / isme bhi dropdown".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { APPRAISAL_RATINGS, cycleChoices, cycleOf, withValue } from '../../shared/appraisal.js';
import { RATINGS } from '../../shared/interviewEval.js';

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '').replace(/^\s*\/\/.*$/gm, '');

test('a cycle is the April-March financial year, and the list runs newest first', () => {
  assert.equal(cycleOf('2026-12-05'), '2026-27');
  assert.equal(cycleOf('2027-03-31'), '2026-27');
  assert.equal(cycleOf('2027-04-01'), '2027-28');
  assert.equal(cycleOf(''), '');
  assert.deepEqual(cycleChoices('2026-12-05'), ['2027-28', '2026-27', '2025-26', '2024-25', '2023-24']);
});

test('the rating is the interview scale, best first, so one person is rated one way', () => {
  assert.equal(APPRAISAL_RATINGS.length, RATINGS.length);
  assert.equal(APPRAISAL_RATINGS[0], '5 - Excellent');
  assert.equal(APPRAISAL_RATINGS.at(-1), '1 - Poor');
});

test('a value typed before the list existed stays on offer, so an old record does not read blank', () => {
  assert.deepEqual(withValue(['a', 'b'], 'B+'), ['B+', 'a', 'b']);
  assert.deepEqual(withValue(['a', 'b'], 'a'), ['a', 'b']);
  assert.deepEqual(withValue(['a', 'b'], ''), ['a', 'b']);
});

test('the appraisal form picks Cycle, By and Rating from lists - no free text for them', () => {
  const src = strip(read('frontend/src/components/people/Appraisals.jsx'));
  for (const field of ['cycle', 'reviewed_by', 'rating']) {
    const at = src.indexOf(`value={draft.${field}}`);
    assert.ok(at > 0, `${field} is on the form`);
    const tag = src.lastIndexOf('<', at);
    assert.ok(src.slice(tag, tag + 8).startsWith('<select'), `${field} is a select, not a typed box`);
  }
  // The cycle starts on this financial year rather than a placeholder that only looked filled.
  assert.match(src, /cycle: cycleOf\(today\(\)\)/);
});

test('every tab carries one search box, which steps aside where a screen has its own', () => {
  const app = read('frontend/src/App.jsx');
  assert.match(app, /<PageSearch scopeRef=\{mainRef\} resetKey=\{tab\} \/>/);
  assert.match(app, /<main ref=\{mainRef\}/);
  const box = read('frontend/src/components/PageSearch.jsx');
  assert.match(box, /if \(own\) return null;/, 'never two search boxes on one screen');
  assert.match(box, /tbody > tr/);
  // It only hides rows: no saving, no API, no totals.
  assert.doesNotMatch(strip(box), /api\.|fetch\(/);
  const css = read('frontend/src/styles.css');
  assert.match(css, /main tbody > tr\[hidden\][^{]*\{ display: none !important; \}/);
});

test('Add a login picks the name from the staff list, says who already has one, and still allows an outsider', () => {
  const src = strip(read('frontend/src/components/admin/Users.jsx'));
  assert.match(src, /api\s*\.get\('\/employees\?active=true'\)/);
  assert.match(src, /Pick from the staff list/);
  assert.match(src, /already has a login/);
  assert.match(src, /Not on the staff list — type the name/);
  // The username box no longer shows a name as its placeholder - it read as filled in.
  assert.doesNotMatch(src, /placeholder="hema"/);
});

test("one person's leave opens month by month under their own row, off the same counts", () => {
  const src = strip(read('frontend/src/components/LeaveYearly.jsx'));
  assert.match(src, /setOpenMonths\(isOpen \? null : row\.employee_id\)/);
  assert.match(src, /className="ly-person-months"/);
  // Counted per month is the limit's own rule, not a second sum.
  assert.match(src, /days\(usedOf\(l\)\)/);
  assert.match(src, /printPerson\(row\)/);
  const css = read('frontend/src/styles.css');
  for (const cls of ['ly-person-months', 'ly-by-month', 'ly-person']) assert.ok(css.includes(cls), `${cls} has a rule`);
});

test('the search box reads its ref inside the component that draws it', () => {
  const app = read('frontend/src/App.jsx');
  const shell = app.indexOf('function Shell()');
  assert.ok(shell > 0);
  assert.ok(app.indexOf('const mainRef = useRef(null);', shell) > shell, 'mainRef is declared in Shell, where <main> and the box are');
});

test("a search that covers only part of a screen does not hide the page search; the roll call's does", () => {
  const box = read('frontend/src/components/PageSearch.jsx');
  assert.match(box, /:not\(\[data-page-search="partial"\]\)/);
  assert.match(box, /\[data-page-search="own"\]/);
  assert.match(read('frontend/src/components/people/People.jsx'), /data-page-search="partial"/);
  assert.match(read('frontend/src/components/Dashboard.jsx'), /data-page-search="own"/);
});

test('"N more" on an Overview bar card opens the rest, and the value card is measured in rupees', () => {
  const src = strip(read('frontend/src/components/people/AssetDashboard.jsx'));
  const bars = src.slice(src.indexOf('function Bars('), src.indexOf('function ListCard('));
  // The rest is a button that opens the whole list, and folds back.
  assert.match(bars, /onClick=\{\(\) => setAll\(true\)\}/);
  assert.match(bars, /onClick=\{\(\) => setAll\(false\)\}/);
  assert.doesNotMatch(bars, /ao-bar-row static/, 'no dead "N more" line');
  // Bars and the "more" figure follow the card's own measure, never the count on a value card.
  assert.match(bars, /const size = \(r\) => \(money \? Number\(r\.cost\) \|\| 0 : r\.n\)/);
  assert.match(bars, /width: `\$\{\(size\(r\) \/ max\) \* 100\}%`/);
  assert.match(bars, /money \? rupees\(restSize\) : restSize/);
  // Nothing priced is said in words, not drawn as full bars beside Rs 0.
  assert.match(bars, /No purchase cost has been entered/);
});
