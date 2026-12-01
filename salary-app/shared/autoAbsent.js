/**
 * Marking absent the people who never punched - automatically, once a day.
 *
 * Dinesh: "to absent kab lagega?", then "jiska punch nahi uska ab lagana ho
 * to", then "automatic". And, mid-build: "jisne already leave apply kiya hua
 * he uska" - somebody whose leave is still waiting must not be marked absent.
 *
 * A blank day is paid as a normal day until somebody marks it, so a person who
 * did not come in and whom nobody marked was being paid. This closes that, and
 * it does it with the same care the punch import has always taken, because a
 * wrong absence costs a day's pay - two, with the double-deduction rule on.
 *
 * WHO IS MARKED: somebody on the staff that day, whose weekly off it is not,
 * whom a punch CAN reach (a Punch ID, or a code that is a number), and whose
 * day carries nothing at all - no mark, no clock time, no reason, no decision.
 *
 * WHO IS NEVER MARKED, each for a reason that has cost money here before:
 *   - NOBODY A PUNCH CAN REACH. Their punches arrive and belong to nobody, so
 *     "no punch" says nothing about them. They are named instead.
 *   - ANYBODY WITH A REQUEST STILL WAITING FOR THAT DAY - leave, work from
 *     home, out of office, a missing-punch correction. They have already told
 *     the office about the day; the decision is the office's, not the clock's.
 *   - A DAY THE MACHINE SENT ALMOST NOTHING. If fewer than `min_share` of the
 *     people due in have any punch or mark, the reader stopped or the feed
 *     broke - the October file read "absent" for 114 people on eight days the
 *     device simply did not sync. That day is left alone and named.
 *   - Their weekly off, a day before they joined or after they left, and a
 *     day that has not finished (the caller decides when the day is over).
 *
 * It writes a plain A. Whether that then costs one day or two is the
 * double-deduction rule's business, exactly as for an A typed by hand.
 */
import { onStaffThatDay } from './onStaff.js';
import { ownWeeklyOff } from './sundayDuty.js';
import { reachOf, REACH } from './punchIdReport.js';

export const AUTO_ABSENT_REASON = 'No punch - marked absent automatically';

export const DEFAULT_AUTO_ABSENT = { on: false, at: '23:00', min_share: 0.3 };

/** A day counts as having data when this share of the people due in punched. */
export function normaliseAutoAbsent(value = {}) {
  const at = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(value.at || '')) ? value.at : DEFAULT_AUTO_ABSENT.at;
  const share = Number(value.min_share);
  return {
    on: Boolean(value.on),
    at,
    min_share: Number.isFinite(share) && share >= 0 && share <= 1 ? share : DEFAULT_AUTO_ABSENT.min_share,
    from: /^\d{4}-\d{2}-\d{2}$/.test(String(value.from || '')) ? value.from : '',
  };
}

/** Marks that say somebody was at work that day. */
const AT_WORK = new Set(['P', 'HF', 'WH', 'OD', 'DD', 'SP', 'HP']);

const hasAnything = (entry) =>
  Boolean(
    entry &&
      (String(entry.code || '').trim() ||
        entry.in_time ||
        entry.out_time ||
        entry.lunch_out ||
        entry.lunch_in ||
        String(entry.reason || '').trim() ||
        (entry.approved !== null && entry.approved !== undefined))
  );

const wasThere = (entry) =>
  Boolean(entry && (AT_WORK.has(String(entry.code || '').toUpperCase()) || entry.in_time));

/** Does an open request cover this day? `requests` are open ones only. */
export function waitingOn(requests = [], employeeId, day) {
  return requests.some(
    (r) =>
      Number(r.employee_id) === Number(employeeId) &&
      Number(day) >= Number(r.day) &&
      Number(day) <= Number(r.to_day || r.day)
  );
}

/**
 * @param rows        payroll rows for the month (employee_id, employee_name,
 *                    employee_code, device_code, weekly_off,
 *                    company_weekly_off, joined_on, left_on, active)
 * @param attendance  employee_id -> { day: entry }
 * @param period      { year, month }
 * @param day         day of the month
 * @param requests    OPEN attendance requests for the month
 */
export function autoAbsentPlan({ rows = [], attendance, period = {}, day, requests = [], rule = {} } = {}) {
  const { min_share } = normaliseAutoAbsent(rule);
  const daysOf = (id) => (attendance instanceof Map ? attendance.get(id) : attendance?.[id]) || {};
  const out = {
    day,
    due: 0,
    present: 0,
    marks: [],
    unreachable: [],
    waiting: [],
    held: false,
    why: '',
  };
  for (const row of rows) {
    const days = daysOf(row.employee_id);
    const entry = days[day];
    const person = { ...row, attendance: days };
    if (!onStaffThatDay(person, { year: period.year, month: period.month, day }).on) continue;
    if (ownWeeklyOff(row, period, day)) continue;
    const name = row.employee_name || row.name || '';
    if (reachOf({ device_code: row.device_code, code: row.employee_code ?? row.code }) === REACH.none) {
      if (!hasAnything(entry)) out.unreachable.push({ employee_id: row.employee_id, name });
      continue;
    }
    out.due += 1;
    if (wasThere(entry)) out.present += 1;
    if (hasAnything(entry)) continue;
    if (waitingOn(requests, row.employee_id, day)) {
      out.waiting.push({ employee_id: row.employee_id, name });
      continue;
    }
    out.marks.push({ employee_id: row.employee_id, name });
  }
  if (out.due && out.present / out.due < min_share) {
    out.held = true;
    out.why =
      `only ${out.present} of ${out.due} people due in have a punch or a mark - ` +
      'the reader or the feed probably stopped, so nobody was marked absent';
    out.marks = [];
  } else if (!out.due) {
    out.why = 'nobody a punch can reach was due in';
  }
  return out;
}

/** The entries `setAttendance` takes. The reason says it was the rule. */
export const autoAbsentEntries = (plan) =>
  plan.marks.map((m) => ({ employee_id: m.employee_id, day: plan.day, code: 'A', reason: AUTO_ABSENT_REASON }));
