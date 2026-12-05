/**
 * v2.57.51 - Fixed / Movable tabs on the asset Overview, and the department
 * picker that sat there and narrowed nothing.
 *
 * Dinesh: "yaha pe fixed and movable ka alag alag tab chiaye".
 *
 *   - a tab narrows EVERY figure on the page, through the register's own
 *     natureOf (what was said, else the group, else the kind);
 *   - the tabs' counts are what is on the register, like the first card;
 *   - ?department= really narrows (it was sent and never read);
 *   - a card clicked under a tab opens the register on the same tab.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-nature-tabs-'));
process.env.DATA_DIR = dataDir;
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;

const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

let cookie = '';
async function call(method, url, body) {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { ...(cookie ? { cookie } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const c of res.headers.getSetCookie?.() || []) cookie = c.split(';')[0];
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

const read = (rel) => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');
const registered = (dash) => dash.cards.find((c) => c.key === 'all').n;

test('a Fixed / Movable tab narrows every figure, and the department picker finally does too', async () => {
  await call('POST', '/api/auth/setup', { username: 'dinesh', name: 'Dinesh', password: 'a-long-enough-password' });
  const co = (await call('POST', '/api/companies', { name: 'BOOKNFLY PRIVATE LIMITED' })).body;
  const company_id = co.id || co.company?.id;
  const add = async (a) => {
    const r = await call('POST', '/api/people/assets', { company_id, ...a });
    assert.ok([200, 201].includes(r.status), JSON.stringify(r.body));
    return r.body;
  };
  await add({ kind: 'Chair', label: 'Chair 1', nature: 'fixed', department: 'Accounts' });
  await add({ kind: 'Chair', label: 'Chair 2', nature: 'fixed', department: 'Sales' });
  await add({ kind: 'Cupboard', label: 'Cupboard 1', nature: 'fixed', department: 'accounts' });
  await add({ kind: 'Laptop', label: 'Laptop 1', nature: 'movable', department: 'Accounts' });
  await add({ kind: 'Widget', label: 'Thing 1', department: 'Sales' }); // nobody said, the kind says nothing

  const all = (await call('GET', '/api/people/assets/dashboard')).body;
  assert.equal(registered(all), 5);
  assert.deepEqual(
    { fixed: all.natures.fixed, movable: all.natures.movable, unsaid: all.natures.unsaid },
    { fixed: 3, movable: 1, unsaid: 1 }
  );

  const fixed = (await call('GET', '/api/people/assets/dashboard?nature=fixed')).body;
  assert.equal(registered(fixed), 3, 'every figure follows the tab');
  assert.equal(fixed.nature, 'fixed');
  assert.deepEqual(fixed.natures, all.natures, 'the tab counts do not move with the tab picked');

  const movable = (await call('GET', '/api/people/assets/dashboard?nature=movable')).body;
  assert.equal(registered(movable), 1);
  const unsaid = (await call('GET', '/api/people/assets/dashboard?nature=unsaid')).body;
  assert.equal(registered(unsaid), 1);

  // An unknown tab is ignored, never a narrowing to nothing.
  assert.equal(registered((await call('GET', '/api/people/assets/dashboard?nature=blue')).body), 5);

  // Department narrows - case-insensitively, as its own picker folds it.
  const accounts = (await call('GET', '/api/people/assets/dashboard?department=Accounts')).body;
  assert.equal(registered(accounts), 3);
  assert.equal(accounts.natures.fixed, 2);
  const both = (await call('GET', '/api/people/assets/dashboard?department=accounts&nature=fixed')).body;
  assert.equal(registered(both), 2);
});

test('the Overview sends the tab and the department, and the register opens on the same tab', () => {
  const dash = read('frontend/src/components/people/AssetDashboard.jsx');
  assert.match(dash, /filter\.department, filter\.year, filter\.nature\]/, 'changing either reloads the figures');
  assert.match(dash, /\['fixed', 'Fixed assets'/);
  assert.match(dash, /\['movable', 'Movable assets'/);
  const assets = read('frontend/src/components/people/Assets.jsx');
  assert.match(assets, /setNature\(f\.nature \|\| ''\)/);
});
