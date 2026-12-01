/**
 * Every path that writes attendance must agree.
 *
 * These tests exist because for a while they did not. Five bugs, all in
 * `setAttendance` or the callers that lean on it:
 *
 *  1. A GPS punch wrote a clock time with no mark and no minutes, so a month
 *     attended by phone paid everybody as present with no hours effect at all.
 *  2. Short-hour minutes were derived only in the browser, so the Time tab
 *     displayed "-32m" for a day the salary sheet charged nothing for.
 *  3. Approving a missing-punch request recorded the hours but not the money.
 *  4. (auth, tested in its own file)
 *  5. An entry that did not name a code WIPED the stored mark - a punch on a
 *     day marked Paid Holiday or Casual Leave silently cleared it, taking the
 *     leave off the register with it.
 *
 * The property all of them come down to: **the same hours pay the same money,
 * whichever screen wrote them, and no write touches a column it did not name.**
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'salary-writes-'));
process.env.APP_PASSWORD = '';
process.env.SERVE_FRONTEND = 'false';
process.env.PUNCH_ENABLED = 'true';
process.env.PUNCH_REQUIRE_LOCATION = 'false';

const { createServer } = await import('../src/server.js');
const server = createServer().listen(0);
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());

const api = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

let periodId;
const staff = {};

const dayOf = async (employeeId, day) => {
  const { body } = await api('GET', `/api/periods/${periodId}/attendance`);
  return body.employees.find((e) => e.employee_id === employeeId)?.attendance?.[day] || null;
};

const rowOf = async (employeeId) => {
  const { body } = await api('GET', `/api/periods/${periodId}/payroll`);
  return body.rows.find((r) => r.employee_id === employeeId);
};

const PER_MINUTE = 26000 / 26 / 9 / 60;

test('set the scene: one company, four people on the same salary, one open month', async () => {
  const company = await api('POST', '/api/companies', { name: 'BOOKNFLY' });
  for (const name of ['Typed', 'Punched', 'Requested', 'Imported']) {
    const made = await api('POST', '/api/employees', {
      company_id: company.body.id,
      name,
      monthly_salary: 26000,
    });
    assert.equal(made.status, 201);
    staff[name] = made.body.id;
  }
  /*
   * PINNED TO THE DAY-BY-DAY RULE, which is what this file is about.
   *
   * A month now opens on `monthly`, where the whole month is one account of
   * hours worked out from the clock times - so a `minutes` figure a caller
   * typed over a day that HAS times is not what the month is charged on, and
   * the people here carry other days from the tests above. That rule has its
   * own file; this one is about the three write routes agreeing per day.
   */
  /*
   * Pinned to the day-by-day rule AND to the old 15-minute grace, both
   * deliberately. This file is about the three write routes agreeing per
   * day, and its people carry other days from earlier tests in the file -
   * so a month-wide account, or a grace that counts every minute, moves
   * figures this file is not asking about. That it has to be said is itself
   * the proof that neither switches a month by itself.
   */
  const period = await api('POST', '/api/periods', {
    year: 2026, month: 11, late_policy: 'hours', day_grace_minutes: 15,
  });
  periodId = period.body.id;
  await api('GET', `/api/periods/${periodId}/payroll`);
});

/* ================================================================= *
 * BUG-5 — no write touches a column it did not name
 * ================================================================= */

test('a write that names only a time leaves a Paid Holiday alone', async () => {
  const who = staff.Typed;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 5, code: 'PH', minutes: 0 }],
  });
  assert.equal((await dayOf(who, 5)).code, 'PH');

  // What a phone punch sends: a time, and nothing else.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 5, in_time: '09:40' }],
  });
  const day = await dayOf(who, 5);
  assert.equal(day.code, 'PH', 'the holiday survives the punch');
  assert.equal(day.in_time, '09:40', 'and the punch is recorded against it');
});

