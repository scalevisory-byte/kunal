/**
 * THE "PARTLY THERE" REPORTS, MADE INTO REPORTS.
 *
 * Dinesh, looking at the Reports screen: *"partly wale sare report baki he
 * abhi"*. Twenty-seven entries said "Partly there" - the figures existed, on
 * another tab or inside an export, but there was no page to open, read,
 * narrow, print and download.
 *
 * Every builder here ASSEMBLES and never recalculates. A month's figures come
 * out of `calculateRow`, the same function the payslip is printed from, so a
 * report and a payslip cannot disagree. The late and early minutes come out
 * of `lateEarlyLine`, the function the salary sheet charges from. A loan's
 * outstanding comes from `loanSettlement`, which reads the repayments.
 *
 * Each builder returns the same shape, so one table draws them all:
 *
 *   { columns: [[heading, key, kind]], rows, notes: [] }
 *
 * where `kind` is 'text' (default), 'num' (add it up), 'money' (add it up,
 * show as rupees) or 'mins' (add it up, show as hours and minutes).
 *
 * Rules that hold across the file:
 *   - A figure nobody can know is null, never 0. A day nobody clocked has no
 *     hours, not nought hours.
 *   - Nothing here writes anything.
 */
import { ATTENDANCE_CODES, calculateRow, codeOf, shownMark } from './calc.js';
import { lateEarlyLine } from './lateEarly.js';
import { formatDuration, readTimes } from './timesheet.js';
import { staffOn } from './onStaff.js';
import { hasLeft, leaversOff, paidThisMonth } from './leaveRegister.js';

const n = (v) => Number(v) || 0;
const r0 = (v) => Math.round(n(v));
const sum = (rows, key) => rows.reduce((t, r) => t + n(r[key]), 0);
const nameOf = (row) => row.employee_name || row.name || '';
const codeOfRow = (row) => row.employee_code || row.code || '';
const deductLunch = (period) => !Number(period?.lunch_paid);

/** The month's rows, each with its calculation beside it. */
export function calculated(payroll = {}) {
  const period = payroll.period || {};
  return (payroll.rows || []).map((row) => ({
    row,
    calc: calculateRow(row, period, row.attendance || {}),
  }));
}

const person = (row) => ({
  name: nameOf(row),
  code: codeOfRow(row),
  company: row.company_name || '',
  department: row.department || '',
});

const PERSON_COLUMNS = [
  ['Name', 'name'],
  ['Code', 'code'],
  ['Company', 'company'],
  ['Department', 'department'],
];

/** "3 (25m), 7 (1h 10m)" - which days, and by how much. */
const dayList = (days, key) =>
  days
    .filter((d) => d[key] > 0)
    .map((d) => `${d.day} (${formatDuration(d[key])})`)
    .join(', ');

/* ------------------------------------------------------------------ */
/* A. Attendance                                                       */
/* ------------------------------------------------------------------ */

/**
 * One day, everybody: the mark, the clock and why.
 *
 * The roll call on the dashboard answers this for one morning; this is the
 * same day as a report with its own date, printable and downloadable.
 */
export function dailyAttendance(payroll = {}, day) {
  const period = payroll.period || {};
  // Somebody not on the staff THAT DAY is not listed - gone after their last
  // day, or not joined yet - the same per-day rule as the roll call and the
  // daily message. A leaver is still listed on the days before they left,
  // because they really were due in then. Named in `left_off`, never dropped
  // silently. Who is listed only; nobody's pay reads this.
  const { staff, gone } = staffOn(payroll.rows || [], { year: period.year, month: period.month, day });
  const left_off = gone.map(({ row, why }) => ({ name: row.employee_name || row.name || '', why }));
  const rows = staff.map((row) => {
    const entry = (row.attendance || {})[day];
    const code = codeOf(entry);
    const times = entry && typeof entry === 'object' ? entry : {};
    const read = readTimes(times, { deductLunch: deductLunch(period) });
    const line = lateEarlyLine({ [day]: entry }, { employee: row, rules: period });
    const shown = shownMark(code);
    return {
      ...person(row),
      mark: shown || '',
      what: shown ? ATTENDANCE_CODES[shown]?.label || shown : 'Not marked',
      in_time: times.in_time || '',
      out_time: times.out_time || '',
      worked: read.worked === null || read.worked === undefined ? null : read.worked,
      late: line.late_minutes || null,
      early: line.early_minutes || null,
      reason: times.reason || '',
      approved: times.approved === true || times.approved === 1 ? 'Yes' : times.approved === false || times.approved === 0 ? 'No' : '',
    };
  });

  const count = (pred) => rows.filter(pred).length;
  const notes = [
    `${count((r) => ['P', 'WH', 'OD', 'DD'].includes(r.mark))} present`,
    `${count((r) => ['A', 'AD', 'UL'].includes(r.mark))} absent`,
    `${count((r) => r.mark === 'HF')} half day`,
    `${count((r) => ['CL', 'SL', 'PL'].includes(r.mark))} on leave`,
    `${count((r) => r.late)} late`,
    `${count((r) => !r.mark)} not marked`,
    left_off.length
      ? `Not on the staff this day, so not listed: ${left_off.map((p) => `${p.name} (${p.why})`).join(', ')}`
      : null,
  ].filter(Boolean);
  return {
    columns: [
      ...PERSON_COLUMNS,
      ['Mark', 'mark'],
      ['What', 'what'],
      ['In', 'in_time'],
      ['Out', 'out_time'],
      ['Worked', 'worked', 'mins'],
      ['Late by', 'late', 'mins'],
      ['Early by', 'early', 'mins'],
      ['Reason', 'reason'],
      ['Allowed', 'approved'],
    ],
    rows,
    notes,
    left_off,
  };
}

