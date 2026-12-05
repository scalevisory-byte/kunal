/**
 * v2.57.56 - a month opened without the office's usual day is put right once.
 *
 * Dinesh, after installing 2.57.55: "ye abhi nahi hua" - Vishal Katariya's
 * 1 December still read -33, because a fix to how months are OPENED cannot
 * reach a month already open.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'usualrepair-'));
process.env.DATA_DIR = dataDir;
const m = await import('../src/db.js');
const { db } = m;
test.after(() => {
  db.close();
  fs.rmSync(dataDir, { recursive: true, force: true });
});

// Vishal's day: 10:17 in, 14:57-15:27 lunch, 19:14 out.
const day = { code: 'P', in_time: '10:17', lunch_out: '14:57', lunch_in: '15:27', out_time: '19:14' };

function monthAsThePickerLeftIt(year, month) {
  // What createPeriod did before v2.57.54: column defaults for the usual day.
  db.prepare(`INSERT INTO periods (year, month, label, late_policy, day_grace_minutes) VALUES (?, ?, ?, 'none', 0)`)
    .run(year, month, `M ${year}-${month}`);
  return db.prepare('SELECT * FROM periods WHERE year = ? AND month = ?').get(year, month);
}

test('December takes November\'s lunch rule and timings, and its clocked days are worked out again', () => {
  const co = m.createCompany({ name: 'BOOKNFLY' });
  const vishal = m.createEmployee({ name: 'Vishal Katariya', company_id: co.id, monthly_salary: 26000 });
  const typed = m.createEmployee({ name: 'Typed Over', company_id: co.id, monthly_salary: 26000 });
  const nov = m.createPeriod({ year: 2026, month: 11, day_grace_minutes: 0 });
  m.updatePeriod(nov.id, { lunch_paid: 1, shift_lunch_out: '14:00', shift_lunch_in: '14:30', by: 'Dinesh' });
  const dec = monthAsThePickerLeftIt(2026, 12);
  m.setAttendance(dec.id, [{ employee_id: vishal.id, day: 1, ...day }]);
  m.setAttendance(dec.id, [{ employee_id: typed.id, day: 1, ...day, minutes: -120 }]);
  const before = db.prepare('SELECT minutes FROM attendance WHERE period_id = ? AND employee_id = ? AND day = 1');
  assert.equal(before.get(dec.id, vishal.id).minutes, -33, 'the reported figure, reproduced');

  db.prepare('DELETE FROM settings WHERE key = ?').run(m.USUAL_DAY_REPAIR_KEY);
  const done = m.repairUsualDayCarry();
  assert.equal(done.length, 1);
  const after = m.getPeriod(dec.id);
  assert.equal(after.lunch_paid, 1);
  assert.equal(after.shift_lunch_out, '14:00');
  assert.equal(before.get(dec.id, vishal.id).minutes, -3, 'the same day under November\'s rule');
  assert.equal(before.get(dec.id, typed.id).minutes, -120, 'a figure typed over the clock is left as typed');
  assert.equal(done[0].typed, 1);
  const trail = db.prepare(`SELECT * FROM audit_log WHERE entity = 'periods' AND entity_id = ? AND field = 'lunch_paid'`).all(dec.id);
  assert.equal(trail.at(-1).who, 'the v2.57.56 update');
  // Once only.
  assert.equal(m.repairUsualDayCarry(), null);
});

test('a month where somebody DECIDED the lunch rule, or a locked one, is never touched', () => {
  const jan = monthAsThePickerLeftIt(2027, 1);
  db.prepare('UPDATE periods SET lunch_paid = 1 WHERE year = 2026 AND month = 12').run();
  m.updatePeriod(jan.id, { lunch_paid: 1, by: 'Dinesh' });
  m.updatePeriod(jan.id, { lunch_paid: 0, by: 'Dinesh' });
  const feb = monthAsThePickerLeftIt(2027, 2);
  db.prepare('UPDATE periods SET lunch_paid = 1 WHERE id = ?').run(jan.id);
  db.prepare('UPDATE periods SET lunch_paid = 0 WHERE id = ?').run(jan.id);
  // Jan was decided (audit lines exist); Feb follows Jan, which deducts - nothing to carry.
  db.prepare('UPDATE periods SET locked = 1 WHERE id = ?').run(feb.id);
  db.prepare('DELETE FROM settings WHERE key = ?').run(m.USUAL_DAY_REPAIR_KEY);
  const done = m.repairUsualDayCarry();
  assert.deepEqual(done, []);
  assert.equal(m.getPeriod(jan.id).lunch_paid, 0, 'Dinesh chose it');
});

test('a locked month is paid and stays exactly as it was', () => {
  const mar = monthAsThePickerLeftIt(2027, 3);
  db.prepare('UPDATE periods SET lunch_paid = 1, locked = 0 WHERE year = 2027 AND month = 2').run();
  db.prepare('DELETE FROM audit_log WHERE entity = ? AND entity_id = ?').run('periods', mar.id);
  db.prepare('UPDATE periods SET locked = 1 WHERE id = ?').run(mar.id);
  db.prepare('DELETE FROM settings WHERE key = ?').run(m.USUAL_DAY_REPAIR_KEY);
  assert.deepEqual(m.repairUsualDayCarry(), []);
  assert.equal(m.getPeriod(mar.id).lunch_paid, 0);
  // Unlock it and the same month IS put right - proving the lock was what held it.
  db.prepare('UPDATE periods SET locked = 0 WHERE id = ?').run(mar.id);
  db.prepare('DELETE FROM settings WHERE key = ?').run(m.USUAL_DAY_REPAIR_KEY);
  assert.equal(m.repairUsualDayCarry().length, 1);
  assert.equal(m.getPeriod(mar.id).lunch_paid, 1);
});