test('and it leaves Casual Leave alone, so the leave register does not lose a day', async () => {
  const who = staff.Typed;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 6, code: 'CL', minutes: 0 }],
  });
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 6, in_time: '09:40', out_time: '18:30' }],
  });
  assert.equal((await dayOf(who, 6)).code, 'CL');

  const leave = await api('GET', '/api/leave?year=2026');
  const mine = leave.body.rows.find((r) => r.employee_id === who);
  assert.equal(mine.taken.CL, 1, 'the day of casual leave is still counted');
});

test('a mark can still be cleared, by naming it empty', async () => {
  const who = staff.Typed;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 6, code: '' }],
  });
  const day = await dayOf(who, 6);
  assert.equal(day.code, '', 'naming it empty clears it');
  assert.equal(day.in_time, '09:40', 'without disturbing the times');
});

test('marking somebody Present does not wipe their typed hours', async () => {
  const who = staff.Typed;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 7, in_time: '09:30', out_time: '18:30', lunch_out: '13:00', lunch_in: '13:45' }],
  });
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 7, code: 'P', minutes: 0 }],
  });
  const day = await dayOf(who, 7);
  assert.equal(day.lunch_in, '13:45', 'the lunch is still there');
  assert.equal(day.out_time, '18:30');
});

/* ================================================================= *
 * BUG-1, 2 and 3 — hours become money on the server
 * ================================================================= */

test('clock times posted with no minutes are charged, not just stored', async () => {
  const who = staff.Requested;
  // 09:52 -> 18:20 is 8h28m against a 9h day: 32 minutes short.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 10, in_time: '09:52', out_time: '18:20' }],
  });
  const day = await dayOf(who, 10);
  assert.equal(day.minutes, -32, 'the shortfall is worked out on the server');
  assert.equal(day.code, 'P', 'and a blank day gets its mark');
});

test('a day punched in but never out is Present with no minutes — nothing invents a departure', async () => {
  const who = staff.Requested;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 11, in_time: '09:30' }],
  });
  const day = await dayOf(who, 11);
  assert.equal(day.code, 'P', 'somebody was here');
  assert.equal(day.minutes, 0, 'but how long is not known, so nothing is charged');
});

test('a short day is a half day, and its hours are not deducted as well', async () => {
  const who = staff.Requested;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 12, in_time: '09:30', out_time: '13:00' }],
  });
  const day = await dayOf(who, 12);
  assert.equal(day.code, 'HF', 'three and a half hours against a 4½ line');
  assert.equal(day.minutes, 0, 'already paid at half — charging the hours again would be double');
});

test('but if the MARK says full day, the shortfall is charged after all', async () => {
  const who = staff.Imported;
  /*
   * The half-day zeroing above rests on "already paid at half". That stops
   * being true the moment a caller names a full-day mark.
   *
   * The eSSL Basic Work Duration export does exactly that: the device decides
   * P off its own shift rules, we write that P, and the clock says two hours
   * fifty-eight. Before this, the day was paid in full with nothing deducted
   * - which is neither the machine's answer nor ours. In Dinesh's 14-day
   * November file: 24 days, 149 hours, uncharged.
   */
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 13, code: 'P', in_time: '13:21', out_time: '16:19' }],
  });
  const day = await dayOf(who, 13);
  assert.equal(day.code, 'P', "the machine's verdict stands - we did not overrule it");
  // 2h58m = 178 minutes against a 9h day.
  assert.equal(day.minutes, 178 - 540, 'and the shortfall is charged, because a whole day is being paid');
});

test('an absence with a stray punch on it is not docked twice', async () => {
  const who = staff.Imported;
  /*
   * Two days in the real file look like this: the machine marked A, and there
   * is still an hour on the clock from somebody who came in and went home.
   * The absence already costs the day; charging eight more hours short on top
   * would take two days' pay for one.
   */
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 14, code: 'A', in_time: '08:59', out_time: '10:07' }],
  });
  const day = await dayOf(who, 14);
  assert.equal(day.code, 'A');
  assert.equal(day.minutes, 0, 'the absence is the whole charge');
});