/**
 * Late coming, or early leaving, person by person for the month.
 *
 * Judged by `lateEarlyLine` against each person's own shift - the function
 * the salary sheet charges from - so this report and the deduction agree.
 * Only people who were late (or early) at least once are listed; a clean
 * month is not a line.
 */
export function lateOrEarly(payroll = {}, kind = 'late', { today } = {}) {
  const period = payroll.period || {};
  const late = kind === 'late';
  const rows = [];
  // With `today`, somebody who has left is not listed - named in `left_off`
  // and in a note instead. Without it (the summary, older callers) nothing
  // changes. Who is listed only; the late charge is the salary sheet's.
  const all = payroll.rows || [];
  const kept = today ? all.filter((r) => !hasLeft(r, today)) : all;
  const left_off = today ? all.filter((r) => hasLeft(r, today)).map((r) => ({ name: r.employee_name || r.name || '' })) : [];
  for (const row of kept) {
    const line = lateEarlyLine(row.attendance || {}, { employee: row, rules: period });
    const days = late ? line.late_days : line.early_days;
    if (!days) continue;
    const minutes = late ? line.late_minutes : line.early_minutes;
    const each = line.days.filter((d) => (late ? d.late : d.early) > 0);
    rows.push({
      ...person(row),
      shift: `${line.shift_in || ''}–${line.shift_out || ''}`,
      days,
      minutes,
      worst: Math.max(...each.map((d) => (late ? d.late : d.early))),
      average: Math.round(minutes / days),
      which: dayList(line.days, late ? 'late' : 'early'),
    });
  }
  rows.sort((a, b) => b.minutes - a.minutes);
  return {
    columns: [
      ...PERSON_COLUMNS,
      ['Shift', 'shift'],
      [late ? 'Days late' : 'Days left early', 'days', 'num'],
      ['Total', 'minutes', 'mins'],
      ['Worst', 'worst', 'mins'],
      ['Average', 'average', 'mins'],
      ['Which days', 'which'],
    ],
    rows,
    notes: [
      `${rows.length} ${rows.length === 1 ? 'person' : 'people'}`,
      `${formatDuration(sum(rows, 'minutes'))} in all`,
      'A day nobody clocked is not judged; leave, holidays and half days are never late or early.',
      left_off.length
        ? `${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not listed: ${left_off.map((p) => p.name).join(', ')}`
        : null,
    ].filter(Boolean),
    left_off,
  };
}

/** Late coming, added up by company - the management view. */
export function lateSummary(payroll = {}, { today } = {}) {
  // v2.57.42: with `today`, somebody who has left is out of every count here -
  // staff, late and early - and named in a note, the same rule as the Late
  // coming report (v2.57.23). Without it, everybody is counted as before.
  const lateReport = lateOrEarly(payroll, 'late', { today });
  const people = lateReport.rows;
  const early = lateOrEarly(payroll, 'early', { today }).rows;
  const left_off = lateReport.left_off;
  const by = new Map();
  const slot = (company) => {
    if (!by.has(company)) by.set(company, { company, staff: 0, late_people: 0, late_days: 0, late_minutes: 0, early_people: 0, early_days: 0, early_minutes: 0 });
    return by.get(company);
  };
  for (const row of payroll.rows || []) {
    if (today && hasLeft(row, today)) continue;
    slot(row.company_name || '').staff += 1;
  }
  for (const p of people) {
    const s = slot(p.company);
    s.late_people += 1;
    s.late_days += p.days;
    s.late_minutes += p.minutes;
  }
  for (const p of early) {
    const s = slot(p.company);
    s.early_people += 1;
    s.early_days += p.days;
    s.early_minutes += p.minutes;
  }
  const rows = [...by.values()];
  const repeat = people.filter((p) => p.days > 3);
  return {
    columns: [
      ['Company', 'company'],
      ['Staff', 'staff', 'num'],
      ['Late — people', 'late_people', 'num'],
      ['Late — days', 'late_days', 'num'],
      ['Late — total', 'late_minutes', 'mins'],
      ['Early — people', 'early_people', 'num'],
      ['Early — days', 'early_days', 'num'],
      ['Early — total', 'early_minutes', 'mins'],
    ],
    rows,
    notes: [
      repeat.length
        ? `Late more than three times: ${repeat.map((p) => `${p.name} (${p.days})`).join(', ')}`
        : 'Nobody was late more than three times.',
      left_off.length
        ? `${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not counted: ${left_off.map((p) => p.name).join(', ')}`
        : null,
    ].filter(Boolean),
    left_off,
  };
}

/**
 * Overtime: minutes and money, only where there is some.
 *
 * `ot_salary` is what the payslip pays. On a month whose rule does not pay
 * for hours it is 0, and the report says so rather than listing hours that
 * were not paid as though they were.
 */
