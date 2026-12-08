import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ATTENDANCE_CODES,
  STANDARD_WORKING_DAYS,
  absentDaysFromAttendance,
  calculateRow,
  countMarks,
  minutesFromAttendance,
  sundayDaysFromAttendance,
  sundaysFromAttendance,
  totalRows,
} from '../../shared/calc.js';

/**
 * Reference values taken straight from the April tab of Salary_Sheet_2627.xlsx.
 * If a formula here drifts, these fail.
 */
const APRIL = [
  // name, salary, absent, sundays, otAmount, esi, pf -> gross, pt, net, sundaySalary
  ['Ashutosh Jha', 60000, 7.5, 1, -90, 0, 0, 42602, 200, 42402, 2308],
  ['Rohit Tayade', 22000, 1, 1, 0, 0, 1800, 21154, 200, 19154, 846],
  ['Harshal Badlawala', 32500, 1.5, 0, 147, 0, 0, 30772, 200, 30572, 0],
  ['Varishal Singh Deora', 100000, 4, 0, 0, 0, 0, 84615, 200, 84415, 0],
  ['Hinali PHtel', 14000, 0, 0, -444, 0, 0, 13556, 200, 13356, 0],
  ['Krinali Patel', 12000, 13.5, 0, -464, 0, 0, 5305, 0, 5305, 0],
  ['Ishika Rana', 11000, 0.5, 0, 51, 0, 0, 10839, 0, 10839, 0],
  // Salary over 12,000, but absences pull the month under the slab, so no PT.
  ['Mahesh Shinde', 15000, 6, 0, -545, 0, 0, 10993, 0, 10993, 0],
  ['Nilesh Chitte', 14500, 4.5, 0, 0, 0, 0, 11990, 0, 11990, 0],
  ['Veer Gupta-Veer', 14000, 10, 0, -132, 0, 0, 8483, 0, 8483, 0],
];

test('April rows reproduce the sheet', () => {
  for (const [name, salary, absent, sundays, ot, esi, pf, gross, pt, net, sundaySalary] of APRIL) {
    const r = calculateRow(
      { salary, absent_days_override: absent, sundays_override: sundays, ot_amount_override: ot, esi, pf },
      {}
    );
    assert.equal(r.gross_salary, gross, `${name} gross`);
    assert.equal(r.pt, pt, `${name} PT`);
    assert.equal(r.net_salary, net, `${name} net`);
    assert.equal(r.sunday_salary, sundaySalary, `${name} sunday salary`);
    assert.equal(r.final_payable, net, `${name} final payable - Sunday is settled apart`);
  }
});

test('absent days follow the sheet COUNTIF: A=1, HF=0.5, AD=2', () => {
  const attendance = { 1: 'A', 2: 'A', 3: 'HF', 4: 'AD', 5: 'P', 6: 'WH', 7: 'S', 8: 'PH', 9: 'zz' };
  assert.equal(absentDaysFromAttendance(attendance), 4.5);
  assert.equal(sundaysFromAttendance(attendance), 0);
});

test('SP and HP are the sundays/holidays worked', () => {
  assert.equal(sundaysFromAttendance({ 1: 'SP', 8: 'SP', 15: 'HP', 22: 'S' }), 3);
});

test('the register knows which dates those were', () => {
  const marks = { 15: 'HP', 1: 'SP', 22: 'S', 8: 'SP', 9: 'A' };
  assert.deepEqual(sundayDaysFromAttendance(marks), [1, 8, 15], 'in date order, SP and HP only');
  assert.deepEqual(sundayDaysFromAttendance({}), []);
  // A count typed over the marks leaves the register with no dates to show.
  const r = calculateRow({ salary: 26000, sundays_override: 3 }, {}, {});
  assert.equal(r.sundays_worked, 3);
  assert.deepEqual(sundayDaysFromAttendance({}), []);
});

