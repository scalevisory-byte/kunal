/**
 * v2.57.52 - designations: one list, picked from, spelt right.
 *
 * Dinesh: "uske sab ke letter sahi chahiye / ye dropdown se hi select hone
 * chahiye / manually change edit ho raha he".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  correctDesignation, correctWord, designationList, designationOptions, designationProposals, tidyDesignation,
} from '../../shared/designations.js';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'designations-'));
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

test('the misspellings off his own form are mended, and nothing else is guessed', () => {
  for (const typo of ['JR HOTEL CONSULANT', 'JR HOTEL CONSULTATNT', 'JR HOTEL CONSUTANT', 'jr. hotel consultant']) {
    assert.equal(correctDesignation(typo), 'JR HOTEL CONSULTANT', typo);
  }
  assert.equal(correctDesignation('GURD'), 'GUARD');
  assert.equal(correctDesignation('social media execu'), 'SOCIAL MEDIA EXECUTIVE');
  assert.equal(correctWord('CONSUL'), 'CONSUL', 'CONSULTANT or CONSULTANCY - two answers is a guess, not made');
  assert.equal(correctWord('MD'), 'MD');
  assert.equal(tidyDesignation('  Sr.  Accountant. '), 'SR ACCOUNTANT');
});

test('proposals name each spelling on file with how many carry it; the list is spelt right', () => {
  const staff = [
    { designation: 'JR HOTEL CONSULANT' }, { designation: 'JR HOTEL CONSULANT' },
    { designation: 'JR HOTEL CONSULTANT' }, { designation: 'GURD' }, { designation: '' },
  ];
  const p = designationProposals(staff);
  assert.deepEqual(p.map((x) => [x.from, x.to, x.count, x.spelling]), [
    ['GURD', 'GUARD', 1, true],
    ['JR HOTEL CONSULANT', 'JR HOTEL CONSULTANT', 2, true],
  ]);
  assert.deepEqual(designationList(null, staff), ['GUARD', 'JR HOTEL CONSULTANT']);
  assert.deepEqual(designationOptions(['GUARD'], 'OLD ONE'), ['OLD ONE', 'GUARD'], 'an off-list value is kept, never blanked');
});

test('correcting moves every person carrying the misspelling, through their history', async () => {
  await call('POST', '/api/auth/setup', { username: 'dinesh', name: 'Dinesh', password: 'a-long-enough-password' });
  const co = (await call('POST', '/api/companies', { name: 'BOOKNFLY' })).body;
  const company_id = co.id || co.company?.id;
  const mk = async (name, designation) => (await call('POST', '/api/employees', { name, company_id, designation })).body;
  const a = await mk('Amit', 'JR HOTEL CONSULANT');
  await mk('Bina', 'JR HOTEL CONSULANT');
  await mk('Chirag', 'GUARD');

  const look = (await call('GET', '/api/employees/designations')).body;
  assert.equal(look.stored, false);
  assert.deepEqual(look.list, ['GUARD', 'JR HOTEL CONSULTANT']);
  assert.equal(look.proposals.length, 1);

  const done = (await call('POST', '/api/employees/designations/apply', {
    changes: [{ from: 'JR HOTEL CONSULANT', to: 'jr hotel consultant' }],
  })).body;
  assert.equal(done.moved, 2);
  assert.equal(done.proposals.length, 0);
  assert.equal(done.stored, true);
  const id = a.id || a.employee?.id;
  const hist = (await call('GET', `/api/employees/${id}/record`)).body.history;
  assert.ok(JSON.stringify(hist).includes('JR HOTEL CONSULTANT'), 'the change is in their history');

  const added = (await call('PUT', '/api/employees/designations', { list: [...done.list, 'sr. accountant'] })).body;
  assert.ok(added.list.includes('SR ACCOUNTANT'), 'one format, whoever typed it');
  assert.equal((await call('PUT', '/api/employees/designations', {})).status, 400);
});

test('every designation box is a dropdown; only the department is still typed', () => {
  const form = read('frontend/src/components/EmployeeForm.jsx');
  assert.match(form, /f\.master === 'designation'[\s\S]{0,200}<select/);
  const table = read('frontend/src/components/Employees.jsx');
  assert.doesNotMatch(table, /key=\{`designation-\$\{emp\.id\}/, 'the typed cell is gone');
  assert.match(table, /designationOptions\(designationList, emp\.designation\)/);
  const record = read('frontend/src/components/EmployeeProfile.jsx');
  assert.match(record, /\['designation', 'Designation', 'designation'\]/);
});

test('a document can be VIEWED in the tab - but only a picture or a PDF', async () => {
  const co = (await call('POST', '/api/companies', { name: 'VIEWCO' })).body;
  const person = (await call('POST', '/api/employees', { name: 'Viewer', company_id: co.id || co.company?.id })).body;
  const pid = person.id || person.employee?.id;
  const up = async (name, type, body) => {
    const form = new FormData();
    form.append('document', new Blob([body], { type }), name);
    form.append('kind', 'aadhaar');
    const res = await fetch(`${base}/api/employees/${pid}/documents`, { method: 'POST', headers: { cookie }, body: form });
    const out = await res.json();
    assert.ok(out.document, JSON.stringify(out));
    return out.document;
  };
  const pdf = await up('aadhaar.pdf', 'application/pdf', '%PDF-1.4 test');
  const viewed = await fetch(`${base}${pdf.link.url}&view=1`);
  assert.equal(viewed.status, 200);
  assert.equal(viewed.headers.get('content-type'), 'application/pdf');
  assert.match(viewed.headers.get('content-disposition'), /^inline/);
  assert.equal(viewed.headers.get('x-content-type-options'), 'nosniff');
  const plain = await fetch(`${base}${pdf.link.url}`);
  assert.match(plain.headers.get('content-disposition'), /^attachment/, 'the name still downloads');

  const word = await up('letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'PK');
  const shown = await fetch(`${base}${word.link.url}&view=1`);
  assert.match(shown.headers.get('content-disposition'), /^attachment/, 'only a picture or a PDF is shown inline');

  const forged = await fetch(`${base}/files/document/${pdf.id}?view=1&exp=9999999999&sig=x`);
  assert.equal(forged.status, 403, 'view does not get round the signature');
});

test('a Good work appraisal is GIVEN, reaches the employee, and gets a celebration; a draft does neither', async () => {
  const { celebrationFor, myAppraisals } = await import('../../shared/celebration.js');
  const base = { id: 9, kind: 'good_work', from_salary: 20000, to_salary: null, applied_at: '2026-12-01 10:00:00', summary: 'Fine month', rating: 'A' };
  const party = celebrationFor([base], { today: '2026-12-05' });
  assert.equal(party.increment, 0);
  assert.equal(party.to_salary, null, 'no figures for recognition with no money in it');
  assert.equal(celebrationFor([{ ...base, applied_at: null }], { today: '2026-12-05' }), null, 'a draft is not a party');
  assert.equal(celebrationFor([{ ...base, kind: 'annual' }], { today: '2026-12-05' }), null, 'an annual review with no rise is not one');
  const mine = myAppraisals([base, { ...base, id: 10, applied_at: null }]);
  assert.equal(mine.length, 1, 'only what was given');
  assert.equal(mine[0].summary, 'Fine month');

  // Through the API, with the employee's own login.
  const co = (await call('POST', '/api/companies', { name: 'STARCO' })).body;
  const person = (await call('POST', '/api/employees', { name: 'Riya Star', company_id: co.id || co.company?.id, monthly_salary: 30000 })).body;
  const pid = person.id || person.employee?.id;
  const a = (await call('POST', '/api/people/appraisals', { employee_id: pid, kind: 'good_work', summary: 'Top month' })).body;
  const aid = a.id || a.appraisal?.id;
  const given = await call('POST', `/api/people/appraisals/${aid}/apply`);
  assert.equal(given.status, 200, JSON.stringify(given.body));
  assert.equal(given.body.employee.monthly_salary, 30000, 'nobody is paid differently');

  // Employee of the month: chosen by the office, shown to everybody.
  const month = new Date().toISOString().slice(0, 7);
  const set = await call('PUT', `/api/people/star/${month}`, { employee_id: pid, reason: 'Most bookings' });
  assert.equal(set.status, 200, JSON.stringify(set.body));
  assert.equal(set.body.star.name, 'Riya Star');
  assert.equal((await call('PUT', '/api/people/star/2026-13', { employee_id: pid })).status, 400);
  const officeView = (await call('GET', '/api/people/star')).body;
  assert.equal(officeView.star.reason, 'Most bookings');

  const staff = await call('POST', '/api/auth/staff', { employee_ids: [pid] });
  const slip = staff.body.made[0];
  const officeCookie = cookie;
  cookie = '';
  assert.equal((await call('POST', '/api/auth/login', { username: slip.username, password: slip.password })).status, 200);
  const mine2 = (await call('GET', '/api/me/appraisals')).body.appraisals;
  assert.equal(mine2.length, 1);
  assert.equal(mine2[0].summary, 'Top month');
  const star = (await call('GET', '/api/me/star')).body.star;
  assert.equal(star.name, 'Riya Star');
  assert.ok(!('monthly_salary' in star) && !JSON.stringify(star).includes('30000'), 'no salary travels with the star');
  assert.equal((await call('GET', '/api/me/star/photo')).status, 404, 'no photograph yet - and the route serves only the star');
  assert.equal((await call('PUT', `/api/people/star/${month}`, { employee_id: pid })).status, 403, 'a staff login cannot choose');
  cookie = officeCookie;
});

test('the joining form hands the list to the field that draws it (v2.57.52 hotfix)', () => {
  /* The list was read in EmployeeForm and used inside Field, a separate
     component - so the Employment tab threw "designations is not defined" and
     the Add employee form went blank. Vite does not catch an undefined name. */
  const form = read('frontend/src/components/EmployeeForm.jsx');
  const field = form.slice(form.indexOf('function Field('));
  assert.match(field.slice(0, field.indexOf(')')), /designations/, 'Field takes the list as a prop');
  assert.match(form, /<Field[\s\S]{0,400}designations=\{designations\}/, 'and is given it');
});