export function overtime(payroll = {}, { today } = {}) {
  const rows = [];
  const left_off = [];
  for (const { row, calc } of calculated(payroll)) {
    // Somebody who has left is not on the overtime report (Dinesh: "overtime
    // report me bhi left wale hata do") - UNLESS this month still pays them
    // overtime (v2.57.41): the "keep if paid" rule of the pay registers, so the
    // OT paid column never adds up to less than the payslips pay. Kept leavers
    // read "(left)"; the rest are named. This only decides who is LISTED.
    const gone = today && hasLeft(row, today);
    if (gone && !(n(calc.ot_salary) > 0)) { left_off.push({ name: row.employee_name || row.name || '' }); continue; }
    const mins = n(calc.ot_minutes);
    const diff = calc.monthly_hours_judged ? n(calc.monthly_hours_diff) : 0;
    if (mins <= 0 && diff <= 0) continue;
    const who = person(row);
    rows.push({
      ...who,
      ...(gone ? { name: `${who.name} (left)`, left: true } : {}),
      worked: n(calc.worked_minutes) || null,
      over_month: diff > 0 ? diff : null,
      ot_minutes: mins > 0 ? mins : null,
      per_minute: calc.per_minute,
      ot_salary: n(calc.ot_salary) > 0 ? calc.ot_salary : 0,
    });
  }
  rows.sort((a, b) => n(b.ot_minutes) - n(a.ot_minutes) || n(b.over_month) - n(a.over_month));
  const policy = payroll.period?.late_policy || 'hours';
  return {
    columns: [
      ...PERSON_COLUMNS,
      ['Hours worked', 'worked', 'mins'],
      ['Over the month’s target', 'over_month', 'mins'],
      ['OT minutes charged', 'ot_minutes', 'mins'],
      ['Per minute', 'per_minute'],
      ['OT paid', 'ot_salary', 'money'],
    ],
    rows,
    notes: [
      policy === 'none'
        ? 'This month pays from the day count only, so overtime is shown but not paid. Type a figure into OT min on the salary sheet to pay it.'
        : 'OT paid is the figure on the payslip.',
      left_off.length ? `${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not listed (no overtime paid this month): ${left_off.map((p) => p.name).join(', ')}` : null,
      rows.some((r) => r.left) ? `Still listed though they have left, because this month still pays them overtime: ${rows.filter((r) => r.left).map((r) => r.name.replace(/ \(left\)$/, '')).join(', ')}` : null,
    ].filter(Boolean),
    left_off,
  };
}

/**
 * Sunday and paid-holiday work, apart.
 *
 * Both are paid off the one Sunday register at the day rate, so the split is
 * exact unless an amount was typed over the register - then the typed figure
 * is shown and the split is named as not known.
 */
export function sundayHolidayPay(payroll = {}, { only, today } = {}) {
  const rows = [];
  const left_off = [];
  let anyHoliday = false;
  let unsettled = 0;
  for (const { row, calc } of calculated(payroll)) {
    // Somebody who has left is not listed (Dinesh: "sunday holiday report me
    // bhi left wale hata do"), only when today is passed. Whatever the Sunday
    // register owes them is untouched - this decides who is LISTED, and they
    // are named in a note.
    if (today && hasLeft(row, today)) { left_off.push({ name: row.employee_name || row.name || '' }); continue; }
    const sundays = [];
    const holidays = [];
    /* A paid holiday (PH) that carries a clock-in: somebody came in on it,
       and nothing has marked it HP yet - so it is paid nowhere (v2.56.0). */
    const cameIn = [];
    for (const [day, entry] of Object.entries(row.attendance || {})) {
      const code = codeOf(entry);
      if (code === 'PH') {
        anyHoliday = true;
        if (entry && typeof entry === 'object' && entry.in_time) cameIn.push(Number(day));
      }
      if (code === 'HP') anyHoliday = true;
      const weight = ATTENDANCE_CODES[code]?.sunday || 0;
      if (!weight) continue;
      (code === 'HP' ? holidays : sundays).push({ day: Number(day), weight });
    }
    const sundayDays = sundays.reduce((t, d) => t + d.weight, 0);
    const holidayDays = holidays.reduce((t, d) => t + d.weight, 0);
    if (only === 'holiday' && !holidayDays && !cameIn.length) continue;
    unsettled += cameIn.length;
    if (!only && !sundayDays && !holidayDays && !n(calc.sunday_salary)) continue;
    const typed = row.sunday_salary_override !== null && row.sunday_salary_override !== undefined && row.sunday_salary_override !== '';
    const rate = n(calc.per_day);
    rows.push({
      ...person(row),
      sunday_dates: sundays.map((d) => d.day).sort((a, b) => a - b).join(', '),
      sunday_days: sundayDays || null,
      sunday_amount: typed ? null : r0(sundayDays * rate),
      holiday_dates: holidays.map((d) => d.day).sort((a, b) => a - b).join(', '),
      holiday_days: holidayDays || null,
      holiday_amount: typed ? null : r0(holidayDays * rate),
      unsettled_dates: cameIn.sort((a, b) => a - b).join(', '),
      rate,
      total: n(calc.sunday_salary),
      note: typed ? 'Amount typed on the register' : '',
      status: row.sunday_status || '',
    });
  }
  const holidayOnly = only === 'holiday';
  return {
    columns: holidayOnly
      ? [
          ...PERSON_COLUMNS,
          ['Holidays worked', 'holiday_dates'],
          ['Days', 'holiday_days', 'num'],
          ['Day rate', 'rate', 'money'],
          ['Amount', 'holiday_amount', 'money'],
          ['Came in, still marked PH', 'unsettled_dates'],
          ['Note', 'note'],
        ]
      : [
          ...PERSON_COLUMNS,
          ['Sundays worked', 'sunday_dates'],
          ['Sunday days', 'sunday_days', 'num'],
          ['Sunday amount', 'sunday_amount', 'money'],
          ['Holidays worked', 'holiday_dates'],
          ['Holiday days', 'holiday_days', 'num'],
          ['Holiday amount', 'holiday_amount', 'money'],
          ['Total on the register', 'total', 'money'],
          ['Paid?', 'status'],
          ['Note', 'note'],
        ],
    rows,
    notes: [
      'Paid from the Sunday register, apart from the salary. A holiday worked is marked HP; a holiday taken off costs nothing and is not listed.',
      /*
       * WHY IT IS EMPTY, said rather than left blank (v2.56.0, "blank aa raha
       * he"). Two different reasons look identical as an empty table: no
       * holiday on the grid at all, or holidays people came in on that are
       * still marked PH - which pays them nothing until they are settled.
       */
      ...(holidayOnly && !anyHoliday
        ? ['No paid holiday is marked on the grid this month. A festival is applied from Attendance → Festivals; anybody who comes in on it is then marked HP.']
        : []),
      ...(holidayOnly && unsettled
        ? [`${unsettled} holiday${unsettled === 1 ? '' : 's'} with a clock-in still marked PH — those people came in and are NOT paid for it yet. The Sunday tab offers to settle them (six hours or more → HP, paid; less → stays PH). Or mark the day HP on the attendance grid.`]
        : []),
      ...(left_off.length
        ? [`${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not listed: ${left_off.map((p) => p.name).join(', ')}`]
        : []),
    ],
    left_off,
  };
}