test('and a worked Sunday is not docked either - it is paid by the day', async () => {
  const who = staff.Imported;
  // SP is settled on the Sunday register at a day rate, outside the salary
  // this deduction would come out of.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 15, code: 'SP', in_time: '13:12', out_time: '16:00' }],
  });
  const day = await dayOf(who, 15);
  assert.equal(day.code, 'SP');
  assert.equal(day.minutes, 0);
});

test('a caller that works the minutes out itself is left alone', async () => {
  const who = staff.Imported;
  // What the biometric importer and the Time tab send: times AND minutes.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 10, code: 'P', in_time: '09:52', out_time: '18:20', minutes: -45 }],
  });
  assert.equal((await dayOf(who, 10)).minutes, -45, 'its own figure stands');
});

/* ================================================================= *
 * The property that matters: four routes, one answer
 * ================================================================= */

test('the same hours pay the same money whichever route wrote them', async () => {
  const hours = { in_time: '09:52', out_time: '18:20' }; // 32 minutes short
  /*
   * Three WORKING days. This used to be 20, 21 and 22 - and the 22nd of
   * November 2026 is a Sunday. Clock times arriving with no mark on
   * somebody's own day off are judged by the six-hour line now (SP or the day
   * off, never a short working day), so a Sunday in this list was testing a
   * different rule from the one the test is about. A mark the caller NAMES is
   * still the caller's, which is why route 1 never noticed.
   */
  const days = [19, 20, 21];

  // 1. Typed on the Time tab — times plus the minutes it worked out.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: days.map((day) => ({ employee_id: staff.Typed, day, code: 'P', ...hours, minutes: -32 })),
  });

  // 2. Straight through the attendance API with no minutes — what a punch sends.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: days.map((day) => ({ employee_id: staff.Punched, day, ...hours })),
  });

  // 3. Through an approved missing-punch request.
  for (const day of days) {
    const raised = await api('POST', '/api/attendance/requests', {
      employee_id: staff.Requested,
      period_id: periodId,
      day,
      kind: 'missing_punch',
      ...hours,
      reason: 'The machine did not read my finger',
    });
    assert.equal(raised.status, 201);
    const decided = await api('POST', `/api/attendance/requests/${raised.body.id}/decide`, {
      approve: true,
      by: 'Dinesh',
    });
    assert.equal(decided.status, 200);
  }

  for (const [name, who] of [['Typed', staff.Typed], ['Punched', staff.Punched], ['Requested', staff.Requested]]) {
    for (const day of days) {
      const entry = await dayOf(who, day);
      assert.equal(entry.minutes, -32, `${name} day ${day}: the shortfall`);
      assert.equal(entry.code, 'P', `${name} day ${day}: the mark`);
    }
  }

  // And the money. Each of the three carries 3 x 32 = 96 minutes short on
  // these days, so their gross must move by the same amount.
  const typed = await rowOf(staff.Typed);
  const punched = await rowOf(staff.Punched);
  const requested = await rowOf(staff.Requested);
  assert.equal(punched.ot_minutes, -96, 'three days, 32 minutes each');
  assert.equal(punched.ot_salary, Math.round(-96 * PER_MINUTE * 100) / 100);
  assert.equal(
    punched.ot_salary,
    typed.ot_salary,
    'a punched day and a typed day are worth the same',
  );
});

/* ================================================================= *
 * A real GPS punch, end to end
 * ================================================================= */