test('paid leave costs nothing, unpaid leave costs a day', () => {
  assert.equal(ATTENDANCE_CODES.PL.absent, 0);
  assert.equal(ATTENDANCE_CODES.UL.absent, 1);

  const paid = calculateRow({ salary: 26000 }, {}, { 5: 'PL', 6: 'PL', 7: 'PL' });
  assert.equal(paid.absent_days, 0);
  assert.equal(paid.net_salary, 25800, 'three days of paid leave, full salary less PT');

  const unpaid = calculateRow({ salary: 26000 }, {}, { 5: 'UL', 6: 'UL', 7: 'UL' });
  assert.equal(unpaid.absent_days, 3);
  assert.equal(unpaid.gross_salary, 23000, 'three days deducted at 1000/day');
});

test('unpaid leave deducts exactly what a plain absence does', () => {
  const marks = { 5: 'A', 6: 'A' };
  const leave = { 5: 'UL', 6: 'UL' };
  assert.equal(
    calculateRow({ salary: 26000 }, {}, marks).net_salary,
    calculateRow({ salary: 26000 }, {}, leave).net_salary
  );
});

test('leave is counted separately from absence', () => {
  const counts = countMarks({ 1: 'P', 2: 'A', 3: 'PL', 4: 'PL', 5: 'UL', 6: 'zz', 7: '' });
  assert.deepEqual(counts, { P: 1, A: 1, PL: 2, UL: 1 }, 'unknown and empty marks are not counted');
});

test('every mark declares what it does to the salary', () => {
  for (const [code, meta] of Object.entries(ATTENDANCE_CODES)) {
    assert.equal(typeof meta.label, 'string', `${code} has a name to show`);
    assert.ok(Number.isFinite(meta.absent), `${code} has an absent weight`);
    assert.ok(Number.isFinite(meta.sunday), `${code} has a sunday weight`);
    // Nothing may both cost a day and earn one.
    assert.ok(!(meta.absent > 0 && meta.sunday > 0), `${code} is not both`);
  }
});

test('marks drive the numbers when nothing is overridden', () => {
  const attendance = { 2: 'A', 9: 'HF', 16: 'SP' };
  const r = calculateRow({ salary: 26000 }, {}, attendance);
  assert.equal(r.absent_days, 1.5);
  assert.equal(r.present_days, 24.5);
  assert.equal(r.per_day, 1000);
  assert.equal(r.absent_salary, 1500);
  assert.equal(r.gross_salary, 24500);
  assert.equal(r.sunday_salary, 1000);
  assert.equal(r.final_payable, 24300, 'the Sunday is owed, but not on this line');
});

test('a typed override beats the marks, and clearing it hands control back', () => {
  const attendance = { 2: 'A', 3: 'A', 4: 'A' };
  const withOverride = calculateRow({ salary: 26000, absent_days_override: 1 }, {}, attendance);
  assert.equal(withOverride.absent_days, 1);
  const cleared = calculateRow({ salary: 26000, absent_days_override: null }, {}, attendance);
  assert.equal(cleared.absent_days, 3);
  // 0 is a real override, not "unset".
  assert.equal(calculateRow({ salary: 26000, absent_days_override: 0 }, {}, attendance).absent_days, 0);
});

test('short hours marked on days add up and come off at the per-minute rate', () => {
  // 23400 / 26 / 9 / 60 = 1.6667 per minute
  const attendance = {
    5: { code: 'P', minutes: -30 },
    6: { code: 'P', minutes: -60 },
    7: { code: 'P', minutes: -40 },
  };
  assert.equal(minutesFromAttendance(attendance), -130);

  const r = calculateRow({ salary: 23400 }, {}, attendance);
  assert.equal(r.ot_minutes, -130);
  assert.equal(r.ot_minutes_from_days, -130);
  assert.equal(r.ot_salary, -216.67);
  assert.equal(r.gross_salary, 23183, '23400 - 217');
  assert.equal(r.absent_days, 0, 'short hours are not absent days');
});

test('an hour short costs exactly an hour of pay', () => {
  const hour = calculateRow({ salary: 23400 }, {}, { 5: { code: 'P', minutes: -60 } });
  assert.equal(hour.per_hour, 100);
  assert.equal(hour.ot_salary, -100);
});