/* ------------------------------------------------------------------ */
/* B. Payroll                                                          */
/* ------------------------------------------------------------------ */

export const isCash = (row) => /cash/i.test(String(row.payment_mode || ''));

/** Bank (and UPI) payments: who, where to, how much. */
export function bankRegister(payroll = {}, { today } = {}) {
  const rows = [];
  /*
   * v2.57.34, "bank register me bhi left wale hata do": a leaver the month
   * pays nothing comes off and is named; one it still pays stays, flagged in
   * Check, because the transfer is still owed (the rule Dinesh chose for the
   * salary register). Only when `today` is passed.
   */
  const merged = calculated(payroll).filter(({ row }) => !isCash(row)).map(({ row, calc }) => ({ ...row, ...calc, _row: row, _calc: calc }));
  const { rows: kept, left_off } = leaversOff(merged, today, paidThisMonth);
  for (const k of kept) {
    const row = k._row;
    const calc = k._calc;
    const missing = !row.bank_account || !row.ifsc;
    rows.push({
      ...person(row),
      mode: row.payment_mode || 'Not chosen',
      bank: row.bank_name || '',
      account: row.bank_account || '',
      ifsc: row.ifsc || '',
      net: n(calc.net_salary),
      paid: row.status === 'paid' ? 'Paid' : '',
      check: [
        missing && !/upi|gpay|phonepe/i.test(String(row.payment_mode || '')) ? 'Account or IFSC missing' : '',
        k.left ? 'Has left — still paid this month' : '',
      ].filter(Boolean).join(' · '),
    });
  }
  const gaps = rows.filter((r) => /Account or IFSC missing/.test(r.check)).length;
  const tagged = kept.filter((k) => k.left);
  return {
    columns: [
      ...PERSON_COLUMNS,
      ['Mode', 'mode'],
      ['Bank', 'bank'],
      ['Account number', 'account'],
      ['IFSC', 'ifsc'],
      ['Net pay', 'net', 'money'],
      ['Paid', 'paid'],
      ['Check', 'check'],
    ],
    rows,
    notes: [
      gaps ? `${gaps} without an account number or IFSC — the transfer will fail.` : 'Every bank payment has an account and an IFSC.',
      ...(left_off.length ? [`${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not listed: ${left_off.map((p) => p.name).join(', ')}`] : []),
      ...(tagged.length ? [`Still listed though they have left, because this month pays them salary: ${tagged.map((k) => k.employee_name).join(', ')}`] : []),
    ],
    left_off,
  };
}

/** Cash payments, with a column to sign on receipt. */
export function cashRegister(payroll = {}, { today } = {}) {
  const rows = [];
  // v2.57.36: the bank register's rule - a leaver paid nothing is off and
  // named, one still paid stays, marked, because the cash is still owed.
  const merged = calculated(payroll).filter(({ row }) => isCash(row)).map(({ row, calc }) => ({ ...row, ...calc, _row: row, _calc: calc }));
  const { rows: kept, left_off } = leaversOff(merged, today, paidThisMonth);
  for (const k of kept) {
    const row = k._row;
    const calc = k._calc;
    rows.push({
      ...person(row),
      net: n(calc.net_salary),
      paid: [row.status === 'paid' ? 'Paid' : '', k.left ? 'Has left — still paid this month' : ''].filter(Boolean).join(' · '),
      signature: '',
    });
  }
  const tagged = kept.filter((k) => k.left);
  return {
    columns: [...PERSON_COLUMNS, ['Net pay', 'net', 'money'], ['Paid', 'paid'], ['Received — signature', 'signature']],
    rows,
    notes: [
      'Print it and have each person sign when the cash is handed over.',
      ...(left_off.length ? [`${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not listed: ${left_off.map((p) => p.name).join(', ')}`] : []),
      ...(tagged.length ? [`Still listed though they have left, because this month pays them salary: ${tagged.map((k) => k.employee_name).join(', ')}`] : []),
    ],
    left_off,
  };
}

/**
 * This month against the month before, person by person.
 *
 * A difference is explained by what moved: the salary itself, days lost, or
 * the extras. Somebody on one month and not the other is said so.
 */
