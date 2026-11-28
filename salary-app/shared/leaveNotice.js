/**
 * LEAVE NOTICE — the "Leave Request Timeline" in the Book N Fly employment
 * contract (v2.50.0):
 *
 *   1 Day Leave  - Request at least 2 working days in advance
 *   2 Days Leave - Request at least 3 working days in advance
 *   3+ Days      - Request at least 7 working days in advance
 *
 * How "in advance" is counted, and the screens say it in words:
 *   the working days from the day the request was raised (counted, if it is a
 *   working day) up to the day before the leave starts. Applying on Monday for
 *   Wednesday is 2 working days (Monday, Tuesday). The person's weekly off is
 *   not a working day; nor is a day before the request.
 *   The leave's own length is its working days too - a Friday-to-Monday leave
 *   over a Sunday is three days, not four.
 *
 * IT IS A FLAG, NOT A REFUSAL, unless the office switches the rule to refuse.
 * The contract sets the expectation; somebody whose father was taken to
 * hospital still has to be able to ask, and the person deciding sees
 * "short notice: gave 1 working day, needs 2" beside the request. Sick leave
 * is exempt by default: nobody gives a week's notice of a fever.
 *
 * Nothing here is stored. It is worked out from when the request was raised,
 * every time it is read, so it cannot drift from the request itself.
 */

import { isWeeklyOff, policyFor } from './weeklyOff.js';

export const DEFAULT_NOTICE_RULE = {
  on: true,
  /** 'warn' flags a short notice; 'refuse' turns the application away. */
  mode: 'warn',
  /** Leave of at least `days` working days needs `notice` working days. */
  steps: [
    { days: 1, notice: 2 },
    { days: 2, notice: 3 },
    { days: 3, notice: 7 },
  ],
  /** Leave codes the rule never refuses (still shown, never flagged short). */
  exempt: ['SL'],
};

const n = (v) => Number(v) || 0;

export function normaliseNoticeRule(rule = {}) {
  const steps = (Array.isArray(rule.steps) ? rule.steps : DEFAULT_NOTICE_RULE.steps)
    .map((s) => ({ days: Math.max(1, Math.round(n(s.days))), notice: Math.max(0, Math.round(n(s.notice))) }))
    .filter((s) => s.days > 0)
    .sort((a, b) => a.days - b.days);
  return {
    on: rule.on !== false,
    mode: rule.mode === 'refuse' ? 'refuse' : 'warn',
    steps: steps.length ? steps : DEFAULT_NOTICE_RULE.steps.map((s) => ({ ...s })),
    exempt: Array.isArray(rule.exempt)
      ? rule.exempt.map((c) => String(c).toUpperCase()).filter(Boolean)
      : [...DEFAULT_NOTICE_RULE.exempt],
  };
}

/** How many working days' notice a leave of `days` working days needs. */
export function noticeNeeded(days, rule) {
  const r = normaliseNoticeRule(rule);
  let needed = 0;
  for (const s of r.steps) if (days >= s.days) needed = s.notice;
  return needed;
}

const parse = (iso) => {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
};
const isoOfUtc = (date) => date.toISOString().slice(0, 10);
const validIso = (v) => /^\d{4}-\d{2}-\d{2}/.test(String(v || ''));

/** A working-day test for one person: not their weekly off. */
export function workingDayFor(person = {}) {
  const policy = policyFor({ weekly_off: person.weekly_off }, { weekly_off: person.company_weekly_off });
  return (iso) => {
    const d = parse(iso);
    return !isWeeklyOff(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), policy);
  };
}

/** Working days from `from` to `to`, both counted. */
export function workingDaysBetween(from, to, isWorking = () => true) {
  if (!validIso(from) || !validIso(to)) return 0;
  let count = 0;
  for (let d = parse(from); isoOfUtc(d) <= String(to).slice(0, 10); d.setUTCDate(d.getUTCDate() + 1)) {
    if (isWorking(isoOfUtc(d))) count++;
    if (count > 400) break;
  }
  return count;
}

/**
 * One request, judged.
 *
 * @returns null when the rule does not apply, otherwise
 *   { days, needed, given, short, exempt, words }
 *   `given` is null when the day it was raised is not known.
 */
export function noticeCheck({ appliedOn, startIso, endIso, code, isWorking = () => true, rule } = {}) {
  const r = normaliseNoticeRule(rule);
  if (!r.on || !validIso(startIso)) return null;
  const end = validIso(endIso) ? endIso : startIso;
  const days = Math.max(1, workingDaysBetween(startIso, end, isWorking));
  const needed = noticeNeeded(days, r);
  const exempt = r.exempt.includes(String(code || '').toUpperCase());
  if (!validIso(appliedOn)) {
    return { days, needed, given: null, short: false, exempt, words: `needs ${needed} working days' notice` };
  }
  const dayBefore = parse(startIso);
  dayBefore.setUTCDate(dayBefore.getUTCDate() - 1);
  const given = String(appliedOn).slice(0, 10) > isoOfUtc(dayBefore)
    ? 0
    : workingDaysBetween(appliedOn, isoOfUtc(dayBefore), isWorking);
  const short = !exempt && given < needed;
  const plural = (k) => `${k} working day${k === 1 ? '' : 's'}`;
  const words = exempt
    ? `${String(code).toUpperCase()} needs no notice`
    : short
      ? `short notice: gave ${plural(given)}, needs ${needed}`
      : `notice given: ${plural(given)} (needs ${needed})`;
  return { days, needed, given, short, exempt, words };
}

/** A request's own dates, from its period and day / to_day. */
export function requestSpan(request = {}) {
  const y = n(request.year);
  const m = n(request.month);
  if (!y || !m || !n(request.day)) return null;
  const pad = (v) => String(v).padStart(2, '0');
  const start = `${y}-${pad(m)}-${pad(request.day)}`;
  const end = `${y}-${pad(m)}-${pad(request.to_day || request.day)}`;
  return { start, end };
}

/** The sentence the office can switch between. */
export function describeNoticeRule(rule) {
  const r = normaliseNoticeRule(rule);
  if (!r.on) return 'Leave notice is not checked.';
  const parts = r.steps.map((s, i) => {
    const last = i === r.steps.length - 1;
    return `${s.days}${last ? '+' : ''} day${s.days === 1 && !last ? '' : 's'} → ${s.notice} working days ahead`;
  });
  return `${parts.join(' · ')}${r.exempt.length ? ` · ${r.exempt.join(', ')} exempt` : ''}. Short notice is ${r.mode === 'refuse' ? 'refused' : 'flagged, not refused'}.`;
}
