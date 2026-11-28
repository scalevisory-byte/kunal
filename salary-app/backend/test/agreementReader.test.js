/**
 * Reading a rent agreement (or an insurance policy) copy into the Add form
 * (v2.57.0) - "rent agreement ki copy upload karne se sari detail fill ho
 * jaye", "AI se bana do". The real API is replaced by a local fake that
 * answers like the Messages API, so the test checks OUR side: what is sent,
 * how the answer is cleaned, and that nothing is stored.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'agreement-'));
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
delete process.env.ALLOW_OPEN;

/* The fake Messages API. `answer` is what the next call returns. */
let answer = null;
let seen = null;
const fake = await new Promise((resolve) => {
  const s = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      seen = { url: req.url, headers: req.headers, body: JSON.parse(body || '{}') };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer));
    });
  }).listen(0, '127.0.0.1', () => resolve(s));
});
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${fake.address().port}`;

const { cleanReading, fillFromReading, companyFor, readSchema } = await import('../../shared/agreementReader.js');
const { createServer } = await import('../src/server.js');
const users = await import('../src/users.js');
const db = await import('../src/db.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fake.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});

users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
db.db.prepare(`UPDATE users SET must_change = 0`).run();
const login = await fetch(`${base}/api/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ username: 'dinesh', password: 'first-pass-123' }),
});
const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');

const message = (json, extra = {}) => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: 'claude-opus-5-5',
  content: [{ type: 'text', text: JSON.stringify(json) }],
  stop_reason: 'end_turn',
  usage: { input_tokens: 10, output_tokens: 10 },
  ...extra,
});
const send = async (bytes = Buffer.from('%PDF-1.4 fake'), type = 'application/pdf', category = 'rent') => {
  const form = new FormData();
  form.append('file', new Blob([bytes], { type }), 'agreement.pdf');
  form.append('category', category);
  const r = await fetch(`${base}/api/people/licenses/read-agreement`, { method: 'POST', headers: { cookie }, body: form });
  return { status: r.status, body: await r.json() };
};

test('without a key it says what to do, and calls nobody', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  seen = null;
  const st = await (await fetch(`${base}/api/people/licenses/read-agreement`, { headers: { cookie } })).json();
  assert.equal(st.ready, false);
  assert.match(st.why, /ANTHROPIC_API_KEY/);
  const r = await send();
  assert.equal(r.status, 503);
  assert.equal(seen, null);
});