export function monthOnMonth(current = {}, previous = {}) {
  const before = new Map(calculated(previous).map(({ row, calc }) => [row.employee_id, { row, calc }]));
  const rows = [];
  const seen = new Set();
  for (const { row, calc } of calculated(current)) {
    seen.add(row.employee_id);
    const was = before.get(row.employee_id);
    const net = n(calc.net_salary);
    const prevNet = was ? n(was.calc.net_salary) : null;
    const why = [];
    if (!was) why.push('new this month');
    else {
      if (n(calc.salary) !== n(was.calc.salary)) why.push(`salary ${r0(was.calc.salary)} → ${r0(calc.salary)}`);
      if (n(calc.absent_days) !== n(was.calc.absent_days)) why.push(`absent ${was.calc.absent_days} → ${calc.absent_days} days`);
      if (n(calc.ot_salary) !== n(was.calc.ot_salary)) why.push('hours');
      if (n(calc.addition) !== n(was.calc.addition) || n(calc.deduction) !== n(was.calc.deduction)) why.push('add/deduct');
      if (n(calc.loan_deduction) !== n(was.calc.loan_deduction)) why.push('loan');
    }
    rows.push({
      ...person(row),
      prev_gross: was ? n(was.calc.gross_salary) : null,
      gross: n(calc.gross_salary),
      prev_net: prevNet,
      net,
      change: prevNet === null ? null : net - prevNet,
      why: why.join(', '),
    });
  }
  for (const [id, was] of before) {
    if (seen.has(id)) continue;
    rows.push({
      ...person(was.row),
      prev_gross: n(was.calc.gross_salary),
      gross: null,
      prev_net: n(was.calc.net_salary),
      net: null,
      change: null,
      why: 'not on this month',
    });
  }
  rows.sort((a, b) => Math.abs(n(b.change)) - Math.abs(n(a.change)));
  const prevLabel = previous.period?.label || 'Last month';
  const label = current.period?.label || 'This month';
  return {
    columns: [
      ...PERSON_COLUMNS,
      [`Gross ${prevLabel}`, 'prev_gross', 'money'],
      [`Gross ${label}`, 'gross', 'money'],
      [`Net ${prevLabel}`, 'prev_net', 'money'],
      [`Net ${label}`, 'net', 'money'],
      ['Change', 'change', 'money'],
      ['What moved', 'why'],
    ],
    rows,
    notes: [],
  };
}

/** One line per month: the payroll's totals down the months. */
export function payrollTrend(months = []) {
  const rows = months.map((payroll) => {
    const all = calculated(payroll);
    const t = (f) => all.reduce((s, x) => s + n(f(x.calc)), 0);
    return {
      month: payroll.period?.label || '',
      people: all.length,
      salary: t((c) => c.salary),
      gross: t((c) => c.gross_salary),
      pf: t((c) => c.pf),
      esi: t((c) => c.esi),
      pt: t((c) => c.pt),
      net: t((c) => c.net_salary),
      sunday: t((c) => c.sunday_salary),
      employer: t((c) => n(c.pf_employer_cost || c.pf_employer) + n(c.esi_employer)),
    };
  });
  for (let i = 1; i < rows.length; i += 1) rows[i].change = rows[i].net - rows[i - 1].net;
  if (rows.length) rows[0].change = null;
  return {
    columns: [
      ['Month', 'month'],
      ['People', 'people', 'num'],
      ['Monthly salaries', 'salary', 'money'],
      ['Gross', 'gross', 'money'],
      ['PF', 'pf', 'money'],
      ['ESI', 'esi', 'money'],
      ['PT', 'pt', 'money'],
      ['Net payable', 'net', 'money'],
      ['Change in net', 'change', 'money'],
      ['Sunday register', 'sunday', 'money'],
      ['Employer PF + ESI', 'employer', 'money'],
    ],
    rows,
    total: false,
    notes: ['Past months are read as they were - reading them opens nothing and posts no loan instalment.'],
  };
}

/* ------------------------------------------------------------------ */
/* D. Statutory                                                        */
/* ------------------------------------------------------------------ */

/**
 * PT the way a challan is filled in: per company, per slab.
 */
export function ptStatement(payroll = {}) {
  const by = new Map();
  for (const { row, calc } of calculated(payroll)) {
    const company = row.company_name || '';
    const pt = n(calc.pt);
    const key = `${company}|${pt}`;
    if (!by.has(key)) by.set(key, { company, slab: pt ? `Gross over the line — ${pt} each` : 'Under the line — nil', rate: pt, people: 0, gross: 0, amount: 0 });
    const s = by.get(key);
    s.people += 1;
    s.gross += n(calc.gross_salary);
    s.amount += pt;
  }
  const rows = [...by.values()].sort((a, b) => a.company.localeCompare(b.company) || b.rate - a.rate);
  const companies = new Set(rows.map((r) => r.company)).size;
  return {
    columns: [
      ['Company', 'company'],
      ['Slab', 'slab'],
      ['Employees', 'people', 'num'],
      ['Gross wages', 'gross', 'money'],
      ['PT', 'amount', 'money'],
    ],
    rows,
    notes: [`${companies} ${companies === 1 ? 'company' : 'companies'}. Gujarat: nil up to 12,000 gross, 200 above. Payable by the 15th of next month.`],
  };
}

/* ------------------------------------------------------------------ */
/* E. Employees                                                        */
/* ------------------------------------------------------------------ */

const inRange = (date, from, to) => !!date && (!from || date >= from) && (!to || date <= to);

/** Who joined between two dates. */
export function joiners(employees = [], { from, to } = {}) {
  const rows = employees
    .filter((e) => inRange(e.joined_on, from, to))
    .map((e) => ({
      name: e.name,
      code: e.code || '',
      company: e.company_name || '',
      department: e.department || '',
      designation: e.designation || '',
      joined_on: e.joined_on,
      salary: n(e.monthly_salary),
      still: e.left_on ? `Left ${e.left_on}` : e.active === 0 || e.active === false ? 'Left' : 'On the staff',
    }))
    .sort((a, b) => String(b.joined_on).localeCompare(String(a.joined_on)));
  const undated = employees.filter((e) => !e.joined_on).length;
  return {
    columns: [
      ['Name', 'name'], ['Code', 'code'], ['Company', 'company'], ['Department', 'department'],
      ['Designation', 'designation'], ['Joined on', 'joined_on'], ['Monthly salary', 'salary', 'money'], ['Now', 'still'],
    ],
    rows,
    notes: [undated ? `${undated} people have no joining date on their record and cannot be placed in a range.` : ''].filter(Boolean),
  };
}

