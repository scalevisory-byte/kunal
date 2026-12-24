import { useEffect, useMemo, useState } from 'react';
import { STANDALONE, api } from '../api.js';
import { LEAVE_TYPES, calculateRow, totalRows } from '../../../shared/calc.js';
import { statutoryReport } from '../../../shared/statutory.js';
import { ATTENDANCE_CODES } from '../../../shared/calc.js';
import { attendancePercent } from '../../../shared/attendanceReport.js';
import { onStaffThatDay } from '../../../shared/onStaff.js';
import {
  formatDuration,
  isEarlyOut,
  isLateIn,
  lateByMinutes,
  monthTotals,
  parseTime,
  readTimes,
} from '../../../shared/timesheet.js';
import { MONTHS, days, daysInMonth, isSunday, rupees, weekday } from '../format.js';
import Glyph from '../icons.jsx';
import { actionCenter } from '../../../shared/actionCenter.js';
import { shiftOfMonth } from '../standardTimes.js';
import DailyReport from './DailyReport.jsx';
import StarOfMonth from './StarOfMonth.jsx';
import CelebrationBoard from './CelebrationBoard.jsx';
import { appraisalKindLabel } from '../../../shared/appraisal.js';
import { dayStats } from '../../../shared/frontOffice.js';
import { hoursForEmployee, shiftTimesFor } from '../../../shared/lateEarly.js';
import {
  WINDOWS,
  bestAndWorst,
  changeOf,
  chipTone,
  cleanWindow,
  totalOf,
  windowDates,
} from '../../../shared/dashWindow.js';

/**
 * The month at a glance, on one screen.
 *
 * Nothing is entered here and nothing is calculated here that is not calculated
 * somewhere else - it reads the same rows the salary sheet does, through the
 * same engine, and puts the numbers Dinesh actually asks for in front of him:
 * what the month costs, what is still to pay, who is missing from attendance,
 * and what would stop a return from being filed.
 *
 * Every figure links to the tab it came from, so a number that looks wrong is
 * one click from the place it can be fixed.
 */

/**
 * What it means when one of the roll-call lists is empty.
 *
 * Keyed by the chip. Said as a sentence, because "0" in a table that drew no
 * rows reads as a screen that failed rather than as a quiet morning.
 */
const EMPTY_LINE = {
  all: 'Nobody needs looking at — everybody is at work, on time and in full hours.',
  present: 'Nobody is marked at work on this day.',
  absent: 'Nobody was absent on this day.',
  late: 'Nobody came in late on this day.',
  early: 'Nobody left early on this day.',
  halfDay: 'No half days on this day.',
  leave: 'Nobody was on leave on this day.',
  short: 'Nobody was short of hours on this day.',
  uniform: 'Nobody was marked out of uniform. A day nobody checked is not the same as everybody in uniform — the uniform check below says how many were looked at.',
  unmarked: 'Every person has a mark on this day.',
};

