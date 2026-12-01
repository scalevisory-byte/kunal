/**
 * Runs shared/autoAbsent.js once a day, after the day is over.
 *
 * A timer checks every ten minutes. Once the clock passes the rule's time
 * (23:00 by default) today is due; any earlier day from the rule's `from`
 * that was missed - the server was off, the month was not open yet - is
 * caught up, at most a week back, and never into a locked month.
 *
 * Before marking anybody it reads the punches in once more, through the
 * automatic feeds the office already switched on, so a person who punched at
 * 22:55 is not marked absent at 23:00 for want of a ten-minute wait.
 *
 * Every pass is wrapped: a timer has nobody watching it, so it must never
 * throw, and what it did - or why it did nothing - is kept for the screen.
 */
import { autoAbsentEntries, autoAbsentPlan } from '../../shared/autoAbsent.js';
import { isOpen } from '../../shared/attendanceRequests.js';
import { isoOf, todayIso } from '../../shared/today.js';
import {
  AUTO_ABSENT_KEY,
  attendanceByEmployee,
  autoAbsentRule,
  findPeriod,
  getSetting,
  listPayrollRows,
  setAttendance,
  setSetting,
} from './db.js';
import { listRequests } from './attendanceSelf.js';
import { autoMinutes, autoSyncOnce } from './bizcompass.js';
import { importStored, pullMinutes } from './devices.js';
import { log } from './logger.js';

const DONE_KEY = 'auto_absent_done';
const CATCH_UP_DAYS = 7;
let lastRun = null;
let timer = null;

export const lastAutoAbsentRun = () => lastRun || getSetting('auto_absent_last', null);

const doneDays = () => new Set(getSetting(DONE_KEY, []) || []);

function rememberDone(day) {
  const kept = [...doneDays(), day].sort().slice(-40);
  setSetting(DONE_KEY, kept, 'the automatic absent');
}

const hhmm = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;

/** The days a pass may settle now: finished, on or after `from`, not done. */
export function daysDue(rule, now = new Date(), done = new Set()) {
  if (!rule.on || !rule.from) return [];
  const today = isoOf(now);
  const lastFinished = hhmm(now) >= rule.at ? today : isoOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const out = [];
  for (let back = CATCH_UP_DAYS; back >= 0; back -= 1) {
    const iso = isoOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - back));
    if (iso < rule.from || iso > lastFinished || done.has(iso)) continue;
    out.push(iso);
  }
  return out;
}

/** Mark one day. Returns what happened, never throws for a missing month. */
export function markDay(iso, rule = autoAbsentRule(), { dryRun = false } = {}) {
  const [y, m, d] = iso.split('-').map(Number);
  const period = findPeriod(y, m);
  if (!period) return { day: iso, done: false, why: `${iso.slice(0, 7)} is not open yet` };
  if (period.locked) return { day: iso, done: true, why: `${period.label} is locked` };
  const rows = listPayrollRows(period.id);
  const attendance = attendanceByEmployee(period.id);
  const requests = listRequests({ period_id: period.id }).filter(isOpen);
  const plan = autoAbsentPlan({ rows, attendance, period, day: d, requests, rule });
  if (!dryRun && plan.marks.length) setAttendance(period.id, autoAbsentEntries(plan));
  return {
    day: iso,
    done: true,
    period: period.label,
    marked: plan.marks.map((p) => p.name),
    waiting: plan.waiting.map((p) => p.name),
    applied: plan.applied.map((p) => p.name),
    unreachable: plan.unreachable.map((p) => p.name),
    due: plan.due,
    present: plan.present,
    held: plan.held,
    why: plan.why,
  };
}

/** One scheduled pass. */
export function autoAbsentOnce(now = new Date()) {
  const at = now.toISOString();
  try {
    const rule = autoAbsentRule();
    const days = daysDue(rule, now, doneDays());
    if (!days.length) return null;
    // The latest punches first, through the feeds the office switched on.
    try {
      if (autoMinutes()) autoSyncOnce(now);
      if (pullMinutes()) {
        const period = findPeriod(now.getFullYear(), now.getMonth() + 1);
        if (period && !period.locked) importStored(period.id, { dryRun: false });
      }
    } catch (err) {
      log.warn(`automatic absent: reading the punches first failed - ${err.message}`);
    }
    const results = days.map((iso) => markDay(iso, rule));
    for (const r of results) if (r.done) rememberDone(r.day);
    lastRun = { at, results };
    setSetting('auto_absent_last', lastRun, 'the automatic absent');
    for (const r of results) {
      if (r.marked?.length) log.info(`automatic absent: ${r.marked.length} marked absent on ${r.day}`);
      else if (r.why) log.info(`automatic absent: ${r.day} - ${r.why}`);
    }
    return lastRun;
  } catch (err) {
    log.error(`automatic absent failed: ${err.message}`);
    lastRun = { at, error: err.message };
    return lastRun;
  }
}

export function startAutoAbsent() {
  if (timer) return timer;
  timer = setInterval(() => autoAbsentOnce(), 10 * 60 * 1000);
  timer.unref?.();
  return timer;
}

export function stopAutoAbsent() {
  if (timer) clearInterval(timer);
  timer = null;
}

export { AUTO_ABSENT_KEY, todayIso };