/** Who left between two dates, with the exit's own reason where one was recorded. */
export function leavers(employees = [], exits = [], { from, to } = {}) {
  const exitOf = new Map(exits.map((x) => [x.employee_id, x]));
  const rows = [];
  for (const e of employees) {
    const x = exitOf.get(e.id);
    const left = e.left_on || x?.last_working_day || null;
    const gone = left || e.active === 0 || e.active === false;
    if (!gone) continue;
    if ((from || to) && !inRange(left, from, to)) continue;
    rows.push({
      name: e.name,
      code: e.code || '',
      company: e.company_name || '',
      department: e.department || '',
      joined_on: e.joined_on || '',
      resigned_on: x?.resigned_on || '',
      left_on: left || '',
      type: x?.type || '',
      reason: x?.reason || '',
      settled: x ? (x.settled_on ? `Settled ${x.settled_on}` : 'Not settled') : 'No exit recorded',
    });
  }
  rows.sort((a, b) => String(b.left_on).localeCompare(String(a.left_on)));
  const undated = rows.filter((r) => !r.left_on).length;
  return {
    columns: [
      ['Name', 'name'], ['Code', 'code'], ['Company', 'company'], ['Department', 'department'],
      ['Joined', 'joined_on'], ['Resigned', 'resigned_on'], ['Last day', 'left_on'],
      ['Type', 'type'], ['Reason', 'reason'], ['Settlement', 'settled'],
    ],
    rows,
    notes: [undated ? `${undated} marked as left with no leaving date — add one on their record.` : ''].filter(Boolean),
  };
}

/** Everybody on the staff, grouped by department. */
export function byDepartment(employees = []) {
  const rows = employees
    .filter((e) => !(e.active === 0 || e.active === false) && !e.is_draft)
    .map((e) => ({
      department: e.department || 'Not said',
      name: e.name,
      code: e.code || '',
      company: e.company_name || '',
      designation: e.designation || '',
      phone: e.phone || '',
      joined_on: e.joined_on || '',
    }))
    .sort((a, b) => a.department.localeCompare(b.department) || a.name.localeCompare(b.name));
  const counts = new Map();
  for (const r of rows) counts.set(r.department, (counts.get(r.department) || 0) + 1);
  return {
    columns: [
      ['Department', 'department'], ['Name', 'name'], ['Code', 'code'], ['Company', 'company'],
      ['Designation', 'designation'], ['Mobile', 'phone'], ['Joined', 'joined_on'],
    ],
    rows,
    groupBy: 'department',
    notes: [[...counts].map(([d, c]) => `${d} ${c}`).join(' · ')],
  };
}

/* ------------------------------------------------------------------ */
/* F. Loans                                                            */
/* ------------------------------------------------------------------ */

export const LOAN_KINDS = [
  ['loan', 'Loan'],
  ['advance', 'Salary advance'],
];
export const loanKind = (l) => (l?.kind === 'advance' ? 'advance' : 'loan');

const loanLine = (l) => ({
  name: l.name,
  code: l.code || '',
  company: l.company_name || '',
  department: l.department || '',
  kind: loanKind(l) === 'advance' ? 'Advance' : 'Loan',
  given_on: l.given_on || '',
  reason: l.reason || '',
  amount: l.amount,
  instalment: l.instalment || null,
  paid: l.instalments_paid,
  repaid: l.repaid,
  outstanding: l.outstanding,
  months_left: l.months_left,
  closed_on: l.closed_on || '',
  status: l.closed ? 'Closed' : l.status === 'held' ? 'Held' : 'Running',
});

const LOAN_COLUMNS = [
  ['Name', 'name'], ['Code', 'code'], ['Company', 'company'], ['Kind', 'kind'],
  ['Given on', 'given_on'], ['Reason', 'reason'], ['Advanced', 'amount', 'money'],
  ['Instalment', 'instalment', 'money'], ['Instalments paid', 'paid', 'num'],
  ['Repaid', 'repaid', 'money'], ['Outstanding', 'outstanding', 'money'],
  ['Months left', 'months_left', 'num'], ['Closed in', 'closed_on'], ['Status', 'status'],
];

/** Every loan (or every advance), running and closed. */
export function loanRegister(settlement = {}, { kind } = {}) {
  const all = [...(settlement.running || []), ...(settlement.closed || [])];
  const rows = all.filter((l) => !kind || loanKind(l) === kind).map(loanLine);
  return {
    columns: kind ? LOAN_COLUMNS.filter(([, k]) => k !== 'kind') : LOAN_COLUMNS,
    rows,
    notes: kind === 'advance' && !rows.length
      ? ['Nothing is marked as an advance yet. Under Salary sheet → Loans & advances, set "Kind" to Salary advance when giving one.']
      : [],
  };
}

