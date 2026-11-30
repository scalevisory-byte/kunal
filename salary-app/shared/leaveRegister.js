import { ATTENDANCE_CODES, LEAVE_TYPES, countMarks, markFor } from './calc.js';
import { usedOf } from './leavePolicy.js';

/**
 * The leave register: what each kind of leave cost, apart from the salary.
 *
 * Dinesh: "unpaid ka alag se gina jayega, paid leave ka alag se — alag hi
 * register banega dono ka."
 *
 * Two different things sit in here, and keeping them apart is the point:
 *
 *   PAID LEAVE (CL/SL/PL)  the day is paid in full. It costs the company a
 *                          day's wage and costs the employee nothing, and it
 *                          is ALREADY inside the month's salary.
 *   UNPAID LEAVE (UL)      the day is not paid. It is already deducted from
 *                          the month's salary.
 *
 * So both figures here are **what the salary sheet already did**, pulled out
 * and shown on their own. This register REPORTS; it does not re-price
 * anything and it moves no money. That matters: a register that worked the
 * amounts out for itself would, the first time somebody typed a net salary
 * over the formula, disagree with the payslip — and then nobody could say
 * which was right.
 *
 * Every amount is `days × that person's own per-day rate`, and `per_day` came
 * out of `calculateRow`, which is what the payslip was built from.
 */

/** Paid leave + unpaid, for one calculated row. */
/*
 * v2.57.0 - "yaha pe bhi sari absent leave nahi aa rahi". Two faults:
 *
 *   - THE MONTH'S OWN RULE. Since v2.38 casual and sick leave are UNPAID on a
 *     month that runs the twenty-a-year rule (`markFor` says so), but this
 *     register still counted every CL/SL as paid - "Casual 2, paid ₹1,154" on
 *     a month where those two days were deducted. A kind is now paid or not
 *     as the month prices it, and its days and money go to that side.
 *   - ABSENCES WERE NOT LISTED. Only people who took leave appeared, so
 *     somebody absent twelve days was not on it at all. Anybody with leave OR
 *     an absence is listed now; absence is still its own column and never
 *     added into leave.
 */
export function leaveLine(row = {}, period = null) {
  const counts = countMarks(row.attendance || {});
  const perDay = Number(row.per_day) || 0;

  const paid = LEAVE_TYPES.map((kind) => {
    const days = Number(counts[kind.code]) || 0;
    const unpaid = markFor(kind.code, period)?.paid === false;
    return { ...kind, days, unpaid, amount: Math.round(days * perDay) };
  });

  const paidDays = paid.filter((k) => !k.unpaid).reduce((n, k) => n + k.days, 0);
  const unpaidKinds = paid.filter((k) => k.unpaid).reduce((n, k) => n + k.days, 0);
  const unpaidDays = (Number(counts.UL) || 0) + unpaidKinds;

  return {
    employee_id: row.employee_id,
    employee_name: row.employee_name,
    employee_code: row.employee_code,
    company_name: row.company_name,
    department: row.department || '',
    per_day: Math.round(perDay),
    paid,
    paid_days: paidDays,
    // What the company paid for days nobody worked. Inside the salary already.
    paid_amount: paid.filter((k) => !k.unpaid).reduce((n, k) => n + k.amount, 0),
    unpaid_days: unpaidDays,
    // What the employee lost. Already deducted from the salary.
    unpaid_amount: Math.round(unpaidDays * perDay),
    // Plain absence is NOT leave and is deliberately kept out of both figures.
    // Somebody who simply did not come in has not taken leave, and folding the
    // two together is how an absence record turns into a leave balance.
    // In days of pay, as the sheet docks them: a half day is half, an absence
    // without approval (AD) is two.
    absent_days: Number(counts.A || 0) + Number(counts.AD || 0) * 2 + Number(counts.HF || 0) * 0.5,
    /*
     * THE LEAVE TAB'S OWN COUNTS (v2.57.2). Dinesh put the two screens side by
     * side - "IN LEAVE TAB / IN REPORTS" - and they did not read alike: the
     * Leave tab shows Absent, No approval and Half day as days MARKED, while
     * this register folded them into one "1.5" in days of pay. Same marks, two
     * shapes, and nobody can check one against the other. These are the days
     * marked, exactly as the Leave tab counts them, and `counted` is the same
     * `usedOf` that tab uses - so on a month under the twenty-a-year rule the
     * two screens give the same number for the same person.
     */
    marks: {
      CL: Number(counts.CL) || 0,
      SL: Number(counts.SL) || 0,
      UL: Number(counts.UL) || 0,
      A: Number(counts.A) || 0,
      AD: Number(counts.AD) || 0,
      HF: Number(counts.HF) || 0,
    },
    // Only a month on the rule counts towards the yearly limit - as on the Leave tab.
    counted: period?.leave_unpaid ? usedOf(counts) : null,
    // What the sheet docked for every day away (its own AN column), never re-priced here.
    pay_lost: Math.round(Number(row.absent_salary) || 0),
    // Days of pay the sheet docked (its own absent_days, override honoured).
    lop_days: Math.round((Number(row.absent_days) || 0) * 100) / 100,
  };
}

