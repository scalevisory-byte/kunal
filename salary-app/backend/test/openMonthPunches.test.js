/**
 * Opening the calendar month writes the punches already waiting for it -
 * Dinesh, 1 December: "dec open ho gya but attendance show nahi hui".
 *
 * Only for a feed the office switched on, only for the month the calendar is
 * in, and through the timer's own pass, so every guard it has still holds.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'salary-openmonth-'));
const SPOOL = fs.mkdtempSync(path.join(os.tmpdir(), 'openmonth-spool-'));
process.env.DATA_DIR = DATA;
process.env.APP_PASSWORD = 'the-key';
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.BIZCOMPASS_DIR = SPOOL;
delete process.env.BIZCOMPASS_AUTO_MINUTES;
delete process.env.DEVICE_PULL_MINUTES;

const db = await import('../src/db.js');
const { catchUpPunches } = await import('../src/routes/periods.js');

test.after(() => {
  fs.rmSync(DATA, { recursive: true, force: true });
  fs.rmSync(SPOOL, { recursive: true, force: true });
});

const G = '17c5b74f-8de9-4840-b565-9fcc32280df3';
fs.writeFileSync(path.join(SPOOL, 'LogFile_12_01_09_45_00_000.dat'), `37\t01-12-2026 09:41:00\t255\t${G}\t0`);
const NOW = new Date(2026, 11, 1, 10, 40, 0); // 1 Dec 2026, 10:40

const company = db.createCompany({ name: 'BNF' });
const amit = db.createEmployee({
  name: 'AMIT SHAH', code: 'BNF-EMP-0001', device_code: '37',
  company_id: company.id, monthly_salary: 26000, joined_on: '2024-01-01',
});

test('with no automatic feed switched on, opening a month writes nothing', () => {
  const dec = db.createPeriod({ year: 2026, month: 12 });
  db.syncPayrollRows(dec.id);
  assert.equal(catchUpPunches(dec, NOW), null);
  assert.equal(db.listAttendance(dec.id).length, 0);
  db.deletePeriod(dec.id);
});

test('with the spool on a timer, opening the calendar month writes what is waiting', () => {
  process.env.BIZCOMPASS_AUTO_MINUTES = '10';
  const dec = db.createPeriod({ year: 2026, month: 12 });
  db.syncPayrollRows(dec.id);
  const got = catchUpPunches(dec, NOW);
  assert.equal(got.spool.written, 1, JSON.stringify(got));
  const day = db.listAttendance(dec.id).find((r) => r.employee_id === amit.id && r.day === 1);
  assert.equal(day.in_time, '09:41');
  assert.equal(day.out_time || '', '', 'a day still running has no departure');
});

test('a month opened in advance or after the fact is left to the import screens', () => {
  const nov = db.createPeriod({ year: 2026, month: 11 });
  assert.equal(catchUpPunches(nov, NOW), null);
  delete process.env.BIZCOMPASS_AUTO_MINUTES;
});