test('a GPS punch marks the day, instead of leaving a blank that is paid in full', async () => {
  const made = await api('POST', '/api/employees', {
    company_id: (await api('GET', '/api/companies')).body.companies[0].id,
    name: 'Phone Only',
    monthly_salary: 26000,
  });
  const who = made.body.id;
  /*
   * A phone punch lands on TODAY, so it needs the month the calendar is in -
   * not this file's pinned November. Written on 1 December, when the pinned
   * month stopped being today's and this test failed on perfectly good code.
   */
  const now = new Date();
  const opened = await api('POST', '/api/periods', { year: now.getFullYear(), month: now.getMonth() + 1 });
  const todayPeriod = opened.body.id || opened.body.period.id;
  await api('GET', `/api/periods/${todayPeriod}/payroll`);

  const link = await api('GET', `/api/employees/${who}/punch-link`);
  const token = link.body.path.split('/punch/')[1];
  const punched = await fetch(`${base}/api/punch/${token}/punch`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ kind: 'in' }),
  });
  assert.equal(punched.status, 201);

  const today = new Date().getDate();
  const grid = await api('GET', `/api/periods/${todayPeriod}/attendance`);
  const entry = grid.body.employees.find((e) => e.employee_id === who)?.attendance?.[today] || null;
  assert.ok(entry, 'the punch reached the grid');
  // Marked, not left blank. On a Sunday - the weekly off - an arrival with no
  // departure is the off day (v2.30.0: SP only once six hours are done), so
  // the mark is S there and P on any working day. Found on a Sunday run.
  const offToday = new Date().getDay() === 0;
  assert.equal(entry.code, offToday ? 'S' : 'P', 'and it is marked, not left blank');
  assert.ok(entry.in_time, 'with the time on it');
});

/* ================================================================= *
 * The absence reason, and whether it was allowed
 * ================================================================= *
 *
 * Dinesh asked for both by name. Two things have to hold, and the second is
 * the one that would hurt: they follow the SAME per-field merge rule as every
 * other column, and NEITHER MOVES A RUPEE.
 */

test('a reason and a decision are kept on the day', async () => {
  const who = staff.Requested;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 17, code: 'A' }],
  });
  // Nobody has decided anything yet, and that is NOT "not approved".
  assert.equal((await dayOf(who, 17)).approved, null);
  assert.equal((await dayOf(who, 17)).reason, '');

  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 17, reason: 'Rang in — fever', approved: true }],
  });
  const day = await dayOf(who, 17);
  assert.equal(day.reason, 'Rang in — fever');
  assert.equal(day.approved, true);
  // And naming only those two left the mark alone.
  assert.equal(day.code, 'A');
});

test('neither of them moves a rupee', async () => {
  const who = staff.Requested;
  const before = await rowOf(who);

  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 17, approved: false, reason: 'No word at all' }],
  });
  const after = await rowOf(who);

  // An allowed absence is still an absence. Paid time off is CL/SL/PL, and
  // this column is not a back door to it.
  for (const field of ['gross_salary', 'net_salary', 'absent_days', 'present_days', 'pt', 'pf']) {
    assert.equal(after[field], before[field], `${field} moved`);
  }
});

test('marking everyone Present does not wipe a reason typed that morning', async () => {
  const who = staff.Imported;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 18, reason: 'Said he would be late', approved: true }],
  });
  // What the toolbar sends: a code and minutes, naming neither column.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 18, code: 'P', minutes: 0 }],
  });
  const day = await dayOf(who, 18);
  assert.equal(day.reason, 'Said he would be late');
  assert.equal(day.approved, true);
  assert.equal(day.code, 'P');
});

test('a decision can be handed back, which is not the same as refusing it', async () => {
  const who = staff.Imported;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 18, approved: null }],
  });
  assert.equal((await dayOf(who, 18)).approved, null, 'back to nobody having decided');

  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 18, approved: false }],
  });
  assert.equal((await dayOf(who, 18)).approved, false, 'and false is a real refusal');
});

test('a reason survives on a day with no mark at all — somebody rang in first', async () => {
  const who = staff.Punched;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 23, reason: 'Rang to say he will not be in tomorrow' }],
  });
  const day = await dayOf(who, 23);
  assert.ok(day, 'the day was kept rather than thrown away for having no mark');
  assert.equal(day.code, '');
  assert.equal(day.reason, 'Rang to say he will not be in tomorrow');
});

