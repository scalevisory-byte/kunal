import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATEGORIES,
  FILTERS,
  REPORTS,
  STATUS,
  accepts,
  catalogueTotals,
  reportsIn,
} from '../../shared/reportCatalog.js';

/*
 * The catalogue is the Reports screen's backbone, so what these pin is that it
 * cannot drift: no report in a category that does not exist, no status the
 * screen cannot render, no filter the bar does not know how to draw, and no
 * two reports sharing an id.
 */

test('every report lands in a real category with a real status', () => {
  const categories = new Set(CATEGORIES.map((c) => c.key));
  for (const r of REPORTS) {
    assert.ok(categories.has(r.category), `${r.id}: unknown category ${r.category}`);
    assert.ok(STATUS[r.status], `${r.id}: unknown status ${r.status}`);
    assert.ok(r.name && r.id, 'every report needs a name and an id');
  }
});

test('ids are unique, because the screen keys rows on them', () => {
  const ids = REPORTS.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
});

test('every filter a report asks for is one the bar can draw', () => {
  for (const r of REPORTS) {
    for (const f of r.filters) {
      assert.ok(FILTERS.includes(f), `${r.id}: unknown filter ${f}`);
    }
  }
});

test('a report that is not finished says why', () => {
  for (const r of REPORTS) {
    if (r.status === 'ready') continue;
    // Either it points at where it lives today, or it explains the gap.
    assert.ok(r.at || r.note, `${r.id}: unfinished and says nothing about it`);
  }
});

test('nothing claims to be ready with nowhere to reach it', () => {
  for (const r of REPORTS.filter((x) => x.status === 'ready')) {
    assert.ok(r.at, `${r.id}: ready but no panel, file or tab`);
  }
});

/*
 * The specification asked for sixty reports in eight categories. Those counts
 * are pinned exactly, so dropping one is caught — and anything the APP has
 * beyond the spec (hiring) is allowed, but has to be deliberate rather than
 * drift.
 */
test('every category in the specification carries exactly what it asked for', () => {
  const spec = {
    attendance: 10, payroll: 10, leave: 5, statutory: 8,
    employee: 6, loans: 5, assets: 7, mis: 9,
  };
  /*
   * Reports the APP carries beyond the specification, named one by one. The
   * count is still pinned per category, so dropping a report is caught and
   * adding one has to be declared here - but the spec is not a ceiling. The
   * leave ledger and the year end were asked for by name in the leave
   * brief and are reports in their own right.
   */
  const beyondSpec = {
    /* Asked for by name once the readers were live: "punch id report kahi
       dikhta he?". The number was a column on the Employees table and a list
       inside the import panel that vanished with the file - there was nowhere
       to open on an ordinary day and ask whose attendance will not arrive.
       It is not a month's report: it reads the staff list as it is today. */
    attendance: [
      'punch-ids',
      /* "sare employee ka total punches dekhne ho alag se ek uska report bhi
         banana / o sirf dekhne k liye hoga". The Punch ID report says whether
         somebody COULD be reached; this says whether they actually are. It
         counts raw events and is never a second opinion about attendance. */
      'punch-totals',
      /* "sare logs kaha dikhte he?" - and the honest answer was that this one
         did not exist. Punch totals COUNTS the events; this LISTS them, one
         line each, so a disputed morning can actually be read. It is the raw
         record and never a second opinion about attendance. */
      'punch-log',
    ],
    /* "Apply only leave bonus formula and make leave bonus register" - the
       contract's yearly bonus, a person a line, month by month. */
    /* v2.57.5, "leave calendar report me bhi same karo": it lived only on the
       Leave tab, so the report he asked about did not exist here. */
    leave: ['leave-ledger', 'leave-year-end', 'leave-bonus-register', 'leave-calendar'],
    /* Asked for by name: "staff wise email & mobile number ka list bhi
       chiaye with deopartmmet role". The employee export carries forty
       columns including salaries, so this is deliberately its own report
       rather than another column on that one. */
    employee: [
      'employee-contacts',
      /* "auto appraisal list for proper in uniform whole month, discipline,
         time, attendance, target". The month's own records laid against five
         criteria - it raises no appraisal and rates nobody. */
      'appraisal-sheet',
    ],
  };
  for (const [key, count] of Object.entries(spec)) {
    const extras = beyondSpec[key] || [];
    assert.equal(
      reportsIn(key).length,
      count + extras.length,
      `${key} should carry ${count}${extras.length ? ` plus ${extras.join(', ')}` : ''}`
    );
    for (const id of extras) {
      assert.ok(REPORTS.some((r) => r.id === id), `${id} is declared but not listed`);
    }
  }
  assert.equal(Object.values(spec).reduce((a, b) => a + b, 0), 60);

  // Beyond the spec as a whole category: hiring, because the module exists
  // and its reports were reachable only from inside the Hiring tab.
  const extra = CATEGORIES.map((c) => c.key).filter((k) => !(k in spec));
  assert.deepEqual(extra, ['hiring']);

  const beyond = Object.values(beyondSpec).reduce((n, list) => n + list.length, 0);
  const totals = catalogueTotals();
  assert.equal(totals.total, 60 + beyond + reportsIn('hiring').length);
  assert.equal(totals.ready + totals.partial + totals.planned, totals.total);
  // Every category carries something; an empty heading is a hole in the screen.
  for (const c of CATEGORIES) {
    assert.ok(reportsIn(c.key).length > 0, `${c.key} has no reports`);
  }
});

test('phase 1 is the five essential categories, and only those', () => {
  const phase1 = new Set(REPORTS.filter((r) => r.phase === 1).map((r) => r.category));
  assert.deepEqual(
    [...phase1].sort(),
    ['attendance', 'employee', 'leave', 'payroll', 'statutory']
  );
  const phase2 = new Set(REPORTS.filter((r) => r.phase === 2).map((r) => r.category));
  assert.deepEqual([...phase2].sort(), ['assets', 'hiring', 'loans', 'mis']);
});

test('a category lists what works before what does not', () => {
  const rows = reportsIn('attendance');
  const ranks = rows.map((r) => ({ ready: 0, partial: 1, planned: 2 })[r.status]);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b), 'ready first, planned last');
});

test('the bar only offers a filter the report accepts', () => {
  const payslip = REPORTS.find((r) => r.id === 'payslip');
  assert.equal(accepts(payslip, 'employee'), true);
  // v2.56.1, rewritten to state the rule: the report lists the month's slips
  // (and prints them all), so a department narrows which slips are listed.
  assert.equal(accepts(payslip, 'department'), true, 'the slips can be narrowed to a department');
  assert.equal(accepts(payslip, 'from'), false, 'a slip is one month, not a date range');

  const byCompany = REPORTS.find((r) => r.id === 'payroll-by-company');
  assert.equal(accepts(byCompany, 'employee'), false, 'a company summary is not per employee');
  assert.equal(accepts(undefined, 'month'), false, 'and nothing is not a report');
});