test('overtime on a day is added, not deducted', () => {
  const r = calculateRow({ salary: 23400 }, {}, { 5: { code: 'P', minutes: 90 } });
  assert.equal(r.ot_minutes, 90);
  assert.equal(r.ot_salary, 150);
  assert.equal(r.gross_salary, 23550);
});

test('short hours and an absence on different days both apply', () => {
  const r = calculateRow({ salary: 26000 }, {}, { 5: 'A', 6: { code: 'P', minutes: -60 } });
  assert.equal(r.absent_days, 1);
  assert.equal(r.absent_salary, 1000);
  assert.equal(r.per_hour, 111.11);
  assert.equal(r.gross_salary, 24889, '26000 - 1000 day - 111 hour');
});

test('a month total typed on the sheet overrides the minutes marked on the days', () => {
  const attendance = { 5: { code: 'P', minutes: -30 }, 6: { code: 'P', minutes: -30 } };
  const derived = calculateRow({ salary: 23400 }, {}, attendance);
  assert.equal(derived.ot_minutes, -60);

  const typed = calculateRow({ salary: 23400, ot_minutes_override: -120 }, {}, attendance);
  assert.equal(typed.ot_minutes, -120, 'the typed total wins');
  assert.equal(typed.ot_minutes_from_days, -60, 'the days are still reported');

  // Zero is a real answer, not "unset".
  assert.equal(calculateRow({ salary: 23400, ot_minutes_override: 0 }, {}, attendance).ot_minutes, 0);
});

test('a day carries minutes with no mark at all', () => {
  const r = calculateRow({ salary: 23400 }, {}, { 5: { code: '', minutes: -60 } });
  assert.equal(r.absent_days, 0);
  assert.equal(r.ot_salary, -100);
});

test('OT is paid per minute off the salary, late minutes deduct', () => {
  // 23400 / 26 / 9 / 60 = 1.6667 per minute
  const ot = calculateRow({ salary: 23400, ot_minutes_override: 600 }, {});
  assert.equal(ot.gross_salary, 24400);
  const late = calculateRow({ salary: 23400, ot_minutes_override: -600 }, {});
  assert.equal(late.gross_salary, 22400);
});

test('PT applies only above the threshold', () => {
  assert.equal(calculateRow({ salary: 12000 }, {}).pt, 0, 'exactly 12000 is not "more than"');
  assert.equal(calculateRow({ salary: 12001 }, {}).pt, 200);
  // A period can carry its own slab without touching past months.
  assert.equal(calculateRow({ salary: 20000 }, { pt_threshold: 25000 }).pt, 0);
  assert.equal(calculateRow({ salary: 20000 }, { pt_threshold: 15000, pt_amount: 300 }).pt, 300);
});

test('PT goes by what the month pays, not by the salary on the master', () => {
  // Mahesh Shinde in the April sheet: 15,000 a month, but six days absent take
  // the month to 10,993, under the slab - so no PT that month.
  const absent = calculateRow({ salary: 15000, absent_days_override: 6 }, {});
  assert.ok(absent.gross_salary < 12000);
  assert.equal(absent.pt, 0);

  // And the other way: a 12,000 salary that overtime lifts over the line pays.
  const boosted = calculateRow({ salary: 12000, adjustment: 5000 }, {});
  assert.equal(boosted.gross_salary, 17000);
  assert.equal(boosted.pt, 200);
});

test('Sunday pay is settled apart: not in the payable, not on the PT line', () => {
  // Sunday duty is paid on its own register, so it neither drags a month over
  // the PT slab nor lands in the salary sheet's payable.
  const r = calculateRow({ salary: 12000, sundays_override: 3 }, {});
  assert.equal(r.gross_salary, 12000);
  assert.equal(r.sunday_salary, 1385, 'still worked out, for the Sunday register');
  assert.equal(r.final_payable, r.net_salary, 'but the month pays the net alone');
  assert.equal(r.pt, 0, 'and PT goes by the gross alone');
});

