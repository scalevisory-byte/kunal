/**
 * The statutory registers: PF, ESI, professional tax, and the wage register.
 *
 * Everything here is derived from the month that has already been calculated
 * plus the identifiers on each employee's record - nothing is entered twice.
 *
 * A warning worth keeping in mind: the EPFO and ESIC upload formats change from
 * time to time, and the exact columns differ by portal version. What these
 * produce are the standard fields, correctly worked out, in a spreadsheet you
 * can check. Compare a file against the portal's own template before uploading
 * it, rather than trusting it blind.
 */
import { hasLeft } from './hasLeft.js';

const round0 = (n) => Math.round(Number(n) || 0);

export const PF_DEFAULTS = {
  // The wage ceiling PF is worked out on, and the split between the pension
  // fund and the provident fund.
  wageCeiling: 15000,
  employeeRate: 12,
  employerRate: 12,
  pensionRate: 8.33,
};

export const ESI_DEFAULTS = {
  // ESI applies below this monthly wage; above it, the person is out of scope.
  wageLimit: 21000,
  employeeRate: 0.75,
  employerRate: 3.25,
};

/**
 * PF for the month, one row per employee who has any.
 *
 * Somebody counts as covered if they carry a UAN or had PF deducted. Wages are
 * capped at the ceiling; the employee's own contribution is whatever was
 * actually deducted, so a fixed 1,800 stays 1,800 rather than being recomputed.
 */
// Somebody marked "PF does not apply" is left off entirely, even if an
// old UAN is still on their record: the register says who is covered.
const pfSource = (rows) => rows.filter((row) => row.pf_mode !== 'none' && (row.pf > 0 || row.uan));

export function pfRegister(rows, settings = {}) {
  const { wageCeiling, employerRate, pensionRate } = { ...PF_DEFAULTS, ...settings };

  return pfSource(rows)
    .map((row) => {
      const gross = round0(row.gross_salary);
      /*
       * EPF wages are Basic, where a salary has been broken up - that is what
       * the law charges on, and `calculateRow` has already worked the month's
       * earned Basic out. Without a breakup there is no Basic, so it falls
       * back to the gross, which is what this register has always reported.
       */
      const onBasic = row.earned_basic !== null && row.earned_basic !== undefined;
      const wageBase = round0(onBasic ? row.earned_basic : gross);
      const pfWages = Math.min(wageBase, wageCeiling);
      const employee = round0(row.pf);
      const employer = round0((pfWages * employerRate) / 100);
      const pension = round0((pfWages * pensionRate) / 100);
      return {
        uan: row.uan || '',
        name: row.employee_name,
        company: row.company_name,
        gross_wages: gross,
        epf_wages: pfWages,
        // Named so a mismatch is visible rather than rejected at the portal:
        // a deduction that is not 12% of the wages reported is the commonest
        // reason an ECR bounces.
        wages_on: onBasic ? 'basic' : 'gross',
        expected_employee: round0((pfWages * PF_DEFAULTS.employeeRate) / 100),
        mismatch: employee !== round0((pfWages * PF_DEFAULTS.employeeRate) / 100),
        eps_wages: pfWages,
        edli_wages: pfWages,
        employee_share: employee,
        employer_share: Math.max(0, employer - pension),
        pension_share: pension,
        // Days not worked and not paid for - what the EPFO calls NCP days.
        ncp_days: row.absent_days,
        missing: [!row.uan && 'UAN'].filter(Boolean),
      };
    });
}

/**
 * ESI for the month. Only people under the wage limit are in it, which is why
 * somebody can drop out of the register after a rise.
 */
const esiSource = (rows, wageLimit) =>
  rows.filter(
    (row) =>
      row.esi_mode !== 'none' &&
      (row.esi > 0 || (row.esic_no && row.gross_salary <= wageLimit))
  );

/*
 * Leavers off a statutory register unless something was DEDUCTED from them this
 * month (v2.57.37 PF, v2.57.38 ESI) - that money is owed to the authority and
 * the return must carry it. `deducted` reads the payroll row, not the line:
 * the ESI line works out a share even for somebody nothing was taken from.
 */
const leaversOffReturn = (lines, sources, today, deducted) => {
  const kept = [];
  const left_off = [];
  lines.forEach((line, i) => {
    const row = sources[i];
    if (!today || !hasLeft(row, today)) kept.push(line);
    else if (deducted(row)) kept.push({ ...line, left: true });
    else left_off.push({ name: line.name });
  });
  return { kept, left_off };
};