/** What is still to come back, oldest first, with how long it has run. */
export function loanOutstanding(settlement = {}, today = '') {
  const rows = (settlement.running || [])
    .filter((l) => n(l.outstanding) > 0)
    .map((l) => {
      const line = loanLine(l);
      let months = null;
      if (l.given_on && today) {
        const [y1, m1] = l.given_on.split('-').map(Number);
        const [y2, m2] = today.split('-').map(Number);
        months = (y2 - y1) * 12 + (m2 - m1);
      }
      const age = months === null ? 'Not known' : months < 3 ? 'Under 3 months' : months < 6 ? '3–6 months' : months < 12 ? '6–12 months' : 'Over a year';
      return { ...line, age, months_running: months };
    })
    .sort((a, b) => n(b.months_running) - n(a.months_running));
  return {
    columns: [
      ['Name', 'name'], ['Code', 'code'], ['Company', 'company'], ['Kind', 'kind'], ['Given on', 'given_on'],
      ['Running for', 'age'], ['Advanced', 'amount', 'money'], ['Repaid', 'repaid', 'money'],
      ['Outstanding', 'outstanding', 'money'], ['Instalment', 'instalment', 'money'],
      ['Months left', 'months_left', 'num'], ['Status', 'status'],
    ],
    rows,
    notes: [
      `${rows.filter((r) => r.status === 'Held').length} held — the debt stands but nothing comes off this month.`,
    ],
  };
}