test('every month divides by 26, whatever the calendar or the caller says', () => {
  assert.equal(STANDARD_WORKING_DAYS, 26);
  // 28, 30 and 31 day months all pay the same day rate for the same salary.
  for (const workingDays of [26, 27, 28, 30, 31, 0, null, undefined, 'thirty']) {
    const r = calculateRow({ salary: 26000, absent_days_override: 1 }, { working_days: workingDays });
    assert.equal(r.working_days, 26, `working_days ${workingDays}`);
    assert.equal(r.per_day, 1000, `day rate for working_days ${workingDays}`);
    assert.equal(r.present_days, 25);
    assert.equal(r.gross_salary, 25000);
  }
});

test('hours per day still moves the overtime rate, without touching the day rate', () => {
  const r = calculateRow({ salary: 26000, ot_minutes_override: 60 }, { hours_per_day: 8 });
  assert.equal(r.per_day, 1000, 'still salary / 26');
  assert.equal(r.per_hour, 125, '1000 / 8');
  assert.equal(r.gross_salary, 26125);
});

test('deductions and additions land on the gross before PT', () => {
  const deducted = calculateRow({ salary: 12100, deduction: 200 }, {});
  assert.equal(deducted.gross_salary, 11900);
  assert.equal(deducted.pt, 0, 'a deduction that drops the month below the slab drops PT');

  const added = calculateRow({ salary: 11900, addition: 200 }, {});
  assert.equal(added.gross_salary, 12100);
  assert.equal(added.pt, 200, 'and an addition can create it');
});

test('a month can carry an addition and a deduction at once', () => {
  // An incentive and a breakage in the same month, which one signed number
  // could not have told apart.
  const r = calculateRow({ salary: 26000, addition: 1500, deduction: 400 }, {});
  assert.equal(r.addition, 1500);
  assert.equal(r.deduction, 400);
  assert.equal(r.gross_salary, 27100, '26,000 + 1,500 - 400');
  assert.equal(r.net_salary, 26900);

  // Both are entered positive - a minus sign in the deduction box would add.
  assert.equal(calculateRow({ salary: 26000, deduction: 500 }, {}).gross_salary, 25500);

  // The old single signed field still works, for anything that writes it.
  assert.equal(calculateRow({ salary: 26000, adjustment: -444 }, {}).gross_salary, 25556);
  // It folds in with the two - under `adjustment_total`, which is the combined
  // figure. `adjustment` is handed back as it came in, so that running this
  // function on its own output cannot add the same money twice.
  const mixed = calculateRow({ salary: 26000, adjustment: -444, addition: 100 }, {});
  assert.equal(mixed.adjustment_total, -344, 'and folds in with the two');
  assert.equal(mixed.adjustment, -444, 'the legacy column comes back untouched');
  assert.equal(mixed.gross_salary, 25656);
});

test('totals add up across rows', () => {
  const rows = [calculateRow({ salary: 20000 }, {}), calculateRow({ salary: 30000, pf: 1800 }, {})];
  const t = totalRows(rows);
  assert.equal(t.count, 2);
  assert.equal(t.salary, 50000);
  assert.equal(t.pt, 400);
  assert.equal(t.net_salary, 19800 + 28000);
});

/**
 * Every field a row carries is either a finite number, or one of the few that
 * deliberately are not: the breakup is null when nobody has set one (zero
 * would read as "no HRA" rather than "not split"), and a handful describe
 * rather than measure.
 */
const DESCRIBES = new Set([
  'pf_mode',
  'esi_mode',
  'pf_on',
  'esi_eligible',
  'late_policy',
  'shift_in',
  'shift_out',
  /* Three-state in spirit: false means "there was nothing to judge", which is
     not "they did no hours". A number could not say that. */
  'monthly_hours_judged',
  /* Which state's PT rule charged the row, and whether that state charges
     women differently while no gender is recorded. Words, not money. */
  'pt_state',
  'pt_gender_unknown',
]);

const assertNoNaN = (row) => {
  for (const [key, value] of Object.entries(row)) {
    if (DESCRIBES.has(key)) {
      assert.ok(typeof value === 'string' || typeof value === 'boolean', `${key} is ${value}`);
      continue;
    }
    const allowed = Number.isFinite(value) || (key.startsWith('earned_') && value === null);
    assert.ok(allowed, `${key} is ${value}`);
  }
};

