/**
 * One person's leave balance, for anybody who has to decide about their leave.
 *
 * Dinesh: *"employee ka leave balance uske reporting manager ko bhi dikhna
 * chahiye / employee ko bhi dikhna chahiye / hr ko approval ke time pe bhi
 * dikhna chahiye"*. The balance existed - on the Leave tab. It was not on any
 * of the three screens where a leave is actually asked for or decided, so a
 * manager approved five days for somebody who had two.
 *
 * ONE SUM. This is the same `ledgersFor` the Leave tab's balances and ledger
 * use, so the figure beside an Approve button and the figure on the register
 * cannot differ.
 */
import { ATTENDANCE_CODES } from '../../shared/calc.js';
import { ledgersFor } from '../../shared/leaveLedger.js';
import { daysAwayInYear, getEmployee, leaveByMonthInYear, leavePolicy, leaveSummary, leaveTaken, listLeaveCredits, unpaidLeaveUsed } from './db.js';
import { LIMITED_LEAVE, usedOf, yearlyLeave } from '../../shared/leavePolicy.js';
import { managerOf } from './attendanceSelf.js';
import { hasLeft } from '../../shared/leaveRegister.js';
import { todayIso } from '../../shared/today.js';
import { MANAGER_FIRST_KINDS, daysOf } from '../../shared/attendanceRequests.js';

export const LEAVE_CODES = ['CL', 'SL', 'PL', 'UL'];

export const TYPES = LEAVE_CODES.map((code) => ({
  code,
  label: ATTENDANCE_CODES[code]?.label || code,
  /* Unpaid leave has no balance to run down: it is docked as it is taken, so
     it is a count of what was taken, not an entitlement anybody has. */
  paid: !ATTENDANCE_CODES[code]?.absent,
}));

export const quotasOf = (employee) => ({
  CL: employee?.cl_quota || 0,
  SL: employee?.sl_quota || 0,
  PL: employee?.pl_quota || 0,
  UL: 0,
});

export const byCode = (rows) => {
  const out = {};
  for (const r of rows) (out[r.code] ||= []).push(r);
  return out;
};

/**
 * `{ year, types: [{ code, label, paid, left, taken }] }`. `left` is null for
 * unpaid leave - there is nothing to be left of it - never 0.
 */
export function leaveBalanceFor(employee, year = new Date().getFullYear()) {
  if (!employee) return null;
  const ledgers = ledgersFor({
    types: TYPES,
    credits: listLeaveCredits({ employee_id: employee.id, year }),
    takenByCode: byCode(leaveTaken({ year, employee_id: employee.id, codes: LEAVE_CODES })),
    quotas: quotasOf(employee),
    year,
  });
  const policy = leavePolicy();
  const line = unpaidLeaveUsed(year, employee.id).get(employee.id) || { CL: 0, SL: 0 };
  return {
    year,
    /* The one balance that matters once casual and sick leave are unpaid:
       the two together against the year's limit. Null while the rule is off. */
    yearly: policy.on
      ? {
          ...line,
          ...yearlyLeave({ limit: policy.yearly_limit, used: usedOf(line) }),
          /* v2.55.4/5: the same days, month by month - the employee's own
             page shows them (Dinesh: "employee login me bhi monthwise"). */
          months: leaveByMonthInYear(year, employee.id).get(employee.id) || {},
        }
      : null,
    types: ledgers.map((l) => {
      const type = TYPES.find((t) => t.code === l.code);
      return {
        code: l.code,
        label: type?.label || l.code,
        paid: Boolean(type?.paid),
        left: type?.paid ? l.summary.closing : null,
        taken: l.summary.availed,
      };
    }),
  };
}

/**
 * The same requests, each carrying what somebody deciding it needs to see:
 * the balance of the leave being asked for, how many days this takes, and
 * whose move it is.
 */
