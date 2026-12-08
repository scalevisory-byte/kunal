/*
 * Selling step 7 - the paperwork (v2.65.0).
 *
 * A client hands this software their staff's salary, PAN, Aadhaar and bank
 * details. The in-app half of step 7 is the notice those people are given,
 * plus taking the last "BOOKNFLY" out of letters printed on somebody else's
 * install. The rules pinned here:
 *   - the notice describes what THIS install does, nothing more or less;
 *   - reading it needs no login (the sign-in page, a joiner, a candidate);
 *   - only an admin changes it, and only the known fields are kept;
 *   - a letter with no company falls back to the install's brand company,
 *     which on BOOKNFLY's install is BOOKNFLY - so nothing there changes.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildNotice, cleanNotice, noticeProblems, noticeText } from '../../shared/privacyNotice.js';
import { fallbackCompany, setFallbackCompany } from '../../shared/fallbackCompany.js';
import { askText, QUESTIONS } from '../../shared/interviewForm.js';
import { relievingLetterHtml } from '../../shared/exitLetters.js';
import { offerLetterHtml } from '../../shared/offer.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'privacy-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
delete process.env.BIZCOMPASS_DIR;

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(here, '../..', f), 'utf8');

const db = await import('../src/db.js');
const { createServer } = await import('../src/server.js');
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

const all = (notice) => noticeText(notice);

/* ---------------- the notice itself ---------------- */

test('the notice says only what this install does', () => {
  const plain = all(buildNotice({}, { company: 'ACME' }));
  assert.match(plain, /ACME keeps your employment records/);
  assert.doesNotMatch(plain, /photograph taken when you punch/);
  assert.doesNotMatch(plain, /where you were when you punched/);
  assert.doesNotMatch(plain, /attendance machines/);
  assert.doesNotMatch(plain, /If you applied for a job/);

  const busy = all(
    buildNotice({}, { company: 'ACME', phone_punch: true, punch_photo: true, photo_days: 45, devices: true, hiring: true })
  );
  assert.match(busy, /kept for 45 days and then deleted/);
  assert.match(busy, /where you were when you punched from a phone/);
  assert.match(busy, /attendance machines/);
  assert.match(busy, /If you applied for a job/);
  assert.match(busy, /1 day|45 days/);
  assert.match(all(buildNotice({}, { punch_photo: true, photo_days: 1 })), /kept for 1 day and/);
});

test('the notice names PAN, Aadhaar and bank details, and the rights the Act gives', () => {
  const text = all(buildNotice({}, { company: 'ACME' }));
  for (const word of ['PAN', 'Aadhaar', 'bank account', 'EPFO', 'ESIC', 'Data Protection Board of India']) {
    assert.ok(text.includes(word), word);
  }
  assert.match(text, /not sold/);
});

test('who to contact and how long records are kept come from the office', () => {
  const blank = all(buildNotice({}, { company: 'ACME' }));
  assert.match(blank, /with the HR office/);
  assert.match(blank, /as long as labour and tax laws require/);
  const filled = all(
    buildNotice(
      { contact_name: 'Neha Joshi', contact_role: 'HR Manager', contact_email: 'hr@acme.example', retention: 'Eight years after you leave.' },
      { company: 'ACME' }
    )
  );
  assert.match(filled, /Neha Joshi, HR Manager \(hr@acme\.example\)/);
  assert.match(filled, /Eight years after you leave\./);
  assert.doesNotMatch(filled, /as long as labour and tax laws require/);
});

test('their own text replaces the written one, headings and all', () => {
  const n = buildNotice({ custom: 'Our policy\nWe keep what we must.\n\nAsk the office.' }, { company: 'ACME' });
  assert.equal(n.custom, true);
  assert.deepEqual(n.sections[0], { title: 'Our policy', lines: ['We keep what we must.'] });
  assert.deepEqual(n.sections[1], { title: '', lines: ['Ask the office.'] });
  assert.deepEqual(noticeProblems({ custom: 'x' }), [], 'their own text is theirs to get right');
});

test('only the known fields are kept, and gaps are named', () => {
  const c = cleanNotice({ contact_name: '  Neha   Joshi ', salary: 99999, custom: undefined });
  assert.equal(c.contact_name, 'Neha Joshi');
  assert.ok(!('salary' in c));
  assert.equal(c.custom, '');
  const problems = noticeProblems({ contact_email: 'not-an-email' });
  assert.ok(problems.some((p) => /Nobody is named/.test(p)));
  assert.ok(problems.some((p) => /does not look like an email/.test(p)));
});

/* ---------------- the routes ---------------- */