test('a zero salary produces zeroes, not NaN', () => {
  const r = calculateRow({ salary: 0 }, {});
  assertNoNaN(r);
  assert.equal(r.net_salary, 0);
  assert.equal(r.final_payable, 0);
});

test('a zero salary with a breakup set is still all numbers, never NaN', () => {
  assertNoNaN(calculateRow({ salary: 0, monthly_salary: 0, basic: 0, hra: 0 }, {}));
});

test('nobody is switched to a worked-out PF or ESI by existing', () => {
  // The whole safety of this: a row that says nothing about modes deducts
  // exactly what was typed, as it always has.
  const r = calculateRow({ salary: 20000, pf: 1800, esi: 150 }, {});
  assert.equal(r.pf, 1800);
  assert.equal(r.esi, 150);
  assert.equal(r.pf_mode, 'fixed');
  assert.equal(r.esi_mode, 'fixed');
  // And it still reports what the rule would give, without applying it.
  assert.equal(r.pf_computed, 1800, '12% of the 15,000 ceiling, with no Basic set');
  assert.equal(r.esi_computed, 150);
  assertNoNaN(r);
});

test('auto charges PF on Basic and ESI on the gross', () => {
  const r = calculateRow(
    {
      salary: 20000, monthly_salary: 20000, basic: 10000, hra: 4000,
      pf: 1800, esi: 999, pf_mode: 'auto', esi_mode: 'auto',
    },
    {}
  );
  assert.equal(r.pf, 1200, '12% of 10,000 Basic');
  assert.equal(r.pf_on, 'basic');
  assert.equal(r.esi, 150, '0.75% of a 20,000 gross');
  // The employer side rides along, for the CTC.
  assert.equal(r.pf_employer, 1200);
  assert.ok(r.pf_employer_cost > r.pf_employer);
  assert.equal(r.esi_employer, 650);
  // And the net follows the smaller PF.
  assert.equal(r.net_salary, r.gross_salary - r.pt - r.pf - r.esi - r.loan_deduction);
});

test('somebody over the ESI wage limit has none deducted on auto', () => {
  const r = calculateRow(
    { salary: 30000, monthly_salary: 30000, basic: 15000, esi: 150, esi_mode: 'auto' },
    {}
  );
  assert.equal(r.esi, 0);
  assert.equal(r.esi_eligible, false);
});

test('a breakup changes how the month is described, never what it pays', () => {
  const attendance = { 5: 'A', 6: 'A', 12: 'SP' };
  const plain = calculateRow({ salary: 20000, pf: 1800, esi: 150 }, {}, attendance);
  const split = calculateRow(
    { salary: 20000, monthly_salary: 20000, basic: 10000, hra: 4000, conveyance: 1600, medical: 1250, pf: 1800, esi: 150 },
    {},
    attendance
  );

  for (const key of [
    'gross_after_absent', 'gross_salary', 'net_salary', 'pt', 'pf', 'esi',
    'absent_salary', 'present_days', 'per_day', 'sunday_salary', 'final_payable',
  ]) {
    assert.equal(split[key], plain[key], `${key} moved when a breakup was set`);
  }

  // And the breakup adds up to the gross it describes, to the rupee.
  const lines = split.earned_basic + split.earned_hra + split.earned_conveyance
    + split.earned_medical + split.earned_special;
  assert.equal(lines, Math.round(split.gross_after_absent));
  assert.equal(plain.earned_basic, null);
});

/*
 * Running calculateRow on its OWN OUTPUT must give the same answer.
 *
 * Five screens do exactly that - the salary sheet, the payslip, the dashboard,
 * the Sunday register and the leave register all recompute a row the API has
 * already computed, deliberately, so a typed figure moves the totals without
 * waiting for a round trip. It used to return the combined `adjustment`
 * (= adjustment + addition - deduction) under the same name it read, so the
 * second pass added them again: a 1,200 claim paid onto a row showed 2,400 on
 * the sheet. The payslip had been patched for the same thing once before, one
 * screen at a time.
 */