test('approving a leave application fills both in by itself', async () => {
  const who = staff.Typed;
  const made = await api('POST', '/api/attendance/requests', {
    employee_id: who,
    period_id: periodId,
    day: 27,
    kind: 'leave',
    code: 'CL',
    reason: 'Family function in Surat',
  });
  assert.equal(made.status, 201);
  const decided = await api('POST', `/api/attendance/requests/${made.body.id}/decide`, {
    approve: true,
    by: 'Dinesh',
  });
  assert.equal(decided.status, 200);

  const day = await dayOf(who, 27);
  assert.equal(day.code, 'CL');
  // Nobody types the reason twice, and the grid cannot disagree with the queue.
  assert.equal(day.reason, 'Family function in Surat');
  assert.equal(day.approved, true);
});

/* ================================================================= *
 * The uniform check
 * ================================================================= */

test('the uniform check is three-state: not looked at is not a failure', async () => {
  const who = staff.Typed;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 20, code: 'P' }],
  });
  // A floor nobody walked must not read as a floor full of offenders.
  assert.equal((await dayOf(who, 20)).uniform, null);

  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 20, uniform: false }],
  });
  assert.equal((await dayOf(who, 20)).uniform, false);

  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 20, uniform: null }],
  });
  assert.equal((await dayOf(who, 20)).uniform, null, 'handed back, not turned into a pass');
});

test('the uniform check moves no money either', async () => {
  const who = staff.Punched;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 21, code: 'P' }],
  });
  const before = await rowOf(who);

  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 21, uniform: false }],
  });
  const after = await rowOf(who);
  for (const field of ['gross_salary', 'net_salary', 'absent_days', 'present_days', 'pt', 'pf']) {
    assert.equal(after[field], before[field], `${field} moved`);
  }
});

test('a uniform verdict survives the grid, the clock and the punch import', async () => {
  const who = staff.Imported;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 22, code: 'P', uniform: false, reason: 'No ID card' }],
  });
  // The toolbar: a code and minutes, naming neither.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 22, code: 'P', minutes: 0 }],
  });
  // A punch: times only.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 22, in_time: '09:30', out_time: '18:30' }],
  });
  const day = await dayOf(who, 22);
  assert.equal(day.uniform, false);
  assert.equal(day.reason, 'No ID card');
});

/* ================================================================= *
 * A few hours off — and never charging the same hours twice
 * ================================================================= *
 *
 * Dinesh: "what if employee apply leave for 2 hrs 3 hrs 4 hrs / need
 * deduction for that type of leave".
 *
 * The app could always DEDUCT a few hours — that is the minutes column the
 * sheet has always paid from — but nobody could ASK for them. The rule that
 * matters is the one the late/early concession hangs on: the same afternoon
 * must never be docked twice.
 */

test('a few hours off deducts, on a day the clock says nothing about', async () => {
  const who = staff.Typed;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 24, code: 'P' }],
  });
  const before = await rowOf(who);

  const made = await api('POST', '/api/attendance/requests', {
    employee_id: who,
    period_id: periodId,
    day: 24,
    kind: 'short_leave',
    minutes: 120,
    reason: 'Bank work',
  });
  assert.equal(made.status, 201);
  // Pending changes nothing, like every other request.
  assert.equal((await dayOf(who, 24)).minutes, 0);
  assert.equal((await rowOf(who)).net_salary, before.net_salary);

  const decided = await api('POST', `/api/attendance/requests/${made.body.id}/decide`, {
    approve: true,
    by: 'Dinesh',
  });
  assert.equal(decided.status, 200);

  const day = await dayOf(who, 24);
  assert.equal(day.minutes, -120, 'two hours off the day');
  assert.equal(day.code, 'P', 'the day is still Present — only the hours moved');
  assert.equal(day.reason, 'Bank work');
  // And it costs exactly two hours at this person's minute rate.
  const after = await rowOf(who);
  assert.equal(before.net_salary - after.net_salary, Math.round(120 * PER_MINUTE));
  assert.match(decided.body.decision_note || '', /deducted/);
});

