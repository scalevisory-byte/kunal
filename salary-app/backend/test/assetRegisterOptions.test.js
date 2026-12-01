/**
 * The Asset Register's complete options (v2.56.0): bulk update, bulk assign
 * and bulk verification with a look first; the import template and the
 * import history; group rules (no deleting a group with history, switching
 * off instead, renaming a type takes its assets along); and the register
 * screen's one filter. Plus the ledger search asked for mid-way.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-options-'));
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
delete process.env.APP_PASSWORD;
delete process.env.ALLOW_OPEN;

const { createServer } = await import('../src/server.js');
const users = await import('../src/users.js');
const db = await import('../src/db.js');
const people = await import('../src/people.js');
const { planBulkIssue, planBulkUpdate, cleanBulkPatch, BULK_FIELDS } = await import('../../shared/assetBulk.js');
const { ASSET_TEMPLATE_HEADINGS, detectLayout } = await import('../../shared/assetImport.js');
const { groupActive, setOwnGroups, clearOwnGroups } = await import('../../shared/assetGroups.js');

const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const call = async (cookie, method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = text;
  }
  return { status: res.status, body: parsed, res };
};
const signIn = async (username, password) => {
  const res = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `could not sign in as ${username}`);
  return res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
};

users.createFirstAdmin({ name: 'Dinesh', username: 'dinesh', password: 'first-pass-123' });
users.createUser({ name: 'Ravi', username: 'ravi', role: 'operator', password: 'operator-pass-1' });
db.db.prepare(`UPDATE users SET must_change = 0`).run();
const company = db.createCompany({ name: 'BOOKNFLY PVT LTD' });
const amit = db.createEmployee({ company_id: company.id, name: 'Amit Shah', monthly_salary: 26000 });
const priya = db.createEmployee({ company_id: company.id, name: 'Priya Nair', monthly_salary: 24000 });
const admin = await signIn('dinesh', 'first-pass-123');
const operator = await signIn('ravi', 'operator-pass-1');

const make = (label, extra = {}) => people.createAsset({ company_id: company.id, kind: 'Laptop', label, ...extra, by: 'test' });
const a1 = make('Dell 1', { department: 'Accounts' });
const a2 = make('Dell 2', { department: 'Accounts' });
const a3 = make('Dell 3', { employee_id: priya.id, issued_on: '2026-10-01' });
const a4 = make('Dell 4');
people.writeOffAsset?.(a4.id, { why: 'broken', by: 'test' });

test('the bulk rules: a blank box blanks nothing, and only listed fields are taken', () => {
  const { patch, refused } = cleanBulkPatch({ department: ' Sales ', vendor: '', code: 'X-1', employee_id: 3 });
  assert.deepEqual(patch, { department: 'Sales' });
  assert.deepEqual(refused.sort(), ['code', 'employee_id']);
  assert.throws(() => cleanBulkPatch({ warranty_until: 'next year' }), /not a date/);
  // No field on the list moves a holder, a code, a company or a place.
  for (const banned of ['employee_id', 'code', 'identifier', 'company_id', 'branch_id', 'location', 'state', 'written_off_on']) {
    assert.ok(!BULK_FIELDS.some(([k]) => k === banned), `${banned} must not be bulk-settable`);
  }
});

test('a bulk update plan: what changes, what already reads that way, what is off the register', () => {
  const rows = [
    { id: 1, code: 'A', department: 'Accounts' },
    { id: 2, code: 'B', department: 'Sales' },
    { id: 3, code: 'C', written_off_on: '2026-01-01' },
  ];
  const plan = planBulkUpdate(rows, { department: 'Sales' });
  assert.deepEqual(plan.change.map((r) => r.code), ['A']);
  assert.deepEqual(plan.change[0].fields, [['department', 'Accounts', 'Sales']]);
  assert.deepEqual(plan.same.map((r) => r.code), ['B']);
  assert.deepEqual(plan.gone.map((r) => r.code), ['C']);
});

test('a bulk assign plan: only an available asset goes out, and the rest say why', () => {
  const plan = planBulkIssue(
    [
      { id: 1, code: 'A' },
      { id: 2, code: 'B', employee_id: 7, employee_name: 'Priya' },
      { id: 3, code: 'C', employee_id: 9, employee_name: 'Amit' },
      { id: 4, code: 'D', state: 'maintenance' },
    ],
    9
  );
  assert.deepEqual(plan.issue.map((r) => r.code), ['A']);
  assert.deepEqual(plan.already.map((r) => r.code), ['C']);
  assert.deepEqual(plan.skip.map((r) => r.code), ['B', 'D']);
  assert.match(plan.skip[0].why, /already out with Priya/);
});

test('bulk update: the dry run writes nothing, the real one writes and leaves a trail', async () => {
  const look = await call(admin, 'POST', '/api/people/assets/bulk/update', { ids: [a1.id, a2.id, a4.id], patch: { department: 'Sales', floor_room: '2nd floor' }, dry_run: true });
  assert.equal(look.status, 200, JSON.stringify(look.body));
  assert.equal(look.body.change.length, 2);
  assert.equal(look.body.gone.length, people.getAsset(a4.id).written_off_on ? 1 : 0);
  assert.equal(people.getAsset(a1.id).department, 'Accounts', 'a look changed nothing');

  const done = await call(admin, 'POST', '/api/people/assets/bulk/update', { ids: [a1.id, a2.id], patch: { department: 'Sales' } });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.changed, 2);
  assert.equal(people.getAsset(a1.id).department, 'Sales');
  const trail = db.db.prepare(`SELECT * FROM audit_log WHERE action = 'bulk updated' AND entity_id = ?`).all(a1.id);
  assert.equal(trail.length, 1);
  assert.equal(trail[0].from_value, 'Accounts');
  assert.equal(trail[0].to_value, 'Sales');

  const again = await call(admin, 'POST', '/api/people/assets/bulk/update', { ids: [a1.id, a2.id], patch: { department: 'Sales' } });
  assert.equal(again.status, 400, 'nothing to change is said, not done twice');
  const blank = await call(admin, 'POST', '/api/people/assets/bulk/update', { ids: [a1.id], patch: { department: '' } });
  assert.equal(blank.status, 400);
});

test('bulk update needs the right to take things away; an operator may look but not do it', async () => {
  const look = await call(operator, 'POST', '/api/people/assets/bulk/update', { ids: [a1.id], patch: { brand: 'Dell' }, dry_run: true });
  assert.equal(look.status, 200);
  const doit = await call(operator, 'POST', '/api/people/assets/bulk/update', { ids: [a1.id], patch: { brand: 'Dell' } });
  assert.equal(doit.status, 403);
  assert.equal(people.getAsset(a1.id).brand ?? null, null);
});

test('bulk assign writes a handover for each, through the same issue the register uses', async () => {
  const look = await call(admin, 'POST', '/api/people/assets/bulk/issue', { ids: [a1.id, a2.id, a3.id], employee_id: amit.id, dry_run: true });
  assert.equal(look.status, 200);
  assert.equal(look.body.issue.length, 2);
  assert.equal(look.body.skip.length, 1, 'the one with Priya is skipped, by name');
  const done = await call(admin, 'POST', '/api/people/assets/bulk/issue', { ids: [a1.id, a2.id, a3.id], employee_id: amit.id, issued_on: '2026-11-20' });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(done.body.issued, 2);
  assert.equal(people.getAsset(a1.id).employee_id, amit.id);
  assert.equal(people.getAsset(a3.id).employee_id, priya.id, 'Priya keeps hers');
  const handovers = people.listHandovers({ asset_id: a1.id });
  assert.equal(handovers.length, 1);
  assert.equal(handovers[0].issued_on, '2026-11-20');
  const nobody = await call(admin, 'POST', '/api/people/assets/bulk/issue', { ids: [a1.id], employee_id: 99999 });
  assert.equal(nobody.status, 400);
});

test('bulk verification records each in the round, and skips what is off the register', async () => {
  const done = await call(admin, 'POST', '/api/people/assets/bulk/verify', { ids: [a1.id, a2.id, a4.id], round: 'Nov 2026 audit', found: true });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  const gone = people.getAsset(a4.id).written_off_on ? 1 : 0;
  assert.equal(done.body.recorded, 3 - gone);
  const seen = people.listVerifications('Nov 2026 audit');
  assert.equal(seen.length, 3 - gone);
  assert.ok(seen.every((v) => v.found));
  const noRound = await call(admin, 'POST', '/api/people/assets/bulk/verify', { ids: [a1.id] });
  assert.equal(noRound.status, 400);
});

test('nothing ticked is refused', async () => {
  for (const what of ['update', 'issue', 'verify']) {
    const r = await call(admin, 'POST', `/api/people/assets/bulk/${what}`, { ids: [], patch: { brand: 'x' }, employee_id: amit.id, round: 'r' });
    assert.equal(r.status, 400, what);
  }
});

test('the import template is read back by the importer as it is, and has no example row', async () => {
  const { headerRow, columns } = detectLayout([ASSET_TEMPLATE_HEADINGS]);
  assert.equal(headerRow, 0);
  for (const field of ['label', 'kind', 'code', 'identifier', 'company', 'branch', 'department', 'purchase_cost', 'purchase_date', 'vendor', 'invoice_no', 'warranty_until', 'holder', 'note', 'location', 'floor_room', 'status', 'model', 'condition']) {
    assert.ok(columns[field] !== undefined, `the template's headings must map ${field}`);
  }
  const res = await fetch(`${base}/api/people/assets/import/template.xlsx`, { headers: { cookie: admin } });
  assert.equal(res.status, 200);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  const sheet = wb.getWorksheet('Assets');
  assert.equal(sheet.rowCount, 1, 'headings only - an example row would be imported as a real asset');
  assert.deepEqual(sheet.getRow(1).values.slice(1), ASSET_TEMPLATE_HEADINGS);
  assert.ok(wb.getWorksheet('How to fill'));
});

test('the sample file: dropdowns of this office\'s own names, and an Example sheet that imports as shown', async () => {
  const branch = db.createBranch({ company_id: company.id, name: 'HEADOFFICE' });
  db.updateEmployee(amit.id, { department: 'Accounts' });
  const res = await fetch(`${base}/api/people/assets/import/template.xlsx`, { headers: { cookie: admin } });
  assert.match(res.headers.get('content-disposition') || '', /asset-import-sample\.xlsx/);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await res.arrayBuffer()));
  assert.equal(wb.worksheets[0].name, 'Assets', 'the sheet the importer reads comes first');

  // The dropdowns read the hidden Lists sheet, filled from this database.
  const lists = wb.getWorksheet('Lists');
  assert.equal(lists.state, 'hidden');
  const column = (heading) => {
    const col = lists.getRow(1).values.indexOf(heading);
    const out = [];
    for (let r = 2; r <= lists.rowCount; r += 1) if (lists.getCell(r, col).value) out.push(lists.getCell(r, col).value);
    return out;
  };
  assert.ok(column('Company').includes('BOOKNFLY PVT LTD'));
  assert.ok(column('Branch').includes('HEADOFFICE'));
  assert.ok(column('Department').includes('Accounts'));
  const sheet = wb.getWorksheet('Assets');
  const companyCol = ASSET_TEMPLATE_HEADINGS.indexOf('Company') + 1;
  const v = sheet.getCell(5, companyCol).dataValidation;
  assert.equal(v?.type, 'list');
  assert.match(v.formulae[0], /^Lists!/);
  assert.notEqual(v.showErrorMessage, true, 'a dropdown suggests; it never refuses a name typed in');

  // The Example rows, copied onto Assets as they are, import cleanly.
  const example = wb.getWorksheet('Example');
  assert.ok(example.rowCount >= 5);
  const copy = new ExcelJS.Workbook();
  const ws = copy.addWorksheet('Assets');
  for (let r = 1; r <= 5; r += 1) ws.addRow(example.getRow(r).values.slice(1));
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(await copy.xlsx.writeBuffer())]), 'filled.xlsx');
  const look = await fetch(`${base}/api/people/assets/import`, { method: 'POST', headers: { cookie: admin }, body: form });
  const plan = await look.json();
  assert.equal(look.status, 200);
  assert.equal(plan.create.length, 4);
  assert.equal(plan.companies_unknown.length, 0);
  assert.equal(plan.branches_unknown.length, 0);
  assert.ok(plan.create.every((a) => a.branch_id === branch.id));
  assert.equal(plan.create[0].department, 'Accounts');
});

test('a real import is logged, a look is not', async () => {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Assets');
  ws.addRow(ASSET_TEMPLATE_HEADINGS);
  ws.addRow(['Office chair', 'Chair']);
  ws.addRow(['Steel almari', 'Cupboard']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  const send = async (write) => {
    const form = new FormData();
    form.append('file', new Blob([buf]), 'my-assets.xlsx');
    form.append('company_id', String(company.id));
    form.append('write', write ? 'true' : 'false');
    const r = await fetch(`${base}/api/people/assets/import`, { method: 'POST', headers: { cookie: admin }, body: form });
    return { status: r.status, body: await r.json() };
  };
  const look = await send(false);
  assert.equal(look.status, 200, JSON.stringify(look.body));
  assert.equal((await call(admin, 'GET', '/api/people/assets/imports')).body.imports.length, 0);
  const done = await send(true);
  assert.equal(done.status, 200);
  const log = (await call(admin, 'GET', '/api/people/assets/imports')).body.imports;
  assert.equal(log.length, 1);
  assert.equal(log[0].filename, 'my-assets.xlsx');
  assert.equal(log[0].created, 2);
  assert.equal(log[0].by, 'Dinesh');
});

test('groups: counted, switched off instead of deleted, and a type renamed takes its assets along', async () => {
  const cat = (await call(admin, 'POST', '/api/people/asset-masters', { kind: 'category', name: 'IT equipment' })).body;
  const twin = await call(admin, 'POST', '/api/people/asset-masters', { kind: 'category', name: 'it EQUIPMENT' });
  assert.equal(twin.status, 400, 'one group, whatever the capitals');
  const type = (await call(admin, 'POST', '/api/people/asset-masters', { kind: 'type', name: 'Laptop', parent_id: cat.id })).body;
  const list = (await call(admin, 'GET', '/api/people/asset-masters')).body.masters;
  const laptops = db.db.prepare(`SELECT COUNT(*) AS n FROM assets WHERE kind = 'Laptop'`).get().n;
  assert.equal(list.find((m) => m.id === type.id).assets, laptops);
  assert.equal(list.find((m) => m.id === cat.id).assets, laptops, 'the group counts every asset that falls under it');

  const del = await call(admin, 'DELETE', `/api/people/asset-masters/${cat.id}`);
  assert.equal(del.status, 400);
  assert.match(del.body.error, /switch it off instead/);
  const delType = await call(admin, 'DELETE', `/api/people/asset-masters/${type.id}`);
  assert.equal(delType.status, 400, 'a type with assets is history too');

  const off = await call(admin, 'PATCH', `/api/people/asset-masters/${cat.id}`, { active: false });
  assert.equal(off.status, 200);
  assert.equal(off.body.active, 0);
  const after = (await call(admin, 'GET', '/api/people/asset-masters')).body.masters.find((m) => m.id === cat.id);
  assert.equal(after.assets, laptops, 'switched off, its assets keep their group');

  const renamed = await call(admin, 'PATCH', `/api/people/asset-masters/${type.id}`, { name: 'Notebook' });
  assert.equal(renamed.status, 200);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM assets WHERE kind = 'Laptop'`).get().n, 0);
  assert.equal(db.db.prepare(`SELECT COUNT(*) AS n FROM assets WHERE kind = 'Notebook'`).get().n, laptops);
  assert.ok(db.db.prepare(`SELECT 1 FROM audit_log WHERE action = 'renamed' AND entity = 'asset_masters'`).get());

  const empty = (await call(admin, 'POST', '/api/people/asset-masters', { kind: 'category', name: 'Kitchen' })).body;
  assert.equal((await call(admin, 'DELETE', `/api/people/asset-masters/${empty.id}`)).status, 200, 'a group nothing falls under still comes off');
  const brand = (await call(admin, 'POST', '/api/people/asset-masters', { kind: 'brand', name: 'Dell' })).body;
  assert.equal((await call(admin, 'DELETE', `/api/people/asset-masters/${brand.id}`)).status, 200, 'a brand is typing help and comes off as it always did');
});

test('a switched-off group still files its assets; it is only marked off', () => {
  setOwnGroups([{ name: 'Kitchen', active: 0 }, { name: 'IT', active: 1 }], []);
  assert.equal(groupActive('own:kitchen'), false);
  assert.equal(groupActive('own:it'), true);
  assert.equal(groupActive('computer'), true, 'built-in groups are always on');
  clearOwnGroups();
});

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');

test('the register screen: one filter for the list and every count, and the brief\'s chips', () => {
  const src = read('../../frontend/src/components/people/Assets.jsx');
  // The filter used to be written out three times and the copies drifted.
  assert.equal((src.match(/if \(filter === 'out' && assetStatus\(a\) !== 'assigned'\) return false;/g) || []).length, 0);
  assert.match(src, /const passes = \(a, skip = ''\)/);
  // (v2.57.1: the group buttons roll their subgroups up - `{ top: true }`.)
  assert.match(src, /groupTally\(everything\.filter\(\(a\) => passes\(a, 'group'\)\)(, \{ top: true \})?\)/);
  assert.match(src, /natureTally\(everything\.filter\(\(a\) => passes\(a, 'nature'\)\)\)/);
  assert.match(src, /passes\(a, 'status'\)/);
  // v2.57.27: the chips carry the Asset Register brief's own words.
  for (const words of ['All assets', 'Assigned', 'Available', 'Under repair', 'Damaged', 'Written off', 'Disposed', 'Not specified', '+ Add group']) {
    assert.ok(src.includes(words), words);
  }
  for (const action of ['Bulk edit…', 'Bulk assign to somebody…', 'Bulk transfer to a branch…', 'Bulk verification…', 'Print asset labels (QR)', 'Download the Excel template', 'Import history', 'Export the ticked']) {
    assert.ok(src.includes(action), action);
  }
  // Bulk acts on the TICKED rows, never everything on screen.
  assert.match(src, /assets=\{tickedRows\}/);
});

test('every class the new screens use has a rule', () => {
  const css = read('../../frontend/src/styles.css');
  for (const cls of ['asset-filters', 'chip-n', 'chip-off', 'filter-row', 'menu-more-head', 'bulk-modal', 'bulk-plan', 'bulk-skip', 'bulk-done', 'master-subs', 'master-acts', 'master-count', 'add-group', 'ledger-find', 'ledger-jump', 'tr-preset']) {
    assert.ok(css.includes(`.${cls}`), cls);
  }
});

test('ledger search: the people list, the ledger itself and the statement can each be searched', () => {
  const slips = read('../../frontend/src/components/people/HandoverSlips.jsx');
  assert.match(slips, /Find a ledger/);
  assert.match(slips, /shownPeople\.map/);
  // Somebody who has handed everything back still has a ledger to open.
  assert.match(slips, /Holding nothing now/);
  const ledger = read('../../frontend/src/components/people/AssetLedger.jsx');
  assert.match(ledger, /<datalist id=\{`ledger-people-/);
  const statement = read('../../frontend/src/components/people/AssetStatement.jsx');
  assert.match(statement, /shownBlocks\.map/);
  assert.ok(read('../../frontend/src/components/people/Assets.jsx').includes('<HandoverSlips onError={onError} employees={employees} />'));
});

test('subgroups: one level, rolled up into their group, and refused deeper', async () => {
  const top = (await call(admin, 'POST', '/api/people/asset-masters', { kind: 'category', name: 'Office kit' })).body;
  const sub = await call(admin, 'POST', '/api/people/asset-masters', { kind: 'category', name: 'Screens', parent_id: top.id });
  assert.equal(sub.status, 201, JSON.stringify(sub.body));
  const deeper = await call(admin, 'POST', '/api/people/asset-masters', { kind: 'category', name: 'Big screens', parent_id: sub.body.id });
  assert.equal(deeper.status, 400, 'groups inside groups inside groups are refused');
  await call(admin, 'POST', '/api/people/asset-masters', { kind: 'type', name: 'Monitor', parent_id: sub.body.id });
  make('Dell monitor', { kind: 'Monitor' });
  const list = (await call(admin, 'GET', '/api/people/asset-masters')).body.masters;
  assert.equal(list.find((m) => m.id === sub.body.id).assets, 1);
  assert.equal(list.find((m) => m.id === top.id).assets, 1, 'the group counts its subgroup');
  // A group with a subgroup under it is not deleted out from under it.
  assert.equal((await call(admin, 'DELETE', `/api/people/asset-masters/${top.id}`)).status, 400);
});

test('a bulk update shows on the asset\'s own History tab', async () => {
  const fresh = make('History laptop', { department: 'Accounts' });
  await call(admin, 'POST', '/api/people/assets/bulk/update', { ids: [fresh.id], patch: { department: 'Sales' } });
  const hist = (await call(admin, 'GET', `/api/people/assets/${fresh.id}/history`)).body;
  const line = hist.events.find((e) => e.what === 'Bulk update');
  assert.ok(line, 'the change is on the timeline');
  assert.match(line.detail, /Accounts → Sales/);
  assert.equal(line.by, 'Dinesh');
});
