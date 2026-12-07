/*
 * Selling it to another client: the brand is a setting, and BOOKNFLY's rules
 * are switches that a new install starts with off (v2.60.0).
 *
 * Dinesh: "haan 1 aur 2 start karo", then "booknfly jo bana he usko wese hi
 * rakhna" - so the half that matters most is that his install does not move.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BOOKNFLY_BRAND, DEFAULT_BRAND, logoProblem, normaliseBrand,
} from '../../shared/branding.js';
import { OFFICE_RULES } from '../../shared/officeRules.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'branding-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const here = path.dirname(fileURLToPath(import.meta.url));
const front = (f) => fs.readFileSync(path.join(here, '../../frontend/src', f), 'utf8');
const back = (f) => fs.readFileSync(path.join(here, '../src', f), 'utf8');

const db = await import('../src/db.js');
const { freshInstallDefaults } = await import('../src/officeRules.js');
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

/* A real 1x1 PNG. */
const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

test('nothing stored is the neutral brand, never BOOKNFLY', () => {
  assert.deepEqual(normaliseBrand(null), { ...DEFAULT_BRAND });
  assert.equal(normaliseBrand(null).name, 'HRMS');
  assert.equal(normaliseBrand(BOOKNFLY_BRAND).name, 'BOOKNFLY HRMS');
  assert.equal(normaliseBrand(BOOKNFLY_BRAND).builtin_logo, true);
});

test('a logo is read off its bytes: no SVG, no disguise, not too big', () => {
  assert.equal(logoProblem(PNG), null);
  assert.match(logoProblem('data:image/svg+xml;base64,PHN2Zz4='), /SVG is not accepted/);
  assert.match(logoProblem('data:image/png;base64,/9j/4AAQSkZJRg=='), /not the picture it says/);
  assert.match(logoProblem(`data:image/png;base64,${'A'.repeat(500 * 1024)}`), /limit/);
  // a stored logo that fails is dropped, never drawn
  assert.equal(normaliseBrand({ name: 'X', logo: 'data:image/svg+xml;base64,PHN2Zz4=' }).logo, null);
});

const admin = session();

test('a new install: the sign-in page is neutral, and the first admin switches BOOKNFLY’s rules off', async () => {
  const state = await admin('GET', '/api/auth/state');
  assert.equal(state.body.brand.name, 'HRMS');
  assert.equal(state.body.brand.builtin_logo, false);

  const made = await admin('POST', '/api/auth/setup', { name: 'Ann', username: 'ann', password: 'pass-word-123' });
  assert.equal(made.status, 201);
  assert.equal((await admin('GET', '/api/leave/missing-out')).body.rule.on, false);
  assert.equal((await admin('GET', '/api/leave/notice')).body.rule.on, false);
  assert.equal((await admin('GET', '/api/leave/auto-double')).body.rule.on, false);
  assert.equal((await admin('GET', '/api/leave/auto-absent')).body.rule.on, false);
  assert.equal((await admin('GET', '/api/leave/policy')).body.policy.on, false);
  assert.equal((await admin('GET', '/api/attendance/punch-photo-rule')).body.required, false);
});

test('the brand is saved by an admin and reaches the public sign-in state', async () => {
  const saved = await admin('PUT', '/api/auth/brand', { name: 'ACME HRMS', company: 'ACME LTD', logo: PNG });
  assert.equal(saved.status, 200);
  assert.equal(saved.body.brand.logo, PNG);
  const pub = await session()('GET', '/api/auth/state');
  assert.equal(pub.body.brand.name, 'ACME HRMS');
  assert.equal(pub.body.brand.company, 'ACME LTD');
  assert.equal((await session()('PUT', '/api/auth/brand', { name: 'Mine' })).status, 401);
  const bad = await admin('PUT', '/api/auth/brand', { logo: 'data:image/svg+xml;base64,PHN2Zz4=' });
  assert.equal(bad.status, 400);
  assert.equal((await admin('GET', '/api/auth/state')).body.brand.name, 'ACME HRMS', 'a refused logo changes nothing');
});

test('every Office rules switch reads and writes the very route its own screen uses', async () => {
  for (const r of OFFICE_RULES) {
    const read = await admin('GET', `/api${r.read}`);
    assert.equal(read.status, 200, r.read);
    assert.equal(r.on(read.body), false, `${r.key} starts off on a new install`);
  }
  const notice = OFFICE_RULES.find((r) => r.key === 'leave_notice');
  const now = (await admin('GET', `/api${notice.read}`)).body;
  const put = await admin('PUT', `/api${notice.write.path}`, notice.write.body(true, '2026-12-07', now.rule));
  assert.equal(put.status, 200);
  assert.equal(notice.on(await (await admin('GET', `/api${notice.read}`)).body), true);
});

test('a new month opens on the hours rule the office chose; an open month keeps its own', async () => {
  const before = db.createPeriod({ year: 2026, month: 10 });
  assert.equal(before.late_policy, 'none');
  const set = await admin('PUT', '/api/auth/new-month-policy', { policy: 'monthly' });
  assert.equal(set.body.policy, 'monthly');
  assert.equal((await admin('PUT', '/api/auth/new-month-policy', { policy: 'nonsense' })).status, 400);
  const after = db.createPeriod({ year: 2026, month: 11 });
  assert.equal(after.late_policy, 'monthly');
  assert.equal(db.getPeriod(before.id).late_policy, 'none', 'a month already open is not rewritten');
});

test('BOOKNFLY’s install is unchanged: a database with months gets his brand, and nothing is switched off', () => {
  db.db.prepare(`DELETE FROM settings WHERE key = ?`).run(db.BRAND_KEY);
  const brand = db.ensureBranding();
  assert.equal(brand.name, 'BOOKNFLY HRMS');
  assert.equal(brand.company, 'BOOKNFLY');
  assert.equal(brand.builtin_logo, true);
  // a database with months is somebody's running payroll: freshInstallDefaults touches nothing
  db.db.prepare(`DELETE FROM settings WHERE key IN ('missing_out_half_day', 'leave_notice')`).run();
  assert.deepEqual(freshInstallDefaults('test'), []);
  // and a brand somebody saved is never replaced
  db.setBranding({ name: 'Theirs' }, 'test');
  assert.equal(db.ensureBranding().name, 'Theirs');
});

test('no screen writes BOOKNFLY into itself any more', () => {
  for (const f of ['components/Login.jsx', 'App.jsx', 'components/MyPage.jsx',
    'components/hiring/SitTest.jsx', 'components/hiring/CandidateInterviewForm.jsx',
    'components/Reports.jsx', 'components/ReportTable.jsx']) {
    const code = front(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    assert.ok(!/BOOKNFLY HRMS|<h1>BOOKNFLY<\/h1>|<strong>BOOKNFLY<\/strong>|'Booknfly HRMS/.test(code), f);
    assert.ok(!/alt="Booknfly"/.test(code), f);
  }
  assert.match(back('routes/auth.js'), /brand: branding\(\)/);
  assert.match(back('db.js'), /^ensureBranding\(\);$/m, 'his brand is written down when the update starts');
});