test('but NOT twice, when the clock already shows the day short', async () => {
  const who = staff.Punched;
  // Clocked in at 9:30 and away at 16:30 — the sheet already docks the hours.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 25, in_time: '09:30', out_time: '16:30' }],
  });
  const clocked = await dayOf(who, 25);
  assert.ok(clocked.minutes < 0, 'the clock already found the shortfall');
  const before = await rowOf(who);

  const made = await api('POST', '/api/attendance/requests', {
    employee_id: who,
    period_id: periodId,
    day: 25,
    kind: 'short_leave',
    minutes: 120,
    reason: 'Left for the bank',
  });
  const decided = await api('POST', `/api/attendance/requests/${made.body.id}/decide`, {
    approve: true,
    by: 'Dinesh',
  });
  assert.equal(decided.status, 200);

  const after = await dayOf(who, 25);
  assert.equal(after.minutes, clocked.minutes, 'the hours the clock found still stand');
  assert.equal(after.reason, 'Left for the bank', 'and now they have a reason beside them');
  assert.equal((await rowOf(who)).net_salary, before.net_salary, 'nobody was docked twice');
  assert.match(decided.body.decision_note || '', /not deducted twice/);
});

test('a whole day or more is refused — that is a leave application', async () => {
  const tooLong = await api('POST', '/api/attendance/requests', {
    employee_id: staff.Typed,
    period_id: periodId,
    day: 26,
    kind: 'short_leave',
    minutes: 9 * 60,
    reason: 'the whole day',
  });
  assert.equal(tooLong.status, 400);
  assert.match(tooLong.body.error, /whole day|leave instead/i);

  const tooShort = await api('POST', '/api/attendance/requests', {
    employee_id: staff.Typed,
    period_id: periodId,
    day: 26,
    kind: 'short_leave',
    minutes: 5,
    reason: 'five minutes',
  });
  assert.equal(tooShort.status, 400);
});

test('rejecting a few hours off writes nothing at all', async () => {
  const who = staff.Imported;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 27, code: 'P' }],
  });
  const made = await api('POST', '/api/attendance/requests', {
    employee_id: who,
    period_id: periodId,
    day: 27,
    kind: 'short_leave',
    minutes: 180,
    reason: 'Personal work',
  });
  await api('POST', `/api/attendance/requests/${made.body.id}/decide`, {
    approve: false,
    by: 'Dinesh',
  });
  const day = await dayOf(who, 27);
  assert.equal(day.minutes, 0);
  assert.equal(day.reason, '');
});

test('a day nobody was due to work is never docked for short hours', async () => {
  const who = staff.Imported;
  /*
   * Found by auditing the daily entry: "Fill the usual timings" on a Sunday
   * correctly left the mark as S - and the day was then charged 45 minutes
   * short. An off day, docked for not being long enough.
   *
   * The same held for SP and HP, which the Sunday register pays BY THE DAY:
   * six hours worked on a Sunday took three hours off the salary as well as
   * paying a day rate.
   */
  for (const [day, code] of [[16, 'S'], [17, 'SP'], [18, 'PH'], [19, 'CL'], [20, 'A']]) {
    await api('POST', `/api/periods/${periodId}/attendance`, {
      entries: [{ employee_id: who, day, code, in_time: '09:30', out_time: '17:00' }],
    });
    const d = await dayOf(who, day);
    assert.equal(d.code, code, `${code} kept its own mark`);
    assert.equal(d.minutes, 0, `${code} must not be charged a shortfall`);
  }

  // A full working day still is, at the desk or at home.
  for (const [day, code] of [[21, 'P'], [22, 'WH']]) {
    await api('POST', `/api/periods/${periodId}/attendance`, {
      entries: [{ employee_id: who, day, code, in_time: '09:30', out_time: '17:00' }],
    });
    assert.equal((await dayOf(who, day)).minutes, 450 - 540, `${code} owes the day's hours`);
  }
});