export function withLeaveContext(requests = []) {
  const balances = new Map();
  const managers = new Map();
  return requests.map((r) => {
    const out = { ...r };
    if (!managers.has(r.employee_id)) managers.set(r.employee_id, managerOf(r.employee_id));
    const manager = managers.get(r.employee_id);
    out.manager_name = manager.name || '';
    /* True while the office has to WAIT: a leave, still pending, for somebody
       whose manager can act. Anything else the office may decide itself. */
    out.needs_manager = r.status === 'pending' && MANAGER_FIRST_KINDS.has(r.kind) && manager.can_act;
    out.manager_cannot_act = Boolean(manager.name) && !manager.can_act;

    /*
     * On a month where casual and sick leave are unpaid there is ONE balance:
     * the year's limit, CL and SL together. That is the figure shown beside
     * an Approve button, so nobody approves past it unawares.
     */
    if (r.kind === 'leave' && LIMITED_LEAVE.includes(r.code) && Number(r.leave_unpaid)) {
      const key = `y:${r.employee_id}:${r.year || ''}`;
      if (!balances.has(key)) {
        const line = unpaidLeaveUsed(Number(r.year), r.employee_id).get(r.employee_id) || { CL: 0, SL: 0 };
        balances.set(key, yearlyLeave({ limit: leavePolicy().yearly_limit, used: usedOf(line) }));
      }
      const y = balances.get(key);
      const taking = daysOf(r).length;
      out.leave_balance = {
        code: r.code,
        label: `Leave this year (CL + SL + UL + absences, of ${y.limit})`,
        paid: true,
        yearly: true,
        limit: y.limit,
        left: y.left,
        taking,
        after: r.status === 'approved' ? y.left : y.left - taking,
      };
      return out;
    }

    if (r.kind === 'leave' && r.code) {
      const key = `${r.employee_id}:${r.year || ''}`;
      if (!balances.has(key)) {
        balances.set(key, leaveBalanceFor(getEmployee(r.employee_id), Number(r.year) || undefined));
      }
      const balance = balances.get(key);
      const type = balance?.types.find((t) => t.code === r.code);
      const taking = daysOf(r).length;
      out.leave_balance = type
        ? {
            code: type.code,
            label: type.label,
            paid: type.paid,
            left: type.left,
            taking,
            // Once approved the days are already in "taken", so nothing is
            // subtracted a second time.
            after: type.left === null ? null : r.status === 'approved' ? type.left : type.left - taking,
          }
        : null;
    }
    return out;
  });
}

/**
 * THE LEAVE TAB'S REGISTER, ONE YEAR (v2.57.3).
 *
 * Moved here out of the `GET /api/leave` route so the Reports file is built
 * from the very same rows: "employee leave balance report me bhi same karo"
 * - the report's screen already showed the Leave tab's register, but its
 * Download and Print still handed over the old CL/SL/PL quota file, so the
 * paper and the screen disagreed. One function, two doors.
 */
export function yearlyLeaveRegister(year) {
  const policy = leavePolicy();
  const used = unpaidLeaveUsed(year);
  const away = daysAwayInYear(year);
  const byMonth = leaveByMonthInYear(year);
  /*
   * v2.57.14, "leave balance report me bhi left wale hata do": somebody whose
   * leaving date has passed is off the register - the Leave tab's Balances,
   * Reports -> Employee leave balance and its Download all read this - and is
   * NAMED in `left_off`, never silently dropped. (A record already switched
   * off was never on it: `leaveSummary` reads the active staff list.)
   */
  const today = todayIso();
  const everyone = leaveSummary(year);
  const left_off = everyone
    .filter((r) => hasLeft(r, today))
    .map((r) => ({ name: r.name, company_id: r.company_id, department: r.department || '' }));
  const rows = everyone.filter((r) => !hasLeft(r, today)).map((row) => {
    const line = used.get(row.employee_id) || { CL: 0, SL: 0 };
    const half = (away.get(row.employee_id) || {}).HF || 0;
    // v2.52.0: absences and unpaid leave count towards the limit, so the
    // columns beside it come off the SAME months the limit does - a register
    // whose Absent column and Used figure were counted over different months
    // would never add up.
    const off = { A: line.A || 0, AD: line.AD || 0, UL: line.UL || 0, HF: half };
    const counted = usedOf(line);
    return {
      ...row,
      yearly: {
        ...line,
        ...yearlyLeave({ limit: policy.yearly_limit, used: counted }),
        off,
        // v2.76.0: leave taken before the app, already inside `used`; named
        // apart so the register can show where that part of the figure came from.
        before: line.before ?? null,
        before_up_to: line.before_up_to ?? null,
        away: counted + half / 2,
        months: byMonth.get(row.employee_id) || {},
      },
    };
  });
  return { year, rows, policy, left_off };
}
