import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HELP, searchHelp, helpTopic } from '../../shared/help.js';
import { CHANGELOG, CURRENT, VERSION, hasNews, since } from '../../shared/version.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = (p) => fs.readFileSync(path.join(here, '../../frontend/src', p), 'utf8');

/* ---------------- the help topics ---------------- */

test('every topic explains itself and can be found', () => {
  assert.ok(HELP.length >= 30, `only ${HELP.length} topics`);
  const ids = new Set();
  for (const topic of HELP) {
    assert.ok(topic.id && !ids.has(topic.id), `duplicate or missing id: ${topic.id}`);
    ids.add(topic.id);
    assert.ok(topic.title && topic.title.length > 8, `${topic.id} has no real title`);
    assert.ok(topic.lines?.length, `${topic.id} says nothing`);
    for (const line of topic.lines) assert.ok(line.trim().length > 20, `${topic.id} has a stub line`);
    // Without keywords a topic can only be found by its own title, which is
    // the one wording somebody who needs it does not know.
    assert.ok((topic.keywords || []).length >= 3, `${topic.id} has too few keywords`);
  }
});

test('a topic that names a tab names a real one', () => {
  /*
   * Half of what has been reported as missing in this app was never missing -
   * it was behind a link nobody recognised. So help says where things are,
   * and "Open it →" must not land on a tab that does not exist.
   */
  const app = src('App.jsx');
  /*
   * The key is the first item; what follows it has grown - a label, an icon,
   * and now the right the tab needs. Matching the whole shape meant this
   * stopped finding ANY tab the moment a fourth item was added, and reported
   * it as "0 tabs to check against" rather than as a help topic being wrong.
   */
  const keys = (text) => [...text.matchAll(/^\s*\['([a-z]+)',\s*'[^']+',/gm)].map((m) => m[1]);
  const tabs = new Set(keys(app));
  assert.ok(tabs.size >= 8, `only found ${tabs.size} tabs to check against`);

  /*
   * A STAFF topic belongs to the STAFF app, which is MyPage and not App.
   * The portal has its own rail - Dashboard, My attendance, Holidays and
   * the rest - and a staff topic naming one of those is correct, not a
   * drift. Checking everything against the office's tabs reported the
   * portal's own Dashboard as a tab that does not exist.
   */
  const staffTabs = new Set(keys(src('components/MyPage.jsx')));
  assert.ok(staffTabs.size >= 5, `only found ${staffTabs.size} staff tabs`);

  for (const topic of HELP) {
    if (!topic.tab) continue;
    const allowed = topic.staff ? new Set([...tabs, ...staffTabs]) : tabs;
    assert.ok(
      allowed.has(topic.tab),
      `${topic.id} points at "${topic.tab}", which is not a ${topic.staff ? 'staff or office' : 'tab'}`
    );
  }
});

test('the Hinglish somebody would actually type finds something', () => {
  // Searching "chutti" and getting nothing is the fastest way to decide a
  // help screen is useless.
  for (const word of ['chutti', 'pagar', 'hajri', 'ghante', 'saman', 'mahina', 'foto']) {
    assert.ok(searchHelp(word).length > 0, `nothing found for "${word}"`);
  }
});

test('search puts the topic somebody meant first', () => {
  assert.equal(searchHelp('leave')[0].topic.id.includes('leave'), true);
  assert.equal(searchHelp('sunday')[0].topic.id, 'sunday-register');
  assert.equal(searchHelp('pf')[0].topic.id, 'pf-esi-pt');
  assert.equal(searchHelp('payslip')[0].topic.id, 'payslips');
  assert.equal(searchHelp('backup')[0].topic.id, 'backup');
  assert.equal(searchHelp('essl')[0].topic.id, 'biometric');
});

test('every word has to land, so two words narrow instead of widen', () => {
  const sunday = searchHelp('sunday').length;
  const both = searchHelp('sunday register').length;
  assert.ok(both <= sunday, 'adding a word widened the results');

  // A word in nothing gives nothing, rather than everything.
  assert.deepEqual(searchHelp('zzzqqq'), []);
  assert.deepEqual(searchHelp('sunday zzzqqq'), []);
});

test('an empty search is a contents page, not an empty box', () => {
  assert.equal(searchHelp('').length, HELP.length);
  assert.equal(searchHelp('   ').length, HELP.length);
  // ...and in the order written, which is the reading order of the app.
  assert.equal(searchHelp('')[0].topic.id, HELP[0].id);
});

test('staff see only what applies to them', () => {
  const staff = HELP.filter((t) => t.staff);
  assert.ok(staff.length >= 5, 'a staff login would get almost no help');
  // Nothing that needs a screen they cannot reach.
  for (const id of ['bulk-employees', 'biometric', 'statutory', 'assets', 'roles', 'audit']) {
    assert.equal(helpTopic(id)?.staff, undefined, `${id} is offered to staff`);
  }
  assert.ok(staff.some((t) => t.id === 'apply-leave'));
  assert.ok(staff.some((t) => t.id === 'work-from-home'));
});

test('the traps are written down, because they are the valuable half', () => {
  // These are the sentences that stop somebody losing money, and each one
  // cost a real bug to learn.
  const noteOf = (id) => helpTopic(id)?.note || '';
  assert.match(noteOf('biometric'), /no record|absences nobody earned/i);
  assert.match(noteOf('assets'), /not checked/i);
  assert.match(noteOf('apply-leave'), /nobody|changes nothing/i);
  assert.match(noteOf('short-leave'), /twice/i);
  assert.match(noteOf('late-early'), /twice/i);
  assert.match(noteOf('payslips'), /ONE FILE HOLDS ONE PERSON|one person/i);
  assert.match(noteOf('salary-structure'), /never changes what anybody is paid/i);
  /* Filled in but never changed: the one rule that decides whether a wrong
     UAN can be swapped for another by the person it belongs to. */
  assert.match(noteOf('my-record-fill'), /FILLED IN BUT NOT CHANGED/i);
  /*
   * The trap every hours rule in this app shares, now stated the way it
   * actually works: the day-by-day rule and the month's total are
   * alternatives, while the month's total and the late concession run
   * together and are charged as the greater, never the sum.
   */
  assert.match(noteOf('monthly-hours'), /THE SAME MINUTES ARE NEVER CHARGED TWICE/i);
  assert.match(noteOf('monthly-hours'), /GREATER of the two and never the sum/i);
  /*
   * The one somebody will be surprised by: turning the hours off stops the
   * overtime as well. It is the day count or nothing.
   */
  assert.match(noteOf('days-only'), /TURNING THE HOURS OFF STOPS OVERTIME TOO/i);
  assert.match(noteOf('days-only'), /keeps the rule it was run on/i);
  assert.match(noteOf('shifts'), /SAME LENGTH CHANGES NO FIGURE/i);
  assert.match(noteOf('settings'), /ONE SCREEN OWNS EACH FIGURE/i);
  assert.match(noteOf('my-record-fill'), /Nothing on this form can change your salary/i);
});

/* ---------------- the version and its history ---------------- */

test('the version and the changelog agree, newest first', () => {
  assert.match(VERSION, /^\d+\.\d+\.\d+$/);
  assert.equal(CHANGELOG[0].version, VERSION, 'the top of the history is not this version');
  assert.equal(CURRENT.version, VERSION);

  const rank = (v) => v.split('.').map(Number);
  for (let i = 1; i < CHANGELOG.length; i++) {
    const [a, b] = [rank(CHANGELOG[i - 1].version), rank(CHANGELOG[i].version)];
    const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
    assert.ok(newer > 0, `${CHANGELOG[i - 1].version} is not newer than ${CHANGELOG[i].version}`);
  }

  for (const entry of CHANGELOG) {
    assert.ok(entry.date && entry.title, `${entry.version} has no date or title`);
    assert.ok(entry.items?.length, `${entry.version} lists nothing`);
    for (const item of entry.items) assert.ok(item.length > 25, `${entry.version} has a stub item`);
  }
});

test('never having looked means everything is new, not nothing', () => {
  // The opposite would hide the whole history from somebody opening it for
  // the first time, which is exactly who it is for.
  assert.equal(since('').length, CHANGELOG.length);
  assert.equal(since(null).length, CHANGELOG.length);
  assert.equal(since('9.9.9').length, CHANGELOG.length, 'an unknown version hid the history');
  assert.equal(hasNews(''), true);

  assert.equal(since(VERSION).length, 0);
  assert.equal(hasNews(VERSION), false);
  assert.equal(since(CHANGELOG[1].version).length, 1);
});

test('the build stamp and the version are both on the rail', () => {
  const app = src('App.jsx');
  // The version says which release; the build stamp says which COPY of it -
  // the figure that settles "the update did not take".
  assert.match(app, /v\{VERSION\} · updated \{BUILT_ON\}/);
  assert.match(app, /className="side-version"/);
  assert.match(app, /className="side-help"/);
  // A help dot must never take the app down in a private window.
  assert.match(app, /try \{\s*return localStorage\.getItem\('bnf-hrms-seen-version'\)/);
});

test('the help header is a row, because a global rule says <header> is a column', () => {
  const css = fs.readFileSync(path.join(here, '../../frontend/src/styles.css'), 'utf8');
  /*
   * Not redundant. The panel's header is a <header>, and the global rule for
   * those stacks them. Without an explicit row the close button landed on its
   * own line and the header stood 111px tall instead of 62 - measured. Same
   * family as the checkbox that a global input rule collapsed to 0px.
   */
  const rule = css.match(/\.help-head-row \{[^}]*\}/);
  assert.ok(rule, 'the help header has no rule of its own');
  assert.match(rule[0], /flex-direction: row/);
  assert.match(css, /\.help-head-row > button \{[^}]*flex: 0 0 auto/);
});

test('no two help topics share an id', () => {
  /*
   * A second topic with the same id shadows the first: `helpTopic` finds
   * only one and "Open it" becomes ambiguous. It happened while writing a
   * Settings topic beside one that already existed - the same drift the
   * onboarding topic caused a release earlier, caught here rather than by
   * somebody reading two answers to one question.
   */
  const ids = HELP.map((t) => t.id);
  const seen = new Set();
  const dupes = ids.filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
  assert.deepEqual(dupes, [], `duplicate help ids: ${dupes.join(', ')}`);

  // And no two say the same thing under different ids.
  const titles = HELP.map((t) => t.title.toLowerCase());
  const sameTitle = titles.filter((t, i) => titles.indexOf(t) !== i);
  assert.deepEqual(sameTitle, []);
});