test('calculateRow run on its own output gives the same figures', () => {
  const period = { working_days: 26, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200 };
  const cases = [
    { salary: 15000, addition: 1200, deduction: 0 },
    { salary: 15000, addition: 0, deduction: 900 },
    // Both at once: a month can carry an incentive and a breakage.
    { salary: 32000, addition: 2500, deduction: 400 },
    // And the legacy signed column, which some old rows still carry.
    { salary: 20000, adjustment: -750, addition: 0, deduction: 0 },
    { salary: 20000, adjustment: 500, addition: 300, deduction: 100 },
  ];

  for (const base of cases) {
    const row = { employee_id: 1, pf: 0, esi: 0, ...base };
    const once = calculateRow(row, period, {});
    const twice = calculateRow(once, period, {});
    const thrice = calculateRow(twice, period, {});
    for (const key of ['gross_salary', 'net_salary', 'pt', 'addition', 'deduction', 'adjustment_total']) {
      assert.equal(
        twice[key],
        once[key],
        `${key} moved on the second pass for ${JSON.stringify(base)}`
      );
      assert.equal(thrice[key], once[key], `${key} moved again on the third pass`);
    }
  }
});

test('an addition reaches the gross exactly once', () => {
  const period = { working_days: 26, hours_per_day: 9, pt_threshold: 12000, pt_amount: 200 };
  const plain = calculateRow({ salary: 15000, pf: 0, esi: 0 }, period, {});
  const withClaim = calculateRow({ salary: 15000, pf: 0, esi: 0, addition: 1200 }, period, {});
  assert.equal(withClaim.gross_salary - plain.gross_salary, 1200);
  // And on the sheet, which recomputes what the API already computed.
  const asTheSheetDoes = calculateRow(withClaim, period, {});
  assert.equal(asTheSheetDoes.gross_salary, withClaim.gross_salary);
});

/*
 * Working from home.
 *
 * The WH mark is older than the request that now asks for it, and this is the
 * claim the whole feature rests on: letting somebody work from home must not
 * change what they are paid. A remote day is a day's work, so it is worth
 * exactly what a day at a desk is worth - not a leave day, not a free day,
 * and not an absence.
 */

test('a day worked from home is paid exactly like a day at the office', () => {
  // The mark itself: no absence against it, and paid.
  assert.equal(ATTENDANCE_CODES.WH.absent, 0);
  assert.equal(ATTENDANCE_CODES.WH.paid, true);
  assert.equal(ATTENDANCE_CODES.WH.sunday, 0);

  // A fortnight at home counts for nothing absent, the same as a fortnight
  // in the office - and it is NOT a Sunday worked, so it never reaches the
  // Sunday register to be paid a second time.
  const home = {};
  const desk = {};
  for (let d = 1; d <= 14; d++) {
    home[d] = 'WH';
    desk[d] = 'P';
  }
  assert.equal(absentDaysFromAttendance(home), absentDaysFromAttendance(desk));
  assert.equal(absentDaysFromAttendance(home), 0);
  assert.equal(sundaysFromAttendance(home), 0);
  assert.deepEqual(sundayDaysFromAttendance(home), []);

  // And the month comes out the same to the rupee, over salaries that round
  // awkwardly and a month that carries real absences beside the remote days.
  for (const salary of [11000, 14500, 22000, 26000, 60000, 100000]) {
    const mixed = (code) => ({ ...{ 3: 'A', 11: 'HF', 20: 'CL' }, 5: code, 6: code, 7: code });
    const at = (code) =>
      calculateRow({ salary, attendance: mixed(code), pf: 1800, esi: 0 }, { hours_per_day: 9 });
    const remote = at('WH');
    const office = at('P');
    for (const field of ['gross_salary', 'net_salary', 'pt', 'pf', 'esi', 'absent_days', 'final_payable']) {
      assert.equal(remote[field], office[field], `${field} moved at ${salary}`);
    }
  }
});