export default function Dashboard({
  period,
  periods = [],
  payroll,
  employees,
  companyId,
  companyName,
  onGo,
  onPeriod,
  onSaveAttendance,
  locked,
  /*
   * Which parts of the app this login carries. The dashboard pulls from
   * People, Assets and the salary sheet to draw its cards; asking for one a
   * login has not been given is three refusals on every load, for figures it
   * was never going to be shown.
   *
   * Defaults to "everything", so the single-file build and any caller that
   * does not pass it behave exactly as before.
   */
  mayUse = () => true,
  mayWrite = true,
}) {
  const [leave, setLeave] = useState([]);
  const [history, setHistory] = useState([]); // the last few months, for the trend
  /*
   * The three things the brief asks this page for that it did not have: pending
   * approvals, an asset summary and maintenance alerts. All three are already
   * worked out elsewhere - the digest counts the queues, the maintenance engine
   * sorts the alerts - so this fetches and shows, and computes nothing itself.
   */
  const [waiting, setWaiting] = useState(null);
  const [assets, setAssets] = useState(null);
  const [day, setDay] = useState(null); // which day the roll call is showing
  const [frontOffice, setFrontOffice] = useState(null); // the desk's book for that day
  /*
   * Is the attendance still arriving? The salary is counted off marks that
   * come off punches that come off a machine in a corridor, and every link of
   * that chain is silent when it breaks. Judged by `shared/feedHealth.js`, so
   * this only shows what it decided.
   */
  const [feed, setFeed] = useState(null);
  const [showUniform, setShowUniform] = useState(false);
  // Which of the roll call's lists is on screen. 'late' is the one Dinesh
  // asked for by name; 'all' is the morning's whole list.
  const [bucket, setBucket] = useState('all');
  /*
   * Open one of the roll call's lists from somewhere above it.
   *
   * The tiles sit above the roll call, so setting the chip alone would
   * change a table the person cannot see. The scroll happens after the
   * render that applies the chip, or it measures the page as it was.
   */
  const openRoll = (key) => {
    setBucket(key);
    requestAnimationFrame(() => {
      document.querySelector('.roll-call')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };
  /* The register's own search and sort. Neither touches anything stored. */
  const [find, setFind] = useState('');
  const [sort, setSort] = useState({ by: '', dir: 1 });
  /* Which way the attendance trend is read: by day, by month, or by company. */
  const [trendBy, setTrendBy] = useState('daily');
  /* The window the tiles' sparklines and the daily chart cover. A desk's
     own convenience, so it is remembered in this browser only - wrapped,
     because a private window throws on even touching storage. */
  const [win, setWin] = useState(() => {
    try {
      return cleanWindow(localStorage.getItem('dash.window'));
    } catch {
      return cleanWindow(null);
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('dash.window', String(win));
    } catch {
      /* nothing to do: the window simply is not remembered */
    }
  }, [win]);
  /* The register's own company and department narrowing, and its page. */
  const [regCompany, setRegCompany] = useState('');
  /*
   * The page's own department filter (v2.51.0). It narrows `rows` itself, so
   * every figure on the page - the tiles, the roll call, the trend, the month
   * - follows it, the same way they all follow the company filter. The roll
   * call's own department box went: two department filters on one page that
   * could disagree is worse than one.
   */
  const [dept, setDept] = useState('');
  const [monthDetail, setMonthDetail] = useState(false);
  const [page, setPage] = useState(1);
  const [saving, setSaving] = useState(0);
  /* Appraisals GIVEN this month (v2.57.52) - Dinesh: "jo appraisal diya he o
     bhi yaha pe show hona chahiye". Only applied ones: a draft is not news. */
  const [given, setGiven] = useState([]);
  useEffect(() => {
    let cancelled = false;
    if (STANDALONE || !period || !mayUse('people')) {
      setGiven([]);
      return undefined;
    }
    const ym = `${period.year}-${String(period.month).padStart(2, '0')}`;
    api
      .get('/people/appraisals')
      .then(({ appraisals }) =>
        !cancelled &&
        setGiven(
          (appraisals || []).filter(
            (a) => a.applied_at && String(a.applied_at).slice(0, 7) === ym && (!companyId || a.company_id === companyId)
          )
        )
      )
      .catch(() => !cancelled && setGiven([]));
    return () => {
      cancelled = true;
    };
  }, [period?.id, companyId]);

  useEffect(() => {
    let cancelled = false;
    if (!period) return undefined;
    api
      .get(`/leave?year=${period.year}`)
      .then(({ rows }) => !cancelled && setLeave(rows || []))
      // The leave register is a nice-to-have here; the rest of the page stands
      // on its own if it cannot be read.
      .catch(() => !cancelled && setLeave([]));
    return () => {
      cancelled = true;
    };
  }, [period?.id, period?.year]);

  /*
   * Both of these are nice-to-haves on this page: the standalone build has
   * neither, and if either cannot be read the rest of the dashboard stands.
   */
  useEffect(() => {
    let cancelled = false;
    if (STANDALONE) return undefined;
    if (mayUse('people')) {
      api
        .get('/people/digest')
        .then((body) => !cancelled && setWaiting(body))
        .catch(() => !cancelled && setWaiting(null));
    } else {
      setWaiting(null);
    }
    /*
     * Not gated on a tab: a feed that has stopped is not a reports problem,
     * it is everybody's problem, and it belongs on the page the office opens.
     * An offline build has no feeds at all, so it simply gets nothing.
     */
    api
      .get('/attendance-feed')
      .then((body) => !cancelled && setFeed(body))
      .catch(() => !cancelled && setFeed(null));
    if (mayUse('assets')) {
      api
        .get('/people/maintenance')
        .then((body) => !cancelled && setAssets(body))
        .catch(() => !cancelled && setAssets(null));
    } else {
      setAssets(null);
    }
    return () => {
      cancelled = true;
    };
  }, [period?.id]);

  /**
   * The months either side of this one, so the trend and the comparison have
   * something to compare against. They are fetched whole and filtered here,
   * because the standalone file answers the payroll path without query
   * parameters - one code path for both builds.
   */
  useEffect(() => {
    let cancelled = false;
    if (!period || !periods.length) return undefined;
    const ordered = [...periods].sort((a, b) => a.year - b.year || a.month - b.month);
    // The trend is six months of pay. Without the salary right there is
    // nothing to draw and six refusals to collect.
    if (!mayUse('salary')) {
      setHistory([]);
      return undefined;
    }
    const upto = ordered.filter((p) => p.year * 12 + p.month <= period.year * 12 + period.month);
    const wanted = upto.slice(-6);
    Promise.all(
      wanted.map((p) =>
        api
          // sync=false: this is a read of a month that may be long closed, and
          // looking at it must not pull today's new hires or loan instalments
          // back into it.
          .get(`/periods/${p.id}/payroll?sync=${p.id === period.id}`)
          .then((data) => ({ period: p, rows: data.rows || [] }))
          .catch(() => null)
      )
    ).then((got) => !cancelled && setHistory(got.filter(Boolean)));
    return () => {
      cancelled = true;
    };
  }, [period?.id, periods.length]);

  /*
   * Narrowed by the company filter, like every other tab. The roll call used
   * to read payroll.rows straight through, so choosing BOOKNFLY still listed
   * SCALE's absentees - the one screen where that filter did nothing.
   */
  const rows = useMemo(
    () =>
      (payroll?.rows || [])
        .filter((row) => !companyId || row.company_id === companyId)
        .filter((row) => !dept || ((row.department || '').trim() || 'Not set') === dept)
        .map((row) => ({
          ...row,
          ...calculateRow(row, payroll.period, row.attendance),
        })),
    [payroll, companyId, dept]
  );

  /* Every department on the company's payroll, so choosing one never hides the others from the list. */
  const deptOptions = useMemo(
    () =>
      [
        ...new Set(
          (payroll?.rows || [])
            .filter((row) => !companyId || row.company_id === companyId)
            .map((row) => (row.department || '').trim() || 'Not set')
        ),
      ].sort(),
    [payroll, companyId]
  );
  useEffect(() => setDept(''), [companyId]);

  const totals = useMemo(() => totalRows(rows), [rows]);

  const money = useMemo(() => {
    const paid = rows.filter((r) => r.status === 'paid');
    const hold = rows.filter((r) => r.status === 'hold');
    return {
      paid: paid.reduce((s, r) => s + r.final_payable, 0),
      paidCount: paid.length,
      hold: hold.reduce((s, r) => s + r.final_payable, 0),
      holdCount: hold.length,
      pending: rows
        .filter((r) => r.status !== 'paid' && r.status !== 'hold')
        .reduce((s, r) => s + r.final_payable, 0),
      pendingCount: rows.filter((r) => r.status !== 'paid' && r.status !== 'hold').length,
      deductions:
        totals.pt +
        totals.esi +
        totals.pf +
        totals.loan_deduction +
        totals.penalty_deduction +
        totals.deduction,
    };
  }, [rows, totals]);

  const sunday = useMemo(() => {
    const worked = rows.filter((r) => r.sundays_worked > 0);
    const unpaid = worked.filter((r) => r.sunday_status !== 'paid');
    return {
      people: worked.length,
      days: worked.reduce((s, r) => s + r.sundays_worked, 0),
      unpaidCount: unpaid.length,
    };
  }, [rows]);

  const monthLength = period ? daysInMonth(period.year, period.month) : 0;

  /**
   * Which day the roll call opens on: today if the open month is this one,
   * otherwise the last day anybody was marked on, otherwise the first.
   */
  const defaultDay = useMemo(() => {
    if (!period) return 1;
    const today = new Date();
    if (today.getFullYear() === period.year && today.getMonth() + 1 === period.month) {
      return today.getDate();
    }
    let last = 0;
    for (const row of payroll?.rows || []) {
      for (const [d, entry] of Object.entries(row.attendance || {})) {
        const code = (typeof entry === 'object' ? entry?.code : entry) || '';
        if (code && Number(d) > last) last = Number(d);
      }
    }
    return last || 1;
  }, [period?.id, payroll]);

  useEffect(() => setDay(null), [period?.id]);
  const shownDay = Math.min(Math.max(day ?? defaultDay, 1), monthLength || 1);

  /**
   * The front desk's book for the SAME DAY the roll call is showing.
   *
   * Dinesh: *"front office ka data dashboard me bhi dikhao"*. It follows the
   * ‹ › arrows, because "who came to work" and "who visited" are two halves
   * of one morning and reading them against different days would be worse
   * than not showing it at all.
   *
   * A nice-to-have, like the digest and the asset figures beside it: no
   * right to the front office, or the single file, or a server that cannot
   * answer, and the card is simply not there.
   */
  useEffect(() => {
    let cancelled = false;
    if (STANDALONE || !period || !mayUse('frontoffice')) {
      setFrontOffice(null);
      return undefined;
    }
    const iso = `${period.year}-${String(period.month).padStart(2, '0')}-${String(shownDay).padStart(2, '0')}`;
    api
      .get(`/front-office/day/${iso}`)
      .then((body) => !cancelled && setFrontOffice(body))
      .catch(() => !cancelled && setFrontOffice(null));
    return () => {
      cancelled = true;
    };
  }, [period?.id, period?.year, period?.month, shownDay]);

  /* The same figures the Front office tab shows, from the same module. */
  const desk = useMemo(() => (frontOffice ? dayStats(frontOffice) : null), [frontOffice]);
  /* Nothing written down at all is a different thing from a quiet day. */
  const deskUsed =
    !!desk && (desk.clean + desk.flags > 0 || desk.visitors > 0 || desk.courier > 0);

  /**
   * The roll call for one day: who was in, who was not, who came in late and
   * who stayed on. Late needs a clock time to compare against the office's
   * usual start, so a day nobody clocked simply cannot answer it - and says so
   * rather than reporting nobody late.
   */
  /* One function decides what a day was, so the roll call, the tiles'
     sparklines and the window chart cannot disagree about a day. */
  const roll = useMemo(
    () => (period ? classifyDay(rows, period, shownDay) : null),
    [rows, shownDay, period]
  );

    /*
     * The month, day by day.
     *
     * Counted the same way the roll call counts one day - the same marks, the
     * same `attendancePercent` - so a bar and the card under it cannot
     * disagree. Clicking one moves the roll call to that day, which is the
     * whole point of a trend on a page that also shows a single day.
     *
     * A day nobody has marked is a gap, not a zero: zero would read as "nobody
     * came in", which is a different and much more alarming thing.
     */
    const daily = useMemo(() => {
      if (!period || !rows.length) return [];
      const length = daysInMonth(period.year, period.month);
      const out = [];
      for (let day = 1; day <= length; day++) {
        const counts = {};
        let marked = 0;
        for (const row of rows) {
          /* The same rule the roll call uses for its one day, so a bar and
             the card under it still cannot disagree: somebody who had left,
             or had not joined yet, is not in that day's count. */
          if (!onStaffThatDay(row, { year: period.year, month: period.month, day }).on) continue;
          const entry = row.attendance?.[day];
          const code = (typeof entry === 'object' ? entry?.code : entry) || '';
          if (!code) continue;
          counts[code] = (counts[code] || 0) + 1;
          marked++;
        }
        /*
         * Classified EXACTLY as the roll call classifies its one day, final
         * else included - anything not recognised counts as present, which is
         * what the grid shows and what the card below says. Listing the known
         * codes here instead made the two disagree on a day carrying a mark
         * from an imported sheet: the trend read "2 in" where the roll call
         * under it read 18.
         */
        const absent = (counts.A || 0) + (counts.AD || 0) + (counts.UL || 0);
        const leave = (counts.CL || 0) + (counts.SL || 0) + (counts.PL || 0);
        const halfDay = counts.HF || 0;
        const off = (counts.S || 0) + (counts.PH || 0);
        out.push({
          day,
          marked,
          present: marked - absent - leave - halfDay - off,
          absent,
          leave,
          halfDay,
          off,
          rate: marked ? attendancePercent([{ mark_counts: counts }]) : null,
          sunday: isSunday(period.year, period.month, day),
        });
      }
      return out;
    }, [rows, period]);

    /*
     * By department, beside the existing by-company split.
     *
     * `department` is already on the payroll row (the query joins it), so this
     * is a group-by and not a second source of truth. Anybody with none is
     * named "Not set" rather than dropped - a department nobody filled in is a
     * thing to fix, not a thing to hide.
     */
    const departments = useMemo(() => {
      const by = new Map();
      for (const row of rows) {
        const name = (row.department || '').trim() || 'Not set';
        if (!by.has(name)) by.set(name, { name, rows: [] });
        by.get(name).rows.push(row);
      }
      return [...by.values()]
        .map((d) => ({ ...d, count: d.rows.length, rate: presentRate(d.rows) }))
        .sort((a, b) => b.count - a.count);
    }, [rows]);

    /*
     * The one list the morning actually needs: who is not simply at work.
     *
     * Eight separate strips of names answered "who is late" and "who is absent"
     * separately, and neither answered "who do I have to ring this morning".
     * This is ONE row per person, carrying every reason that applies to them -
     * somebody can be late AND short of hours, and two chips in two strips never
     * said that was the same person.
     *
     * Present is deliberately NOT in it. It is usually everybody, and a list of
     * seventy-eight people nobody needs to do anything about buries the five who
     * matter. It stays behind "show all".
     */
    const needsLooking = useMemo(() => {
      if (!roll) return [];
      const by = new Map();
      const note = (person, rank, what, when = '', bucketKey = '') => {
        const seen = by.get(person.id) || {
          ...person,
          rank,
          reasons: [],
          // Which lists this person belongs to, so one table can be filtered
          // instead of being split back into a strip per reason.
          in: new Set(),
          in_time: person.in_time,
          out_time: person.out_time,
        };
        seen.rank = Math.min(seen.rank, rank);
        seen.reasons.push({ what, when });
        if (bucketKey) seen.in.add(bucketKey);
        by.set(person.id, seen);
      };

      // Ordered by how much somebody has to do about it, not alphabetically.
      for (const p of roll.absent) note(p, 0, ATTENDANCE_CODES[p.code]?.label || 'Absent', '', 'absent');
      for (const p of roll.late) {
        note(p, 1, `Late by ${formatDuration(p.lateBy)}`, p.in_time, 'late');
        // Kept on the row so the late list can sort by it and show the minutes.
        const seen = by.get(p.id);
        if (seen) seen.lateBy = p.lateBy;
      }
      for (const p of roll.early) note(p, 2, 'Left early', p.out_time, 'early');
      // Somebody present in the wrong uniform is not on any other list, and it
      // is exactly the sort of thing the morning is for.
      for (const p of roll.outOfUniform) note(p, 2, 'Not in proper uniform', '', 'uniform');
      for (const p of roll.halfDay) note(p, 3, 'Half day', '', 'halfDay');
      /*
       * Said against the day it fell short OF.
       *
       * Dinesh: "error where 9 hrs not completed" - "Short 50m" on its own
       * never said what the day was supposed to be, so nobody could tell
       * whether it mattered.
       */
      for (const p of roll.short) {
        note(p, 4, `Short ${formatDuration(-p.minutes)} of ${roll.dayHours}h`, '', 'short');
      }
      /*
       * OVERTIME WAS COUNTED AND NEVER LISTED.
       *
       * `roll.overtime` has been on the figures since this page was built and
       * on no list at all, so Quick stats could say "Overtime 3" and there was
       * nowhere that said WHICH three - it was the only figure on the card
       * with nothing behind it. It is rank 4 beside short hours: worth seeing,
       * not something to chase anybody about.
       */
      for (const p of roll.overtime) {
        note(p, 4, `Overtime ${formatDuration(p.minutes)}`, p.out_time, 'overtime');
      }
      for (const p of roll.leave) note(p, 5, ATTENDANCE_CODES[p.code]?.label || 'On leave', '', 'leave');
      for (const p of roll.unmarked) note(p, 6, 'Not marked yet', '', 'unmarked');

      return [...by.values()].sort(
        (a, b) =>
          a.rank - b.rank ||
          String(a.employee_name || '').localeCompare(String(b.employee_name || ''))
      );
    }, [roll]);

    /*
     * One list, filtered - not eight strips of names again.
     *
     * Dinesh asked for "a list like this for late coming also", pointing at the
     * absent list. Eight separate strips were what this page HAD, and they could
     * not say that the same person was late and short of hours. So the chips
     * narrow the one table instead: "Late in 3" gives exactly the late list,
     * with the minutes and how many times this month, and every row still
     * carries every reason that applies to them.
     */
    const buckets = useMemo(
      () =>
        roll
          ? [
              /*
               * "Everyone" counted only the people who needed looking at, which
               * is not everyone - and on a day when nobody did, the whole table
               * disappeared and there was no way to ask "who was absent?" at
               * all. So it says what it is, and AT WORK is a list of its own.
               */
              ['all', 'Needs looking at', needsLooking.length],
              ['present', 'At work', roll.present.length],
              ['absent', 'Absent', roll.absent.length],
              ['late', 'Late coming', roll.late.length],
              ['early', 'Early out', roll.early.length],
              ['halfDay', 'Half day', roll.halfDay.length],
              ['leave', 'On leave', roll.leave.length],
              ['short', 'Short hours', roll.short.length],
              ['overtime', 'On overtime', roll.overtime.length],
              ['uniform', 'Out of uniform', roll.outOfUniform.length],
              ['unmarked', 'Not marked', roll.unmarked.length],
            ]
          : [],
      [roll, needsLooking]
    );

    /*
     * The people who simply came to work, in the same row shape as the rest.
     *
     * They are deliberately NOT in `needsLooking` - a list of seventy-eight
     * people nobody has to do anything about buries the five who matter - but
     * they ARE a list somebody asks for, so the one table answers that too
     * rather than a separate fold of bare names with no times on it.
     */
    const atWorkRows = useMemo(
      () =>
        (roll?.present || []).map((p) => ({
          ...p,
          rank: 9,
          reasons: [{ what: 'At work', when: p.in_time || '' }],
          in: new Set(['present']),
        })),
      [roll]
    );

    const listed = useMemo(() => {
      let only =
        bucket === 'all'
          ? needsLooking
          : bucket === 'present'
            ? atWorkRows
            : needsLooking.filter((p) => p.in?.has(bucket));

      if (regCompany) only = only.filter((p) => p.company_name === regCompany);

      // Name, code, department or company - whatever somebody has in mind.
      const q = find.trim().toLowerCase();
      if (q) {
        only = only.filter((p) =>
          [p.employee_name, p.employee_code, p.department, p.company_name]
            .filter(Boolean)
            .some((v) => String(v).toLowerCase().includes(q))
        );
      }

      /*
       * Sorted only when somebody asks. The default order is by how much has to
       * be done about each person, which is the order the morning is read in -
       * sorting by name would bury the one absence among seventy-eight names.
       */
      if (sort.by) {
        const key = (p) => {
          if (sort.by === 'name') return String(p.employee_name || '').toLowerCase();
          if (sort.by === 'mark') return String(p.code || '');
          if (sort.by === 'department') return String(p.department || '').toLowerCase();
          if (sort.by === 'company') return String(p.company_name || '').toLowerCase();
          if (sort.by === 'hours') return p.workedMinutes ?? -1;
          if (sort.by === 'lateBy') return p.lateBy || 0;
          return '';
        };
        only = [...only].sort((a, b) => {
          const x = key(a);
          const y = key(b);
          if (typeof x === 'number' && typeof y === 'number') return (x - y) * sort.dir;
          return String(x).localeCompare(String(y)) * sort.dir;
        });
      } else if (bucket === 'late') {
        // The late list reads by how late, worst first - which is the question.
        only = [...only].sort((a, b) => (b.lateBy || 0) - (a.lateBy || 0));
      }
      return only;
    }, [needsLooking, atWorkRows, bucket, find, sort, regCompany]);

    /*
     * A page at a time. Eighteen people fit; eighty-five do not, and a table
     * that runs past the fold is one nobody scrolls to the end of.
     *
     * The page resets whenever what is listed changes - otherwise narrowing
     * to one company while on page 4 shows an empty table, which reads as
     * "nobody matched".
     */
    /*
     * Fifteen, not ten, because the rows are half what they were.
     *
     * At 65px a page of ten filled the screen; at 32px it uses a third of it
     * and sends somebody through four pages for thirty-three people. Fifteen
     * is about 480px of table - still a screenful on a laptop with the chips
     * and the search above it.
     */
    const PER_PAGE = 15;
    const pages = Math.max(1, Math.ceil(listed.length / PER_PAGE));
    const onPage = Math.min(page, pages);
    const shownRows = listed.slice((onPage - 1) * PER_PAGE, onPage * PER_PAGE);
    useEffect(() => {
      setPage(1);
    }, [bucket, find, sort, regCompany, shownDay]);

    /* Attendance, counted off the marks rather than the payroll columns, so an
       unmarked day shows as unmarked instead of quietly counting as present. */
    const attendance = useMemo(() => {
      if (!period) return null;
      const total = daysInMonth(period.year, period.month);
      const acc = { present: 0, absent: 0, leave: 0, holiday: 0, sunday: 0, blank: 0, expected: 0 };
      const hours = { worked: 0, expected: 0, short: 0, overtime: 0, days: 0 };
      for (const row of rows) {
        const marks = row.attendance || {};
        acc.expected += total;
        for (let d = 1; d <= total; d++) {
          const entry = marks[d];
          const code = (typeof entry === 'object' ? entry?.code : entry) || '';
          if (!code) acc.blank++;
          else if (code === 'A' || code === 'AD' || code === 'UL') acc.absent++;
          else if (code === 'CL' || code === 'SL' || code === 'PL') acc.leave++;
          else if (code === 'PH') acc.holiday++;
          else if (code === 'S') acc.sunday++;
          else acc.present++;
        }
        /* Each person against their own day's length, so the month's
           short/overtime totals add up to what the sheet actually charges. */
        const month = monthTotals(Object.values(marks), {
          deductLunch: !period.lunch_paid,
          hoursPerDay: hoursForEmployee(row, { period }),
        });
        hours.days += month.days;
        hours.worked += month.worked;
        hours.expected += month.expected;
        hours.short += month.short;
        hours.overtime += month.overtime;
      }
      return { ...acc, hours };
    }, [rows, period]);

    // The register sends quotas and days taken; the balance is the difference,
    // worked out the same way the Leave tab does.
    const overLeave = useMemo(
      () =>
        leave.filter((r) =>
          /* A type nobody was given an entitlement for is not "over" it -
             measured against nil, anybody who took one day was flagged. The
             leave register learnt this in v1.79; this list had not. */
          LEAVE_TYPES.some(
            (t) => (r.quotas?.[t.code] || 0) > 0 && (r.taken?.[t.code] || 0) > (r.quotas?.[t.code] || 0)
          )
        ),
      [leave]
    );

    const statutory = useMemo(() => {
      if (!payroll) return null;
      try {
        return statutoryReport({ period: payroll.period, rows });
      } catch {
        // A register that cannot be built is not worth taking the page down for.
        return null;
      }
    }, [payroll, rows]);

    /* Grouped from the rows on screen rather than from payroll.companies, so a
       company filter narrows this table the way it narrows every other tab. */
    const companies = useMemo(() => {
      const groups = new Map();
      for (const row of rows) {
        if (!groups.has(row.company_id)) {
          groups.set(row.company_id, { id: row.company_id, name: row.company_name, rows: [] });
        }
        groups.get(row.company_id).rows.push(row);
      }
      return [...groups.values()].map((group) => ({ ...group, totals: totalRows(group.rows) }));
    }, [rows]);

    const loans = useMemo(
      () => ({
        thisMonth: totals.loan_deduction,
        people: rows.filter((r) => r.loan_deduction > 0).length,
      }),
      [rows, totals]
    );

    /* Each month in the history, narrowed to the company on screen and run back
       through the engine, so the trend is measuring the same thing the headline
       figures are. */
    const trend = useMemo(
      () =>
        history.map(({ period: p, rows: raw }) => {
          const own = companyId ? raw.filter((r) => r.company_id === companyId) : raw;
          const calculated = own.map((r) => ({ ...r, ...calculateRow(r, p, r.attendance) }));
          const t = totalRows(calculated);
          return {
            period: p,
            label: `${MONTHS[p.month - 1].slice(0, 3)} ${String(p.year).slice(2)}`,
            staff: calculated.length,
            net: t.net_salary,
            gross: t.gross_salary,
            absent: calculated.reduce((sum, r) => sum + r.absent_days, 0),
            sunday: t.sunday_salary,
          };
        }),
      [history, companyId]
    );

    /* Last month, for the "compared with" strip. Only the month immediately
       before this one counts - a gap in the history is not a comparison. */
    const previous = useMemo(() => {
      if (!period || trend.length < 2) return null;
      const before = trend[trend.length - 2];
      const gap = period.year * 12 + period.month - (before.period.year * 12 + before.period.month);
      return gap === 1 ? before : null;
    }, [trend, period]);

    const thisMonth = useMemo(
      () => ({
        staff: rows.length,
        net: totals.net_salary,
        gross: totals.gross_salary,
        absent: rows.reduce((sum, r) => sum + r.absent_days, 0),
      }),
      [rows, totals]
    );

    /* Who came, who left, and whose day it is - all off the master, so it holds
       even for a month nothing has been marked on yet. */
    const people = useMemo(() => {
      if (!period) return null;
      const on = (value) => {
        if (!value) return null;
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? null : d;
      };
      const inMonth = (value) => {
        const d = on(value);
        return !!d && d.getFullYear() === period.year && d.getMonth() + 1 === period.month;
      };
      const sameMonth = (value) => {
        const d = on(value);
        return !!d && d.getMonth() + 1 === period.month;
      };
      const mine = companyId ? employees.filter((e) => e.company_id === companyId) : employees;
      const active = mine.filter((e) => e.active);
      const withDates = active.filter((e) => e.dob || e.joined_on).length;
      return {
        active: active.length,
        inactive: mine.length - active.length,
        withDates,
        missingDates: active.length - withDates,
        /*
         * WHY A LIST IS EMPTY, counted separately.
         *
         * Dinesh added joiners and leavers and the card still read "Nobody
         * new this month" / "Nobody left." Both were true of the DATA and
         * read as a fault in the app:
         *
         *   "Add to payroll" needs only a name and a salary, so a new joiner
         *   can land with NO JOINING DATE - and a list of this month's
         *   joiners is a list of joining dates.
         *
         *   Unticking "active" on the Employees table - the only way out of
         *   the payroll that is on that screen - writes NO LEAVING DATE. So
         *   somebody can be gone from every month to come and still never
         *   appear under "Left this month".
         *
         * The old footnote counted neither: it counted people with NEITHER a
         * birth date NOR a joining date, so somebody with a birthday on file
         * and no joining date was silently missing from two lists and
         * mentioned in none. Nothing is guessed here - the counts are named
         * so the gap can be filled in.
         */
        noJoined: active.filter((e) => !e.joined_on).length,
        noDob: active.filter((e) => !e.dob).length,
        goneNoDate: mine.filter((e) => !e.active && !e.left_on).length,
        joined: active
          .filter((e) => inMonth(e.joined_on))
          .map((e) => ({ ...e, dayOfMonth: on(e.joined_on).getDate() }))
          .sort((a, b) => a.dayOfMonth - b.dayOfMonth),
        left: mine
          .filter((e) => inMonth(e.left_on))
          .map((e) => ({ ...e, dayOfMonth: on(e.left_on).getDate() }))
          .sort((a, b) => a.dayOfMonth - b.dayOfMonth),
        birthdays: active
          .filter((e) => sameMonth(e.dob))
          .map((e) => ({ ...e, dayOfMonth: on(e.dob).getDate(), turning: period.year - on(e.dob).getFullYear() }))
          .sort((a, b) => a.dayOfMonth - b.dayOfMonth),
        // A first month is a joining, not an anniversary - that is the row above.
        anniversaries: active
          .filter((e) => sameMonth(e.joined_on) && on(e.joined_on).getFullYear() < period.year)
          .map((e) => ({
            ...e,
            dayOfMonth: on(e.joined_on).getDate(),
            years: period.year - on(e.joined_on).getFullYear(),
          }))
          .sort((a, b) => a.dayOfMonth - b.dayOfMonth),
      };
    }, [employees, companyId, period]);

    /** Whose day it is on the day the roll call is showing. */
    const todaysDates = useMemo(() => {
      if (!people) return { birthdays: [], anniversaries: [], joined: [] };
      return {
        birthdays: people.birthdays.filter((e) => e.dayOfMonth === shownDay),
        anniversaries: people.anniversaries.filter((e) => e.dayOfMonth === shownDay),
        joined: people.joined.filter((e) => e.dayOfMonth === shownDay),
      };
    }, [people, shownDay]);

    /**
     * The month per person: days actually worked, days lost, hours on the clock,
     * and how often they came in after the usual start or left before the usual
     * finish. The late and early counts need clock times, so they only mean
     * anything for people whose hours are being recorded.
     */
    const monthly = useMemo(() => {
      const standard = shiftOfMonth(period);
      // The month's own grace, so the roll call calls somebody late exactly when
      // the payroll would charge them for it.
      const grace = standard.grace;

      return rows.map((row) => {
        const marks = Object.values(row.attendance || {});
        // The person's own shift, or the month's count disagrees with the
        // list the roll call shows for the same day.
        const shift = shiftTimesFor(row, standard);
        let present = 0;
        let late = 0;
        let early = 0;
        let clocked = 0;
        for (const entry of marks) {
          const code = (typeof entry === 'object' ? entry?.code : entry) || '';
          if (code === 'P' || code === 'WH' || code === 'SP' || code === 'HP') present++;
          if (code === 'HF') present += 0.5;
          const times = typeof entry === 'object' && entry ? entry : {};
          const cameAt = parseTime(times.in_time);
          const leftAt = parseTime(times.out_time);
          if (cameAt !== null || leftAt !== null) clocked++;
          if (!judgedOnTime(code)) continue;
          if (isLateIn(times, { start: shift.in, grace })) late++;
          if (isEarlyOut(times, { end: shift.out, grace })) early++;
        }
        return {
          id: row.employee_id,
          employee_name: row.employee_name,
          company_name: row.company_name,
          present,
          absent: row.absent_days,
          worked: row.worked_minutes || 0,
          clocked,
          late,
          early,
          ot: row.ot_minutes,
        };
      });
    }, [rows]);

    /** How many times each person has been late so far this month. */
    const lateThisMonth = useMemo(() => new Map(monthly.map((m) => [m.id, m.late])), [monthly]);

    /*
     * Recording why somebody was out, and whether it was allowed, FROM HERE.
     *
     * This is the screen somebody is looking at when they find out - the morning
     * roll call - so it is the screen that takes the answer. It writes through
     * the same `setAttendance` the grid uses, which only touches the columns it
     * names, so recording a reason cannot disturb a mark or an hour.
     *
     * Neither field moves a rupee. An approved absence is still an absence; paid
     * time off is CL/SL/PL, which it already was.
     */
    const saveDay = async (person, patch) => {
      if (!onSaveAttendance || locked) return;
      setSaving((n) => n + 1);
      try {
        await onSaveAttendance([{ employee_id: person.id, day: shownDay, ...patch }]);
      } finally {
        setSaving((n) => n - 1);
      }
    };

    /** The same thing for a whole floor at once - one call, one reload. */
    const saveMany = async (entries) => {
      if (!onSaveAttendance || locked || !entries.length) return;
      setSaving((n) => n + 1);
      try {
        await onSaveAttendance(entries);
      } finally {
        setSaving((n) => n - 1);
      }
    };

    /** The same month, added up across everybody. */
    const monthTotalsOf = useMemo(
      () =>
        monthly.reduce(
          (acc, m) => ({
            present: acc.present + m.present,
            absent: acc.absent + m.absent,
            worked: acc.worked + m.worked,
            late: acc.late + m.late,
            early: acc.early + m.early,
          }),
          { present: 0, absent: 0, worked: 0, late: 0, early: 0 }
        ),
      [monthly]
    );

    /* The names worth opening, each list only as long as it has entries. */
    const outliers = useMemo(() => {
      const top = (list, by, keep = (x) => true) =>
        list.filter(keep).sort(by).slice(0, 5);
      const clocked = monthly.filter((m) => m.clocked > 0);
      return {
        mostPresent: top(monthly, (a, b) => b.present - a.present, (m) => m.present > 0),
        mostAbsent: top(monthly, (a, b) => b.absent - a.absent, (m) => m.absent > 0),
        mostHours: top(clocked, (a, b) => b.worked - a.worked, (m) => m.worked > 0),
        leastHours: top(clocked, (a, b) => a.worked - b.worked, (m) => m.worked > 0),
        late: top(monthly, (a, b) => b.late - a.late, (m) => m.late > 0),
        early: top(monthly, (a, b) => b.early - a.early, (m) => m.early > 0),
        short: top(rows, (a, b) => a.ot_minutes - b.ot_minutes, (r) => r.ot_minutes < 0),
        over: top(rows, (a, b) => b.ot_minutes - a.ot_minutes, (r) => r.ot_minutes > 0),
        anyClocked: clocked.length,
      };
    }, [monthly, rows]);

    /**
     * What has to be paid over, and roughly when. The dates are the ordinary
     * ones for a Gujarat employer - PF and ESI by the 15th of the following
     * month, Gujarat PT by the 15th - and they are stated as a reminder, not as
     * advice: the note under the list says to check them.
     */
    const filings = useMemo(() => {
      if (!period) return [];
      const next = period.month === 12
        ? { year: period.year + 1, month: 1 }
        : { year: period.year, month: period.month + 1 };
      const by = (day) => `${day} ${MONTHS[next.month - 1].slice(0, 3)} ${next.year}`;
      return [
        { label: 'PF', note: 'employee + employer share', due: by(15) },
        { label: 'ESI', note: 'employee + employer share', due: by(15) },
      { label: 'Professional tax', note: 'per company', due: by(15) },
      ];
    }, [period, totals]);

  /*
   * The six figures somebody opens this page to see, each a tile of its own
   * hue. Every one is a figure already computed below - this reads them, it
   * works nothing out - and every one opens where it came from.
   *
   * `pct` is "of the staff on screen", so the six read against one
   * denominator. A month with nothing marked shows a dash rather than 0%,
   * because "nobody has filled this in" is not "nobody came in".
   */
  /*
   * Last month, for the two tiles that compare. Only the month immediately
   * before this one counts - a gap in the history is not a comparison - and
   * its attendance goes through the same `attendancePercent` as everything
   * else, so the arrow and the figure beside it cannot disagree.
   */
  const was = useMemo(() => {
    if (!previous) return null;
    const entry = history.find((h) => h.period?.id === previous.period?.id);
    if (!entry) return null;
    const own = companyId ? entry.rows.filter((r) => r.company_id === companyId) : entry.rows;
    return { staff: own.length, rate: attendancePercent(own) };
  }, [previous, history, companyId]);

  /*
   * The trend, in whichever of the three readings is asked for. One figure,
   * three ways of cutting it - never three different figures.
   */
  /*
   * THE WINDOW, DAY BY DAY: the last 7, 30 or 90 days and the same number
   * before them. Each day is `classifyDay` - the roll call's own rule - over
   * the people on screen in that day's own month, so it can reach back into
   * the months the trend already loaded. A month that is not loaded, or a day
   * nothing is marked on, is NOT KNOWN: a gap, never a nought.
   */
  const series = useMemo(() => {
    if (!period || !payroll) return null;
    const narrow = (list) =>
      (list || [])
        .filter((row) => !companyId || row.company_id === companyId)
        .filter((row) => !dept || ((row.department || '').trim() || 'Not set') === dept);
    const months = new Map();
    for (const h of history) {
      if (h?.period) months.set(`${h.period.year}-${h.period.month}`, { period: h.period, rows: narrow(h.rows) });
    }
    months.set(`${period.year}-${period.month}`, { period, rows });
    /* Ends on the day the roll call shows - but never after today, so a
       window does not count days that have not happened. */
    let end = new Date(period.year, period.month - 1, shownDay);
    const today = new Date();
    const todayDate = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    const monthStart = new Date(period.year, period.month - 1, 1);
    if (end > todayDate && todayDate >= monthStart) end = todayDate;
    const points = windowDates(end, win).map((d) => {
      const m = months.get(`${d.year}-${d.month}`);
      const base = {
        ...d,
        label: `${d.day} ${MONTHS[d.month - 1].slice(0, 3)}`,
        current: d.year === period.year && d.month === period.month,
        known: false,
      };
      if (!m || !m.rows.length) return base;
      const r = classifyDay(m.rows, m.period, d.day);
      if (!r.people || r.unmarked.length === r.people) return base;
      return {
        ...base,
        known: true,
        rate: r.rateValue,
        present: r.present.length,
        absent: r.absent.length,
        leave: r.leave.length,
        late: r.late.length,
        early: r.early.length,
        overtime: r.overtime.length,
        short: r.short.length,
        unmarked: r.unmarked.length,
        overtimeMinutes: r.overtime.reduce((n, p) => n + (p.minutes || 0), 0),
        note: `${r.present.length} in, ${r.absent.length} absent`,
      };
    });
    return { current: points.slice(win), before: points.slice(0, win) };
  }, [period, payroll, history, rows, shownDay, win, companyId, dept]);

  const trendPoints = useMemo(() => {
    if (trendBy === 'monthly') {
      return history.map((h) => {
        const own = companyId ? h.rows.filter((r) => r.company_id === companyId) : h.rows;
        return {
          label: `${MONTHS[h.period.month - 1].slice(0, 3)} ${String(h.period.year).slice(2)}`,
          value: attendancePercent(own),
          periodId: h.period.id,
          note: `${own.length} staff`,
        };
      });
    }
    if (trendBy === 'company') {
      return companies.map((c) => ({
        label: c.name.split(' ').slice(0, 2).join(' '),
        value: attendancePercent(c.rows),
        note: `${c.totals.count} staff`,
      }));
    }
    /* Daily: this month, day by day. A day nobody marked is null, which the
       chart draws as a gap rather than as a zero. */
    if (series) {
      /* Only a day of the month on screen can move the roll call to it. */
      return series.current.map((p, i) => ({
        label: p.label,
        value: p.known ? p.rate : null,
        day: p.current ? p.day : null,
        note: p.known ? p.note : 'nothing marked',
        compare: series.before[i]?.known ? series.before[i].rate : null,
      }));
    }
    return daily.map((d) => ({
      label: String(d.day),
      value: d.rate,
      day: d.day,
      note: d.marked ? `${d.present} in, ${d.absent} absent` : 'nothing marked',
    }));
  }, [trendBy, daily, history, companies, companyId, series]);


    /*
     * NOBODY IS TOLD TO PRESS A BUTTON THEY HAVE NOT GOT.
     *
     * A month belongs to the salary sheet and the attendance grid. The front
     * desk has neither, so "Use New month above to start one" was a dead end
     * on the screen their app opens on - an instruction they cannot follow,
     * about a thing they do not need. And a login that marks attendance but
     * does not see pay has a month open; what it has not got is the figures,
     * which is a different sentence.
     */
    if (!period || !payroll) {
      if (!mayUse('salary') && !mayUse('attendance')) {
        return (
          <p className="card muted">
            This login does not cover the salary sheet or attendance, so there is no month to
            show here. <strong>Front office</strong> has today&apos;s visitors, couriers and the
            housekeeping round.
          </p>
        );
      }
      if (period && !mayUse('salary')) {
        return (
          <p className="card muted">
            This login does not cover the salary sheet, so the month&apos;s figures are not shown
            here. <strong>Attendance</strong> is where the marking is done.
          </p>
        );
      }
      return (
        <p className="card muted">
          No month is open yet. Use <strong>New month</strong> above to start one.
        </p>
      );
    }

    /** The first few names behind a count, so the line says who as well as how many. */
    const naming = (list, get = (x) => x.name) => {
      const names = list.slice(0, 3).map(get).filter(Boolean);
      if (!names.length) return '';
      const more = list.length - names.length;
      return ` — ${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
    };

    const unmarkedPeople = rows.filter((row) => {
      const marked = Object.values(row.attendance || {}).filter(
        (e) => ((typeof e === 'object' ? e?.code : e) || '') !== ''
      ).length;
      return marked === 0;
    });

    const alerts = [
      /*
       * FIRST, because everything under it is counted from attendance that
       * this chain delivers. Dinesh: "abhi pura kam live log k upar depend he
       * ... usi attendance k hisab se salary gini jayegi". A feed that has
       * quietly stopped is found at month end otherwise, by which time nobody
       * remembers which days were real.
       */
      ...(feed?.concerns || []).map((c) => ({
        key: `feed:${c.key}`,
        tone: c.tone,
        text: c.text,
        go: c.go,
      })),
      money.pendingCount > 0 && {
        key: 'pending',
        tone: 'warn',
        text: `${money.pendingCount} ${money.pendingCount === 1 ? 'salary' : 'salaries'} still to pay`,
        go: 'sheet',
      },
      sunday.unpaidCount > 0 && {
        key: 'sunday',
        tone: 'warn',
        text: `${sunday.unpaidCount} Sunday payments still to make`,
        go: 'attendance',
      },
      unmarkedPeople.length > 0 &&
        unmarkedPeople.length === rows.length && {
          key: 'no-attendance',
          tone: 'warn',
          text:
            'No attendance for this month yet — import the punch machine\u2019s file from Reports, ' +
            'or mark the grid by hand. Until then the salary is a full month for everybody.',
          go: 'reports',
        },
      unmarkedPeople.length > 0 &&
        unmarkedPeople.length < rows.length && {
          key: 'unmarked',
          tone: 'warn',
          text: `${unmarkedPeople.length} people have no attendance marked at all${naming(
            unmarkedPeople,
            (r) => r.employee_name
          )}`,
          go: 'attendance',
        },
      attendance?.blank > 0 &&
        unmarkedPeople.length === 0 && {
          key: 'blank',
          tone: 'warn',
          text: `${attendance.blank} days across the month have no mark`,
          go: 'attendance',
        },
      overLeave.length > 0 && {
        key: 'leave',
        tone: 'bad',
        text: `${overLeave.length} over their leave entitlement — those days should be unpaid${naming(overLeave)}`,
        go: 'leave',
      },
      statutory?.pf.missing > 0 && {
        key: 'uan',
        tone: 'bad',
        text: `${statutory.pf.missing} on PF have no UAN — the return cannot go up without one${naming(
          statutory.pf.rows.filter((r) => r.missing?.includes('UAN')),
          (r) => r.name
        )}`,
        go: 'reports',
      },
      statutory?.esi.missing > 0 && {
        key: 'esic',
        tone: 'bad',
        text: `${statutory.esi.missing} on ESI have no ESIC number${naming(
          statutory.esi.rows.filter((r) => r.missing?.length),
          (r) => r.name
        )}`,
        go: 'reports',
      },
    /*
     * Clocked in and never clocked out. The hours for that day cannot be
     * worked out at all until somebody says when they left, so it is not a
     * tidiness problem - it is a day with no pay attached to it.
     */
    roll.noClockOut.length > 0 && {
      key: 'clockout',
      tone: 'warn',
      text: `${roll.noClockOut.length} clocked in on ${shownDay} ${MONTHS[period.month - 1]} and never clocked out${naming(
        roll.noClockOut,
        (p) => p.employee_name
      )}`,
      go: 'time',
    },
    /*
     * The uniform walk, half done. Nobody looked is NOT "they turned up
     * wrong" - that is the whole reason the column is three-state - so this
     * counts the not-looked-at rather than the offenders.
     */
    roll.atWork.length > 0 && roll.uniformChecked < roll.atWork.length && {
      key: 'uniform',
      tone: 'muted',
      text: `${roll.atWork.length - roll.uniformChecked} of ${roll.atWork.length} at work on ${shownDay} ${
        MONTHS[period.month - 1]
      } have not been checked for uniform`,
      go: 'attendance',
    },
    /*
     * The desk's own flags, on the one list the office reads every morning.
     * The areas are named, because "2 flagged" sends somebody to another
     * screen to find out which.
     */
    desk && desk.flags > 0 && {
      key: 'fo-flags',
      tone: 'warn',
      text: `${desk.flags} area${desk.flags === 1 ? '' : 's'} flagged at the front desk on ${shownDay} ${
        MONTHS[period.month - 1]
      } — ${desk.flagged.slice(0, 3).map((f) => f.area.name).join(', ')}${
        desk.flagged.length > 3 ? ` and ${desk.flagged.length - 3} more` : ''
      }`,
      go: 'frontoffice',
    },
    /*
     * Not checked is NOT clean - the whole reason that module counts three
     * figures. A morning nobody walked is worth saying out loud, quietly.
     */
    desk && deskUsed && desk.not_checked > 0 && desk.clean + desk.flags > 0 && {
      key: 'fo-unchecked',
      tone: 'muted',
      text: `${desk.not_checked} area${desk.not_checked === 1 ? '' : 's'} at the front desk were not checked on ${
        shownDay
      } ${MONTHS[period.month - 1]}`,
      go: 'frontoffice',
    },
    desk && desk.still_in > 0 && {
      key: 'fo-in',
      tone: 'muted',
      text: `${desk.still_in} visitor${desk.still_in === 1 ? '' : 's'} have not been signed out`,
      go: 'frontoffice',
    },
    /*
     * A parcel in the drawer is somebody's post sitting unopened. It
     * ignores the day on screen on purpose - one from Tuesday is still
     * undelivered on Friday, and an alert that empties at midnight is an
     * alert nobody works.
     */
    frontOffice?.pending_courier > 0 && {
      key: 'fo-courier',
      tone: 'warn',
      text: `${frontOffice.pending_courier} courier parcel${
        frontOffice.pending_courier === 1 ? '' : 's'
      } received and not yet handed over`,
      go: 'frontoffice',
    },
    money.holdCount > 0 && {
      key: 'hold',
      tone: 'warn',
      text: `${money.holdCount} on hold${naming(
        rows.filter((r) => r.status === 'hold'),
        (r) => r.employee_name
      )}`,
      go: 'sheet',
    },
  ].filter(Boolean);

  /*
   * Only the lines waiting on a decision. The digest also carries the month's
   * unpaid salaries and missing UANs, which the "Needs attention" list below
   * already says - and two cards repeating each other is how a dashboard stops
   * being read.
   */
  /*
   * Everything except the payroll lines, which the "Needs attention" list
   * below already says - two cards repeating each other is how a dashboard
   * stops being read.
   *
   * It used to keep ONLY `kind === 'queue'`, which silently threw away every
   * `dates` line: probation finished and nobody has confirmed it, a document
   * already expired, an appraisal past its date. All of them were computed,
   * sent to this page, and dropped on the floor.
   */
  const queues = (waiting?.items || []).filter((item) => item.kind !== 'payroll');

  const now = new Date();
  // Nothing at all on this day is a different thing from a day with a few gaps
  // in it: naming seventy-four people who have no mark is noise, and the useful
  // answer is where attendance comes from in the first place.
  const nothingMarked = rows.length > 0 && roll.unmarked.length === rows.length;
  const monthHasToday = now.getFullYear() === period.year && now.getMonth() + 1 === period.month;
  const isToday = monthHasToday && now.getDate() === shownDay;

  /*
   * The five figures somebody opens this page to see. Everything below is the
   * detail behind one of them, so they sit on their own band at the top rather
   * than being found halfway down a card.
   *
   * Each one is a figure already computed below - this reads them, it does not
   * work anything out - and each one opens where it came from.
   */
  // The same figure the By company table prints, over whatever is on screen -
  // days present out of days that carry any mark. A month with nothing marked
  // reads as a dash, never 100%.
  const attendedRate = presentRate(rows);
  const pct = (n) => (rows.length ? `${Math.round((n / rows.length) * 1000) / 10}% of staff` : '');
  /*
   * NINE TILES, THE BRIEF'S NINE, and every one but the headcount OPENS ITS
   * OWN LIST: it sets the roll call's chip and scrolls to it, rather than
   * leaving for another tab where the people behind the figure are not shown.
   * They are the roll call's own buckets for the day on screen, so a tile and
   * the table under it cannot disagree. A day nothing is marked on reads as a
   * dash, never nought - "0 absent" would be a claim about a day nobody saw.
   */
  const dayWord = isToday ? ' today' : '';
  const unknown = nothingMarked ? '—' : null;
  const kpis = [
    {
      key: 'staff',
      icon: 'people',
      tile: 't1',
      label: 'Total employees',
      value: rows.length,
      caption: dept || `${companies.length} ${companies.length === 1 ? 'company' : 'companies'}`,
      delta: was && !dept ? rows.length - was.staff : null,
      to: 'employees',
    },
    { key: 'present', icon: 'attendance', tile: 't2', label: `Present${dayWord}`, value: unknown ?? roll.present.length, caption: nothingMarked ? 'nothing marked for this day' : pct(roll.present.length), roll: 'present' },
    { key: 'absent', icon: 'alert', tile: 't3', label: `Absent${dayWord}`, value: unknown ?? roll.absent.length, caption: nothingMarked ? '' : pct(roll.absent.length), roll: 'absent' },
    { key: 'leave', icon: 'calendar', tile: 't6', label: `On leave${dayWord}`, value: unknown ?? roll.leave.length, caption: nothingMarked ? '' : pct(roll.leave.length), roll: 'leave' },
    { key: 'late', icon: 'clock', tile: 't4', label: 'Late arrivals', value: unknown ?? roll.late.length, caption: nothingMarked ? '' : pct(roll.late.length), roll: 'late' },
    { key: 'early', icon: 'clock', tile: 't4', label: 'Early leaving', value: unknown ?? roll.early.length, caption: nothingMarked ? '' : pct(roll.early.length), roll: 'early' },
    { key: 'overtime', icon: 'clock', tile: 't5', label: 'Overtime', value: unknown ?? roll.overtime.length, caption: nothingMarked ? '' : pct(roll.overtime.length), roll: 'overtime' },
    { key: 'short', icon: 'clock', tile: 't4', label: 'Short hours', value: unknown ?? roll.short.length, caption: nothingMarked ? '' : pct(roll.short.length), roll: 'short' },
    { key: 'unmarked', icon: 'calendar', tile: 't3', label: 'Not marked', value: roll.unmarked.length, caption: pct(roll.unmarked.length), roll: 'unmarked' },
  ];

  /*
   * Each tile's line over the window, and how far its daily average moved
   * against the window before. The staff tile keeps its headcount against last
   * month instead - a headcount does not have a "per day".
   */
  for (const k of kpis) {
    if (!k.roll || !series) continue;
    k.spark = series.current.map((p) => (p.known ? p[k.key] : null));
    const change = changeOf(series.current, series.before, k.key);
    k.chip = change === null ? null : { change, tone: chipTone(k.key, change) };
  }

  /*
   * WHAT STANDS OUT - a few lines picked out of figures already on this page,
   * each one saying where it came from. It assembles; it works nothing out
   * that a tile or a list below does not already show.
   */
  const standsOut = (() => {
    const out = [];
    if (!series) return out;
    const { best, worst } = bestAndWorst(series.current);
    const windowWords = `the last ${win} days`;
    if (best) {
      out.push({
        key: 'best',
        tone: 'good',
        icon: 'attendance',
        text: `Best day: ${best.label}, ${Math.round(best.rate)}% attendance`,
        day: best.current ? best.day : null,
      });
    }
    if (worst && best && worst.label !== best.label) {
      out.push({
        key: 'worst',
        tone: 'bad',
        icon: 'alert',
        text: `Lowest day: ${worst.label}, ${Math.round(worst.rate)}% attendance`,
        day: worst.current ? worst.day : null,
      });
    }
    for (const [key, word] of [['late', 'Late arrivals'], ['absent', 'Absences']]) {
      const change = changeOf(series.current, series.before, key);
      if (change === null || Math.abs(change) < 5) continue;
      out.push({
        key: `chg-${key}`,
        tone: chipTone(key, change),
        icon: key === 'late' ? 'clock' : 'people',
        text: `${word} ${change > 0 ? 'up' : 'down'} ${Math.abs(change)}% a day against the ${win} days before`,
        roll: key,
      });
    }
    const mostLate = [...monthly].sort((a, b) => b.late - a.late)[0];
    if (mostLate && mostLate.late >= 3) {
      out.push({
        key: 'most-late',
        tone: 'bad',
        icon: 'clock',
        text: `${mostLate.employee_name} late ${mostLate.late} times this month`,
        roll: 'late',
      });
    }
    if (overLeave.length > 0) {
      out.push({
        key: 'leave',
        tone: 'bad',
        icon: 'calendar',
        text: `${overLeave.length} over their leave entitlement`,
        go: 'leave',
      });
    }
    const otMinutes = totalOf(series.current, 'overtimeMinutes');
    if (otMinutes > 0) {
      out.push({
        key: 'ot',
        tone: 'flat',
        icon: 'clock',
        text: `${formatDuration(otMinutes)} of overtime across ${windowWords}`,
        roll: 'overtime',
      });
    }
    return out;
  })();

  const actionGroups = actionCenter(alerts, queues);

  /*
   * Every card opens the tab it is about, clicked anywhere on it.
   *
   * One listener on the page rather than a handler per card, and the card
   * stays a <div>: these hold buttons, lists, a table and a set of bars, and a
   * button inside a button is invalid HTML that stops the inner one working.
   * So anything that started on a control of its own is left alone - that
   * control has its own job, usually a more specific one - and dragging out a
   * selection to copy a figure is not a click either.
   *
   * Each card also keeps its own "open" button, which is what a keyboard
   * reaches; clicking the card is the mouse shortcut on top of it.
   */
  const openCard = (e) => {
    if (e.target.closest('button, a, input, select, textarea, label')) return;
    if (window.getSelection?.()?.toString()) return;
    const card = e.target.closest('.card[data-go]');
    if (card?.dataset.go) onGo(card.dataset.go);
  };

  return (
    <section className="stack dashboard" onClick={openCard}>
      <div className="dash-filters">
        <span className="dash-day">
          <Glyph name="calendar" size={14} /> {weekday(period.year, period.month, shownDay)} {shownDay}{' '}
          {MONTHS[period.month - 1]} {period.year}
          {isToday ? <span className="pill">today</span> : null}
        </span>
        <label className="dash-filter">
          Department
          <select value={dept} onChange={(e) => setDept(e.target.value)}>
            <option value="">All departments</option>
            {deptOptions.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </label>
        {dept ? (
          <button className="ghost tiny" onClick={() => setDept('')}>clear</button>
        ) : null}
        <span className="time-seg dash-window" role="group" aria-label="Window">
          {WINDOWS.map((n) => (
            <button
              key={n}
              className={win === n ? 'on' : undefined}
              onClick={() => setWin(n)}
              title={`The tiles' lines and the daily chart cover the last ${n} days`}
            >
              {n}D
            </button>
          ))}
        </span>
        <span className="muted small">
          {rows.length} staff{dept ? ` in ${dept}` : ''}
          {companyName ? ` · ${companyName}` : ''} — every figure below follows these filters
        </span>
      </div>

      <CelebrationBoard periods={periods} employees={employees} companyId={companyId} mayUse={mayUse} />

      <div className="kpi-band">
        {kpis.map((k) => (
          <button
            key={k.key}
            className={`kpi ${k.tile}${k.roll && bucket === k.roll ? ' on' : ''}`}
            onClick={() => (k.roll ? openRoll(k.roll) : onGo(k.to))}
            title={k.roll ? 'Show these people on the attendance list below' : `Open ${k.to}`}
          >
            <span className="kpi-head">
              <span className="kpi-icon">
                <Glyph name={k.icon} />
              </span>
              <span className="kpi-label">{k.label}</span>
            </span>
            <span className="kpi-body">
              <span className="kpi-valrow">
                <span className="kpi-value">{k.value}</span>
                {k.chip ? (
                  <span
                    className={`kpi-chip ${k.chip.tone}`}
                    title={`Average a day over the last ${win} days, against the ${win} days before`}
                  >
                    {k.chip.change > 0 ? '↗' : k.chip.change < 0 ? '↘' : '→'} {Math.abs(k.chip.change)}%
                  </span>
                ) : null}
              </span>
              <span className="kpi-caption">
                {k.caption}
                {/* Only when there IS a month before to compare against -
                    "0% vs last month" on a first month is a made-up zero. */}
                {k.delta !== null && k.delta !== undefined ? (
                  <span
                    className={`kpi-delta ${k.delta > 0 ? 'up' : k.delta < 0 ? 'down' : 'flat'}`}
                  >
                    {' '}
                    {k.delta > 0 ? '▲' : k.delta < 0 ? '▼' : '='} {Math.abs(k.delta)}
                    {k.deltaUnit ? ` ${k.deltaUnit}` : ''} vs last month
                  </span>
                ) : null}
              </span>
            </span>
            {k.spark ? <Sparkline values={k.spark} /> : null}
          </button>
        ))}
      </div>

      <div className="dash-hero">
        <div className="pcard">
          <div className="pcard-head">
            <Glyph name="bars" size={16} />
            Attendance trend
            <span className="spacer" />
            {[['daily', 'Daily'], ['monthly', 'Monthly'], ['company', 'Company']].map(([key, label]) => (
              <button
                key={key}
                className={trendBy === key ? 'on' : undefined}
                onClick={() => setTrendBy(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="pcard-body">
            {/*
              * Three readings of one figure, never three figures. Daily is
              * this month day by day, monthly is the last few months, and
              * company is each company's own rate - all from
              * `attendancePercent`, so no two of them can disagree.
              */}
            <LineChart
              points={trendPoints}
              compare={trendBy === 'daily' && series}
              onPoint={(p) => {
                if (trendBy === 'daily' && p.day) setDay(p.day);
                if (trendBy === 'monthly' && p.periodId && onPeriod) onPeriod(p.periodId);
              }}
            />
            {trendBy === 'daily' && series ? (
              <p className="chart-key muted small">
                <span className="key-now" /> the last {win} days
                <span className="key-was" /> the {win} days before
                <span> · a gap is a day nothing was marked</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="pcard stands-out">
          <div className="pcard-head">
            <Glyph name="alert" size={16} />
            What stands out
          </div>
          <div className="pcard-body">
            {standsOut.length ? (
              <ul className="so-list">
                {standsOut.map((item) => (
                  <li key={item.key}>
                    <button
                      className={`so-item ${item.tone}`}
                      onClick={() => {
                        if (item.day) setDay(item.day);
                        if (item.roll) openRoll(item.roll);
                        else if (item.go) onGo(item.go);
                      }}
                    >
                      <span className="so-icon">
                        <Glyph name={item.icon} size={14} />
                      </span>
                      <span>{item.text}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">
                Nothing stands out yet. Once a few days are marked, the best and lowest days and
                anything that has moved show here.
              </p>
            )}
          </div>
        </div>
      </div>

      <div className={`dash-3${departments.length > 1 ? ' two' : ' one'}`}>

        <div className="pcard">
          <div className="pcard-head">
            <Glyph name="people" size={16} />
            Company wise attendance
          </div>
          <div className="pcard-body">
            <Donut
              slices={companies.map((c, i) => ({
                label: c.name,
                /* Sized by HEADCOUNT, labelled with its own rate - a company
                   of four and a company of forty are not the same slice. */
                weight: c.totals.count,
                text: presentRate(c.rows),
                colour: `var(--viz-s${(i % 4) + 1})`,
              }))}
              middle={attendedRate === '-' ? '—' : attendedRate}
              caption="overall"
            />
          </div>
        </div>

        {departments.length > 1 && (
          <div className="pcard">
            <div className="pcard-head">
              <Glyph name="building" size={16} />
              By department
            </div>
            <div className="pcard-body">
              <BarRows
                rows={departments.map((d) => ({
                  label: d.name,
                  value: d.count,
                  text: `${d.count}`,
                  rate: d.rate,
                }))}
                note={(r) => `${r.rate} attendance`}
              />
            </div>
          </div>
        )}
      </div>

      <ActionCenter groups={actionGroups} onGo={onGo} narrowed={Boolean(dept || companyId)} />


      <div className="card roll-call" data-go="attendance">
        <h2 className="roll-head">
          <span className="roll-title">{isToday ? 'Today\u2019s attendance' : 'Attendance'}</span>
          <button
            className="ghost"
            disabled={shownDay <= 1}
            onClick={() => setDay(shownDay - 1)}
            title="The day before"
          >
            ‹
          </button>
          <span>
            {weekday(period.year, period.month, shownDay)} {shownDay}{' '}
            {MONTHS[period.month - 1]} {period.year}
            {isToday && <span className="pill"> today</span>}
            {isSunday(period.year, period.month, shownDay) && <span className="pill"> Sunday</span>}
          </span>
          <button
            className="ghost"
            disabled={shownDay >= monthLength}
            onClick={() => setDay(shownDay + 1)}
            title="The day after"
          >
            ›
          </button>
          {day !== null && day !== defaultDay && (
            <button className="ghost tiny" onClick={() => setDay(null)}>
              {monthHasToday ? 'back to today' : 'back to the latest day'}
            </button>
          )}
          {companyName && <span className="muted small">{companyName}</span>}
          <span className="grow" />
          <button className="ghost tiny" onClick={() => onGo('attendance')}>
            mark attendance
          </button>
        </h2>

        {(todaysDates.birthdays.length ||
          todaysDates.anniversaries.length ||
          todaysDates.joined.length) > 0 && (
          <p className="celebrate">
            {todaysDates.birthdays.map((e) => (
              <span key={`b${e.id}`} className="celebrate-item">
                🎂 <strong>{e.name}</strong>
                {e.turning > 0 && <span className="muted"> turns {e.turning}</span>}
              </span>
            ))}
            {todaysDates.anniversaries.map((e) => (
              <span key={`a${e.id}`} className="celebrate-item">
                🎉 <strong>{e.name}</strong>
                <span className="muted"> {e.years} year{e.years === 1 ? '' : 's'} today</span>
              </span>
            ))}
            {todaysDates.joined.map((e) => (
              <span key={`j${e.id}`} className="celebrate-item">
                👋 <strong>{e.name}</strong>
                <span className="muted"> joined today</span>
              </span>
            ))}
          </p>
        )}

        {/*
          * On the staff, and how many of them this day accounts for.
          *
          * The seven buckets below are exhaustive and exclusive - the
          * classification is one if/else chain - so they add to the headcount
          * exactly. They did NOT all used to be here: `holiday` and `sunday`
          * were counted and shown NOWHERE, so on a Sunday or a festival every
          * figure on this card read 0 and the bar was empty, as though the day
          * had not happened. `accounted` is the arithmetic said out loud.
          */}
        {/*
          * The seven buckets are exhaustive and exclusive - the classification
          * above is one if/else chain - so they add to the headcount exactly.
          * Two of them used to be counted and shown NOWHERE: on a Sunday or a
          * festival every figure here read 0 and the bar was empty, as though
          * the day had not happened. They appear only on a day that has any,
          * so an ordinary Tuesday is not given two permanent zeroes.
          *
          * The staff count, the month's hours, the attendance rate and the
          * pending count are NOT repeated here - they are the band at the top
          * of the page, and two cards saying the same thing is how a dashboard
          * stops being read. "Hours today" is a different figure from the
          * band's month, and says so.
          */}
        {/*
          * Two rows, not thirteen figures left to wrap wherever they land.
          *
          * The first is WHO: seven buckets that are exhaustive and exclusive,
          * so they add to the headcount exactly, plus the day's attendance.
          * The second is HOW THE DAY WENT for the people who were in. One
          * row of thirteen wrapped into eleven and two, and the orphaned two
          * read as a broken grid rather than a continuation.
          *
          * `holiday` and `sunday` appear only on a day that has any - an
          * ordinary Tuesday is not given two permanent zeroes - and they used
          * to be counted and drawn NOWHERE, so a weekly off showed every
          * figure here as 0 as though the day had not happened.
          */}
        {/*
          * Only what the tiles above do NOT carry. Present, absent, leave,
          * late, early, overtime, short and not marked are the band at the
          * top of the page and the chips below; printing them a third time
          * here is how a dashboard stops being read.
          */}
        <div className="stat-row roll-extra">
          <Stat label="Half day" value={roll.halfDay.length} plain go={onGo} to="attendance" />
          {roll.holiday.length > 0 && (
            <Stat label="Holiday" value={roll.holiday.length} plain go={onGo} to="attendance" />
          )}
          {roll.sunday.length > 0 && (
            <Stat label="Weekly off" value={roll.sunday.length} plain go={onGo} to="attendance" />
          )}
          {/*
            * Out of the people who were EXPECTED, not out of the staff list -
            * a weekly off and a paid holiday are in neither half. The report's
            * own function, so this figure and Reports cannot disagree.
            */}
          <Stat label="Attendance" value={roll.rate} plain go={onGo} to="reports" />
          <Stat label="Out of uniform" value={roll.outOfUniform.length} plain />
          <Stat
            label="Hours today"
            value={roll.workedMinutes ? formatDuration(roll.workedMinutes) : '—'}
            plain
            go={onGo}
            to="time"
          />
        </div>

        <SegBar
          parts={[
            { label: 'Present', value: roll.present.length, tone: 'present' },
            { label: 'Half day', value: roll.halfDay.length, tone: 'half' },
            { label: 'On leave', value: roll.leave.length, tone: 'leave' },
            { label: 'Holiday', value: roll.holiday.length, tone: 'leave' },
            { label: 'Weekly off', value: roll.sunday.length, tone: 'none' },
            { label: 'Absent', value: roll.absent.length, tone: 'absent' },
            { label: 'Not marked', value: roll.unmarked.length, tone: 'none' },
          ]}
          unit=" people"
        />

        {nothingMarked ? (
          <div className="nothing-yet">
            <p>
              <strong>No attendance has come in for this day yet.</strong> Nothing here is
              guessed — every figure above is counted off the marks and clock times against
              each person, so until one of these happens the day is simply blank.
            </p>
            <div className="button-row">
              {/* Straight to the importers, not just to the Reports tab -
                  they sit behind a fold a third of the way down it. */}
              <button className="primary" onClick={() => onGo('reports', 'import')}>
                Import the punch machine's file
              </button>
              <button onClick={() => onGo('attendance')}>Mark attendance by hand</button>
              <button onClick={() => onGo('time')}>Type in and out times</button>
            </div>
            <p className="muted small">
              <strong>Reports → Attendance machine</strong> takes the eSSL or ZKTeco export
              and turns it into present, absent, half day and short hours for every person and
              every day in it — that is the one to use for a whole month at once.{' '}
              <strong>Attendance</strong> is the grid, with <em>Mark everyone Present</em> for
              a quick start. <strong>Time</strong> is for typing in, lunch and out by hand.
            </p>
          </div>
        ) : (
          <>
        <>
            {/*
              * THE GOOD DAY IS A LINE, NOT AN EMPTY SCREEN.
              *
              * This used to stand INSTEAD of the table, so on a day when
              * everybody turned up there were no chips, no search and no way
              * to ask who was absent - the one list Dinesh asks for vanished
              * exactly when it was quickest to check. It is a sentence above
              * the table now, and the table stays.
              */}
            {needsLooking.length === 0 ? (
              <p className="muted small">
                Everybody on the list is at work, on time, and nobody is short of hours.
              </p>
            ) : null}

            {/* One list, narrowed - "Late coming 3" IS the late list. */}
            <div className="chips roll-chips">
              {buckets.map(([key, label, count]) => (
                <button
                  key={key}
                  className={`chip ${bucket === key ? 'active' : ''}${count === 0 ? ' chip-none' : ''}`}
                  /* Deliberately NOT disabled at nought. "Absent 0" is an
                     answer somebody wants to see said out loud, and a chip
                     that cannot be pressed never says it. */
                  onClick={() => setBucket(key)}
                >
                  {label} <span className="muted">{count}</span>
                </button>
              ))}
            </div>

            <div className="roll-tools">
              <input
                className="search"
                data-page-search="own"
                placeholder="Name, code, department or company"
                value={find}
                onChange={(e) => setFind(e.target.value)}
              />
              <select value={regCompany} onChange={(e) => setRegCompany(e.target.value)}>
                <option value="">All companies</option>
                {[...new Set(needsLooking.map((p) => p.company_name).filter(Boolean))].sort().map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              {find ? (
                <span className="muted small">
                  {listed.length} of {needsLooking.length}{' '}
                  <button className="link" onClick={() => setFind('')}>clear</button>
                </span>
              ) : null}
              <button
                className="ghost"
                disabled={!listed.length}
                onClick={() => exportRegister(listed, period, shownDay)}
                title="Opens in Excel"
              >
                Export (CSV)
              </button>
            </div>

            <div className="table-wrap">
            <table className="sheet roll-table">
              <thead>
                <tr>
                  <Th sort={sort} setSort={setSort} by="name" className="sticky-name">Name</Th>
                  <Th sort={sort} setSort={setSort} by="mark">Status</Th>
                  <th className="what-cell">What</th>
                  {bucket === 'late' ? (
                    <Th sort={sort} setSort={setSort} by="lateBy" className="num">Late this month</Th>
                  ) : null}
                  <th>In</th>
                  <th>Out</th>
                  <Th sort={sort} setSort={setSort} by="hours" className="num">Hours</Th>
                  <th className="why-cell">Why</th>
                  <th>Allowed?</th>
                  <Th sort={sort} setSort={setSort} by="department">Department</Th>
                  <Th sort={sort} setSort={setSort} by="company">Company</Th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shownRows.map((p) => (
                  <tr key={p.id} className={`r${p.rank}`}>
                    {/*
                      * THE EMPLOYEE CODE IS NOT PRINTED UNDER THE NAME.
                      * Dinesh: *"employee id nikal do na"*. The roll call is
                      * read down the names; a code under every one of them
                      * doubled the height of the cell for a figure nobody is
                      * looking for there. It rides on the title instead, so
                      * it is one hover away rather than gone.
                      */}
                    <td
                      className="sticky-name"
                      title={p.employee_code ? `${p.employee_name} · ${p.employee_code}` : p.employee_name}
                    >
                      {p.employee_name}
                    </td>
                    {/*
                      * The MARK, in words. "What" beside it is why somebody is
                      * on this list, which is a different question - a person
                      * can be Present and also an hour short.
                      */}
                    <td className="small">
                      {p.code ? (
                        <span className={`mark-pill code-${p.code}`}>
                          {ATTENDANCE_CODES[p.code]?.label || p.code}
                        </span>
                      ) : (
                        <span className="muted">not marked</span>
                      )}
                    </td>
                    <td className="what-cell">
                      {p.reasons.map((r, i) => (
                        <span key={i} className="why">
                          {r.what}
                          {r.when ? <span className="muted"> at {r.when}</span> : null}
                        </span>
                      ))}
                    </td>
                    {bucket === 'late' ? (
                      <td className="num">
                        {lateThisMonth.get(p.id) ? (
                          <span className={lateThisMonth.get(p.id) > 3 ? 'overdue' : undefined}>
                            {lateThisMonth.get(p.id)}×
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                    ) : null}
                    <td>{p.in_time || <span className="muted">—</span>}</td>
                    <td>{p.out_time || <span className="muted">—</span>}</td>
                    {/* What the clock says they actually worked. A day nobody
                        clocked is a dash, never 0h - "not known" is not
                        "stayed for none of it". */}
                    <td className="num">
                      {p.workedMinutes === null ? (
                        <span className="muted">—</span>
                      ) : (
                        formatDuration(p.workedMinutes)
                      )}
                    </td>
                    {/*
                      * Typed here, saved on blur, and kept on the attendance
                      * day itself - so it shows on the grid's day menu, on the
                      * absent/present report and on the person's own record,
                      * not only on this screen.
                      *
                      * Keyed on the stored value so a reload under a row
                      * already on screen re-renders the box instead of leaving
                      * a stale one showing - the same trap the employee table
                      * hit.
                      */}
                    <td className="why-cell">
                      <input
                        className="why-box"
                        key={`${p.id}-${shownDay}-${p.reason}`}
                        defaultValue={p.reason}
                        placeholder={locked ? '' : 'rang in — fever'}
                        disabled={locked}
                        onBlur={(e) => {
                          const typed = e.target.value.trim();
                          if (typed === (p.reason || '')) return;
                          saveDay(p, { reason: typed });
                        }}
                      />
                    </td>
                    <td className="small">
                      {/*
                        * Three states, not a tick box. Null is "nobody has
                        * decided", which is NOT "not approved" - a day nobody
                        * has looked at must not read as a refusal.
                        *
                        * All three on ONE line. "not decided" used to be a
                        * block under the two chips, which made every row of
                        * this table 89px tall: eighteen people came to 1,479px
                        * for a list that is read at a glance each morning.
                        * The third segment is both the state and the way to
                        * hand the decision back, which also beats "click the
                        * one already chosen", a rule nothing on screen said.
                        */}
                      <span className="yesno" role="group" aria-label="Was it allowed?">
                        <button
                          className={p.approved === true ? 'on yes' : undefined}
                          disabled={locked}
                          title="Allowed"
                          aria-pressed={p.approved === true}
                          onClick={() => saveDay(p, { approved: true })}
                        >
                          yes
                        </button>
                        <button
                          className={p.approved === false ? 'on no' : undefined}
                          disabled={locked}
                          title="Not allowed"
                          aria-pressed={p.approved === false}
                          onClick={() => saveDay(p, { approved: false })}
                        >
                          no
                        </button>
                        <button
                          className={p.approved === null || p.approved === undefined ? 'on none' : undefined}
                          disabled={locked}
                          title="Nobody has decided yet"
                          /*
                           * The dash is the label a screen reader gets too,
                           * through aria-label - NOT a visually-hidden span
                           * beside it. Such a span is position: absolute, it
                           * escapes the scrolling frame it looks like it is
                           * inside (the frame is not a positioned ancestor),
                           * and it is then laid out against the page from a
                           * static position 340px off the right-hand edge of
                           * a phone - which pushed the whole dashboard
                           * sideways. Measured, not guessed.
                           */
                          aria-label="not decided"
                          aria-pressed={p.approved === null || p.approved === undefined}
                          onClick={() => saveDay(p, { approved: null })}
                        >
                          —
                        </button>
                      </span>
                    </td>
                    {/*
                      * THESE TWO DRIVE THE HEIGHT OF EVERY ROW.
                      *
                      * `.roll-table td` is `white-space: normal` so the What
                      * and Why cells can hold a sentence - which also let
                      * "BOOKNFLY PRIVATE LIMITED" wrap onto THREE lines in a
                      * narrow column, and a table row is as tall as its
                      * tallest cell. Measured: every cell 52px with nothing
                      * in it taller than 22. They are named so the stylesheet
                      * can hand them back their one line.
                      */}
                    <td className="muted small one-line" title={p.department || ''}>
                      {p.department || <span className="muted">—</span>}
                    </td>
                    <td className="muted small one-line" title={p.company_name}>
                      {p.company_name}
                    </td>
                    {/*
                      * Straight to that person's record. The morning list is
                      * where somebody notices a problem; making them go to
                      * Employees and find the name again among eighty is how
                      * the noticing stops happening.
                      */}
                    <td>
                      <button className="link" onClick={() => onGo('employees', p.id)}>
                        view
                      </button>
                    </td>
                  </tr>
                ))}
                {/*
                  * AN EMPTY LIST SAYS WHAT IS EMPTY.
                  *
                  * A table with no rows reads as "it did not load". Naming the
                  * list is the answer somebody pressed the chip for - "nobody
                  * was absent on this day" is a fact worth reading.
                  */}
                {!listed.length ? (
                  <tr>
                    <td colSpan={bucket === 'late' ? 12 : 11} className="empty">
                      {find || regCompany
                        ? 'Nobody on this list matches what you are looking for.'
                        : EMPTY_LINE[bucket] || 'Nobody on this list today.'}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
            </div>

            {/* Always shown, even on one page: "Showing 1 to 10 of 85" is the
                sentence that tells somebody there IS more. */}
            <div className="pager">
              <span className="count">
                Showing {listed.length === 0 ? 0 : (onPage - 1) * PER_PAGE + 1} to{' '}
                {Math.min(onPage * PER_PAGE, listed.length)} of {listed.length}
                {listed.length === 1 ? ' person' : ' people'}
              </span>
              {pages > 1 && (
                <>
                  <button className="ghost" disabled={onPage <= 1} onClick={() => setPage(onPage - 1)}>
                    ‹
                  </button>
                  {Array.from({ length: pages }, (_, i) => i + 1)
                    /* Five at a time around where you are, so a long month
                       does not draw thirty numbered buttons. */
                    .filter((n) => Math.abs(n - onPage) <= 2 || n === 1 || n === pages)
                    .map((n, i, all) => (
                      <span key={n}>
                        {i > 0 && all[i - 1] !== n - 1 ? <span className="muted"> … </span> : null}
                        <button
                          className={n === onPage ? 'on' : 'ghost'}
                          onClick={() => setPage(n)}
                        >
                          {n}
                        </button>
                      </span>
                    ))}
                  <button className="ghost" disabled={onPage >= pages} onClick={() => setPage(onPage + 1)}>
                    ›
                  </button>
                </>
              )}
            </div>
            {/*
              * Six lines became one, the rest on the hover. The two facts that
              * MUST stay on screen: these boxes are stored on the DAY, so
              * typing here is not a note to self, and neither moves a rupee.
              */}
            <p
              className="muted small"
              title={
                "The same two boxes are in the day's menu on the Attendance grid, and an " +
                'approved leave application fills them in by itself. An allowed absence is ' +
                'still an absence; paid time off is Casual, Sick or Privilege leave. With the ' +
                'double-deduction rule on, an absence that is not allowed is marked AD - two days.'
              }
            >
              <strong>Why</strong> and <strong>Allowed?</strong> are saved on the day itself. An allowed
              absence still costs its one day; where the double-deduction rule is on (Leave → Without
              approval), one that is <strong>not</strong> allowed costs two.{saving > 0 ? ' Saving…' : ''}
            </p>
        </>
        {/*
          * `roll.accounted`, not five buckets added by hand - the hand-written
          * sum left out holiday and weekly off, so on a Sunday this read
          * "0 of 0 need looking at" with eighteen people on the card above it.
          */}
        <p
          className="muted small"
          title={`Late is judged against ${roll.startsAt} plus ${roll.grace} minutes and early against ${roll.endsAt}. A day with no clock time is never called late, only "not known". A full day is ${roll.dayHours} hours; anybody short of them is on the Short hours list with how far.`}
        >
          {bucket === 'all'
            ? `${needsLooking.length} of ${roll.accounted} need looking at.`
            : `${listed.length} of ${needsLooking.length} on this list.`}{' '}
          Late after {roll.startsAt} + {roll.grace}m, early before {roll.endsAt}, a full day{' '}
          {roll.dayHours}h.
          {/* Said only when it is true, because on most days it is not - and
              stating one pair of times as though it applied to everybody is
              what made a shift look as if it did nothing. */}
          {roll.ownShift
            ? ` ${roll.ownShift} ${roll.ownShift === 1 ? 'person is' : 'people are'} judged against their own shift instead.`
            : ''}
        </p>
        {/*
          * WHO THIS DAY'S LIST LEFT OUT, said out loud. They are still on the
          * month's salary sheet - a part month is owed - so a name that is
          * there and not here would otherwise read as somebody going missing.
          */}
        {roll.gone.length ? (
          <p
            className="muted small"
            title={roll.gone.map((g) => `${g.employee_name} - ${g.why}`).join('\n')}
          >
            {roll.gone.length} not on this day&rsquo;s roll - not on the staff that day:{' '}
            {roll.gone.slice(0, 6).map((g) => g.employee_name).join(', ')}
            {roll.gone.length > 6 ? ` and ${roll.gone.length - 6} more` : ''}. They stay on the
            month&rsquo;s salary sheet, where their part month is worked out.
            {roll.gone.some((g) => /no leaving date/.test(g.why))
              ? ' Some have no leaving date on their record - put it in under Employees so this is not a guess.'
              : ''}
          </p>
        ) : null}

        {/*
          * The Present fold is gone: "At work" is a chip on the table above,
          * which gives the same names WITH their in and out times, their
          * hours and the search - instead of a run-on line of bare names.
          * Two places listing one thing is how two things come to disagree.
          */}

        {/*
          * The uniform check.
          *
          * Its own block, because it is the one thing on this page that is
          * about people who ARE at work - everything else lists whoever is
          * not. Folded away, since it is a walk round the floor and not
          * something to read every morning.
          *
          * "All of them proper" fills in only whoever has not been looked at
          * yet, exactly as "Mark everyone Present" fills only blank days. It
          * never overwrites a verdict somebody recorded, because then the
          * bulk button would quietly undo the walk.
          */}
        {roll.atWork.length > 0 && (
          <div className="uniform-fold">
            {/* A state toggle, not <details> - the same shape as the Present
                list above, and an uncontrolled <details> loses its open state
                every time the payroll reloads under it. */}
            <p className="name-list small">
              <strong>Uniform check</strong>
              <span className="muted">
                {' — '}
                {roll.uniformChecked === 0
                  ? `${roll.atWork.length} at work, none looked at yet`
                  : `${roll.uniformProper} proper · ${roll.outOfUniform.length} not · ${
                      roll.atWork.length - roll.uniformChecked
                    } not looked at`}
              </span>
              <button className="ghost tiny" onClick={() => setShowUniform((v) => !v)}>
                {showUniform ? 'hide' : `check the ${roll.atWork.length} at work`}
              </button>
            </p>
            {showUniform && (
            <>
            <div className="row" style={{ margin: '0.4rem 0' }}>
              <button
                disabled={locked || roll.uniformChecked === roll.atWork.length}
                onClick={() => {
                  const rest = roll.atWork.filter((p) => p.uniform === null);
                  if (!rest.length) return;
                  saveMany(rest.map((p) => ({ employee_id: p.id, day: shownDay, uniform: true })));
                }}
              >
                All {roll.atWork.filter((p) => p.uniform === null).length} not looked at: proper
              </button>
              <span className="muted small">
                It records what was seen — it changes nobody's pay.
              </span>
            </div>
            <div className="uniform-list">
              {roll.atWork.map((p) => (
                <span key={p.id} className={`uniform-row u${p.uniform === null ? '' : p.uniform ? 'y' : 'n'}`}>
                  <span className="who">{p.employee_name}</span>
                  <button
                    className={`chip tiny ${p.uniform === true ? 'active' : ''}`}
                    disabled={locked}
                    title="In proper uniform"
                    onClick={() => saveDay(p, { uniform: p.uniform === true ? null : true })}
                  >
                    ✓
                  </button>
                  <button
                    className={`chip tiny ${p.uniform === false ? 'active bad' : ''}`}
                    disabled={locked}
                    title="Not in proper uniform"
                    onClick={() => saveDay(p, { uniform: p.uniform === false ? null : false })}
                  >
                    ✗
                  </button>
                </span>
              ))}
            </div>
            <p className="muted small">
              Only people who were at work are here — there is no uniform to see on somebody who
              was not in, so an absence is never a uniform failure. A name with neither mark is{' '}
              <strong>not looked at</strong>, which is not the same as turning up wrong. Anybody
              marked ✗ shows on the list above and in the day's menu on the{' '}
              <strong>Attendance</strong> grid.
            </p>
            </>
            )}
          </div>
        )}

        {roll.clocked === 0 ? (
          <p className="muted small">
            Nobody clocked in on this day, so there is no way to say who was late — that
            needs an <strong>In</strong> time, either typed on the <strong>Time</strong> tab
            or imported from the punch machine under <strong>Reports</strong>. Overtime and
            short hours are still counted from the minutes marked on the grid.
          </p>
        ) : (
          <p
            className="muted small"
            title={`${roll.startsAt} is the usual start, set on the Time tab, with ${roll.grace} minutes' grace before anybody is called late.`}
          >
            {roll.clocked} of {rows.length} clocked in · late after {roll.startsAt} +{' '}
            {roll.grace}m.
          </p>
        )}
          </>
        )}
      </div>

      <div className="card month-summary" data-go="sheet">
        <h2>
          Monthly summary — {period.label}
          {companyName && <span className="muted"> · {companyName}</span>}
          {dept && <span className="muted"> · {dept}</span>}
          {period.locked ? <span className="pill locked"> Locked</span> : null}
          <button className="ghost tiny" onClick={() => setMonthDetail(!monthDetail)}>
            {monthDetail ? 'hide the detail' : 'show the detail'}
          </button>
        </h2>
        {/*
          * THE MONTH, ON ONE CARD. These are the same figures the five cards
          * below them carry (the month, attendance, hours, Sunday duty,
          * statutory) - not a second sum of anything. Day counts are
          * EMPLOYEE-DAYS: one person absent for three days and three people
          * absent once read the same here.
          */}
        <div className="ms-grid">
          <Stat label="Staff" value={rows.length} plain go={onGo} to="employees" />
          <Stat
            label="Attendance"
            value={attendedRate === '-' ? '—' : attendedRate}
            sub={attendedRate === '-' ? 'nothing marked yet' : `${attendance.absent} employee-days absent this month`}
            plain
            go={onGo}
            to="reports"
          />
          <Stat label="Present days" value={days(attendance.present)} plain go={onGo} to="attendance" />
          <Stat label="Absence days" value={days(attendance.absent)} plain go={onGo} to="attendance" />
          <Stat label="Days lost" value={days(thisMonth.absent)} sub="in days of pay" plain go={onGo} to="attendance" />
          <Stat
            label="Hours worked"
            value={attendance.hours.days ? formatDuration(attendance.hours.worked) : '—'}
            sub={attendance.hours.days ? `of ${formatDuration(attendance.hours.expected)} expected` : 'no clock times yet'}
            plain
            go={onGo}
            to="time"
          />
          <Stat label="Short hours" value={attendance.hours.days ? formatDuration(attendance.hours.short) || '0' : '—'} plain go={onGo} to="time" />
          <Stat label="Overtime" value={attendance.hours.days ? formatDuration(attendance.hours.overtime) || '0' : '—'} plain go={onGo} to="time" />
          <Stat label="Salary paid" value={rupees(money.paid)} sub={`${money.paidCount} of ${rows.length}`} plain go={onGo} to="sheet" />
          <Stat
            label="Salary pending"
            value={rupees(money.pending)}
            sub={`${money.pendingCount} to pay${money.holdCount ? ` · ${money.holdCount} on hold` : ''}`}
            plain
            go={onGo}
            to="sheet"
          />
          <Stat
            label="Sunday duty"
            value={`${sunday.people} people`}
            sub={`${days(sunday.days)} days · ${sunday.unpaidCount} still to pay`}
            plain
            go={onGo}
            to="sunday"
          />
          <Stat
            label="Statutory"
            value={`PF ${statutory?.pf.rows.length || 0} · ESI ${statutory?.esi.rows.length || 0}`}
            sub={
              (statutory?.pf.missing || 0) + (statutory?.esi.missing || 0)
                ? `${(statutory?.pf.missing || 0) + (statutory?.esi.missing || 0)} numbers missing`
                : 'all numbers on file'
            }
            plain
            go={onGo}
            to="reports"
          />
        </div>
      </div>

      {monthDetail ? (
        <>
        <div className="card" data-go="sheet">
          <h2>
            {period.label} — the month
            {companyName && <span className="muted"> · {companyName}</span>}
            {period.locked ? <span className="pill locked"> Locked</span> : null}
            <button className="ghost tiny" onClick={() => onGo('sheet')}>
              open the salary sheet
            </button>
          </h2>

          <div className="stat-row">
            <Stat label="Staff" value={rows.length} plain go={onGo} to="employees" />
            <Stat label="Salaries paid" value={`${money.paidCount} of ${rows.length}`} plain go={onGo} to="sheet" />
            <Stat label="Still to pay" value={money.pendingCount} plain go={onGo} to="sheet" />
            <Stat label="On hold" value={money.holdCount} plain go={onGo} to="sheet" />
            <Stat label="Days lost" value={days(thisMonth.absent)} plain go={onGo} to="attendance" />
          </div>

          {/* How many are settled, not what they came to. */}
          <SegBar
            parts={[
              { label: 'Paid', value: money.paidCount, tone: 'paid', text: money.paidCount },
              {
                label: 'Still to pay',
                value: money.pendingCount,
                tone: 'none',
                text: money.pendingCount,
              },
            ]}
            unit=" people"
            empty="Nobody on this month yet."
          />

          {previous ? (
            <p className="compare small">
              <span className="muted">Against {previous.label}:</span>
              <Delta label="staff" now={thisMonth.staff} was={previous.staff} />
              <Delta label="days lost" now={thisMonth.absent} was={previous.absent} invert />
            </p>
          ) : (
            <p className="muted small">
              Nothing to compare against yet — this is the first month, or the one before it was
              never opened.
            </p>
          )}
          <p className="muted small">
            What the month comes to is on the <strong>Salary sheet</strong> and in{' '}
            <strong>Reports</strong>, not here.
          </p>
        </div>

        {trend.length > 1 && (
          <div className="card" data-go="attendance">
            <h2>
              Days lost, last {trend.length} months
              <button className="ghost tiny" onClick={() => onGo('attendance')}>open</button>
            </h2>
            <Trend trend={trend} current={period.id} onPeriod={onPeriod} />
          </div>
        )}

        <div className="dash-grid">
          <div className="card" data-go="attendance">
            <h2>
              Attendance <button className="ghost tiny" onClick={() => onGo('attendance')}>open</button>
            </h2>
            <div className="stat-row">
              <Stat label="Present" value={attendance.present} plain />
              <Stat label="Absent" value={attendance.absent} plain />
              <Stat label="Leave" value={attendance.leave} plain />
              <Stat label="Not marked" value={attendance.blank} plain />
            </div>
            <p className="muted small">
              Day counts across all {rows.length} people for the whole month. Paid holidays{' '}
              {attendance.holiday}, Sundays off {attendance.sunday}.
            </p>
          </div>

          <div className="card" data-go="time">
            <h2>
              Hours <button className="ghost tiny" onClick={() => onGo('time')}>open</button>
            </h2>
            {attendance.hours.days ? (
              <>
                <div className="stat-row">
                  <Stat label="Worked" value={formatDuration(attendance.hours.worked)} plain />
                  <Stat label="Expected" value={formatDuration(attendance.hours.expected)} plain />
                  <Stat label="Short" value={formatDuration(attendance.hours.short) || '-'} plain />
                  <Stat label="Overtime" value={formatDuration(attendance.hours.overtime) || '-'} plain />
                </div>
                <p className="muted small">
                  From {attendance.hours.days} day{attendance.hours.days === 1 ? '' : 's'} with in
                  and out times, at {days(period.hours_per_day)} hours a day.
                </p>
              </>
            ) : (
              <p className="muted small">
                No in/out times yet this month. Type them on the <strong>Time</strong> tab, or import
                the punch machine's file from <strong>Reports</strong>.
              </p>
            )}
          </div>

          <div className="card" data-go="sunday">
            <h2>
              Sunday duty <button className="ghost tiny" onClick={() => onGo('attendance')}>open</button>
            </h2>
            <div className="stat-row">
              <Stat label="People" value={sunday.people} plain />
              <Stat label="Days worked" value={days(sunday.days)} plain />
              <Stat label="Still to pay" value={sunday.unpaidCount} plain />
            </div>
            <p className="muted small">
              Paid on its own register, apart from the month's salary — the amounts are there.
            </p>
          </div>

          <div className="card" data-go="reports">
            <h2>
              Statutory <button className="ghost tiny" onClick={() => onGo('reports')}>open</button>
            </h2>
            <div className="stat-row">
              <Stat label="On PF" value={statutory?.pf.rows.length || 0} plain />
              <Stat label="On ESI" value={statutory?.esi.rows.length || 0} plain />
              <Stat label="Under the PT slab" value={statutory?.pt.exempt || 0} plain />
              <Stat label="Repaying a loan" value={loans.people} plain />
            </div>
            <p className="muted small">
              How many people, not how much — the registers and the figures are under{' '}
              <strong>Reports</strong>.
            </p>
          </div>
        </div>

        <div className="card" data-go="employees">
          <h2>
            By company
            <button className="ghost tiny" onClick={() => onGo('employees')}>open</button>
          </h2>
          <BarRows
            rows={companies
              .map((c) => ({
                label: c.name,
                value: c.totals.count,
                text: `${c.totals.count}`,
                rate: presentRate(c.rows),
              }))
              .sort((a, b) => b.value - a.value)}
            note={(r) => `${r.rate} present`}
          />
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th className="sticky-name">Company</th>
                  <th>Staff</th>
                  <th title="Days marked present, out of the days that carry any mark">Present</th>
                  <th>Days lost</th>
                  <th>Salaries paid</th>
                  <th>Still to pay</th>
                </tr>
              </thead>
              <tbody>
                {companies.map((company) => {
                  const paid = company.rows.filter((r) => r.status === 'paid');
                  const outstanding = company.rows.filter((r) => r.status !== 'paid');
                  const t = company.totals;
                  return (
                    <tr key={company.id}>
                      <td className="sticky-name">{company.name}</td>
                      <td className="num">{t.count}</td>
                      <td className="num">{presentRate(company.rows)}</td>
                      <td className="num">
                        {days(company.rows.reduce((sum, r) => sum + r.absent_days, 0))}
                      </td>
                      <td className="num muted">{paid.length}</td>
                      <td className="num">{outstanding.length}</td>
                    </tr>
                  );
                })}
                {!companies.length && (
                  <tr>
                    <td colSpan={6} className="empty">
                      No companies yet — add one under <strong>Employees</strong>.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <p className="muted small">
            {employees.filter((e) => e.active).length} active on the master
            {employees.length !== employees.filter((e) => e.active).length &&
              `, ${employees.length - employees.filter((e) => e.active).length} left`}
            . Working days are fixed at 26.
          </p>
        </div>
        </>
      ) : null}

      <div className="dash-grid">
        <div className="card wide" data-go="attendance">
          <h2>
            Who stands out this month{' '}
            <button className="ghost tiny" onClick={() => onGo('attendance')}>open</button>
          </h2>
          <div className="stat-row">
            <Stat label="Days present" value={days(monthTotalsOf.present)} plain />
            <Stat label="Days lost" value={days(monthTotalsOf.absent)} plain />
            <Stat label="Hours worked" value={formatDuration(monthTotalsOf.worked) || '-'} plain />
            <Stat label="Late arrivals" value={monthTotalsOf.late} plain />
            <Stat label="Early finishes" value={monthTotalsOf.early} plain />
          </div>
          {/*
            * EIGHT RANKINGS, LAID OUT AS RANKINGS.
            *
            * They were eight run-on strips of chips down the card, which is
            * hard to read and - worse - printed "most hours worked" and
            * "fewest hours worked" as two findings when, in a month where
            * everybody clocked one nine-hour day, they are the same five
            * people with the same figure. Two lists that cannot differ are
            * not two facts.
            */}
          <div className="so-grid">
            <Rank
              label="Most days present"
              list={outliers.mostPresent}
              value={(m) => `${days(m.present)} ${m.present === 1 ? 'day' : 'days'}`}
            />
            <Rank
              label="Most days lost"
              list={outliers.mostAbsent}
              value={(m) => `${days(m.absent)} ${m.absent === 1 ? 'day' : 'days'}`}
              tone="bad"
            />
            {/* Most and fewest are one list when they hold the same people at
                the same figure - said once, with why. */}
            {sameRanking(outliers.mostHours, outliers.leastHours, (m) => m.worked) ? (
              <Rank
                label="Hours worked"
                list={outliers.mostHours}
                value={(m) => `${formatDuration(m.worked)} over ${m.clocked} ${m.clocked === 1 ? 'day' : 'days'}`}
                note="everybody with hours recorded is level, so there is no most or fewest"
              />
            ) : (
              <>
                <Rank
                  label="Most hours worked"
                  list={outliers.mostHours}
                  value={(m) => `${formatDuration(m.worked)} over ${m.clocked} ${m.clocked === 1 ? 'day' : 'days'}`}
                />
                <Rank
                  label="Fewest hours worked"
                  list={outliers.leastHours}
                  value={(m) => `${formatDuration(m.worked)} over ${m.clocked} ${m.clocked === 1 ? 'day' : 'days'}`}
                  tone="bad"
                />
              </>
            )}
            <Rank
              label="Most late arrivals"
              list={outliers.late}
              value={(m) => `${m.late} ${m.late === 1 ? 'day' : 'days'}`}
              tone="bad"
            />
            <Rank
              label="Most early finishes"
              list={outliers.early}
              value={(m) => `${m.early} ${m.early === 1 ? 'day' : 'days'}`}
              tone="bad"
            />
            <Rank
              label="Most hours short"
              list={outliers.short}
              name={(r) => r.employee_name}
              value={(r) => formatDuration(-r.ot_minutes)}
              tone="bad"
            />
            <Rank
              label="Most overtime"
              list={outliers.over}
              name={(r) => r.employee_name}
              value={(r) => formatDuration(r.ot_minutes)}
              tone="good"
            />
          </div>
          {!outliers.mostPresent.length && !outliers.mostAbsent.length && (
            <p className="muted small">
              Nothing marked this month yet, so there is nobody to rank.
            </p>
          )}
          {outliers.anyClocked === 0 && outliers.mostPresent.length > 0 && (
            <p className="muted small">
              Hours, late arrivals and early finishes need clock times — nobody's are recorded
              this month. Type them on the <strong>Time</strong> tab or import the punch
              machine's file.
            </p>
          )}
        </div>

      </div>

      {mayUse('people') && <StarOfMonth employees={employees} mayChoose={mayWrite} />}

      <div className="dash-grid upcoming">
        <div className="card dates-card" data-go="employees">
          <h2>
            New joinees, birthdays &amp; anniversaries — {MONTHS[period.month - 1]} {period.year}
            <button className="ghost tiny" onClick={() => onGo('employees')}>open Employees</button>
          </h2>
          <div className="dates-grid">
            <DateGroup
              icon="👋"
              title="Joined this month"
              list={people.joined}
              month={period.month}
              empty={
                people.noJoined ? (
                  <>
                    Nobody with a joining date in {MONTHS[period.month - 1]}.{' '}
                    <strong>{people.noJoined}</strong>{' '}
                    {people.noJoined === 1 ? 'person has' : 'people have'} no joining date at all, so
                    anybody added without one cannot appear here —{' '}
                    <button className="link" onClick={() => onGo('employees')}>
                      fill in Joined
                    </button>
                    .
                  </>
                ) : (
                  'Nobody new this month.'
                )
              }
            />
            <DateGroup
              icon="🎂"
              title="Birthdays"
              list={people.birthdays}
              month={period.month}
              note={(e) => (e.turning > 0 ? `turns ${e.turning}` : '')}
              empty="No birthdays on record for this month."
            />
            <DateGroup
              icon="🎉"
              title="Work anniversaries"
              list={people.anniversaries}
              month={period.month}
              note={(e) => `${e.years} year${e.years === 1 ? '' : 's'}`}
              empty="No anniversaries this month."
            />
            <div className="date-group appraisals-given">
              <h3>
                <span className="date-icon" aria-hidden="true">⭐</span>
                Appraisals given
                {given.length > 0 && <span className="count">{given.length}</span>}
              </h3>
              {given.length ? (
                <ul>
                  {given.map((a) => (
                    <li key={a.id}>
                      <span className="date-day">
                        {Number(String(a.applied_at).slice(8, 10))} {MONTHS[period.month - 1].slice(0, 3)}
                      </span>
                      <span className="date-name">{a.employee_name}</span>
                      <span className="muted small">
                        {appraisalKindLabel(a.kind) || 'Appraisal'}
                        {a.to_salary && a.increment > 0 && mayUse('salary') ? ` · +${rupees(a.increment)}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">
                  None given this month. An appraisal shows here — and on the person's own login — once it is
                  applied (People → Appraisals).
                </p>
              )}
            </div>
            <DateGroup
              icon="👋"
              title="Left this month"
              list={people.left}
              month={period.month}
              empty={
                people.goneNoDate ? (
                  <>
                    Nobody with a leaving date in {MONTHS[period.month - 1]}.{' '}
                    <strong>{people.goneNoDate}</strong>{' '}
                    {people.goneNoDate === 1 ? 'person is' : 'people are'} marked as no longer working
                    here with <strong>no last working day</strong> recorded — unticking “active” does
                    not set one.{' '}
                    <button className="link" onClick={() => onGo('employees')}>
                      fill in Left
                    </button>
                    .
                  </>
                ) : (
                  'Nobody left.'
                )
              }
            />
          </div>
          {(people.noDob > 0 || people.noJoined > 0) && (
            <p className="muted small">
              {[
                people.noDob &&
                  `${people.noDob} of ${people.active} ${people.noDob === 1 ? 'has' : 'have'} no date of birth`,
                people.noJoined &&
                  `${people.noJoined} ${people.noJoined === 1 ? 'has' : 'have'} no joining date`,
              ]
                .filter(Boolean)
                .join(', ')}
              , so they can never appear here. <strong>Born</strong>, <strong>Joined</strong> and{' '}
              <strong>Left</strong> are columns on the{' '}
              <button className="link" onClick={() => onGo('employees')}>Employees</button> table —
              fill them in once and this looks after itself.
            </p>
          )}
        </div>

        <div className="card" data-go="reports">
          <h2>
            Filing <button className="ghost tiny" onClick={() => onGo('reports')}>open</button>
          </h2>
          <ul className="due-list">
            {filings.map((filing) => (
              <li key={filing.label}>
                <span className="due-what">
                  {filing.label}
                  <span className="hint">{filing.note}</span>
                </span>
                <span className="muted small">by {filing.due}</span>
              </li>
            ))}
          </ul>
          <p className="muted small">
            Usual Gujarat dates — check the portal for the year, they move.
          </p>
        </div>
      </div>

      {assets?.totals?.assets > 0 && (
        <div className="card" data-go="people">
          <div className="late-head">
            <div>
              <h2>Asset alerts</h2>
              <p className="muted small">
                Services due, lapsed AMCs and anything costing more to keep than it cost to buy.
              </p>
            </div>
            <button className="ghost tiny" onClick={() => onGo('assets')}>
              open the asset module
            </button>
          </div>
          <div className="figures">
            <div className="figure">
              <span className="k">On the register</span>
              <span className="n">{assets.totals.assets}</span>
            </div>
            <div className="figure">
              <span className="k">Serviced at least once</span>
              <span className="n">{assets.totals.serviced}</span>
            </div>
            <div className="figure">
              <span className="k">Cost to buy</span>
              <span className="n">{rupees(assets.totals.purchase)}</span>
            </div>
            <div className="figure">
              <span className="k">Cost to keep</span>
              <span className="n">{rupees(assets.totals.service)}</span>
            </div>
          </div>

          {(assets.alerts.overdue.length > 0 ||
            assets.alerts.soon.length > 0 ||
            assets.alerts.amc_gone.length > 0 ||
            assets.totals.costing_more_than_bought.length > 0) && (
            <ul className="alerts">
              {assets.alerts.overdue.length > 0 && (
                <li>
                  <strong>{assets.alerts.overdue.length} overdue a service</strong> —{' '}
                  {assets.alerts.overdue.slice(0, 4).map((a) => a.code).join(', ')}
                </li>
              )}
              {assets.alerts.soon.length > 0 && (
                <li>
                  {assets.alerts.soon.length} due within a month —{' '}
                  {assets.alerts.soon.slice(0, 4).map((a) => a.code).join(', ')}
                </li>
              )}
              {assets.alerts.amc_gone.length > 0 && (
                <li>
                  {assets.alerts.amc_gone.length} with a lapsed AMC —{' '}
                  {assets.alerts.amc_gone.slice(0, 4).map((a) => a.code).join(', ')}
                </li>
              )}
              {assets.totals.costing_more_than_bought.length > 0 && (
                <li>
                  {assets.totals.costing_more_than_bought.length} ha
                  {assets.totals.costing_more_than_bought.length === 1 ? 's' : 've'} cost more to
                  keep than to buy —{' '}
                  {assets.totals.costing_more_than_bought.slice(0, 4).map((a) => a.code).join(', ')}
                </li>
              )}
            </ul>
          )}
        </div>
      )}

      {/*
        * The desk's day and the daily WhatsApp message: things somebody DOES
        * with the day, at the end of the page rather than between the
        * attendance and the month, where they broke up the reading.
        */}
      {/*
       * THE FRONT DESK, SAME DAY. "front office ka data dashboard me bhi
       * dikhao". It reads the same book the Front office tab does, through
       * the same module, so the two can never disagree - and it follows the
       * ‹ › arrows above, because this is the other half of that morning.
       */}
      {desk && (
        <div className="card" data-go="frontoffice">
          <h2 className="roll-head">
            <span>Front desk — {shownDay} {MONTHS[period.month - 1]}</span>
            <span className="grow" />
            <button className="ghost tiny" onClick={() => onGo('frontoffice')}>
              open the front office
            </button>
          </h2>

          {deskUsed ? (
            <>
              <div className="fo-figures">
                <div><b>{desk.clean}</b><span>clean</span></div>
                <div className={desk.flags ? 'bad' : undefined}><b>{desk.flags}</b><span>flagged</span></div>
                <div><b>{desk.not_checked}</b><span>not checked</span></div>
                <div><b>{desk.visitors}</b><span>visitors</span></div>
                <div><b>{desk.still_in}</b><span>still in</span></div>
                <div><b>{desk.courier_in}</b><span>courier in</span></div>
                <div><b>{desk.courier_out}</b><span>courier out</span></div>
                {frontOffice?.pending_courier > 0 && (
                  <div className="bad">
                    <b>{frontOffice.pending_courier}</b><span>parcels waiting</span>
                  </div>
                )}
              </div>

              {desk.flagged.length > 0 && (
                <p className="muted small">
                  {/*
                    * Separated by a character, not by a margin: a gap drawn in
                    * CSS disappears the moment the line is read as text, and
                    * "…(bin not emptied)Washroom — needs attention" is one
                    * unreadable sentence.
                    */}
                  {desk.flagged.slice(0, 4).map((f, i) => (
                    <span key={f.area.id}>
                      {i > 0 ? ' · ' : ''}
                      <strong>{f.area.name}</strong> — {f.status.toLowerCase()}
                      {f.remark ? ` (${f.remark})` : ''}
                    </span>
                  ))}
                  {desk.flagged.length > 4 ? ` · and ${desk.flagged.length - 4} more` : ''}
                </p>
              )}

              {/*
               * Who has not been signed out, by name. The number alone sends
               * somebody to another screen to find out who, and this is the
               * one line on a visitor book anybody reads twice.
               */}
              {desk.still_in > 0 && (
                <p className="muted small">
                  Still in:{' '}
                  {frontOffice.visitors
                    .filter((v) => !v.out_time)
                    .slice(0, 5)
                    .map((v) => [v.name, v.company].filter(Boolean).join(' · '))
                    .join(', ')}
                  {desk.still_in > 5 ? ` and ${desk.still_in - 5} more` : ''}
                </p>
              )}
            </>
          ) : (
            /* Zeroes here would read as a clean, quiet day. Nothing was written down. */
            <p className="muted small">
              Nothing recorded at the desk for this day — no housekeeping check, no visitors,
              no courier. <button className="link" onClick={() => onGo('frontoffice')}>Open the front office</button>{' '}
              to write the day up.
            </p>
          )}
        </div>
      )}

      {/*
       * The message HR types into the group every morning, written from the
       * day above. It sits directly under the roll call because it is that
       * same day said in words - and because the person who has just walked
       * the floor is the person who sends it.
       */}
      <DailyReport period={period} rows={rows} day={shownDay} companyName={companyName} />
    </section>
  );
}

/**
 * Whether a day is one where coming in late or leaving early means anything.
 *
 * A half day, an approved leave, a holiday or an absence are not black marks
 * for finishing before six - they were never a full day to begin with. A day
 * with no mark at all still counts, because somebody clocked in on it.
 */
const FULL_DAY_MARKS = new Set(['', 'P', 'WH', 'SP', 'HP']);
const judgedOnTime = (code) => FULL_DAY_MARKS.has(String(code || '').toUpperCase());

/*
 * Who was actually at work, for the uniform check.
 *
 * A half day counts - they turned up, so there was a uniform to see. An
 * absence, leave, a holiday and a day off do NOT: there is nothing to inspect
 * on somebody who was not there, and an absence must never read as a uniform
 * failure. A day with no mark is left out too, because nobody has said whether
 * they were in at all.
 *
 * WH is deliberately NOT here, and it is the one that needs saying. Somebody
 * working from home IS at work - they just are not anywhere anybody can see
 * what they are wearing. This set is also the check's DENOMINATOR ("3 of 40
 * at work not looked at"), so leaving them in would hold the morning's walk
 * open for ever on people nobody could ever tick off.
 */
const WORKED_MARKS = new Set(['P', 'HF', 'SP', 'HP']);

/** Days marked present out of the days that carry any mark at all. */
/*
 * Attendance, as the absent/present report works it out - not as this page
 * used to.
 *
 * It counted every marked day and called anything that was not A/AD/UL
 * "present", so a Sunday OFF and a paid holiday both read as attendance and a
 * half day read as a whole one. On an ordinary month (18 P, 2 A, 2 HF, 4 S,
 * 2 PH) this page said 93% where Reports said 87%, for the same person and
 * the same month. The rule now lives in one place and both read it.
 */
function presentRate(rows) {
  const pct = attendancePercent(rows);
  return pct === null ? '-' : `${Math.round(pct)}%`;
}

/**
 * One month against the one before it. Down is normally the bad direction, so
 * the colour follows the number - except for days lost, where it is the other
 * way round and `invert` says so.
 */
function Delta({ label, now, was, money, invert }) {
  const change = now - was;
  if (!was && !now) return null;
  if (change === 0) {
    return (
      <span className="delta">
        {label} <span className="muted">same</span>
      </span>
    );
  }
  const pct = was ? Math.round((change / Math.abs(was)) * 100) : null;
  const good = invert ? change < 0 : change > 0;
  const show = money ? rupees(Math.abs(change)) : days(Math.abs(change));
  return (
    <span className={`delta${good ? ' up' : ' down'}`}>
      {change > 0 ? '▲' : '▼'} {show}
      {pct !== null && <span className="muted"> ({Math.abs(pct)}%)</span>} {label}
    </span>
  );
}

/**
 * One kind of date for the month - joiners, birthdays, anniversaries, leavers -
 * as a short dated list rather than a row of chips, because the day it falls on
 * is the useful part.
 */
function DateGroup({ icon, title, list, month, note, empty }) {
  return (
    <div className="date-group">
      <h3>
        <span className="date-icon" aria-hidden="true">{icon}</span>
        {title}
        {list.length > 0 && <span className="count">{list.length}</span>}
      </h3>
      {list.length ? (
        <ul>
          {list.map((person) => (
            <li key={person.id}>
              <span className="date-day">
                {person.dayOfMonth} {MONTHS[month - 1].slice(0, 3)}
              </span>
              <span className="date-name">{person.name}</span>
              {note?.(person) && <span className="muted small">{note(person)}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{empty}</p>
      )}
    </div>
  );
}

/**
 * Names with something after each, or nothing at all.
 *
 * Long lists are cut short with a count, because a roll call of seventy people
 * is not a list anybody reads - except where the caller says `all`, which is
 * the roll call itself: who was absent is exactly the list you want in full.
 */
const NAME_LIMIT = 12;

/**
 * DO TWO RANKINGS SAY THE SAME THING?
 *
 * "Most hours worked" and "fewest hours worked" over a month where everybody
 * clocked one nine-hour day are the same five people at the same figure.
 * Printing both is not two findings, it is one fact typed twice - and it
 * makes the whole card read as something that does not know what it is
 * saying. Compared on WHO and on WHAT, because either alone would be wrong.
 */
function sameRanking(a = [], b = [], valueOf) {
  if (!a.length || a.length !== b.length) return false;
  /*
   * THE TEST IS A TIE, NOT THE SAME SET OF PEOPLE.
   *
   * With five people on the list, "most" and "fewest" always hold the same
   * five - what differs is the ORDER, and the order is the whole finding.
   * They only say one thing when every figure is equal. Written the other
   * way round first, and it folded 161h and 8h into one list because both
   * lists named the same two people.
   */
  return new Set([...a, ...b].map((x) => valueOf(x))).size === 1;
}

/**
 * One ranking: a numbered list of names and figures.
 *
 * A numbered list, not a row of chips. These are ORDERED - first is the most
 * - and a chip strip says nothing about order, so the eye has to read every
 * one of them to find the top.
 */
function Rank({ label, list, name = (m) => m.employee_name, value, tone, note }) {
  if (!list?.length) return null;
  return (
    <div className="so-rank">
      <h4>
        {label} <span className="count">{list.length}</span>
      </h4>
      <ol className="so-list">
        {list.map((item, i) => (
          <li key={item.employee_id ?? item.id ?? i}>
            <span className="so-no">{i + 1}</span>
            <span className="so-name">{name(item)}</span>
            <span className={`so-value${tone ? ` ${tone}` : ''}`}>{value(item)}</span>
          </li>
        ))}
      </ol>
      {note ? <p className="muted small">{note}</p> : null}
    </div>
  );
}

function NameList({ label, list, name = (e) => e.name, suffix, all }) {
  const [expanded, setExpanded] = useState(false);
  if (!list?.length) return null;
  const limit = all && !expanded ? 30 : NAME_LIMIT;
  const shown = expanded ? list : list.slice(0, limit);
  const hidden = list.length - shown.length;
  return (
    <p className="name-list small">
      {label && (
        <span className="muted">
          {label} <span className="count">{list.length}</span>
        </span>
      )}
      {shown.map((item, i) => (
        <span key={item.id ?? item.employee_id ?? i} className="name-item">
          {name(item)}
          {suffix?.(item) && <span className="muted"> {suffix(item)}</span>}
        </span>
      ))}
      {hidden > 0 && (
        <button className="ghost tiny" onClick={() => setExpanded(true)}>
          and {hidden} more
        </button>
      )}
    </p>
  );
}

/**
 * Net payable per month as bars, drawn by hand rather than by a charting
 * library - it is one series and a handful of months, and the standalone file
 * has to stay one file.
 */
/*
 * The months behind this one. It used to draw net payable; the dashboard
 * carries no money now, so it draws days lost - the figure this page is
 * actually about, and the one worth seeing a run of.
 */
function Trend({ trend, current, onPeriod }) {
  const top = Math.max(...trend.map((t) => t.absent), 1);
  return (
    <div className="trend">
      {trend.map((month) => {
        const height = Math.max(2, Math.round((month.absent / top) * 100));
        const isNow = month.period.id === current;
        return (
          <button
            key={month.period.id}
            className={`trend-bar${isNow ? ' now' : ''}`}
            disabled={!onPeriod || isNow}
            title={`${month.period.label} — ${month.staff} staff, ${days(month.absent)} days lost`}
            onClick={() => onPeriod?.(month.period.id)}
          >
            <span className="trend-value">{days(month.absent)}</span>
            <span className="trend-track">
              <span className="trend-fill" style={{ height: `${height}%` }} />
            </span>
            <span className="trend-label">{month.label}</span>
            <span className="trend-sub muted">{month.staff}</span>
          </button>
        );
      })}
    </div>
  );
}

function Stat({ label, value, sub, strong, plain, go, to }) {
  const body = (
    <>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{plain ? value : rupees(value)}</span>
      {sub && <span className="stat-sub muted small">{sub}</span>}
    </>
  );
  if (go && to) {
    return (
      <button className={`stat stat-link${strong ? ' strong' : ''}`} onClick={() => go(to)}>
        {body}
      </button>
    );
  }
  return <div className={`stat${strong ? ' strong' : ''}`}>{body}</div>;
}

/*
 * ---- the two shapes this page draws ----
 *
 * No charting library: these are a handful of divs, which is the whole of what
 * either one needs and keeps the single-file build small enough to email.
 *
 * Both follow the same rules. Every segment carries its own written label and
 * figure, so colour is never the only thing saying what a piece is - which is
 * also the relief the light-mode palette needs, since two of its hues sit under
 * 3:1 against white. A 2px gap of the page's own background separates segments
 * rather than a border, hovering any piece names it, and the table underneath
 * is still the authority. Neither shape computes anything: it is handed the
 * same figures the cards above print.
 */

/** Parts of one whole, as a bar. Anything under 2% still gets a sliver. */
function SegBar({ parts, unit = '', empty }) {
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((sum, p) => sum + p.value, 0);
  if (!total) return empty ? <p className="muted small">{empty}</p> : null;

  return (
    <div className="viz">
      <div className="viz-bar">
        {shown.map((p) => (
          <span
            key={p.label}
            className="viz-seg"
            style={{
              flexGrow: Math.max(p.value / total, 0.02),
              background: `var(--viz-${p.tone})`,
            }}
            title={`${p.label}: ${p.text || p.value}${unit} — ${Math.round((p.value / total) * 100)}%`}
          />
        ))}
      </div>
      <p className="viz-legend">
        {shown.map((p) => (
          <span key={p.label} className="viz-key">
            <i className="viz-dot" style={{ background: `var(--viz-${p.tone})` }} />
            {p.label}
            <strong>{p.text || p.value}</strong>
          </span>
        ))}
      </p>
    </div>
  );
}

/** One measure across a few named rows, longest first. */
function BarRows({ rows, note }) {
  const top = Math.max(...rows.map((r) => r.value), 0);
  if (!rows.length || top <= 0) return null;
  return (
    <div className="viz-rows">
      {rows.map((r) => (
        <div className="viz-row" key={r.label} title={`${r.label}: ${r.text}`}>
          <span className="viz-row-name">{r.label}</span>
          <span className="viz-track">
            <span className="viz-fill" style={{ width: `${(r.value / top) * 100}%` }} />
          </span>
          <span className="viz-row-value num">{r.text}</span>
          {note && <span className="viz-row-note muted small">{note(r)}</span>}
        </div>
      ))}
    </div>
  );
}

function Th({ by, sort, setSort, className, children }) {
  const on = sort.by === by;
  const next = () => {
    if (!on) return { by, dir: 1 };
    if (sort.dir === 1) return { by, dir: -1 };
    return { by: '', dir: 1 };
  };
  return (
    <th className={className}>
      <button className="th-sort" onClick={() => setSort(next())}>
        {children}
        <span className="muted">{on ? (sort.dir === 1 ? ' \u25b2' : ' \u25bc') : ''}</span>
      </button>
    </th>
  );
}

/**
 * The day's register, as a file.
 *
 * CSV with a BOM - what every other export here writes, and what opens in
 * Excel without a dialogue about encoding. It writes exactly what is on
 * screen, chip and search and sort already applied, because an export that
 * quietly differs from the table above it is worse than no export.
 */
function exportRegister(listed, period, day) {
  const head = [
    'Date', 'Code', 'Name', 'Department', 'Company', 'Status', 'Why they are listed',
    'In', 'Out', 'Hours worked', 'Late by', 'Reason', 'Allowed', 'Uniform',
  ];
  const date = `${period.year}-${String(period.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const cell = (v) => {
    const text = v === null || v === undefined ? '' : String(v);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  const lines = [head.map(cell).join(',')];
  for (const p of listed) {
    lines.push([
      date,
      p.employee_code,
      p.employee_name,
      p.department,
      p.company_name,
      p.code ? ATTENDANCE_CODES[p.code]?.label || p.code : 'Not marked',
      p.reasons.map((r) => r.what + (r.when ? ` at ${r.when}` : '')).join('; '),
      p.in_time,
      p.out_time,
      /* Blank, never 0, for a day nobody clocked. */
      p.workedMinutes === null ? '' : formatDuration(p.workedMinutes),
      p.lateBy ? formatDuration(p.lateBy) : '',
      p.reason,
      /* Three states, and the file says so rather than writing No for a day
         nobody has looked at. */
      p.approved === true ? 'Yes' : p.approved === false ? 'No' : 'Not decided',
      p.uniform === true ? 'Proper' : p.uniform === false ? 'Not proper' : 'Not checked',
    ].map(cell).join(','));
  }
  const blob = new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `attendance-${date}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * WHAT ONE DAY WAS, for the people on screen.
 *
 * The roll call reads it for the day it is showing, and the tiles' sparklines
 * and the window chart read it for every day of the window, so a tile, the
 * line under it and the table below cannot give three answers about one day.
 */
function classifyDay(rows, period, shownDay) {
    const standard = shiftOfMonth(period);
    // The month's own grace, so the roll call calls somebody late exactly when
    // the payroll would charge them for it.
    const grace = standard.grace;

    const out = {
      present: [], absent: [], leave: [], halfDay: [], holiday: [], sunday: [],
        unmarked: [], late: [], early: [], overtime: [], short: [], clocked: 0,
        /* Clocked in and never clocked out: a day whose hours cannot be worked
           out at all until somebody says when they left. */
        noClockOut: [],
        /* Clock hours actually worked on this day, across everybody. */
        workedMinutes: 0,
        /*
         * The uniform check.
         *
         * `atWork` is who there is anything to check - present, a half day, or
         * in on a Sunday or a holiday. There is no uniform to inspect on
         * somebody who was not there, so an absence is never "not in uniform".
         */
        atWork: [], outOfUniform: [], uniformProper: 0, uniformChecked: 0,
        // People judged against a shift of their own rather than the office day.
        ownShift: 0,
        /*
         * WHO IS NOT ON THIS DAY'S ROLL, and why.
         *
         * Somebody who left mid-month stays on the month's payroll - they are
         * owed for the part they worked - and so was listed here as absent
         * every morning for the rest of it. Dinesh: *"isme left wale bhi aa
         * rahe he absent me"*: seventeen under Absent, where HR's own message
         * had ten.
         *
         * Kept, with the reason, rather than dropped: a list that silently
         * got shorter reads as people going missing. Nothing here touches
         * what their last month pays.
         */
        gone: [],
      };

      for (const row of rows) {
        const staff = onStaffThatDay(row, { year: period.year, month: period.month, day: shownDay });
        if (!staff.on) {
          out.gone.push({ id: row.employee_id, employee_name: row.employee_name, why: staff.why });
          continue;
        }
        const entry = row.attendance?.[shownDay];
        const times = typeof entry === 'object' && entry ? entry : {};
        const code = (typeof entry === 'object' ? entry?.code : entry) || '';
        const minutes = Number(times.minutes) || 0;
        const person = {
          id: row.employee_id,
          employee_name: row.employee_name,
          company_name: row.company_name,
          code,
          minutes,
          in_time: times.in_time || '',
          out_time: times.out_time || '',
          // Why they were not at work, and whether somebody allowed it. Both
          // live on the attendance day itself. `approved` is three-state: null
          // is "nobody has decided", which is not "not approved".
          reason: times.reason || '',
          approved: times.approved === undefined ? null : times.approved,
          // Was this person in proper uniform. null is "nobody looked", which
          // is not "turned up wrong".
          uniform: times.uniform === undefined ? null : times.uniform,
          employee_code: row.employee_code || '',
          department: row.department || '',
          /* What the clock says, or null for a day nobody clocked - which is
             "not known", not "worked none of it". */
          workedMinutes: readTimes(times, { deductLunch: !period.lunch_paid }).worked,
        };

        if (!code) out.unmarked.push(person);
        else if (code === 'A' || code === 'AD' || code === 'UL') out.absent.push(person);
        else if (code === 'CL' || code === 'SL' || code === 'PL') out.leave.push(person);
        else if (code === 'HF') out.halfDay.push(person);
        else if (code === 'PH') out.holiday.push(person);
        else if (code === 'S') out.sunday.push(person);
        else out.present.push(person);

        if (parseTime(times.in_time) !== null) {
          out.clocked++;
          if (parseTime(times.out_time) === null) out.noClockOut.push(person);
        }
        /* THE MONTH'S OWN LUNCH SETTING. These two were the last pair left
           reading the default - on a month with the break inside the paid day
           the roll call reported every nine-hour day as 8h 20m, and the day's
           total hours with it. Same miss as the Time tab in v2.0.0. */
        const workedToday = readTimes(times, { deductLunch: !period.lunch_paid }).worked;
        if (workedToday !== null && workedToday > 0) out.workedMinutes += workedToday;
        if (judgedOnTime(code)) {
          /*
           * THEIR OWN SHIFT, not the office's.
           *
           * This judged everybody against the office day, so a shift typed on
           * somebody's record moved their payslip and changed nothing here -
           * which is what HR reported. On an evening shift it is worse than
           * wrong: they read as hours late every day.
           */
          const shift = shiftTimesFor(row, standard);
          /* How many are NOT on the office day, so the footnote below cannot
             state one pair of times as though it applied to everybody. */
          if (shift.in !== standard.in_time || shift.out !== standard.out_time) out.ownShift++;
          if (isLateIn(times, { start: shift.in, grace })) {
            out.late.push({ ...person, lateBy: lateByMinutes(times, { start: shift.in }) });
          }
          if (isEarlyOut(times, { end: shift.out, grace })) out.early.push(person);
        }
        // Overtime and short hours are the day's own minutes, whether they came
        // off the clock or were typed straight onto the grid.
        if (minutes > 0) out.overtime.push(person);
        if (minutes < 0) out.short.push(person);

        if (code && WORKED_MARKS.has(code)) {
          out.atWork.push(person);
          if (person.uniform === true) out.uniformProper++;
          if (person.uniform !== null) out.uniformChecked++;
          if (person.uniform === false) out.outOfUniform.push(person);
        }
      }

      out.atWork.sort((a, b) =>
        String(a.employee_name || '').localeCompare(String(b.employee_name || ''))
      );
      out.late.sort((a, b) => b.lateBy - a.lateBy);
      out.overtime.sort((a, b) => b.minutes - a.minutes);
      out.short.sort((a, b) => a.minutes - b.minutes);
      /*
       * The headcount, and the day accounted for.
       *
       * Every person on the visible payroll lands in exactly one of the seven
       * buckets - the classification above is a single if/else chain - so these
       * add up by construction rather than by hope. `accounted` is asserted in
       * a test, because a bucket added later and not shown is precisely the
       * fault this is here to stop.
       */
      /* On the staff THAT day - somebody who had left is in no bucket, so
         counting them here would break the sum the test below asserts. */
      out.people = rows.length - out.gone.length;
      out.accounted =
        out.present.length + out.absent.length + out.leave.length + out.halfDay.length +
        out.holiday.length + out.sunday.length + out.unmarked.length;

      /*
       * Attendance for the DAY, by the report's own rule: out of the people who
       * were expected, not out of the staff list. A weekly off and a paid
       * holiday are in neither half - nobody failed to attend them - and a half
       * day is half a day lost. A day nobody has marked is "not known", never
       * 100%.
       */
      out.rate = (() => {
        /*
         * One day's marks, counted the way a month's are - each person keeps
         * their own code, so CL/SL/PL land in paid-time-off and AD in absence,
         * rather than being folded into a bucket the rule does not know.
         */
        const counts = {};
        const add = (code) => { if (code) counts[code] = (counts[code] || 0) + 1; };
        for (const group of [out.present, out.absent, out.leave, out.halfDay, out.holiday, out.sunday]) {
          for (const p of group) add(p.code);
        }
        const pct = attendancePercent([{ mark_counts: counts }]);
        /* The number as well as the words, for the window chart - which must
           not parse "96%" back out of a string. */
        out.rateValue = pct;
        return pct === null ? '—' : `${Math.round(pct)}%`;
      })();

      return {
        ...out,
        startsAt: standard.in_time,
        endsAt: standard.out_time,
        grace,
        dayHours: Number(period.hours_per_day) || 9,
      };
}

/**
 * A tile's line over the window. A day nothing was marked on is a gap - the
 * line stops and starts again - never a drop to nought. Drawn in the tile's
 * own colour (`currentColor`), so a brand's colours reach it.
 */
function Sparkline({ values }) {
  const real = values.filter((v) => v !== null && v !== undefined);
  if (real.length < 2) return <span className="kpi-spark empty" aria-hidden="true" />;
  const W = 120;
  const H = 30;
  const hi = Math.max(...real, 1);
  const x = (i) => (i * W) / Math.max(1, values.length - 1);
  const y = (v) => H - 2 - (v / hi) * (H - 4);
  const runs = [];
  let run = [];
  values.forEach((v, i) => {
    if (v === null || v === undefined) {
      if (run.length > 1) runs.push(run);
      run = [];
    } else run.push([x(i), y(v)]);
  });
  if (run.length > 1) runs.push(run);
  return (
    <svg className="kpi-spark" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
      {runs.map((r, i) => (
        <g key={i}>
          <path
            d={`M${r[0][0]},${H} L${r.map(([a, b]) => `${a},${b}`).join(' L')} L${r[r.length - 1][0]},${H} Z`}
            fill="currentColor"
            fillOpacity="0.14"
          />
          <polyline
            points={r.map(([a, b]) => `${a},${b}`).join(' ')}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        </g>
      ))}
    </svg>
  );
}

/**
 * A line of attendance over time.
 *
 * Inline SVG, no charting library - the whole of what this needs is a
 * polyline and some text, and the single-file build has to stay small enough
 * to send on WhatsApp.
 *
 * Two rules it keeps. The scale starts at a floor rather than at zero,
 * because real attendance sits between 85 and 100 and a 0-100 axis draws a
 * flat line across the top that says nothing; the floor is LABELLED so
 * nobody reads a half-height point as 50%. And a point with nothing marked
 * is a GAP in the line, not a zero - zero would read as "nobody came in".
 */
function LineChart({ points, onPoint, compare = false, height = 190 }) {
  const real = points.filter((p) => p.value !== null);
  /* The window before, dashed, day for day - drawn only on the daily view. */
  const before = compare ? points.map((p) => (p.compare === undefined ? null : p.compare)) : [];
  if (real.length < 2) {
    return <p className="muted small">Not enough marked days yet to draw a line.</p>;
  }
  const floorOf = [...real.map((p) => p.value), ...before.filter((v) => v !== null)];
  const lo = Math.max(0, Math.floor(Math.min(...floorOf) / 5) * 5 - 5);
  const hi = 100;
  const W = 760;
  const H = height;
  const padL = 34;
  const padR = 10;
  const padT = 18;
  const padB = 26;
  const x = (i) => padL + (i * (W - padL - padR)) / Math.max(1, points.length - 1);
  const y = (v) => padT + ((hi - v) / (hi - lo)) * (H - padT - padB);

  /* Broken into runs, so a day with no marks leaves a gap rather than a line
     dropping to the floor and back. */
  const runs = [];
  let run = [];
  points.forEach((p, i) => {
    if (p.value === null) {
      if (run.length > 1) runs.push(run);
      run = [];
    } else {
      run.push([x(i), y(p.value)]);
    }
  });
  if (run.length > 1) runs.push(run);
  const beforeRuns = [];
  let brun = [];
  before.forEach((v, i) => {
    if (v === null) {
      if (brun.length > 1) beforeRuns.push(brun);
      brun = [];
    } else {
      brun.push([x(i), y(v)]);
    }
  });
  if (brun.length > 1) beforeRuns.push(brun);

  const ticks = [lo, Math.round((lo + hi) / 2), hi];
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Attendance over time">
      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} x2={W - padR} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeWidth="1" />
          <text x={padL - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">
            {t}%
          </text>
        </g>
      ))}
      {beforeRuns.map((r, i) => (
        <polyline
          key={`b${i}`}
          points={r.map(([px, py]) => `${px},${py}`).join(' ')}
          fill="none"
          stroke="var(--muted)"
          strokeOpacity="0.7"
          strokeWidth="1.6"
          strokeDasharray="5 5"
          strokeLinejoin="round"
        />
      ))}
      {runs.map((r, i) => (
        <polyline
          key={i}
          points={r.map(([px, py]) => `${px},${py}`).join(' ')}
          fill="none"
          stroke="var(--tile-1-ink)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      ))}
      {points.map((p, i) =>
        p.value === null ? null : (
          <g key={p.label} onClick={() => onPoint?.(p)} style={{ cursor: onPoint ? 'pointer' : 'default' }}>
            <circle cx={x(i)} cy={y(p.value)} r="4" fill="var(--surface)" stroke="var(--tile-1-ink)" strokeWidth="2.5" />
            {/* A generous invisible target, because a 4px dot is not something
                anybody hits with a finger. */}
            <circle cx={x(i)} cy={y(p.value)} r="14" fill="transparent">
              <title>{`${p.label} — ${Math.round(p.value)}%${p.note ? ` · ${p.note}` : ''}`}</title>
            </circle>
            {points.length <= 14 && (
              <text x={x(i)} y={y(p.value) - 11} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text)">
                {Math.round(p.value)}%
              </text>
            )}
          </g>
        )
      )}
      {points.map((p, i) =>
        i % Math.ceil(points.length / 10) ? null : (
          <text key={`l${p.label}`} x={x(i)} y={H - 7} textAnchor="middle" fontSize="11" fill="var(--muted)">
            {p.label}
          </text>
        )
      )}
    </svg>
  );
}

/**
 * A donut, drawn with one circle per slice and a dash offset.
 *
 * The number in the middle is the OVERALL figure, not the sum of the slices -
 * attendance across everybody, which is not the average of four company
 * percentages when the companies are different sizes. Each slice is sized by
 * headcount and labelled with its own rate, so the two readings stay apart.
 */
function Donut({ slices, middle, caption, size = 150 }) {
  const total = slices.reduce((n, s) => n + s.weight, 0);
  if (!total) return <p className="muted small">Nothing to show yet.</p>;
  const r = 54;
  const c = 2 * Math.PI * r;
  let at = 0;
  return (
    <div className="donut-wrap">
      <svg width={size} height={size} viewBox="0 0 140 140" role="img" aria-label={caption}>
        <g transform="rotate(-90 70 70)">
          {slices.map((s) => {
            const len = (s.weight / total) * c;
            const el = (
              <circle
                key={s.label}
                cx="70"
                cy="70"
                r={r}
                fill="none"
                stroke={s.colour}
                strokeWidth="22"
                strokeDasharray={`${Math.max(0, len - 2)} ${c}`}
                strokeDashoffset={-at}
              >
                <title>{`${s.label} — ${s.text}`}</title>
              </circle>
            );
            at += len;
            return el;
          })}
        </g>
        <text x="70" y="68" textAnchor="middle" fontSize="22" fontWeight="700" fill="var(--text)">
          {middle}
        </text>
        <text x="70" y="86" textAnchor="middle" fontSize="10" fill="var(--muted)">
          {caption}
        </text>
      </svg>
      <div className="donut-legend">
        {slices.map((s) => (
          <div key={s.label} title={`${s.label} — ${s.text}`}>
            <span className="dot" style={{ background: s.colour }} />
            <span className="ellipsis">{s.label}</span>
            <span className="v">{s.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * THE PRIORITY ACTION CENTER (v2.51.0). Everything waiting, in the brief's
 * six piles, from `shared/actionCenter.js` - which only sorts what the page
 * already had. Each line opens the screen that can act on it.
 */
const PRIORITY_WORD = { urgent: 'Urgent', high: 'High', normal: 'Normal' };
function ActionCenter({ groups, onGo, narrowed }) {
  const [open, setOpen] = useState({});
  const total = groups.reduce((sum, g) => sum + g.items.length, 0);
  if (!total) {
    return (
      <div className="card ac-card ac-clear">
        <h2>Priority actions</h2>
        <p className="muted small">Nothing is waiting — no approvals, payments or problems need anybody right now.</p>
      </div>
    );
  }
  const title = (text) => {
    const bare = String(text).replace(/^\s*\d[\d,]*\s+/, '');
    return bare.charAt(0).toUpperCase() + bare.slice(1);
  };
  return (
    <div className="card ac-card">
      <div className="ac-head">
        <span className="ac-head-ico">
          <Glyph name="alert" size={15} />
        </span>
        <h2>Priority Action Center</h2>
        <span className="ac-total">{total} pending</span>
        {narrowed ? (
          <span className="muted small">Approvals and renewals are for the whole office; the month&rsquo;s lines follow the filters.</span>
        ) : null}
      </div>
      <div className="ac-grid">
        {groups
          .filter((g) => g.items.length)
          .map((g) => {
            const shown = open[g.key] ? g.items : g.items.slice(0, 3);
            return (
              <section key={g.key} className={`ac-cat ac-${g.key}`}>
                <header>
                  <span className="ac-ico">
                    <Glyph name={g.icon} size={14} />
                  </span>
                  <span className="ac-label">{g.label}</span>
                  <span className="ac-n">{g.items.length}</span>
                </header>
                <ul>
                  {shown.map((item) => (
                    <li key={item.key} className={`ac-item p-${item.priority}`}>
                      <span className="ac-count" title="Records affected">{item.count ?? '•'}</span>
                      <span className="ac-text">
                        <span className="ac-title" title={item.text}>{title(item.text)}</span>
                        <span className="ac-meta">
                          <span className={`ac-pri p-${item.priority}`}>{PRIORITY_WORD[item.priority]}</span>
                          {item.due ? <span>due {item.due}</span> : null}
                          <span>{item.who}</span>
                        </span>
                      </span>
                      <button className="ac-go" onClick={() => onGo(item.go, item.focus || undefined)}>
                        Open
                      </button>
                    </li>
                  ))}
                </ul>
                {g.items.length > 3 ? (
                  <button className="link ac-more" onClick={() => setOpen({ ...open, [g.key]: !open[g.key] })}>
                    {open[g.key] ? 'show fewer' : `show all ${g.items.length}`}
                  </button>
                ) : null}
              </section>
            );
          })}
      </div>
    </div>
  );
}