test('a copy is read into clean fields, sent as a document with a schema, and nothing is stored', async () => {
  process.env.ANTHROPIC_API_KEY = 'sk-test-not-real';
  answer = message({
    name: 'Office, 2nd floor, Alkapuri', publisher: 'Ramesh Patel', property_address: '12 Alkapuri, Vadodara',
    starts_on: '2026-04-01', expires_on: '2027-02-28', renew_every_months: 11,
    cost: 25000, security_deposit: '1,00,000', lock_in_months: 6, notice_days: 30, escalation_pct: 5,
    invoice_no: 'GJ-REG-4411', vendor: null, tenant: 'Booknfly Private Limited', notes: ['Rent rises 5% after 11 months'],
  });
  const before = db.db.prepare(`SELECT COUNT(*) AS n FROM licenses`).get().n;
  const r = await send();
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.fields.cost, '25000');
  assert.equal(r.body.fields.security_deposit, '100000');
  assert.equal(r.body.fields.starts_on, '2026-04-01');
  assert.equal(r.body.fields.renew_every_months, '11');
  assert.ok(!('vendor' in r.body.fields), 'null stays empty, never guessed');
  assert.equal(r.body.tenant, 'Booknfly Private Limited');
  assert.deepEqual(r.body.notes, ['Rent rises 5% after 11 months']);
  // What went out: the default model, a PDF document block, structured output.
  assert.equal(seen.body.model, 'claude-opus-5-5');
  assert.equal(seen.body.messages[0].content[0].type, 'document');
  assert.equal(seen.body.messages[0].content[0].source.media_type, 'application/pdf');
  assert.equal(seen.body.output_config.format.type, 'json_schema');
  // The SDK carries the key as x-api-key, or as a bearer token to a custom base URL.
  assert.match(String(seen.headers['x-api-key'] || seen.headers.authorization), /sk-test-not-real/);
  // Reading saves nothing - no record, and the trail says only THAT it was read.
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM licenses`).get().n, before);
  const trail = db.db.prepare(`SELECT * FROM audit_log WHERE action = 'read with AI'`).all();
  assert.equal(trail.length, 1);
  assert.ok(!JSON.stringify(trail).includes('25000'), 'the trail never carries what the copy said');
});

test('a photo goes as an image; an insurance policy uses its own fields', async () => {
  answer = message({ name: 'Fire policy', publisher: 'New India Assurance', policy_type: 'Fire', insured_item: 'Office',
    starts_on: '2026-05-01', expires_on: '2027-04-30', cost: 18450.5, coverage_amount: 5000000, invoice_no: 'P-99', vendor: null, tenant: null, notes: [] });
  const r = await send(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg', 'insurance');
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(seen.body.messages[0].content[0].type, 'image');
  assert.equal(r.body.fields.coverage_amount, '5000000');
  assert.ok(!('security_deposit' in r.body.fields));
});

test('a refusal, a wrong file type and a software licence are said, not filled', async () => {
  answer = message({}, { content: [], stop_reason: 'refusal' });
  assert.match((await send()).body.error, /declined/);
  assert.equal((await send(Buffer.from('x'), 'text/plain')).status, 400);
  assert.equal((await send(Buffer.from('x'), 'application/pdf', 'software')).status, 400);
});

test('cleaning: a date that is not a date, an end before the start, and words for a figure are dropped and named', () => {
  const out = cleanReading('rent', { starts_on: '2026-04-31', expires_on: '2025-01-01', cost: 'as agreed', notice_days: 'one month', notes: [] });
  assert.deepEqual(out.fields, { expires_on: '2025-01-01' });
  assert.ok(out.dropped.some((d) => /Start date/.test(d)));
  assert.ok(out.dropped.some((d) => /Rent/.test(d)));
  const both = cleanReading('rent', { starts_on: '2026-04-01', expires_on: '2025-03-31' });
  assert.ok(!both.fields.expires_on && both.dropped.some((d) => /before the start/.test(d)));
});

test('filling: empty boxes only, a typed one is kept and the copy\'s figure shown beside it', () => {
  const plan = fillFromReading({ name: '', cost: '24000', note: '' }, { name: 'Office', cost: '25000' });
  assert.equal(plan.next.name, 'Office');
  assert.equal(plan.next.cost, '24000');
  assert.deepEqual(plan.filled, ['name']);
  assert.deepEqual(plan.differs, [{ key: 'cost', now: '24000', read: '25000' }]);
});

test('the tenant picks a company only when it plainly is one', () => {
  const cos = [{ id: 1, name: 'BOOKNFLY PRIVATE LIMITED' }, { id: 2, name: 'BOOKNFLY VENTURE LLP' }, { id: 3, name: 'SCALE' }];
  assert.equal(companyFor('Booknfly Pvt. Ltd.', cos)?.id, 1);
  assert.equal(companyFor('Booknfly', cos), null, 'two could be meant - pick none');
  assert.equal(companyFor('', cos), null);
  // "BOOKNFLY" and "BOOKNFLY PRIVATE LIMITED" are different companies here.
  const his = [{ id: 7, name: 'BOOKNFLY' }, { id: 1, name: 'BOOKNFLY PRIVATE LIMITED' }];
  assert.equal(companyFor('Booknfly Pvt. Ltd.', his)?.id, 1);
  assert.equal(companyFor('BOOKNFLY', his)?.id, 7);
});

test('every field may be null in the schema, so "not in the copy" can be said', () => {
  const schema = readSchema('rent');
  assert.equal(schema.additionalProperties, false);
  for (const [key, prop] of Object.entries(schema.properties)) {
    if (key === 'notes') continue;
    assert.ok(prop.anyOf.some((t) => t.type === 'null'), key);
  }
});

test('the form reads the copy, marks what it filled, and attaches the copy on save', () => {
  const src = fs.readFileSync(new URL('../../frontend/src/components/people/Renewals.jsx', import.meta.url), 'utf8');
  assert.match(src, /\/people\/licenses\/read-agreement/);
  // Fills through the shared rule, with a box still on its default counted as empty.
  assert.match(src, /fillFromReading\(untouched, fields\)/);
  assert.match(src, /v === opened\[k\]/);
  assert.match(src, /read · check/);
  assert.match(src, /form\.set\('kind', category === 'insurance' \? 'policy' : 'agreement'\)/);
  const css = fs.readFileSync(new URL('../../frontend/src/styles.css', import.meta.url), 'utf8');
  for (const cls of ['ai-read', 'ai-read-pick', 'ai-mark', 'ai-filled', 'ai-read-result', 'ai-notes']) assert.ok(css.includes(`.${cls}`), cls);
  // The SDK is imported lazily, so a server without the package still starts.
  const reader = fs.readFileSync(new URL('../src/agreementReader.js', import.meta.url), 'utf8');
  assert.ok(!/^import .*@anthropic-ai\/sdk/m.test(reader));
  assert.match(reader, /await import\('@anthropic-ai\/sdk'\)/);
});