/*
 * UNPAID LEAVE / LOP (v2.57.8), "unpaid leave LOP report me bhi same karo".
 * The monthly register lists everybody away; this one lists only those who
 * LOST PAY, counted the Leave tab's way (days marked per kind, Counted on a
 * rule month) beside the sheet's own days docked and rupees docked. It
 * assembles off leaveLine - never re-prices a day - so it cannot disagree
 * with the payslip or with the monthly register.
 */
export function lopRegister(allRows = [], period = null, { today = '' } = {}) {
  // v2.57.11, "LOP report me bhi left wale hata do": the same rule as the
  // monthly register - only when `today` is passed, and the leavers are named.
  const left_off = today ? allRows.filter((r) => hasLeft(r, today)).map((r) => r.employee_name || r.name || '') : [];
  const rows = today ? allRows.filter((r) => !hasLeft(r, today)) : allRows;
  const lines = rows
    .map((row) => leaveLine(row, period))
    .filter((l) => l.pay_lost > 0 || l.lop_days > 0)
    .sort((a, b) => b.pay_lost - a.pay_lost || String(a.employee_name || '').localeCompare(String(b.employee_name || '')));
  const totals = {
    people: lines.length,
    lop_days: 0,
    pay_lost: 0,
    counted: 0,
    marks: { CL: 0, SL: 0, UL: 0, A: 0, AD: 0, HF: 0 },
  };
  for (const l of lines) {
    totals.lop_days += l.lop_days;
    totals.pay_lost += l.pay_lost;
    totals.counted += l.counted || 0;
    for (const code of Object.keys(totals.marks)) totals.marks[code] += l.marks[code];
  }
  totals.lop_days = Math.round(totals.lop_days * 100) / 100;
  return { lines, totals, rule: Boolean(period?.leave_unpaid), left_off };
}

export function lopRegisterCsv(rows = [], period = null, opts = {}) {
  const { lines, totals, rule } = lopRegister(rows, period, opts);
  const head = [
    'Employee code', 'Employee', 'Company', 'Department', 'CL', 'SL', 'UL', 'Absent (A)',
    'No approval (AD)', 'Half day', ...(rule ? ['Counted towards the yearly limit'] : []),
    'Days of pay lost', 'Per day', 'Pay lost',
  ];
  const body = lines.map((l) =>
    [
      l.employee_code, l.employee_name, l.company_name, l.department,
      l.marks.CL, l.marks.SL, l.marks.UL, l.marks.A, l.marks.AD, l.marks.HF,
      ...(rule ? [l.counted ?? 0] : []),
      l.lop_days, l.per_day, l.pay_lost,
    ].map(esc).join(',')
  );
  const foot = [
    '', 'TOTAL', '', '',
    totals.marks.CL, totals.marks.SL, totals.marks.UL, totals.marks.A, totals.marks.AD, totals.marks.HF,
    ...(rule ? [totals.counted] : []),
    totals.lop_days, '', totals.pay_lost,
  ].map(esc).join(',');
  return `\ufeff${[head.map(esc).join(','), ...body, foot].join('\n')}\n`;
}

/*
 * Somebody who has LEFT (v2.57.9, moved here in v2.57.10 so leaveReports.js
 * can import it without a circle): `active` explicitly 0/false/'0', or a
 * leaving date before today. A row with no `active` field is NOT a leaver, and
 * somebody serving notice is still here until their date passes.
 */
export const hasLeft = (row = {}, today = '') =>
  row.active === 0 || row.active === false || row.active === '0' ||
  Boolean(row.left_on && today && String(row.left_on).slice(0, 10) < today);

/*
 * Leavers off a PAY register, unless `keep` says the month still pays them
 * (v2.57.32 Sunday, v2.57.34 salary). Dropping somebody the month pays would
 * make the register's total disagree with what is handed out - Dinesh chose
 * "keep if paid, tag left". Kept rows carry `left: true`; the rest are named
 * in `left_off`. Without `today` nothing is dropped.
 */
export function leaversOff(rows = [], today = '', keep = () => false) {
  const kept = [];
  const left_off = [];
  for (const r of rows) {
    if (!today || !hasLeft(r, today)) kept.push(r);
    else if (keep(r)) kept.push({ ...r, left: true });
    else left_off.push({ name: r.employee_name || r.name || '' });
  }
  return { rows: kept, left_off };
}

