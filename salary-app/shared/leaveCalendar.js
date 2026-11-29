/**
 * A MONTH OF LEAVE, AS A CALENDAR.
 *
 * Dinesh's brief asks for one: approved leave, pending applications, the
 * company's holidays and the weekly offs, by colour, clickable.
 *
 * ---------------------------------------------------------------------------
 * APPROVED LEAVE IS THE MARKS. PENDING IS THE QUEUE. They are different
 * things and the calendar must never blur them: a pending application has
 * moved nobody's pay and nobody's attendance, and showing it in the same
 * colour as an approved day is how somebody plans a shift around a day off
 * that was never granted.
 * ---------------------------------------------------------------------------
 *
 * It assembles. The marks come from the grid, the pending days from the
 * request queue, the holidays from the month, the offs from each person's
 * own policy. Nothing here decides anything.
 *
 * Dependency-free, like the rest of shared/.
 */

import { isWeeklyOff, policyFor } from './weeklyOff.js';
import { COUNTS_TOWARDS_LIMIT, LIMIT_WEIGHT } from './leavePolicy.js';
import { hasLeft } from './leaveRegister.js';

/*
 * v2.57.4 - "leave calendar report me bhi same karo". The calendar showed
 * only CL/SL/PL/UL/WH, while the Leave tab counts absences too - so a day
 * somebody was simply absent was a blank square here and a day used on the
 * Leave tab. Absences (A), absences without approval (AD) and half days (HF)
 * are on it now, and every entry says how the Leave tab counts it.
 */
const LEAVE_MARKS = new Set(['CL', 'SL', 'PL', 'UL', 'WH', 'A', 'AD', 'HF']);

const daysIn = (year, month) => new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/**
 * @param rows      the month's payroll rows, with their `attendance`
 * @param period    the month
 * @param requests  open attendance requests, as the queue holds them
 * @param holidays  the month's holidays
 */
export function leaveCalendar({ rows: allRows = [], period = {}, requests: allRequests = [], holidays = [], today = '' } = {}) {
  /* v2.57.12, "leave calendar report me bhi left wale hata do": the same rule
     as the leave registers - given `today`, somebody who has left is off the
     calendar (their marks AND anything they had waiting) and named in
     `left_off`. Without `today` nothing is dropped. */
  const gone = today ? allRows.filter((r) => hasLeft(r, today)) : [];
  const goneIds = new Set(gone.map((r) => Number(r.employee_id)));
  const rows = allRows.filter((r) => !goneIds.has(Number(r.employee_id)));
  const requests = allRequests.filter((r) => !goneIds.has(Number(r.employee_id)));
  const year = Number(period.year);
  const month = Number(period.month);
  const total = year && month ? daysIn(year, month) : 0;
  const rule = Boolean(period.leave_unpaid);

  const holidayOn = new Map();
  for (const h of holidays) if (h?.day) holidayOn.set(Number(h.day), h.name || 'Holiday');

  /* Pending by person and day. A span is spread over its days here rather
     than drawn as a bar, because a calendar is read a day at a time. */
  const pending = new Map();
  for (const r of requests) {
    if (!['pending', 'recommended'].includes(r.status)) continue;
    const from = Number(r.day) || 0;
    const to = Number(r.to_day) || from;
    for (let d = Math.min(from, to); d <= Math.max(from, to); d += 1) {
      if (!d) continue;
      if (!pending.has(d)) pending.set(d, []);
      pending.get(d).push({
        employee_id: r.employee_id,
        name: r.employee_name,
        code: r.code || '',
        kind: r.kind,
        request_id: r.id,
        status: r.status,
      });
    }
  }

  const days = [];
  for (let day = 1; day <= total; day += 1) {
    const onLeave = [];
    let offs = 0;
    for (const row of rows) {
      const entry = row.attendance?.[day];
      const mark = (typeof entry === 'object' ? entry?.code : entry) || '';
      if (LEAVE_MARKS.has(mark)) {
        onLeave.push({
          employee_id: row.employee_id,
          name: row.employee_name,
          code: mark,
          department: row.department || '',
          /* What this day adds towards the yearly limit, exactly as the Leave
             tab counts it: only on a month under the rule, AD counting two,
             a half day and working from home not at all. */
          counts: rule && COUNTS_TOWARDS_LIMIT.includes(mark) ? LIMIT_WEIGHT[mark] || 1 : 0,
        });
      }
      if (isWeeklyOff(year, month, day, policyFor(row, { weekly_off: row.company_weekly_off }))) {
        offs += 1;
      }
    }
    days.push({
      day,
      weekday: WEEKDAYS[new Date(Date.UTC(year, month - 1, day)).getUTCDay()],
      holiday: holidayOn.get(day) || '',
      /* How many people have this day off anyway. Not a list: on a Sunday it
         is everybody, and a hundred names in a calendar square is nothing. */
      weekly_off: offs,
      everybody_off: offs > 0 && offs === rows.length,
      on_leave: onLeave,
      pending: pending.get(day) || [],
    });
  }

  return {
    period: { year, month, label: period.label || '', days: total, rule },
    left_off: gone.map((r) => r.employee_name || r.name || ''),
    days,
    summary: {
      /* Days of leave taken, not people - one person off for five days is
         five days of leave and one person. */
      leave_days: days.reduce((t, d) => t + d.on_leave.length, 0),
      people: new Set(days.flatMap((d) => d.on_leave.map((p) => p.employee_id))).size,
      pending_days: days.reduce((t, d) => t + d.pending.length, 0),
      /* The Leave tab's figure for the month: what these days add towards
         the yearly limit. Null off the rule - nothing counts there. */
      counted: rule ? days.reduce((t, d) => t + d.on_leave.reduce((n, p) => n + p.counts, 0), 0) : null,
      absent_days: days.reduce((t, d) => t + d.on_leave.filter((p) => p.code === 'A' || p.code === 'AD').length, 0),
      half_days: days.reduce((t, d) => t + d.on_leave.filter((p) => p.code === 'HF').length, 0),
      holidays: days.filter((d) => d.holiday).length,
      /* The busiest day, which is the question a calendar is opened for. */
      busiest: days.reduce((best, d) => (d.on_leave.length > (best?.on_leave.length || 0) ? d : best), null),
    },
  };
}
