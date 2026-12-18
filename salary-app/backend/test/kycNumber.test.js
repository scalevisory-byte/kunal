/*
 * "adar card add kiya isne aur hmne approved bhi kiya but number not
 * matching" (v2.80.0). The card read 8591 2140 7805, the record 6281 7859 7191.
 * Checking a card now means typing its number, and a held change says so on
 * its own row with a way to put the employee's number on the record.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kyc-'));
process.env.DATA_DIR = dir;
process.env.APP_PASSWORD = '';
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const kyc = await import('../../shared/kycNumber.js');
const db = await import('../src/db.js');
const pc = await import('../src/profileChanges.js');
const { createServer } = await import('../src/server.js');

const CARD = '859121407805';
const OTHER = '628178597191';

test('a real Aadhaar passes; a one-digit slip, a short one and a 0/1 start do not', () => {
  assert.equal(kyc.idNumberProblem('aadhaar', '8591 2140 7805'), '');
  assert.equal(kyc.idNumberProblem('aadhaar', OTHER), '');
  assert.match(kyc.idNumberProblem('aadhaar', '859121407806'), /digit is wrong/);
  assert.match(kyc.idNumberProblem('aadhaar', '85912140780'), /12 digits/);
  assert.match(kyc.idNumberProblem('aadhaar', '159121407805'), /0 or 1/);
  assert.equal(kyc.idNumberProblem('pan', 'abcde1234f'), '');
  assert.match(kyc.idNumberProblem('pan', 'ABCD1234F'), /5 letters/);
});

test('card against record: matches, fills a blank, or asks', () => {
  assert.equal(kyc.cardAgainstRecord('aadhaar', '8591 2140 7805', CARD).action, 'matches');
  assert.equal(kyc.cardAgainstRecord('aadhaar', CARD, '').action, 'fill');
  const d = kyc.cardAgainstRecord('aadhaar', CARD, OTHER);
  assert.equal(d.action, 'differs');
  assert.equal(d.record, OTHER);
  assert.equal(kyc.cardAgainstRecord('aadhaar', '', OTHER).ok, false);
});

let base, server, emp, other;
test.before(async () => {
  server = await new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => r(s)); });
  base = `http://127.0.0.1:${server.address().port}`;
  const co = db.createCompany({ name: 'ACME' });
  emp = db.createEmployee({ name: 'HARI', company_id: co.id ?? co, monthly_salary: 20000, aadhaar: OTHER });
  other = db.createEmployee({ name: 'SOMEBODY', company_id: co.id ?? co, monthly_salary: 20000 });
});
test.after(() => server?.close());

const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const idOf = (e) => e.id ?? e;
const card = (employeeId) => db.addDocument(idOf(employeeId), { kind: 'aadhaar', file_path: 'x.jpg', file_name: 'aadhaar.jpg' });

test('checking an Aadhaar card whose number differs ASKS, and changes nothing', async () => {
  const doc = card(emp);
  const docId = doc.id ?? doc;
  const r = await api('POST', `/api/employees/${idOf(emp)}/documents/${docId}/verify`, { verified: true, card_number: CARD });
  assert.equal(r.status, 409);
  assert.equal(r.body.question, 'differs');
  assert.equal(db.getEmployee(idOf(emp)).aadhaar, OTHER);
  assert.equal(db.getDocument(docId).verified, null);

  const bad = await api('POST', `/api/employees/${idOf(emp)}/documents/${docId}/verify`, { verified: true, card_number: '859121407806' });
  assert.equal(bad.status, 400);

  const ok = await api('POST', `/api/employees/${idOf(emp)}/documents/${docId}/verify`, { verified: true, card_number: '8591 2140 7805', use_card: true });
  assert.equal(ok.status, 200);
  assert.equal(db.getEmployee(idOf(emp)).aadhaar, CARD);
  assert.equal(db.getDocument(docId).verified, 1);
  assert.match(db.getDocument(docId).verify_note, /set from the card/);

  const again = await api('POST', `/api/employees/${idOf(emp)}/documents/${docId}/verify`, { verified: true, card_number: CARD });
  assert.equal(again.status, 200);
  assert.match(again.body.verify_note, /matches the record/);
});

test("a card number already on somebody else's record is refused by name", async () => {
  const doc = card(other);
  const r = await api('POST', `/api/employees/${idOf(other)}/documents/${doc.id ?? doc}/verify`, { verified: true, card_number: CARD });
  assert.equal(r.status, 409);
  assert.match(r.body.error, /HARI/);
  assert.equal(db.getEmployee(idOf(other)).aadhaar || '', '');
});

test('a held statutory change says so on its row, and replace puts it on the record', () => {
  const id = idOf(other);
  db.updateEmployee(id, { aadhaar: OTHER });
  db.db.prepare(`INSERT INTO profile_changes (employee_id, field, from_value, to_value) VALUES (?, 'aadhaar', ?, ?)`)
    .run(id, JSON.stringify(OTHER), JSON.stringify('234123412346'));
  const row = pc.listProfileChanges().find((p) => p.employee_id === id).changes[0];
  assert.equal(row.held, true);
  assert.equal(row.on_record_now, OTHER);

  const plain = pc.decideProfileChanges([row.id], { approve: true, by: 'HR' });
  assert.equal(plain.approved, 0);
  assert.equal(plain.held.length, 1);
  assert.equal(db.getEmployee(id).aadhaar, OTHER);

  const done = pc.decideProfileChanges([row.id], { approve: true, by: 'HR', replace: true });
  assert.equal(done.approved, 1);
  assert.equal(db.getEmployee(id).aadhaar, '234123412346');
});

test('an Aadhaar that fails its check digit is never written, even on replace', () => {
  const id = idOf(other);
  db.db.prepare(`INSERT INTO profile_changes (employee_id, field, from_value, to_value) VALUES (?, 'aadhaar', ?, ?)`)
    .run(id, JSON.stringify('234123412346'), JSON.stringify('234123412347'));
  const row = pc.listProfileChanges().find((p) => p.employee_id === id).changes[0];
  const r = pc.decideProfileChanges([row.id], { approve: true, by: 'HR', replace: true });
  assert.equal(r.approved, 0);
  assert.match(r.held[0].why, /digit is wrong/);
  assert.equal(db.getEmployee(id).aadhaar, '234123412346');
});
