/*
 * The licence a client's install runs on (v2.62.0, selling step 4).
 *
 * Dinesh's three answers: grace, then READ-ONLY (never locked away); a 30-day
 * trial for a new install; a staff limit per key. And his standing rule from
 * step 1: BOOKNFLY's own install never needs a licence.
 *
 * Keys here are signed with a pair made for the test - the real private key
 * is never in this repository.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateKeyPairSync, sign } from 'node:crypto';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'licence-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '../..');

const db = await import('../src/db.js');
const lic = await import('../src/licence.js');
const shared = await import('../../shared/licence.js');
const { todayIso } = await import('../../shared/today.js');
const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// A pair of our own, put in place of the shipped public key.
const pair = generateKeyPairSync('ed25519');
const spki = pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
lic.useLicenceKeysForTests([{ kid: 't1', spki }]);
const stranger = generateKeyPairSync('ed25519');

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
function makeKey(fields, { key = pair.privateKey, kid = 't1' } = {}) {
  const payload = {
    v: 1, id: 'TEST-1', kid, client: 'Acme Pvt Ltd', install: lic.installCode(),
    issued_on: todayIso(), expires_on: '2099-12-31', max_employees: null, ...fields,
  };
  const part = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
  return `HRMS1.${part}.${b64url(sign(null, Buffer.from(part, 'utf8'), key))}`;
}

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
const admin = session();
const storedLicence = () => db.getSetting(db.LICENCE_KEY, null);
const putLicence = (value) => db.setSetting(db.LICENCE_KEY, value, 'test');
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);

test('a new, empty install starts a 30-day trial and gets an install code', () => {
  assert.deepEqual(storedLicence(), { trial_started: todayIso() });
  assert.match(lic.installCode(), /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  const now = lic.licenceNow();
  assert.equal(now.mode, 'trial');
  assert.equal(now.days_left, 30);
  assert.equal(now.read_only, false);
});

test('an install that already has data is the owner\'s own copy, decided once', () => {
  const before = storedLicence();
  db.db.prepare(`DELETE FROM settings WHERE key = ?`).run(db.LICENCE_KEY);
  const company = db.createCompany({ name: 'OWN CO' });
  db.createEmployee({ name: 'Already Here', company_id: company.id, monthly_salary: 10000 });
  assert.deepEqual(db.ensureLicence(), { own: true });
  // Decided once: emptying the tables later does not turn the trial on.
  assert.deepEqual(db.ensureLicence(), { own: true });
  const now = lic.licenceNow();
  assert.equal(now.mode, 'own');
  assert.equal(now.level, null);
  assert.equal(now.message, '');
  // An own copy is never offered a key.
  assert.match(lic.enterKey(makeKey({}), 'Ann').error, /own copy/);
  putLicence(before);
});

test('the trial, the warning, the grace and read-only, in order', () => {
  const s = (args) => shared.licenceState({ today: '2027-01-01', ...args });
  assert.equal(s({ trialStarted: '2026-12-20' }).level, 'info');
  assert.equal(s({ trialStarted: '2026-12-05' }).level, 'warn'); // 3 days left
  const over = s({ trialStarted: '2026-11-01' });
  assert.equal(over.mode, 'trial_over');
  assert.equal(over.read_only, true);

  const key = (expires_on) => ({ client: 'X', expires_on, max_employees: null });
  assert.equal(s({ licence: key('2027-06-01') }).mode, 'licensed');
  assert.equal(s({ licence: key('2027-06-01') }).level, null);
  const soon = s({ licence: key('2027-01-20') });
  assert.equal(soon.mode, 'expiring');
  assert.equal(soon.days_left, 19);
  const grace = s({ licence: key('2026-12-25') });
  assert.equal(grace.mode, 'grace');
  assert.equal(grace.read_only, false, 'the grace still writes');
  assert.equal(grace.grace_ends_on, '2027-01-09');
  const gone = s({ licence: key('2026-12-01') });
  assert.equal(gone.mode, 'expired');
  assert.equal(gone.read_only, true);
  assert.match(gone.message, /seen, printed and exported/);
});

test('a key is refused when it is forged, tampered with, for another install, or already over', () => {
  assert.match(lic.verifyKey('hello').error, /not a licence key/);
  assert.match(lic.verifyKey(makeKey({}, { key: stranger.privateKey })).error, /not issued for this software/);
  // Change what the key says and keep its signature.
  const real = makeKey({ max_employees: 10 });
  const [prefix, part, sig] = real.split('.');
  const said = JSON.parse(Buffer.from(part, 'base64').toString('utf8'));
  const forgedPart = b64url(Buffer.from(JSON.stringify({ ...said, max_employees: 1000 }), 'utf8'));
  assert.match(lic.verifyKey(`${prefix}.${forgedPart}.${sig}`).error, /not issued for this software/);
  // A kid that is not ours is not tried against the others.
  assert.match(lic.verifyKey(makeKey({}, { kid: 'nope' })).error, /not issued/);
  assert.match(lic.enterKey(makeKey({ install: 'ZZZZ-ZZZZ' }), 'Ann').error, /made for install ZZZZ-ZZZZ/);
  assert.match(lic.enterKey(makeKey({ expires_on: daysAgo(3) }), 'Ann').error, /already passed/);
  // Pasting does things to text: spaces, line breaks and quotes are forgiven.
  const k = makeKey({});
  assert.ok(lic.verifyKey(`"${k.slice(0, 40)}\n ${k.slice(40)}"`).payload);
});

test('read-only: everything can be read, signing in and punching still work, nothing else writes', async () => {
  // First admin while the trial is running.
  const made = await admin('POST', '/api/auth/setup', { name: 'Ann', username: 'ann', password: 'pass-word-123' });
  assert.equal(made.status, 201);
  const before = storedLicence();
  putLicence({ trial_started: daysAgo(40) });

  const state = await admin('GET', '/api/auth/state');
  assert.equal(state.body.licence.mode, 'trial_over');
  assert.equal(state.body.licence.read_only, true);

  assert.equal((await admin('GET', '/api/employees')).status, 200, 'reading is never stopped');
  const add = await admin('POST', '/api/employees', { name: 'Blocked', company_id: 1 });
  assert.equal(add.status, 403);
  assert.match(add.body.error, /read-only/);
  assert.equal((await admin('POST', '/api/periods', { year: 2027, month: 3 })).status, 403);
  // The way out is never shut: the licence screen answers.
  assert.equal((await admin('GET', '/api/auth/licence')).status, 200);
  assert.equal(shared.allowedWhileReadOnly('POST', '/api/me/punch'), true);
  assert.equal(shared.allowedWhileReadOnly('POST', '/api/punch/abc.def/punch'), true);
  assert.equal(shared.allowedWhileReadOnly('POST', '/api/punch/abc.def/requests'), false);

  // A key brings it back, and the key itself is never handed back out.
  const key = makeKey({ expires_on: '2099-12-31' });
  const put = await admin('PUT', '/api/auth/licence', { key });
  assert.equal(put.status, 200, JSON.stringify(put.body));
  assert.equal(put.body.mode, 'licensed');
  assert.equal(put.body.licence.client, 'Acme Pvt Ltd');
  assert.ok(!JSON.stringify(put.body).includes(key.split('.')[2]), 'the key is not returned');
  assert.ok(!JSON.stringify((await admin('GET', '/api/auth/licence')).body).includes(key.split('.')[2]));
  assert.equal((await admin('POST', '/api/periods', { year: 2027, month: 3 })).status, 201);

  // The audit line says what the key covers, never the key.
  const trail = JSON.stringify(db.db.prepare(`SELECT * FROM audit_log WHERE entity = 'licence'`).all());
  assert.match(trail, /until 2099-12-31/);
  assert.ok(!trail.includes(key.split('.')[1]));
  putLicence(before);
});

test('a key on file that no longer checks out is no key at all', () => {
  const before = storedLicence();
  const k = makeKey({});
  putLicence({ trial_started: daysAgo(40), key: k.slice(0, -4) + 'AAAA' });
  const now = lic.licenceNow();
  assert.equal(now.mode, 'trial_over');
  assert.equal(now.key_on_file_rejected, true);
  putLicence(before);
});

test('the staff limit refuses the next person, never anybody already on the payroll', async () => {
  const before = storedLicence();
  const company = db.createCompany({ name: 'LIMIT CO' });
  db.db.prepare(`DELETE FROM settings WHERE key = ?`).run(db.LICENCE_KEY);
  putLicence({ trial_started: todayIso() });
  const counted = db.payrollHeadcount();
  assert.equal(lic.enterKey(makeKey({ max_employees: counted + 1 }), 'Ann').ok, true);

  const add = (name, extra = {}) => admin('POST', '/api/employees', { name, company_id: company.id, ...extra });
  assert.equal((await add('One More')).status, 201);
  const refused = await add('One Too Many');
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, new RegExp(`covers ${counted + 1} people`));
  // A draft and somebody off the payroll are not counted, so they can be added.
  assert.equal((await add('A Draft', { is_draft: 1 })).status, 201);
  assert.equal((await add('The Owner', { not_on_payroll: 1 })).status, 201);
  const owner = db.listEmployees({}).find((e) => e.name === 'The Owner');
  // ...but putting them ON the payroll is adding somebody.
  assert.equal((await admin('PATCH', `/api/employees/${owner.id}`, { not_on_payroll: 0 })).status, 400);
  // Making room works: somebody leaves, somebody joins.
  const one = db.listEmployees({}).find((e) => e.name === 'One More');
  db.updateEmployee(one.id, { active: 0 });
  assert.equal((await add('Their Replacement')).status, 201);
  // Nobody already on is touched by a lower limit.
  assert.equal(lic.enterKey(makeKey({ max_employees: 1 }), 'Ann').ok, true);
  assert.equal(db.payrollHeadcount(), counted + 1);
  putLicence(before);
});

test('the shipped public key verifies a key the Licence Maker\'s method produces', async () => {
  // The browser tool signs with WebCrypto; node's webcrypto is the same API.
  const { subtle } = globalThis.crypto;
  const kp = await subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const spkiOut = Buffer.from(await subtle.exportKey('spki', kp.publicKey)).toString('base64');
  const part = b64url(Buffer.from(JSON.stringify({ v: 1, kid: 'w1', client: 'Web', install: null, expires_on: '2099-01-01', max_employees: 5 })));
  const sig = b64url(Buffer.from(await subtle.sign({ name: 'Ed25519' }, kp.privateKey, new TextEncoder().encode(part))));
  const keys = [{ kid: 'w1', spki: spkiOut }];
  lic.useLicenceKeysForTests(keys);
  try {
    assert.equal(lic.verifyKey(`HRMS1.${part}.${sig}`).payload.max_employees, 5);
  } finally {
    lic.useLicenceKeysForTests([{ kid: 't1', spki }]);
  }
});

test('the private key is nowhere in the repository, and the maker loads nothing from outside', () => {
  const tracked = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (['node_modules', '.git', 'dist', 'public', 'data', 'dist-standalone'].includes(d.name)) return [];
    const p = path.join(dir, d.name);
    return d.isDirectory() ? tracked(p) : [p];
  });
  const files = tracked(root);
  assert.ok(!files.some((f) => f.endsWith('.pem')), 'no .pem file in the app');
  for (const f of files.filter((x) => /\.(js|mjs|jsx|html|json|md)$/.test(x))) {
    assert.ok(!fs.readFileSync(f, 'utf8').includes('BEGIN PRIVATE KEY-----\nMC'), `${f} carries a private key`);
  }
  const maker = fs.readFileSync(path.join(root, 'deploy/licence/Licence-Maker.html'), 'utf8');
  assert.ok(!/<script[^>]+src=|<link[^>]+href=|fetch\(|XMLHttpRequest/.test(maker), 'the maker sends nothing anywhere');
  // The gate sits on /api and nothing outside it, so the machine's own push keeps arriving.
  const server = fs.readFileSync(path.join(here, '../src/server.js'), 'utf8');
  assert.match(server, /app\.use\('\/api', licenceGate\)/);
});