/** The month pays them something: a net, or anything earned. */
export const paidThisMonth = (r = {}) =>
  (Number(r.final_payable ?? r.net_salary) || 0) !== 0 || (Number(r.gross_salary) || 0) > 0;

export const salaryLeavers = (rows, today) => leaversOff(rows, today, paidThisMonth);

/*
 * v2.57.10, "monthly leave register me bhi left wale hata do": given `today`,
 * people who have left are taken off the register and NAMED in `left_off`.
 * Without `today` nothing is dropped, so every older caller is unchanged.
 * Their pay is untouched; the LOP report still carries them.
 */
export function leaveRegister(allRows = [], period = null, { today = '' } = {}) {
  const left_off = today ? allRows.filter((r) => hasLeft(r, today)).map((r) => r.employee_name || r.name || '') : [];
  const rows = today ? allRows.filter((r) => !hasLeft(r, today)) : allRows;
  const lines = rows
    .map((row) => leaveLine(row, period))
    // Only people who took leave or were absent. A register of eighty-five
    // zeroes buries the lines that matter.
    .filter((l) => l.paid_days > 0 || l.unpaid_days > 0 || l.absent_days > 0 || l.counted > 0)
    .sort(
      (a, b) =>
        b.paid_days + b.unpaid_days + b.absent_days - (a.paid_days + a.unpaid_days + a.absent_days) ||
        String(a.employee_name || '').localeCompare(String(b.employee_name || ''))
    );

  const totals = {
    people: lines.length,
    paid_days: 0,
    paid_amount: 0,
    unpaid_days: 0,
    unpaid_amount: 0,
    absent_days: 0,
    counted: 0,
    pay_lost: 0,
    marks: { CL: 0, SL: 0, UL: 0, A: 0, AD: 0, HF: 0 },
    by_kind: Object.fromEntries(LEAVE_TYPES.map((k) => [k.code, { days: 0, amount: 0 }])),
  };
  for (const line of lines) {
    totals.paid_days += line.paid_days;
    totals.paid_amount += line.paid_amount;
    totals.unpaid_days += line.unpaid_days;
    totals.unpaid_amount += line.unpaid_amount;
    totals.absent_days += line.absent_days;
    totals.counted += line.counted || 0;
    totals.pay_lost += line.pay_lost;
    for (const code of Object.keys(totals.marks)) totals.marks[code] += line.marks[code];
    for (const kind of line.paid) {
      totals.by_kind[kind.code].days += kind.days;
      totals.by_kind[kind.code].amount += kind.amount;
    }
  }
  return { lines, totals, left_off };
}

const esc = (v) => {
  const text = String(v ?? '');
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

export function leaveRegisterCsv(rows = [], period = null, opts = {}) {
  const { lines, totals } = leaveRegister(rows, period, opts);
  const head = [
    'Employee code', 'Employee', 'Company', 'Per day',
    ...LEAVE_TYPES.flatMap((k) => [`${k.label} days`, `${k.label} ₹`]),
    'Paid leave days', 'Paid leave ₹',
    'Unpaid leave days', 'Unpaid leave ₹',
    'Absent days',
    'Absent (A)', 'No approval (AD)', 'Half day', 'Counted towards the yearly limit', 'Pay lost ₹',
  ];
  const body = lines.map((l) =>
    [
      l.employee_code, l.employee_name, l.company_name, l.per_day,
      ...l.paid.flatMap((k) => [k.days, k.amount]),
      l.paid_days, l.paid_amount,
      l.unpaid_days, l.unpaid_amount,
      l.absent_days,
      l.marks.A, l.marks.AD, l.marks.HF, l.counted ?? '', l.pay_lost,
    ].map(esc).join(',')
  );
  const foot = [
    '', 'TOTAL', '', '',
    ...LEAVE_TYPES.flatMap((k) => [totals.by_kind[k.code].days, totals.by_kind[k.code].amount]),
    totals.paid_days, totals.paid_amount,
    totals.unpaid_days, totals.unpaid_amount,
    '',
    totals.marks.A, totals.marks.AD, totals.marks.HF, period?.leave_unpaid ? totals.counted : '', totals.pay_lost,
  ].map(esc).join(',');
  // A BOM, so Excel opens the rupee amounts without mangling them.
  return `﻿${[head.map(esc).join(','), ...body, foot].join('\n')}\n`;
}

export const LEAVE_CODES = {
  paid: LEAVE_TYPES.map((k) => k.code),
  unpaid: ['UL'],
  label: (code) => ATTENDANCE_CODES[code]?.label || code,
};
