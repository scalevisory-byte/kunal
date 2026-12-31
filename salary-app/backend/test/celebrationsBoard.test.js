/**
 * v2.81.0 - festival wishes and celebrations on both dashboards.
 *
 * Dinesh: "need all festival wishes and celebration on dashboard".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  celebrationBoard, festivalWish, festivalsBetween, peopleDatesBetween, wishText,
} from '../../shared/celebrations.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'celebrations-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const { createServer } = await import('../src/server.js');
const { todayIso } = await import('../../shared/today.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});
function session() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(`${base}${url}`, {
      method,
      headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
}
const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('a festival typed any way gets its own wish; an unknown one still gets a plain one', () => {
  assert.equal(festivalWish('Deepavali').greeting, 'Happy Diwali');
  assert.equal(festivalWish('bakrid').name, 'Eid-ul-Adha');
  assert.equal(festivalWish('Xmas').emoji, '🎄');
  const odd = festivalWish('Office Foundation Day');
  assert.equal(odd.greeting, 'Happy Office Foundation Day');
  assert.equal(odd.known, false);
});

test('a lunar festival is never guessed; a fixed one appears by itself; the office date wins', () => {
  const none = festivalsBetween([], '2026-10-01', '2026-11-30');
  assert.ok(!none.some((f) => f.name === 'Diwali'), 'Diwali has no date until the office gives it one');
  assert.deepEqual(none.map((f) => f.name), ['Gandhi Jayanti']);

  const dec = festivalsBetween([], '2026-12-24', '2027-01-30');
  assert.deepEqual(dec.map((f) => [f.date, f.name]), [
    ['2026-12-25', 'Christmas'], ['2027-01-01', 'New Year 2027'], ['2027-01-14', 'Makar Sankranti'], ['2027-01-26', 'Republic Day'],
  ]);

  const office = festivalsBetween(
    [{ date: '2027-01-15', name: 'Uttarayan', religions: ['Hindu'], code: 'PH' }, { date: '2026-11-08', name: 'Diwali', code: 'PH' }],
    '2026-11-01', '2027-01-30',
  );
  const names = office.map((f) => `${f.date} ${f.name}`);
  assert.ok(names.includes('2026-11-08 Diwali'));
  assert.ok(names.includes('2027-01-15 Uttarayan'), 'the name as the office typed it');
  assert.equal(office.find((f) => f.name === 'Uttarayan').greeting, 'Happy Makar Sankranti and Uttarayan');
  assert.ok(!names.includes('2027-01-14 Makar Sankranti'), 'the calendar date gives way to the office date that year');
});

test('birthdays, anniversaries and joinings - across a year end, on a leap day, and never for leavers', () => {
  const staff = [
    { id: 1, name: 'Amit', dob: '1990-12-30', joined_on: '2020-01-02', active: 1 },
    { id: 2, name: 'Leap', dob: '2000-02-29', active: 1 },
    { id: 3, name: 'Gone', dob: '1990-12-26', active: 0 },
    { id: 4, name: 'Draft', dob: '1990-12-26', active: 1, is_draft: 1 },
    { id: 5, name: 'New', joined_on: '2027-01-04', active: 1 },
    { id: 6, name: 'Left', dob: '1990-12-27', active: 1, left_on: '2026-12-01' },
  ];
  const got = peopleDatesBetween(staff, '2026-12-24', '2027-01-23', '2026-12-24');
  assert.deepEqual(got.map((e) => [e.kind, e.name, e.date]).sort(), [
    ['anniversary', 'Amit', '2027-01-02'],
    ['birthday', 'Amit', '2026-12-30'],
    ['joined', 'New', '2027-01-04'],
  ].sort());
  const leap = peopleDatesBetween(staff, '2027-02-01', '2027-03-01', '2027-02-01').find((e) => e.name === 'Leap');
  assert.equal(leap.date, '2027-02-28', 'a leap-day birthday is kept in a year without one');
  assert.equal(got.find((e) => e.kind === 'anniversary').years, 7);
});

test('the board splits today from what is coming, and a birthday wish never says an age', () => {
  const b = celebrationBoard({
    employees: [{ id: 1, name: 'Amit', dob: '1990-12-24', active: 1 }],
    holidays: [],
    today: '2026-12-24',
  });
  assert.deepEqual(b.today.map((e) => e.kind), ['birthday']);
  assert.equal(b.coming[0].name, 'Christmas');
  assert.equal(b.coming[0].in_days, 1);
  const wish = wishText(b.today[0], 'Acme Travels');
  assert.match(wish, /Happy birthday, Amit/);
  assert.ok(!/36|1990/.test(wish), 'no age, no year of birth');
  assert.match(wishText(b.coming[0], 'Acme Travels'), /Merry Christmas/);
});

test('staff read colleagues by name only - no date of birth, no age, no salary', async () => {
  const admin = session();
  await admin('POST', '/api/auth/setup', { username: 'boss', name: 'Boss', password: 'a-long-enough-password' });
  const co = (await admin('POST', '/api/companies', { name: 'Acme' })).body;
  const company_id = co.id || co.company?.id;
  const today = todayIso();
  const mk = async (body) => (await admin('POST', '/api/employees', { company_id, monthly_salary: 48123, ...body })).body;
  const me = await mk({ name: 'Riya', dob: `1995-${today.slice(5)}` });
  await mk({ name: 'Kiran', dob: `1988-${today.slice(5)}`, designation: 'ACCOUNTANT' });
  const slip = (await admin('POST', '/api/auth/staff', { employee_ids: [me.id] })).body.made[0];
  const staff = session();
  assert.equal((await staff('POST', '/api/auth/login', { username: slip.username, password: slip.password })).status, 200);

  const got = await staff('GET', '/api/me/celebrations');
  assert.equal(got.status, 200);
  const today_ = got.body.today.filter((e) => e.kind === 'birthday');
  assert.deepEqual(today_.map((e) => [e.name, e.self]).sort(), [['Kiran', false], ['Riya', true]]);
  const text = JSON.stringify(got.body);
  for (const bad of ['1988', '1995', 'dob', 'turning', '48123', 'salary']) assert.ok(!text.includes(bad), bad);
});

test('both dashboards carry the board, and neither writes anything', () => {
  const dash = read('frontend/src/components/Dashboard.jsx');
  assert.match(dash, /<CelebrationBoard /);
  assert.match(read('frontend/src/components/my/MyDashboard.jsx'), /<MyCelebrations /);
  for (const f of ['frontend/src/components/CelebrationBoard.jsx', 'frontend/src/components/my/MyCelebrations.jsx']) {
    assert.ok(!/api\.(post|put|patch|delete)\(/.test(read(f)), `${f} must not write`);
  }
});

test('each festival has its own moving pieces, and the motion stops for anybody who asked for less', async () => {
  const { skyFor } = await import('../../shared/celebrations.js');
  assert.equal(skyFor({ kind: 'festival', name: 'Deepavali' }).motion, 'rise');
  assert.ok(skyFor({ kind: 'festival', name: 'Deepavali' }).pieces.includes('🪔'));
  assert.ok(skyFor({ kind: 'festival', name: 'Xmas' }).pieces.includes('❄️'));
  assert.ok(skyFor({ kind: 'festival', name: 'Uttarayan' }).pieces.includes('🪁'));
  assert.ok(skyFor({ kind: 'birthday' }).pieces.includes('🎈'));
  assert.ok(skyFor({ kind: 'festival', name: 'Office Day' }).pieces.length, 'an unknown one still gets confetti');
  assert.match(read('frontend/src/components/CelebrationBoard.jsx'), /<FestiveSky /);
  assert.match(read('frontend/src/components/my/MyCelebrations.jsx'), /<FestiveSky /);
  const css = read('frontend/src/styles.css');
  const at = css.indexOf('.fest-sky { display: none; }');
  assert.ok(at > 0 && css.lastIndexOf('prefers-reduced-motion: reduce', at) > css.lastIndexOf('}\n}', at), 'hidden inside a reduce-motion block');
  assert.ok(!/Math\.random/.test(read('frontend/src/components/FestiveSky.jsx').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '')), 'pieces must not jump on a re-render');
});

test('New Year is on the board with its year, and is never offered as a holiday', async () => {
  const { celebrationBoard, skyFor, wishText } = await import('../../shared/celebrations.js');
  const { fixedFestivalsIn, matchFestival } = await import('../../shared/festivals.js');
  const board = celebrationBoard({ employees: [], holidays: [], today: '2026-12-31' });
  const ny = [...board.today, ...board.coming].find((e) => e.kind === 'festival' && /New Year/.test(e.name));
  assert.ok(ny, 'New Year 2027 is on the board on 31 December');
  assert.equal(ny.name, 'New Year 2027');
  assert.equal(ny.date, '2027-01-01');
  assert.equal(ny.holiday, false);
  assert.equal(skyFor(ny).motion, 'rise');
  assert.match(wishText(ny, 'Acme'), /Happy New Year 2027/);
  assert.ok(!fixedFestivalsIn(1).some((f) => f.name === 'New Year'), 'not a one-click holiday for January');
  assert.equal(matchFestival('Gujarati New Year').name, 'Gujarati New Year');
  assert.equal(matchFestival('Parsi New Year').name, 'Navroz');
});

test('next month can be opened from the 20th, and a month not yet started fills nothing', () => {
  const read = (f) => fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'frontend', 'src', f), 'utf8');
  const bar = read('components/PeriodBar.jsx');
  assert.match(bar, /now\.getDate\(\) >= 20 && !has\(nextYear, nextMonth\)/);
  const grid = read('components/Attendance.jsx');
  assert.match(grid, /notStarted \? \[\] :/, 'a month that has not started is never filled ahead');
  const app = read('App.jsx');
  assert.match(app, /if \(!ahead\) setPeriodId\(created\.id\)/, 'the office stays on its month');
});