export function esiRegister(rows, settings = {}) {
  const { wageLimit, employeeRate, employerRate } = { ...ESI_DEFAULTS, ...settings };

  return esiSource(rows, wageLimit)
    .map((row) => {
      const wages = round0(row.gross_salary);
      const employee = row.esi > 0 ? round0(row.esi) : round0((wages * employeeRate) / 100);
      return {
        ip_number: row.esic_no || '',
        name: row.employee_name,
        company: row.company_name,
        days_paid: row.present_days,
        wages,
        employee_share: employee,
        employer_share: round0((wages * employerRate) / 100),
        over_limit: wages > wageLimit,
        missing: [!row.esic_no && 'ESIC number'].filter(Boolean),
      };
    });
}

/** Professional tax, which is a flat amount per person over the slab. */
/*
 * v2.57.39, "pt register me bhi left wale hata do". The register only ever
 * lists people PT was deducted from, and that is owed to the state, so a leaver
 * on it STAYS, marked `left` - the challan total cannot move. What changes is
 * the "below the slab" count: a leaver who paid no PT has left, not fallen under
 * the slab, so they are taken out of it and named in `left_off`. Only with `today`.
 */
export function ptRegister(rows, { today } = {}) {
  const paying = rows.filter((row) => row.pt > 0);
  const leftUnpaid = today ? rows.filter((row) => !(row.pt > 0) && hasLeft(row, today)) : [];
  const byCompany = new Map();
  for (const row of paying) {
    const entry = byCompany.get(row.company_name) || { company: row.company_name, count: 0, amount: 0 };
    entry.count++;
    entry.amount += row.pt;
    byCompany.set(row.company_name, entry);
  }
  /*
   * By state (v2.64.0): each state's PT goes to that state's department, so
   * the challan is per state. A month opened before state rules reads
   * 'month' for everybody - one line, as it always was.
   */
  const byState = new Map();
  for (const row of paying) {
    const code = row.pt_state || 'month';
    const entry = byState.get(code) || { state: code, count: 0, amount: 0 };
    entry.count++;
    entry.amount += row.pt;
    byState.set(code, entry);
  }
  return {
    rows: paying.map((row) => ({
      name: row.employee_name,
      company: row.company_name,
      state: row.pt_state || 'month',
      gross: round0(row.gross_salary),
      pt: row.pt,
      ...(today && hasLeft(row, today) ? { left: true } : {}),
    })),
    byCompany: [...byCompany.values()].sort((a, b) => a.company.localeCompare(b.company)),
    byState: [...byState.values()].sort((a, b) => a.state.localeCompare(b.state)),
    // Anybody in a state that charges women differently, with no gender on
    // their record - charged on the general schedule, and named so it can
    // be filled in rather than quietly guessed.
    gender_unknown: rows
      .filter((row) => row.pt_gender_unknown)
      .map((row) => ({ name: row.employee_name, company: row.company_name, state: row.pt_state })),
    total: paying.reduce((sum, row) => sum + row.pt, 0),
    exempt: rows.length - paying.length - leftUnpaid.length,
    left_off: leftUnpaid.map((row) => ({ name: row.employee_name })),
  };
}

/**
 * The wage register - the muster roll a labour inspector asks for. Every
 * employee, what they were due, what came off, and what they were paid.
 */
export function wageRegister(rows) {
  return rows.map((row, index) => ({
    sr: index + 1,
    name: row.employee_name,
    company: row.company_name,
    designation: row.designation || '',
    code: row.employee_code || '',
    working_days: row.working_days,
    present_days: row.present_days,
    absent_days: row.absent_days,
    salary: round0(row.salary),
    // A wage register reads as "earned, less deductions", so the manual
    // deduction is added back into what was earned and then listed with the
    // others. Elsewhere in the app the gross is already net of it - here the
    // two forms have to agree, and net = gross - deductions either way.
    gross: round0(row.gross_salary) + round0(row.deduction),
    pt: row.pt,
    esi: round0(row.esi),
    pf: round0(row.pf),
    loan: round0(row.loan_deduction),
    penalty: round0(row.penalty_deduction),
    other_deduction: round0(row.deduction),
    deductions:
      row.pt +
      round0(row.esi) +
      round0(row.pf) +
      round0(row.loan_deduction) +
      round0(row.penalty_deduction) +
      round0(row.deduction),
    net: round0(row.net_salary),
    // Sunday duty is paid on its own register rather than with the salary, but
    // it is still wages this month, and a muster roll that left it out would
    // understate what the employee was paid. So it stays here, and the total
    // is worked out rather than read off the row's payable.
    sunday: round0(row.sunday_salary),
    // Where the month pays it WITH the salary it is already inside the net.
    payable: round0(row.net_salary) + (Number(row.sunday_in_salary) ? 0 : round0(row.sunday_salary)),
    mode: row.payment_mode || '',
  }));
}