/** What came off the month's salaries towards loans, loan by loan. */
export function emiDeductions(settlement = {}, repayments = [], payroll = {}) {
  const all = new Map([...(settlement.running || []), ...(settlement.closed || [])].map((l) => [l.loan_id, l]));
  const rows = repayments
    .filter((r) => n(r.amount) > 0)
    .map((r) => {
      const l = all.get(r.loan_id) || {};
      return {
        name: l.name || r.employee_name || '',
        code: l.code || '',
        company: l.company_name || '',
        kind: loanKind(l) === 'advance' ? 'Advance' : 'Loan',
        instalment: l.instalment || null,
        taken: n(r.amount),
        outstanding: l.outstanding ?? null,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const skipped = repayments.filter((r) => !n(r.amount)).length;
  const onSheet = calculated(payroll).reduce((t, x) => t + n(x.calc.loan_deduction), 0);
  return {
    columns: [
      ['Name', 'name'], ['Code', 'code'], ['Company', 'company'], ['Kind', 'kind'],
      ['Agreed instalment', 'instalment', 'money'], ['Taken this month', 'taken', 'money'],
      ['Still outstanding', 'outstanding', 'money'],
    ],
    rows,
    notes: [
      skipped ? `${skipped} set to nothing this month.` : '',
      `The salary sheet's loan column for these people comes to ${Math.round(onSheet).toLocaleString('en-IN')}.`,
    ].filter(Boolean),
  };
}

/* ------------------------------------------------------------------ */
/* G. Assets                                                           */
/* ------------------------------------------------------------------ */

/** A stock-take round, asset by asset: found, not found, or not looked at. */
export function verificationRound(assets = []) {
  const rows = assets.map((a) => ({
    code: a.code || '',
    label: a.label || a.kind || '',
    company: a.company_name || '',
    location: a.location || a.branch_name || '',
    holder: a.employee_name || 'In the office',
    verdict:
      a.verified_found === null || a.verified_found === undefined
        ? 'Not checked'
        : Number(a.verified_found)
          ? 'Found'
          : 'Not found',
    checked_on: a.verified_on || '',
  }));
  const count = (v) => rows.filter((r) => r.verdict === v).length;
  return {
    columns: [
      ['Code', 'code'], ['Asset', 'label'], ['Company', 'company'], ['Location', 'location'],
      ['Holder', 'holder'], ['Verdict', 'verdict'], ['Checked on', 'checked_on'],
    ],
    rows,
    notes: [`${count('Found')} found · ${count('Not found')} not found · ${count('Not checked')} not checked yet — not checked is not missing.`],
  };
}

/** Damaged and missing assets, with what was said about each. */
export function damagedOrMissing(assets = []) {
  const rows = assets
    .filter((a) => !a.written_off_on && ['damaged', 'missing'].includes(a.state))
    .map((a) => ({
      code: a.code || '',
      label: a.label || a.kind || '',
      company: a.company_name || '',
      state: a.state === 'missing' ? 'Missing' : 'Damaged',
      note: a.state_note || '',
      holder: a.employee_name || '',
      cost: n(a.purchase_cost) || null,
    }))
    .sort((a, b) => a.state.localeCompare(b.state) || a.code.localeCompare(b.code));
  const unexplained = rows.filter((r) => !r.note).length;
  return {
    columns: [
      ['Code', 'code'], ['Asset', 'label'], ['Company', 'company'], ['State', 'state'],
      ['What happened', 'note'], ['Last with', 'holder'], ['Purchase cost', 'cost', 'money'],
    ],
    rows,
    notes: [unexplained ? `${unexplained} with no note saying what happened — add one when marking the state.` : ''].filter(Boolean),
  };
}

/* ------------------------------------------------------------------ */
/* Hiring                                                              */
/* ------------------------------------------------------------------ */

export function openingsFilling(vacancies = []) {
  const rows = vacancies.map((v) => ({
    ref: v.ref_no || '',
    title: v.title || '',
    company: v.company_name || '',
    department: v.department || '',
    status: v.status || '',
    seats: n(v.positions) || 1,
    applied: n(v.applications),
    joined: n(v.hired),
    open: Math.max(0, (n(v.positions) || 1) - n(v.hired)),
    opened: String(v.created_at || '').slice(0, 10),
  }));
  return {
    columns: [
      ['Ref', 'ref'], ['Opening', 'title'], ['Company', 'company'], ['Department', 'department'],
      ['Status', 'status'], ['Seats', 'seats', 'num'], ['Applied', 'applied', 'num'],
      ['Joined', 'joined', 'num'], ['Still open', 'open', 'num'], ['Opened on', 'opened'],
    ],
    rows,
    notes: [],
  };
}

/* ------------------------------------------------------------------ */
/* H. Management                                                       */
/* ------------------------------------------------------------------ */

/** What each person really costs: gross plus the employer's PF and ESI. */
export function employeeCost(payroll = {}) {
  const rows = calculated(payroll).map(({ row, calc }) => {
    const pfEmployer = n(calc.pf_employer_cost || calc.pf_employer);
    const esiEmployer = n(calc.esi_employer);
    return {
      ...person(row),
      gross: n(calc.gross_salary),
      pf_employer: pfEmployer,
      esi_employer: esiEmployer,
      sunday: n(calc.sunday_salary),
      ctc: n(calc.gross_salary) + pfEmployer + esiEmployer + n(calc.sunday_salary),
      net: n(calc.net_salary),
    };
  });
  rows.sort((a, b) => b.ctc - a.ctc);
  return {
    columns: [
      ...PERSON_COLUMNS,
      ['Gross', 'gross', 'money'],
      ['Employer PF (incl. EPS, EDLI, admin)', 'pf_employer', 'money'],
      ['Employer ESI', 'esi_employer', 'money'],
      ['Sunday register', 'sunday', 'money'],
      ['Cost to company', 'ctc', 'money'],
      ['Net paid', 'net', 'money'],
    ],
    rows,
    notes: ['Cost to company is the gross, the employer’s own PF and ESI on top, and the Sunday register.'],
  };
}

/** Days lost to absence, month by month. */
export function absenteeism(months = []) {
  const people = new Map();
  const order = [];
  for (const payroll of months) {
    const label = payroll.period?.label || '';
    order.push(label);
    for (const { row, calc } of calculated(payroll)) {
      const id = row.employee_id;
      if (!people.has(id)) people.set(id, { ...person(row), by: {} });
      people.get(id).by[label] = n(calc.absent_days);
    }
  }
  const rows = [...people.values()].map((p) => {
    const line = { ...p };
    let total = 0;
    order.forEach((label, i) => {
      const v = p.by[label];
      line[`m${i}`] = v === undefined ? null : v;
      total += n(v);
    });
    line.total = total;
    delete line.by;
    return line;
  });
  rows.sort((a, b) => b.total - a.total);
  const perMonth = order.map((label, i) => `${label}: ${rows.reduce((t, r) => t + n(r[`m${i}`]), 0)}`);
  return {
    columns: [
      ...PERSON_COLUMNS,
      ...order.map((label, i) => [label, `m${i}`, 'num']),
      ['Total days lost', 'total', 'num'],
    ],
    rows,
    notes: [`Days lost per month — ${perMonth.join(' · ')}`, 'A dash means they were not on that month.'],
  };
}

/** Joiners and leavers month by month, and the attrition that makes. */
export function movement(employees = [], { from, to } = {}) {
  const months = [];
  const start = from ? from.slice(0, 7) : null;
  const end = to ? to.slice(0, 7) : null;
  const keys = new Set();
  for (const e of employees) {
    if (e.joined_on) keys.add(e.joined_on.slice(0, 7));
    if (e.left_on) keys.add(e.left_on.slice(0, 7));
  }
  for (const k of [...keys].sort()) {
    if ((start && k < start) || (end && k > end)) continue;
    months.push(k);
  }
  const rows = months.map((k) => {
    const monthEnd = `${k}-31`;
    const monthStart = `${k}-01`;
    const joined = employees.filter((e) => e.joined_on && e.joined_on.startsWith(k));
    const left = employees.filter((e) => e.left_on && e.left_on.startsWith(k));
    const atStart = employees.filter((e) => (!e.joined_on || e.joined_on < monthStart) && (!e.left_on || e.left_on >= monthStart)).length;
    const atEnd = employees.filter((e) => (!e.joined_on || e.joined_on <= monthEnd) && (!e.left_on || e.left_on > monthEnd)).length;
    const average = (atStart + atEnd) / 2;
    return {
      month: k,
      at_start: atStart,
      joined: joined.length,
      left: left.length,
      at_end: atEnd,
      attrition: average ? `${((left.length / average) * 100).toFixed(1)}%` : '—',
      who_joined: joined.map((e) => e.name).join(', '),
      who_left: left.map((e) => e.name).join(', '),
    };
  });
  const undated = employees.filter((e) => !e.joined_on).length;
  return {
    columns: [
      ['Month', 'month'], ['On the staff at start', 'at_start', 'num'], ['Joined', 'joined', 'num'],
      ['Left', 'left', 'num'], ['At end', 'at_end', 'num'], ['Attrition', 'attrition'],
      ['Who joined', 'who_joined'], ['Who left', 'who_left'],
    ],
    rows,
    total: false,
    notes: [
      'Attrition = people who left ÷ the average headcount that month.',
      undated ? `${undated} people have no joining date, so they are counted as on the staff from the start.` : '',
    ].filter(Boolean),
  };
}

/* ------------------------------------------------------------------ */
/* Shared by the screens                                               */
/* ------------------------------------------------------------------ */

/** The total row: a sum under every column that is a figure. */
export function totalsOf(columns = [], rows = []) {
  const out = {};
  for (const [, key, kind] of columns) {
    if (!['num', 'money', 'mins'].includes(kind)) continue;
    out[key] = rows.reduce((t, r) => t + n(r[key]), 0);
  }
  return out;
}

/** How one cell reads, on the screen and on paper alike. */
export function cellText(value, kind) {
  if (value === null || value === undefined || value === '') return kind && kind !== 'text' ? '—' : '';
  if (kind === 'money') return Math.round(n(value)).toLocaleString('en-IN');
  if (kind === 'mins') return formatDuration(n(value));
  if (kind === 'num') return Number.isInteger(n(value)) ? n(value).toLocaleString('en-IN') : String(Math.round(n(value) * 100) / 100);
  return String(value);
}