test('anybody can read it; only an admin can change it', async () => {
  const anon = session();
  const read1 = await anon('GET', '/api/auth/privacy');
  assert.equal(read1.status, 200);
  assert.ok(read1.body.notice.sections.length >= 6);

  const admin = session();
  const made = await admin('POST', '/api/auth/setup', { name: 'Ann', username: 'ann', password: 'pass-word-123' });
  assert.ok(made.status < 300, String(made.status));

  // Somebody not signed in can still READ it, but not change it.
  assert.equal((await anon('GET', '/api/auth/privacy')).status, 200);
  assert.equal((await anon('PUT', '/api/auth/privacy', { contact_name: 'X' })).status, 401);
  assert.equal((await anon('GET', '/api/auth/privacy/edit')).status, 401);

  const put = await admin('PUT', '/api/auth/privacy', {
    contact_name: 'Neha Joshi',
    contact_phone: '9000000000',
    monthly_salary: 999999,
  });
  assert.equal(put.status, 200);
  assert.equal(put.body.stored.contact_name, 'Neha Joshi');
  assert.ok(!('monthly_salary' in put.body.stored));
  assert.ok(put.body.facts, 'the facts travel so the preview can redraw');

  const after = await anon('GET', '/api/auth/privacy');
  assert.match(noticeText(after.body.notice), /Neha Joshi \(9000000000\)/);
  assert.ok(after.body.notice.updated_at);

  // A second PUT naming one box keeps the others.
  await admin('PUT', '/api/auth/privacy', { retention: 'Eight years.' });
  const kept = (await admin('GET', '/api/auth/privacy/edit')).body.stored;
  assert.equal(kept.contact_name, 'Neha Joshi');
  assert.equal(kept.retention, 'Eight years.');
});

test('switching phone punching with photos on reaches the notice by itself', async () => {
  const before = noticeText(db.privacyNotice());
  assert.doesNotMatch(before, /photograph taken when you punch/);
  db.setSetting('punch_enabled', { on: true }, 'test');
  db.setSetting('punch_photo', { required: true, keep_days: 30 }, 'test');
  const after = noticeText(db.privacyNotice());
  assert.match(after, /kept for 30 days/);
  assert.match(after, /where you were when you punched/);
});

/* ---------------- no BOOKNFLY on somebody else's letter ---------------- */

test("a letter with no company falls back to the install's brand, never BOOKNFLY", () => {
  setFallbackCompany('');
  assert.equal(fallbackCompany(), 'the company');
  const plain = relievingLetterHtml({ employee: { name: 'Rahul Mehta' }, exit: {} });
  assert.doesNotMatch(plain, /BOOKNFLY/);
  setFallbackCompany('ACME TRADERS');
  assert.match(relievingLetterHtml({ employee: { name: 'Rahul Mehta' }, exit: {} }), /ACME TRADERS/);
  assert.match(offerLetterHtml({ candidate_name: 'Rahul Mehta', designation: 'Clerk' }), /ACME TRADERS/);
  // A company of its own always wins.
  assert.match(offerLetterHtml({ company_name: 'KAVYA FOODS', designation: 'Clerk' }), /KAVYA FOODS/);
});

test("on BOOKNFLY's install the fallback is still BOOKNFLY", () => {
  db.setBranding({ name: 'BOOKNFLY HRMS', company: 'BOOKNFLY' }, 'test');
  assert.equal(fallbackCompany(), 'BOOKNFLY');
  assert.match(relievingLetterHtml({ employee: { name: 'Rahul Mehta' }, exit: {} }), /BOOKNFLY/);
});

test('the interview question names the opening’s company, not BOOKNFLY', () => {
  const q = QUESTIONS.find((x) => x.key === 'why_booknfly');
  assert.ok(q, 'the key is kept - renaming it would orphan recorded answers');
  assert.equal(askText(q, 'ACME TRADERS'), 'Why do you want to join ACME TRADERS?');
  assert.equal(askText(q, ''), 'Why do you want to join us?');
  assert.equal(askText(QUESTIONS[0], 'ACME'), QUESTIONS[0].q);
  for (const f of ['frontend/src/components/hiring/InterviewForms.jsx', 'frontend/src/components/hiring/CandidateInterviewForm.jsx', 'shared/interviewPrint.js']) {
    assert.doesNotMatch(read(f), /\{q\.q\}|esc\(q\.q\)/, `${f} prints the raw question`);
  }
});

test("nothing that ships prints 'BOOKNFLY' as a fallback any more", () => {
  const dirs = ['shared'];
  for (const d of dirs) {
    for (const f of fs.readdirSync(path.join(here, '../..', d))) {
      if (!f.endsWith('.js') || f === 'branding.js') continue;
      const src = read(`${d}/${f}`);
      assert.doesNotMatch(src, /\|\|\s*'BOOKNFLY'|=\s*'BOOKNFLY'/, `${d}/${f}`);
    }
  }
});

test('the notice is linked wherever personal data is asked for', () => {
  for (const f of [
    'frontend/src/components/Login.jsx',
    'frontend/src/components/JoinPage.jsx',
    'frontend/src/components/hiring/Apply.jsx',
  ]) {
    assert.match(read(f), /<PrivacyLink/, f);
  }
  assert.match(read('frontend/src/components/MyPage.jsx'), /<PrivacyDialog/);
  // An invented class with no rule behind it renders as nothing at all.
  const css = read('frontend/src/styles.css');
  for (const cls of ['pn-link', 'pn-modal', 'pn-head', 'pn-body', 'pn-section', 'pn-foot', 'pn-admin', 'pn-preview', 'pn-own']) {
    assert.ok(css.includes(`.${cls}`), cls);
  }
});