/** All four, plus what is missing before any of them can be filed. */
export function statutoryReport(payroll, settings = {}) {
  const rows = payroll.rows;
  /*
   * v2.57.37, "pf register me bhi left wale hata do". Somebody who has left
   * comes off the PF register unless PF was deducted from them this month -
   * that money is still owed to the EPFO, so leaving it off would understate
   * the return (the rule Dinesh chose for the pay registers). Kept leavers
   * carry `left: true`; the rest are named in `pf.left_off`. Only when
   * `settings.today` is passed, so every other caller is unchanged.
   */
  const { kept: pf, left_off: pfLeft } = leaversOffReturn(
    pfRegister(rows, settings.pf), pfSource(rows), settings.today, (r) => (Number(r.pf) || 0) > 0
  );
  const esiLimit = { ...ESI_DEFAULTS, ...settings.esi }.wageLimit;
  const { kept: esi, left_off: esiLeft } = leaversOffReturn(
    esiRegister(rows, settings.esi), esiSource(rows, esiLimit), settings.today, (r) => (Number(r.esi) || 0) > 0
  );
  const pt = ptRegister(rows, { today: settings.today });
  /*
   * v2.57.40, "wage register me bhi left wale hata do". A muster roll must not
   * understate wages actually paid, so a leaver the month still pays anything
   * (salary or Sunday duty) stays, tagged `left`; one paid nothing is dropped
   * and named in `wages_left_off`. Serial numbers follow the rows kept.
   */
  const paidHere = (r) =>
    (Number(r.final_payable ?? r.net_salary) || 0) !== 0 ||
    (Number(r.gross_salary) || 0) > 0 ||
    (Number(r.sunday_salary) || 0) > 0;
  const wageRows = [];
  const wagesLeft = [];
  for (const row of rows) {
    if (!settings.today || !hasLeft(row, settings.today)) wageRows.push(row);
    else if (paidHere(row)) wageRows.push({ ...row, __left: true });
    else wagesLeft.push({ name: row.employee_name });
  }
  const wages = wageRegister(wageRows).map((line, i) =>
    wageRows[i].__left ? { ...line, left: true } : line
  );

  return {
    period: payroll.period,
    pf: {
      rows: pf,
      total_employee: pf.reduce((s, r) => s + r.employee_share, 0),
      total_employer: pf.reduce((s, r) => s + r.employer_share + r.pension_share, 0),
      missing: pf.filter((r) => r.missing.length).length,
      left_off: pfLeft,
    },
    esi: {
      rows: esi,
      total_employee: esi.reduce((s, r) => s + r.employee_share, 0),
      total_employer: esi.reduce((s, r) => s + r.employer_share, 0),
      missing: esi.filter((r) => r.missing.length).length,
      overLimit: esi.filter((r) => r.over_limit).length,
      left_off: esiLeft,
    },
    pt,
    wages,
    wages_left_off: wagesLeft,
  };
}

/** Turns any of the registers into a CSV. */
export function toCsv(columns, rows) {
  const escape = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [columns.map(([label]) => label).join(',')];
  for (const row of rows) lines.push(columns.map(([, key]) => escape(row[key])).join(','));
  return `﻿${lines.join('\n')}\n`;
}

export const CSV_COLUMNS = {
  pf: [
    ['UAN', 'uan'], ['Member Name', 'name'], ['Gross Wages', 'gross_wages'],
    ['EPF Wages', 'epf_wages'], ['EPS Wages', 'eps_wages'], ['EDLI Wages', 'edli_wages'],
    ['EPF Contribution (employee)', 'employee_share'],
    ['EPS Contribution', 'pension_share'],
    ['EPF Contribution (employer)', 'employer_share'],
    ['NCP Days', 'ncp_days'], ['Company', 'company'],
  ],
  esi: [
    ['IP Number', 'ip_number'], ['IP Name', 'name'], ['No of Days Paid', 'days_paid'],
    ['Total Monthly Wages', 'wages'], ['Employee Contribution', 'employee_share'],
    ['Employer Contribution', 'employer_share'], ['Company', 'company'],
  ],
  pt: [['Employee', 'name'], ['Company', 'company'], ['State', 'state'], ['Gross', 'gross'], ['PT', 'pt']],
  wages: [
    ['Sr', 'sr'], ['Employee', 'name'], ['Code', 'code'], ['Company', 'company'],
    ['Designation', 'designation'], ['Working Days', 'working_days'],
    ['Present', 'present_days'], ['Absent', 'absent_days'], ['Salary', 'salary'],
    ['Gross', 'gross'], ['PT', 'pt'], ['ESI', 'esi'], ['PF', 'pf'], ['Loan', 'loan'],
    ['Other Deduction', 'other_deduction'], ['Total Deductions', 'deductions'], ['Net', 'net'], ['Sunday', 'sunday'],
    ['Net Payable', 'payable'], ['Paid By', 'mode'],
  ],
};