test('and a day off pays no overtime either - a Sunday is paid BY THE DAY', async () => {
  const who = staff.Imported;
  /*
   * This test used to assert the opposite, on the reasoning that refusing
   * hours somebody actually worked would take money off them. Dinesh settled
   * it: *"Overtime me nahi jayega / Sunday ki full day ki salary lene k liye
   * minimum 6 hours complete karne he wesa he"*.
   *
   * A Sunday earns its WHOLE day from the Sunday register once six hours are
   * done. Paying the clock on top pays the same work twice - his ASHOK
   * MISHRA did 10h 11m on Sunday 22 November and drew both a full day's
   * Sunday rate and 71 minutes of overtime.
   */
  for (const [day, code] of [[24, 'SP'], [25, 'HP']]) {
    await api('POST', `/api/periods/${periodId}/attendance`, {
      entries: [{ employee_id: who, day, code, in_time: '09:00', out_time: '20:00' }],
    });
    assert.equal((await dayOf(who, day)).minutes, 0, `${code} is paid by the day, not by the hour`);
  }

  // A WORKING day still pays its overtime, which is the whole point of the
  // column. Only the days nobody was due in on are exempt.
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 23, code: 'P', in_time: '09:00', out_time: '20:00' }],
  });
  assert.equal((await dayOf(who, 23)).minutes, 660 - 540, 'eleven hours on a working day is two over');
});

test('the lunch break can be recorded without being deducted', async () => {
  const who = staff.Requested;
  /*
   * Dinesh: "9 hrs including lunch", then "haan lunch time record wala bhi
   * bana do". Both halves matter - he wants the times on the record AND the
   * half hour inside the nine, not taken off anybody's pay.
   *
   * Until this the only way to stop the deduction was to leave the two
   * columns blank, which loses the information.
   */
  const day = { employee_id: who, day: 26, code: 'P', in_time: '09:30', lunch_out: '13:00', lunch_in: '13:30', out_time: '18:30' };
  await api('POST', `/api/periods/${periodId}/attendance`, { entries: [day] });
  let d = await dayOf(who, 26);
  assert.equal(d.minutes, -30, 'deducted by default - what the app has always done');
  assert.equal(d.lunch_out, '13:00');

  await api('PATCH', `/api/periods/${periodId}`, { lunch_paid: 1 });
  // Re-saving the day recomputes it; nothing is rewritten behind anybody.
  await api('POST', `/api/periods/${periodId}/attendance`, { entries: [{ employee_id: who, day: 26, in_time: '09:30' }] });
  d = await dayOf(who, 26);
  assert.equal(d.minutes, 0, 'the break is inside the day now, so nothing is short');
  assert.equal(d.lunch_out, '13:00', 'and the times are STILL on the record');
  assert.equal(d.lunch_in, '13:30');

  await api('PATCH', `/api/periods/${periodId}`, { lunch_paid: 0 });
});

test('turning it on does not reach back into a month already paid', async () => {
  /*
   * Held per period, like the late/early rule, and the column defaults to 0.
   * A stored figure is only recomputed when that day is saved again, so
   * switching it in December cannot rewrite October.
   */
  const who = staff.Requested;
  await api('POST', `/api/periods/${periodId}/attendance`, {
    entries: [{ employee_id: who, day: 27, code: 'P', in_time: '09:30', lunch_out: '13:00', lunch_in: '13:30', out_time: '18:30' }],
  });
  assert.equal((await dayOf(who, 27)).minutes, -30);
  await api('PATCH', `/api/periods/${periodId}`, { lunch_paid: 1 });
  assert.equal((await dayOf(who, 27)).minutes, -30, 'the stored figure is untouched until that day is saved again');
  await api('PATCH', `/api/periods/${periodId}`, { lunch_paid: 0 });
});
