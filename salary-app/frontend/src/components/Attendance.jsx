import { missingOutCandidates } from '../../../shared/missingOut.js';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  absentDaysFromAttendance,
  ATTENDANCE_CODES,
  CODE_ALIASES,
  countMarks,
  minutesFromAttendance,
  daysPresent,
  shownMark,
  paidLeaveDays,
} from '../../../shared/calc.js';
import { days, daysInMonth, isSunday, weekday } from '../format.js';
import { leftLabel } from '../../../shared/onStaff.js';
import { todayIso } from '../../../shared/today.js';
import {
  departureTime,
  formatDuration,
  dayGrace,
  minutesForMark,
  monthTotals,
  readTimes,
  TIME_FIELDS,
  TIME_LABELS,
} from '../../../shared/timesheet.js';
import { punchTimes } from '../../../shared/punchLog.js';
import { isWeeklyOff, policyFor } from '../../../shared/weeklyOff.js';
import ScrollFrame from './ScrollFrame.jsx';
import AttendanceStatement from './AttendanceStatement.jsx';
import { TimeInput } from './TimeSheet.jsx';
import { api, STANDALONE } from '../api.js';
import PunchPhotoButton from './PunchPhotoView.jsx';
import { col, num, printReport } from '../printReport.js';
import { hoursForEmployee } from '../../../shared/lateEarly.js';

/**
 * The day-by-day grid from the left of the sheet.
 *
 * Clicking a day opens a menu: the marks by name - Present, Absent, Paid Leave
 * and so on - and below them the short hours or overtime for that day. Minutes
 * add up across the month into the OT/LT column, where they are paid or
 * deducted at the per-minute rate.
 */

/** Preset amounts of short time, the ones that actually come up. */
const MINUTE_PRESETS = [15, 30, 40, 45, 60, 90, 120];

export default function Attendance({ period, rows, codes, onSave, locked, onGo }) {
  const [draft, setDraft] = useState({}); // "employeeId:day" -> { code, minutes }
  const [query, setQuery] = useState('');
  const [branch, setBranch] = useState('');
  const [department, setDepartment] = useState('');
  const [picker, setPicker] = useState(null); // { employeeId, day, name }
  const [dayMarker, setDayMarker] = useState(null); // a whole day, for many people
  const [rangeFor, setRangeFor] = useState(null); // a stretch of days, for one person
  const [status, setStatus] = useState('');
  const [statementFor, setStatementFor] = useState(null);
  /*
   * The month's holidays, so a person's own statement can name the festival
   * on a day rather than leaving it as an unexplained blank. A nice-to-have:
   * if it cannot be read the grid works exactly as before.
   */
  const [holidays, setHolidays] = useState([]);
  useEffect(() => {
    if (!period?.id) return;
    api
      .get(`/periods/${period.id}/holidays`)
      .then(({ holidays: list }) => setHolidays(list || []))
      .catch(() => setHolidays([]));
  }, [period?.id]);
  /*
   * WHICH DAYS WERE PUNCHED FROM A PHONE (v2.65.1).
   *
   * Dinesh, on this grid: *"PHOTO WALE PUNCH KESE PATA CHALENGE"*. The
   * photos were in Reports -> Punch log and nowhere he was standing. One
   * request for the month - the same one the Time tab and the in/out
   * register read - and a camera on the day. It reads; it marks nothing and
   * pays nothing. The single file has no phone punching, so it does not ask.
   */
  const [phoneDays, setPhoneDays] = useState({});
  useEffect(() => {
    if (STANDALONE || !period?.year) return;
    const month = `${period.year}-${String(period.month).padStart(2, '0')}`;
    let live = true;
    api
      .get(`/punches/month?month=${month}`)
      .then(({ punches }) => {
        if (!live) return;
        const out = {};
        for (const [id, byDay] of Object.entries(punches || {})) {
          for (const [day, list] of Object.entries(byDay || {})) {
            const phone = (list || []).filter((p) => p.phone);
            if (!phone.length) continue;
            out[`${id}:${day}`] = { count: phone.length, photos: phone.filter((p) => p.photo_id).length };
          }
        }
        setPhoneDays(out);
      })
      .catch(() => live && setPhoneDays({}));
    return () => { live = false; };
  }, [period?.year, period?.month]);
  const saveTimer = useRef(null);

  const total = daysInMonth(period.year, period.month);
  /*
   * TODAY'S COLUMN, marked - and only when today is actually IN this month.
   * Opening October in November and seeing a day lit up would be worse than
   * not marking it at all, because it would be wrong rather than missing.
   */
  const todayDay = useMemo(() => {
    const now = new Date();
    return now.getFullYear() === Number(period.year) && now.getMonth() + 1 === Number(period.month)
      ? now.getDate()
      : 0;
  }, [period.year, period.month]);
  const monthName = new Date(period.year, period.month - 1, 1).toLocaleString('en-IN', { month: 'long' });
  const dayList = useMemo(() => Array.from({ length: total }, (_, i) => i + 1), [total]);

  /*
   * HOW FAR A BLANK-FILL MAY REACH.
   *
   * Filling blank days as Present used to run to the end of the month, which
   * marks days that have not happened. The month then reads 100% attended, a
   * real absence next Tuesday arrives into a day already marked Present, and
   * nobody notices. On the monthly-hours rule it is worse than cosmetic: a
   * day marked P is a day that owes its hours.
   *
   * In a past month `todayDay` is 0 and the whole month fills, which is right -
   * a closed month is being written up after the fact. A month that has NOT
   * STARTED fills nothing (v2.81.4): it can now be opened a few days early so
   * staff can apply for leave in it, and marking it Present ahead is the very
   * thing this bound exists to stop.
   */
  const notStarted = useMemo(() => {
    const now = new Date();
    return Number(period.year) * 12 + Number(period.month) > now.getFullYear() * 12 + now.getMonth() + 1;
  }, [period.year, period.month]);
  const fillableDays = useMemo(
    () => (notStarted ? [] : todayDay ? dayList.filter((d) => d <= todayDay) : dayList),
    [dayList, todayDay, notStarted]
  );
  const daysAhead = dayList.length - fillableDays.length;

  /*
   * The branches and departments actually on THIS month's rows - not every
   * one the company has ever had. A filter offering a branch nobody on
   * screen belongs to only ever empties the grid.
   */
  const branches = useMemo(
    () => [...new Set(rows.map((r) => r.branch_name).filter(Boolean))].sort(),
    [rows]
  );
  const departments = useMemo(
    () => [...new Set(rows.map((r) => r.department).filter(Boolean))].sort(),
    [rows]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) => {
      if (branch && (r.branch_name || '') !== branch) return false;
      if (department && (r.department || '') !== department) return false;
      if (!q) return true;
      return (
        r.employee_name.toLowerCase().includes(q) ||
        (r.employee_code || '').toLowerCase().includes(q) ||
        (r.company_name || '').toLowerCase().includes(q)
      );
    });
  }, [rows, query, branch, department]);

  /**
   * The month as a muster roll — one line per person, one column per day.
   *
   * It reads the SAME marks the grid is showing, unsaved edits included
   * (`effectiveAttendance`), so the paper is what is on the screen in front
   * of whoever pressed the button. Nothing is counted twice: the tallies at
   * the end are the row's own, from `countMarks`, which is what the sheet is
   * paid from.
   */
  /*
   * The lines and the month columns are worked out ONCE and read by both the
   * printed muster and the Excel export, so the paper and the spreadsheet say
   * what the grid says. A third copy of these tallies is exactly how the old
   * muster came to leave official duty out of P.
   */
  const musterLines = () =>
    filtered.map((row) => {
      const merged = effectiveAttendance(row);
      return {
        row,
        merged,
        counts: countMarks(merged),
        minutes: minutesFromAttendance(merged),
        absent: absentDaysFromAttendance(merged, period),
      };
    });
  const tally = (line, ...codes) => codes.reduce((sum, c) => sum + (line.counts[c] || 0), 0);
  /*
   * THE SAME COLUMNS AS THE GRID ABOVE, and that is the point of them.
   * The printout once had a third set: its P left OUT official duty, which
   * the screen counts, so somebody out on the company's business was present
   * on screen and nowhere on the paper; and its one Leave column added UNPAID
   * leave in with the paid codes, hiding the only one of them that costs a
   * day's pay. A muster that is signed must say what the screen it came from
   * says.
   */
  const MUSTER_SUMMARY = [
    ['P', (l) => daysPresent(l.counts)],
    ['A', (l) => tally(l, 'A', 'AD')],
    ['HF', (l) => tally(l, 'HF')],
    ['WO', (l) => tally(l, 'S', 'SP')],
    ['HOL', (l) => tally(l, 'PH', 'HP')],
    ['PL', (l) => paidLeaveDays(l.counts)],
    ['LWP', (l) => tally(l, 'UL')],
    ['Days lost', (l) => l.absent, 'In days of PAY - a half day costs 0.5 and a double absence costs 2.'],
    ['OT/LT min', (l) => l.minutes],
  ];
  const musterSubtitle = () =>
    [
      `${monthName} ${period.year}`,
      query.trim() && `matching “${query.trim()}”`,
      branch && branch,
      department && department,
    ]
      .filter(Boolean)
      .join(' · ');

  /**
   * The month as a muster roll — one line per person, one column per day.
   *
   * It reads the SAME marks the grid is showing, unsaved edits included
   * (`effectiveAttendance`), so the paper is what is on the screen in front
   * of whoever pressed the button. Nothing is counted twice: the tallies at
   * the end are the row's own, from `countMarks`, which is what the sheet is
   * paid from.
   */
  const printMuster = () => {
    const lines = musterLines();
    printReport({
      title: 'Attendance muster',
      subtitle: musterSubtitle(),
      meta: [`${lines.length} ${lines.length === 1 ? 'person' : 'people'} · ${total} days`],
      landscape: true,
      compact: true,
      columns: [
        col('#', (_l, i) => i + 1, '2%'),
        col('Employee', (l) => l.row.employee_name, '12%'),
        ...dayList.map((d) => ({
          head: String(d),
          /* The weekday under the number, so a Sunday is obvious on paper. */
          sub: weekday(period.year, period.month, d),
          /*
           * The off days are shaded, the column shaded on screen. Thirty-one
           * identical columns are otherwise read by counting across with a
           * finger - and the week it is in is the first thing somebody
           * checking a muster looks for.
           */
          tint: isSunday(period.year, period.month, d),
          get: (l) => shownMark((l.merged[d]?.code || l.merged[d] || '').toString()),
          align: 'mid',
        })),
        ...MUSTER_SUMMARY.map(([head, get]) => num(head, (l) => get(l) || '')),
      ],
      rows: lines,
      /* The codes, because a muster is read by somebody who did not mark it. */
      footer: `${Object.entries(ATTENDANCE_CODES)
        .map(([code, meta]) => `${code} ${meta.label}`)
        .join(' · ')}. Days lost is in days of PAY — a half day costs 0.5 and a double absence costs 2.`,
    });
  };

  /**
   * THE SAME MUSTER, AS AN EXCEL FILE. Dinesh: "excel export ka option nahi
   * he". It existed only inside Reports → Import (the round-trip file, marks
   * only, everybody regardless of the filters). This one is what is on the
   * screen: the filtered people, the marks as the grid shows them, the month
   * columns, and the hours clocked each day on a second sheet. ExcelJS is
   * loaded only when the button is pressed, so the page does not carry it.
   */
  const [exporting, setExporting] = useState('');
  const exportExcel = async () => {
    setExporting('Making the file…');
    try {
      const [{ default: ExcelJS }, { buildAttendanceWorkbook }] = await Promise.all([
        import('exceljs'),
        import('../../../shared/attendanceExcel.js'),
      ]);
      const lines = musterLines();
      const wb = buildAttendanceWorkbook(ExcelJS, {
        title: `Attendance - ${monthName} ${period.year}`,
        subtitle: musterSubtitle(),
        days: dayList.map((d) => ({
          day: d,
          weekday: weekday(period.year, period.month, d),
          off: isSunday(period.year, period.month, d),
        })),
        summary: MUSTER_SUMMARY.map(([head, , note]) => ({ head, note })),
        people: lines.map((l) => ({
          name: l.row.employee_name,
          code: l.row.employee_code,
          company: l.row.company_name,
          department: l.row.department,
          marks: Object.fromEntries(
            dayList.map((d) => [d, shownMark((l.merged[d]?.code || l.merged[d] || '').toString())])
          ),
          worked: Object.fromEntries(
            dayList.map((d) => {
              const entry = l.merged[d];
              const w = entry && typeof entry === 'object' ? readTimes(entry, { deductLunch: !period.lunch_paid }).worked : null;
              return [d, w === null || w === undefined ? null : Math.round(w)];
            })
          ),
          figures: MUSTER_SUMMARY.map(([, get]) => get(l) || null),
        })),
        legend: Object.entries(ATTENDANCE_CODES).map(([code, meta]) => [code, meta.label]),
      });
      const blob = new Blob([await wb.xlsx.writeBuffer()], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `Attendance-${monthName}-${period.year}.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExporting('');
    } catch (err) {
      setExporting(`Could not make the file: ${err.message}`);
    }
  };

  const entryOf = (row, day) => {
    const key = `${row.employee_id}:${day}`;
    if (key in draft) return draft[key];
    const stored = row.attendance?.[day];
    if (!stored) return { code: '', minutes: 0 };
    // The server sends { code, minutes }; a bare code is still understood.
    return typeof stored === 'object' ? stored : { code: stored, minutes: 0 };
  };

  /** Marks as they stand including unsaved edits, for the live counts. */
  const effectiveAttendance = (row) => {
    const merged = {};
    for (const day of dayList) {
      const entry = entryOf(row, day);
      if (entry.code || entry.minutes) merged[day] = entry;
    }
    return merged;
  };

  const queueSave = (next) => {
    clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(async () => {
      const entries = Object.entries(next).map(([key, entry]) => {
        const [employee_id, day] = key.split(':');
        /*
         * The stored "the rule wrote this" flag must never ride back on a
         * save. Spread with a new mark - a date range, a day marker - it
         * would tell the server the RULE chose that leave, and the next
         * punch import could overwrite it. Only the missing-out sweep below
         * says so, on purpose, with `rule_half_day`.
         */
        const { missing_out: _flag, marked_by_hand: _hand, times_by_hand: _typed, rule_half_day: rule, ...rest } = entry;
        return {
          employee_id: Number(employee_id),
          day: Number(day),
          ...rest,
          ...(rule ? { missing_out: 1 } : {}),
        };
      });
      if (!entries.length) return;
      setStatus('Saving…');
      try {
        await onSave(entries);
        setDraft({});
        setStatus('Saved');
        setTimeout(() => setStatus(''), 1500);
      } catch (err) {
        setStatus(err.message);
      }
    }, 700);
  };

  useEffect(() => () => clearTimeout(saveTimer.current), []);

  useEffect(() => {
    if (!picker) return undefined;
    const onKey = (e) => e.key === 'Escape' && setPicker(null);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picker]);

  /*
   * WHAT SITS UNDER EACH MARK.
   *
   * HR, looking at the grid: *"sir iske place pe total hours hi rakho na
   * ismai jiska minus hai uska kam ho raha hai salary jiska + hai uska salry
   * jyada ho raha hai"* — put the total hours there instead of the ± minutes.
   *
   * Her reason is not right on this month's rule: `calc.js` charges the
   * MONTH's hours total on `monthly`/`monthly_late`, and the daily minutes
   * are not charged individually at all. But the request is, because the
   * hours are the thing the month is actually judged on, and a column of
   * ±119s reads as a column of deductions.
   *
   * So the hours are shown by default and the ± is one click away. NEITHER
   * CHANGES A RUPEE — it is the same day either way, and the strip says so.
   */
  const [under, setUnder] = useState(() => {
    try {
      return localStorage.getItem('attendance-under') || 'hours';
    } catch {
      return 'hours';
    }
  });
  const chooseUnder = (next) => {
    setUnder(next);
    try {
      localStorage.setItem('attendance-under', next);
    } catch {
      /* a private window throws on touching storage; the grid must not go down for it */
    }
  };

  const setEntry = (employeeId, day, patch) => {
    if (locked) return;
    const key = `${employeeId}:${day}`;
    const row = rows.find((r) => r.employee_id === employeeId);
    const current = row ? entryOf(row, day) : { code: '', minutes: 0 };
    const entry = { ...current, ...patch };
    /*
     * THE NO-OUT-PUNCH HALF DAY IS THE RULE'S, ANY EDIT HERE IS A PERSON'S.
     *
     * The day arrives from the server carrying `missing_out: 1`, and this menu
     * sends the whole entry back - so leaving the flag on would tell the server
     * the rule had written a mark a person just picked, and the next import
     * would be free to change it again. Dropped on every edit. And typing the
     * departure onto the rule's half day is the answer to it: the day goes
     * back to a full one, its minutes worked out as a present day.
     */
    const ruleHalf = Number(current.missing_out) === 1;
    delete entry.missing_out;
    if (ruleHalf && !('code' in patch) && patch.out_time) entry.code = 'P';
    entry.code = String(entry.code || '').trim().toUpperCase();
    if (entry.code && !codes[entry.code]) return; // ignore anything not in the legend
    /*
     * A CLOCK TIME CHANGING MUST RE-WORK THE DAY'S MINUTES.
     *
     * `queueSave` sends `minutes` on every entry, and `setAttendance` leaves a
     * caller's own minutes alone - so typing an out time here while carrying
     * the old figure would save new hours with the old deduction beside them.
     * That is exactly the bug the Time tab had in v2.0.0.
     *
     * `minutesForMark` is the one rule, judged by the mark the day ends up
     * with, so this menu, the Time tab, the server and the import preview all
     * give one answer.
     */
    const touchedTime = TIME_FIELDS.some((f) => f in patch);
    entry.minutes = touchedTime && row
      ? minutesForMark(entry, {
          hoursPerDay: hoursForEmployee(row, { period }),
          code: entry.code,
          deductLunch: !period.lunch_paid,
          graceMinutes: dayGrace(period),
        })
      : Number(entry.minutes) || 0;
    const next = { ...draft, [key]: entry };
    setDraft(next);
    queueSave(next);
  };

  /*
   * Was this day ever a working day for this person?
   *
   * The app assumed Sunday everywhere, which is right for most of the staff and
   * wrong for the rest - a driver off on Thursday, an office on alternate
   * Saturdays. Their own weekly off wins, then their company's, then Sunday.
   * Only *which* days are off moves: `S` still means the weekly off and `SP`
   * still means it was worked, which is what the Sunday register pays from.
   */
  const offFor = (row, day) =>
    isWeeklyOff(
      period.year,
      period.month,
      day,
      policyFor(row, { weekly_off: row?.company_weekly_off })
    );

  /** Mark a whole row, skipping days that already carry a mark. */
  const fillRow = (row, code) => {
    if (locked) return;
    const next = { ...draft };
    for (const day of fillableDays) {
      const entry = entryOf(row, day);
      if (entry.code) continue;
      if (code === 'S' && !offFor(row, day)) continue;
      next[`${row.employee_id}:${day}`] = { ...entry, code };
    }
    setDraft(next);
    queueSave(next);
  };

  /**
   * A stretch of days for one person - a fortnight off, a long illness. Unlike
   * the blank-fill this replaces what is already there, because it normally
   * runs after everybody has been marked Present.
   *
   * Sundays are left alone: they are already an off day and marking them absent
   * would dock a day nobody was due to work. The exception is a Sunday mark
   * itself (S or SP), which then applies to *only* the Sundays in the range.
   */
  const markRange = (row, from, to, code) => {
    if (locked) return 0;
    const [start, end] = from <= to ? [from, to] : [to, from];
    const sundayMark = ATTENDANCE_CODES[code]?.sunday > 0 || code === 'S';
    const next = { ...draft };
    let changed = 0;
    for (let day = start; day <= end; day++) {
      if (offFor(row, day) !== sundayMark) continue;
      const entry = entryOf(row, day);
      if (entry.code === code) continue;
      next[`${row.employee_id}:${day}`] = { ...entry, code };
      changed++;
    }
    if (!changed) return 0;
    setDraft(next);
    queueSave(next);
    return changed;
  };

  const clearRow = (row) => {
    if (locked) return;
    const next = { ...draft };
    for (const day of dayList) next[`${row.employee_id}:${day}`] = { code: '', minutes: 0 };
    setDraft(next);
    queueSave(next);
  };

  /**
   * One day, many people - a festival holiday that only some of the staff take,
   * a strike, a day the office shut. Unlike the row and grid fills, this one
   * can be told to replace marks that are already there, because it is usually
   * run after everybody has been marked Present.
   */
  const markDay = (day, code, employeeIds, replaceExisting) => {
    if (locked) return 0;
    const next = { ...draft };
    let changed = 0;
    for (const employeeId of employeeIds) {
      const row = rows.find((r) => r.employee_id === employeeId);
      if (!row) continue;
      const entry = entryOf(row, day);
      if (entry.code && !replaceExisting) continue;
      if (entry.code === code) continue;
      next[`${employeeId}:${day}`] = { ...entry, code };
      changed++;
    }
    if (!changed) return 0;
    setDraft(next);
    queueSave(next);
    return changed;
  };

  /**
   * Mark everybody on screen Present in one go - the usual starting point for a
   * month, where most people worked most days and only the exceptions need
   * marking afterwards. Days that already carry a mark are left alone, so this
   * is safe to press again later in the month, and Sundays are marked S rather
   * than Present. Only the employees currently listed are touched, so a search
   * narrows it.
   */
  const markEveryonePresent = () => {
    if (locked) return;
    const blanks = filtered.reduce(
      (count, row) => count + fillableDays.filter((day) => !entryOf(row, day).code).length,
      0
    );
    if (!blanks) {
      setStatus(daysAhead
        ? `Every day up to today already has a mark (${daysAhead} still to come)`
        : 'Every day already has a mark');
      setTimeout(() => setStatus(''), 3500);
      return;
    }
    const scope = filtered.length === rows.length ? 'all' : 'the';
    const ok = window.confirm(
      `Mark ${blanks} blank day${blanks === 1 ? '' : 's'} across ${scope} ${filtered.length} ` +
        `employee${filtered.length === 1 ? '' : 's'} as Present?\n\n` +
        'Sundays are marked S (off). Days that already have a mark are left as they are.' +
        (daysAhead
          ? `\n\nThe ${daysAhead} day${daysAhead === 1 ? '' : 's'} after today ` +
            `${daysAhead === 1 ? 'is' : 'are'} left blank — they have not happened yet.`
          : '')
    );
    if (!ok) return;

    const next = { ...draft };
    for (const row of filtered) {
      for (const day of fillableDays) {
        const entry = entryOf(row, day);
        if (entry.code) continue;
        next[`${row.employee_id}:${day}`] = {
          ...entry,
          code: offFor(row, day) ? 'S' : 'P',
        };
      }
    }
    setDraft(next);
    queueSave(next);
  };

  /*
   * DAYS WITH NO OUT PUNCH THAT THE RULE NEVER REACHED (v2.37.0).
   *
   * The half-day rule acts on what the import writes from now on and never
   * overwrites a stored mark, so a day imported before the update reads P with
   * an arrival and no departure for good. Offered here, named and counted, for
   * the office to press - never done by itself, because those days may already
   * have been looked at. Only finished days: today is still running.
   */
  const lastFinished = todayDay ? todayDay - 1 : total;
  const noOutDays = useMemo(
    () => (locked ? [] : missingOutCandidates(filtered, { entryOf, lastDay: lastFinished })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, draft, lastFinished, locked]
  );
  const halfDayNoOut = () => {
    if (!noOutDays.length) return;
    const people = [...new Set(noOutDays.map((d) => d.name))];
    const sample = noOutDays
      .slice(0, 8)
      .map((d) => `${d.name} — ${d.day} ${monthName}, in ${d.in_time}`)
      .join('\n');
    const ok = window.confirm(
      `Mark ${noOutDays.length} day${noOutDays.length === 1 ? '' : 's'} with no out punch as HALF DAY ` +
        `(${people.length} ${people.length === 1 ? 'person' : 'people'})?\n\n${sample}` +
        (noOutDays.length > 8 ? `\n…and ${noOutDays.length - 8} more` : '') +
        '\n\nEach costs half a day\u2019s pay. Typing the real out time on a day later puts it back to Present ' +
        'and works the hours out. Days somebody already marked by hand, or allowed/refused, are not touched.'
    );
    if (!ok) return;
    const next = { ...draft };
    for (const d of noOutDays) {
      const row = filtered.find((r) => r.employee_id === d.employee_id);
      next[`${d.employee_id}:${d.day}`] = { ...entryOf(row, d.day), code: 'HF', minutes: 0, rule_half_day: true };
    }
    setDraft(next);
    queueSave(next);
  };

  return (
    /* A month across the page: thirty-one columns want landscape paper. */
    <section className="attendance-page">
      <div className="toolbar">
        <input
          className="search"
          placeholder="Search employee"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {branches.length > 1 && (
          <label className="field inline">
            Branch
            <select value={branch} onChange={(e) => setBranch(e.target.value)}>
              <option value="">All branches</option>
              {branches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
        )}
        {departments.length > 1 && (
          <label className="field inline">
            Department
            <select value={department} onChange={(e) => setDepartment(e.target.value)}>
              <option value="">All departments</option>
              {departments.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
        )}
        <button className="primary" disabled={locked} onClick={markEveryonePresent}>
          Mark everyone Present
        </button>
        {noOutDays.length ? (
          <button
            className="danger"
            onClick={halfDayNoOut}
            title="Days that have finished with an in punch and no out punch, imported before the half-day rule existed"
          >
            No out punch: {noOutDays.length} day{noOutDays.length === 1 ? '' : 's'} → half day
          </button>
        ) : null}
        {/*
          * The way in to the importers, put where somebody marking attendance
          * is already standing. They live behind a fold on the Reports tab,
          * which is why Dinesh asked for an "excel import ka option" that had
          * been there all along.
          */}
        {onGo ? (
          <button
            onClick={() => onGo('reports', 'import')}
            title="Bring a month in from the attendance machine's Excel export instead of typing it"
          >
            Import from Excel
          </button>
        ) : null}
        {/*
          * THE MUSTER ROLL. Dinesh: *"attendance aur leave ka bhi print
          * report do"*. The grid on screen is a month of boxes to click;
          * what the office files is a muster - every name, every day, and
          * what each person's month came to.
          */}
        {/*
          * Which figure sits under each mark. It is a VIEW, not a rule — the
          * line beside it says so, because the whole reason it was asked for
          * was a worry that those ± figures were moving salaries.
          */}
        <span className="under-pick">
          <em>Under each mark</em>
          {[
            ['hours', 'Hours'],
            ['minutes', '+/− minutes'],
            ['off', 'Nothing'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={under === key ? 'chip active' : 'chip'}
              onClick={() => chooseUnder(key)}
            >
              {label}
            </button>
          ))}
          <em className="muted">neither changes the pay</em>
        </span>
        {/* The key for the camera, only once there is one on the grid. */}
        {Object.values(phoneDays).some((p) => p.photos) ? (
          <span className="phone-key muted small">
            {'\u{1F4F7}'} punched from a phone with a photo — click the day to see it
          </span>
        ) : null}
        <button className="ghost" onClick={printMuster} disabled={!filtered.length}>
          Print the muster
        </button>
        <button
          className="ghost"
          onClick={exportExcel}
          disabled={!filtered.length || exporting === 'Making the file…'}
          title="The people on screen, their marks, the month's figures, and the hours clocked each day"
        >
          {exporting === 'Making the file…' ? exporting : 'Export to Excel'}
        </button>
        {exporting && exporting !== 'Making the file…' ? <span className="error small">{exporting}</span> : null}
        <span className="muted small">Click any day to set the mark and its short hours.</span>
        <span className="grow" />
        {status && <span className="pill saving">{status}</span>}
        {locked && <span className="pill locked">Locked</span>}
      </div>

      <ScrollFrame className="dense">
        <table className="sheet attendance">
          <thead>
            <tr>
              <th className="sticky-name">Employee</th>
              {/* The code they are known by on the machine and in the bank
                  file. It is on every row already and was shown nowhere. */}
              <th className="sticky-code">Code</th>
              {dayList.map((d) => (
                <th
                  key={d}
                  className={[
                    isSunday(period.year, period.month, d) ? 'sunday' : '',
                    d === todayDay ? 'today' : '',
                  ].filter(Boolean).join(' ') || undefined}
                >
                  <button
                    className="day-head"
                    disabled={locked}
                    title={`Mark ${d} ${monthName} for several people at once${d === todayDay ? ' (today)' : ''}`}
                    onClick={() => setDayMarker(d)}
                  >
                    <span className="dow">{weekday(period.year, period.month, d)}</span>
                    <span>{d}</span>
                  </button>
                </th>
              ))}
              {/*
                * THE MONTH, PER PERSON. Counted off the marks on screen,
                * unsaved edits included - the same `countMarks` the salary
                * sheet is paid from, so these columns and the payslip cannot
                * disagree.
                */}
              <th title="Days present, including work from home and official duty">P</th>
              <th title="Days of salary these marks cost">Absent</th>
              <th title="Weekly off days (S). A Sunday somebody worked counts here too - its pay is on the Sunday tab.">WO</th>
              {/*
                * PAID HOLIDAYS, which were counted in no column at all.
                * His festival system writes PH onto a day for the staff a
                * festival covers, so every Diwali and Eid landed on the grid
                * and then showed up in none of these figures. The absent and
                * present report has had a holidays column all along; this is
                * the same count, where the marking is done.
                */}
              <th title="Paid holidays (PH) - a day off that costs nothing. A holiday somebody worked counts here too - its pay is on the Sunday tab.">HOL</th>
              <th title="Paid leave taken: CL, SL and PL. It costs nothing - it is here because the register is read for it, and because the grid has no column of its own for casual or sick leave.">PL</th>
              <th title="Leave without pay (unpaid leave)">LWP</th>
              <th title="Half days">HD</th>
              <th title="Hours actually clocked this month, from the in and out times">Hours</th>
              <th title="Short hours (negative) and overtime (positive) for the month">Minutes</th>
              <th>Whole row</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const merged = effectiveAttendance(row);
              const counts = countMarks(merged);
              const minutes = minutesFromAttendance(merged);
              /* Hours actually clocked, off the in/out times on the day -
                 NOT the OT/LT column, which is the difference from expected
                 and is a different question. */
              const worked = Math.round(
                monthTotals(Object.values(merged), {
                  // The month's own answer on the lunch break, like every other total.
                  deductLunch: !period.lunch_paid,
                  hoursPerDay: hoursForEmployee(row, { period }),
                }).worked
              );
              return (
                <tr key={row.employee_id}>
                  {/*
                    * A leaver still on the month is SAID OUT LOUD.
                    *
                    * Somebody who has left comes off this grid by itself -
                    * unless something is recorded against them, because they
                    * left on the 10th and are owed ten days. Then their name
                    * stays while the Employees tab and the Excel both say
                    * they are gone, and without this it reads as a fault
                    * rather than as money still to pay.
                    */}
                  <td className="sticky-name" title={row.company_name}>
                    {/* The name is the way into that person's own month. It
                        was plain text, which is not a way in - the fifth time
                        that exact shape has come up. */}
                    <button
                      type="button"
                      className="link name-link"
                      onClick={() => setStatementFor(row)}
                      title={`${row.employee_name} — their attendance, day by day`}
                    >
                      {row.employee_name}
                    </button>
                    {leftLabel(row, todayIso()) ? (
                      <span
                        className="pill left-tag"
                        title="They have left. They stay on this month because it owes them for the days they worked — days after the leaving date are paid unless they are marked absent."
                      >
                        {leftLabel(row, todayIso())}
                      </span>
                    ) : null}
                  </td>
                  <td className="sticky-code muted small">{row.employee_code || '—'}</td>
                  {dayList.map((d) => {
                    const entry = entryOf(row, d);
                    const open = picker?.employeeId === row.employee_id && picker?.day === d;
                    /* The day's hours, by the same reader the Time tab and
                       the payslip use — so no second opinion is possible. */
                    const worked = readTimes(entry, { deductLunch: !period.lunch_paid }).worked;
                    const phone = phoneDays[`${row.employee_id}:${d}`];
                    return (
                      <td
                        key={d}
                        className={`mark${offFor(row, d) ? ' sunday' : ''}${d === todayDay ? ' today' : ''}`}
                      >
                        <button
                          type="button"
                          className={`mark-cell code-${shownMark(entry.code) || 'none'}${open ? ' open' : ''}`}
                          disabled={locked}
                          title={
                            [
                              /*
                               * A BLANK DAY, SAID FOR WHAT IT IS (v2.55.2).
                               * Dinesh, on a blank Sunday: "what is this - no
                               * mark counted as a work". "Counted as worked"
                               * read as Sunday pay. Only A/HF/AD/UL (and unpaid
                               * leave) take money off, so a blank WORKING day is
                               * paid like a normal day until marked; a blank
                               * weekly off pays and docks nothing; a day still
                               * to come is just not here yet.
                               */
                              entry.code
                                ? codes[shownMark(entry.code)]?.label
                                : todayDay && d > todayDay
                                  ? 'Not marked - this day has not come yet'
                                  : offFor(row, d)
                                    ? 'Not marked - their weekly off: nothing extra paid, nothing cut'
                                    : 'Not marked yet - paid as a normal day until marked (A, leave, half day...)',
                              /* Worked on the day off: said on hover, paid on the Sunday tab. */
                              shownMark(entry.code) !== entry.code ? 'worked - on the Sunday tab' : '',
                              /* Both figures on hover, whichever is on screen. */
                              worked === null ? '' : `${formatDuration(worked)} worked`,
                              entry.minutes ? `${entry.minutes > 0 ? '+' : ''}${entry.minutes} minutes` : '',
                              phone
                                ? phone.photos
                                  ? `punched from a phone, with a photo - click to see it`
                                  : 'punched from a phone, no photo'
                                : '',
                            ]
                              .filter(Boolean)
                              .join(' · ')
                          }
                          onClick={() =>
                            setPicker(open ? null : { employeeId: row.employee_id, day: d, name: row.employee_name })
                          }
                          onKeyDown={(e) => {
                            // Typing a code still works: "a" for Absent, "p" for Present.
                            if (!/^[a-z]$/i.test(e.key)) return;
                            const typed = e.key.toUpperCase();
                            const match = codes[typed] ? typed : Object.keys(codes).find((c) => c.startsWith(typed));
                            if (match) {
                              e.preventDefault();
                              setEntry(row.employee_id, d, { code: match });
                            }
                          }}
                        >
                          {/* A Sunday or holiday worked reads as the day off it was
                              (v2.54.0); the work is on the Sunday tab. */}
                          <span className="mark-code">{shownMark(entry.code) || '·'}</span>
                          {phone ? (
                            <span className={`mark-phone${phone.photos ? ' with-photo' : ''}`} aria-hidden="true">
                              {phone.photos ? '\u{1F4F7}' : '\u{1F4F1}'}
                            </span>
                          ) : null}
                          {/*
                            * Hours where the clock knows them; otherwise the
                            * ± figure, because a day with minutes typed on it
                            * and nothing shown would hide a real deduction.
                            */}
                          {under === 'hours' && worked !== null ? (
                            <span className="mark-minutes hours">{formatDuration(worked)}</span>
                          ) : under !== 'off' && entry.minutes !== 0 ? (
                            <span className={`mark-minutes${entry.minutes < 0 ? ' short' : ' extra'}`}>
                              {entry.minutes > 0 ? `+${entry.minutes}` : entry.minutes}
                            </span>
                          ) : null}
                        </button>
                      </td>
                    );
                  })}
                  <td className="num">{daysPresent(counts) || '-'}</td>
                  <td className="num strong">{days(absentDaysFromAttendance(merged, period))}</td>
                  <td className="num">{(counts.S || 0) + (counts.SP || 0) || '-'}</td>
                  <td className="num">{(counts.PH || 0) + (counts.HP || 0) || '-'}</td>
                  <td className="num">{paidLeaveDays(counts) || '-'}</td>
                  <td className="num">{counts.UL || '-'}</td>
                  <td className="num">{counts.HF || '-'}</td>
                  <td className="num">{worked ? formatDuration(worked) : '-'}</td>
                  <td className={`num strong${minutes < 0 ? ' deduct' : ''}`}>
                    {minutes ? `${minutes > 0 ? '+' : ''}${minutes}` : '-'}
                  </td>
                  <td className="row-fill">
                    <select
                      value=""
                      disabled={locked}
                      onChange={(e) => {
                        if (e.target.value === '__clear') clearRow(row);
                        else if (e.target.value === '__range') setRangeFor(row);
                        else if (e.target.value) fillRow(row, e.target.value);
                        e.target.value = '';
                      }}
                    >
                      <option value="">Fill blanks…</option>
                      {Object.entries(offered(codes)).map(([code, meta]) => (
                        <option key={code} value={code}>{meta.label}</option>
                      ))}
                      <option value="__range">A date range…</option>
                      <option value="__clear">Clear the row</option>
                    </select>
                  </td>
                </tr>
              );
            })}
            {!filtered.length && (
              <tr>
                <td colSpan={total + 12} className="empty">No employees in this month yet.</td>
              </tr>
            )}
          </tbody>
        </table>
      </ScrollFrame>

      {picker && (() => {
        const row = rows.find((r) => r.employee_id === picker.employeeId);
        if (!row) return null;
        return (
          <DayPicker
            codes={codes}
            picker={picker}
            period={period}
            entry={entryOf(row, picker.day)}
            perMinute={row.per_minute}
            row={row}
            hoursPerDay={hoursForEmployee(row, { period })}
            deductLunch={!period.lunch_paid}
            stillToday={picker.day >= todayDay && todayDay > 0}
            onChange={(patch) => setEntry(picker.employeeId, picker.day, patch)}
            onClose={() => setPicker(null)}
          />
        );
      })()}

      {dayMarker && (
        <DayMarker
          codes={codes}
          day={dayMarker}
          period={period}
          rows={rows}
          entryOf={entryOf}
          onApply={markDay}
          onClose={() => setDayMarker(null)}
        />
      )}

      {rangeFor && (
        <RangeMarker
          codes={codes}
          row={rangeFor}
          period={period}
          entryOf={entryOf}
          onApply={markRange}
          onClose={() => setRangeFor(null)}
        />
      )}

      {statementFor && (
        <AttendanceStatement
          row={{ ...statementFor, attendance: effectiveAttendance(statementFor) }}
          period={period}
          holidays={holidays}
          onClose={() => setStatementFor(null)}
        />
      )}

      {/*
        * FOLDED, like the three other blocks on this page.
        *
        * Dinesh: *"attendance tab me bhi same karo"*, after the Time tab's
        * panels were cut down. Measured at 1420x1200: this card was 454px -
        * bigger than the grid above it - so reaching Sunday working and
        * Paid holidays meant scrolling past half a screen of explanation
        * every time.
        *
        * THE KEY ITSELF STAYS READABLE WITHOUT OPENING IT: the summary spells
        * out every mark in plain words, built from the same `codes` the list
        * below is built from, so a mark added later cannot appear in one and
        * not the other. What opening it adds is the exact salary effect per
        * mark and the five paragraphs of instructions - which are read a few
        * times, not every day.
        */}
      <details className="card fold legend-fold">
        <summary>
          <strong>What each mark does to the salary</strong>
          <span className="muted small legend-key">
            {' '}
            — {Object.entries(offered(codes)).map(([code, meta]) => `${code} ${String(meta.label).toLowerCase()}`).join(' · ')}
          </span>
        </summary>
        <div className="legend">
        <ul>
          {Object.entries(offered(codes)).map(([code, meta]) => (
            <li key={code}>
              <span className={`brush code-${code}`}>{code}</span>
              <span>
                {meta.label}
                {/* The name the office uses on paper, beside the code the app
                    has always saved. NOT a second mark - a second LWP next to
                    UL is exactly the duplicate category to avoid. */}
                {CODE_ALIASES[code] ? (
                  <span className="muted small"> · also written {CODE_ALIASES[code]}</span>
                ) : null}
              </span>
              <em>
                {meta.absent > 0
                  ? `−${meta.absent} day${meta.absent === 1 ? '' : 's'} salary`
                  : meta.sunday > 0
                    ? "+1 day's pay"
                    : 'no change'}
              </em>
            </li>
          ))}
        </ul>
        <p className="muted small">
          A day left blank counts as worked. <strong>Paid Leave</strong> costs nothing;{' '}
          <strong>Unpaid Leave</strong> deducts a day, the same as Absent, but is counted separately.
        </p>
        <p className="muted small">
          <strong>Click a date in the header</strong> to mark one day for several people at once.
          Pick the mark, then pick who: everyone, everyone of a religion, or names off a list. For
          festivals there is a better way — add them to <strong>Festivals &amp; holidays</strong>
          above, where they are kept as a list and can be re-applied.
        </p>
        <p className="muted small">
          <strong>A date range…</strong>, in the menu at the end of each row, covers one person
          over several days — a fortnight off, a long illness. It replaces whatever is on those
          days, and leaves Sundays alone.
        </p>
        <p className="muted small">
          <strong>Mark everyone Present</strong> fills every blank day for everybody on screen at
          once — Sundays as S, the rest as Present — so a month starts from "everyone worked" and
          only the exceptions need marking. It never overwrites a day that already has a mark, and
          a search narrows it to just those employees.
        </p>
        <p className="muted small">
          <strong>Short hours</strong> are set per day in the same menu — 30, 40, 60 minutes and so
          on. They add up over the month and come off at the per-minute rate
          (salary ÷ working days ÷ hours per day ÷ 60), so an hour short costs exactly an hour's pay.
          Overtime works the same way with a plus.
        </p>
        </div>
      </details>
    </section>
  );
}

/**
 * A stretch of days for one person - the other half of the day marker.
 *
 * Sundays are left out of an ordinary range, because they are already an off
 * day and marking somebody absent on one would dock a day they were never due
 * to work. Choosing a Sunday mark flips it round: the range then covers only
 * the Sundays in it.
 */
function RangeMarker({ codes, row, period, entryOf, onApply, onClose }) {
  const total = daysInMonth(period.year, period.month);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(total);
  const [code, setCode] = useState('A');

  const monthName = new Date(period.year, period.month - 1, 1).toLocaleString('en-IN', { month: 'long' });
  const sundayMark = codes[code]?.sunday > 0 || code === 'S';

  // Their own weekly off, same as the grid - a Thursday-off driver's range must
  // skip Thursdays, not Sundays.
  const policy = policyFor(row, { weekly_off: row?.company_weekly_off });
  const [start, end] = from <= to ? [from, to] : [to, from];
  const affected = [];
  for (let day = start; day <= end; day++) {
    if (isWeeklyOff(period.year, period.month, day, policy) !== sundayMark) continue;
    affected.push(day);
  }
  const changing = affected.filter((day) => entryOf(row, day).code !== code);
  const replacing = changing.filter((day) => entryOf(row, day).code);
  const cost = (codes[code]?.absent || 0) * changing.length;

  const dayOptions = Array.from({ length: total }, (_, i) => i + 1);

  return (
    <div className="picker-backdrop" onClick={onClose}>
      <div className="picker day-marker card" onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <strong>{row.employee_name}</strong>
          <span className="muted small">Mark a stretch of {monthName} in one go</span>
        </div>

        <div className="range-row">
          <label className="field">
            From
            <select value={from} onChange={(e) => setFrom(Number(e.target.value))}>
              {dayOptions.map((d) => (
                <option key={d} value={d}>
                  {d} ({weekday(period.year, period.month, d)})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            To
            <select value={to} onChange={(e) => setTo(Number(e.target.value))}>
              {dayOptions.map((d) => (
                <option key={d} value={d}>
                  {d} ({weekday(period.year, period.month, d)})
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Mark as
            <select value={code} onChange={(e) => setCode(e.target.value)}>
              {Object.entries(offered(codes)).map(([value, meta]) => (
                <option key={value} value={value}>
                  {meta.label}
                  {meta.absent > 0 ? ` (−${meta.absent} day${meta.absent === 1 ? '' : 's'})` : ''}
                </option>
              ))}
            </select>
          </label>
        </div>

        <p className="muted small">
          {sundayMark
            ? `Only the Sundays between ${start} and ${end} ${monthName} — ${affected.length} of them.`
            : `Sundays between ${start} and ${end} ${monthName} are left as they are, so ${affected.length} working ${affected.length === 1 ? 'day is' : 'days are'} covered.`}
          {replacing.length > 0 && ` ${replacing.length} already ${replacing.length === 1 ? 'has' : 'have'} a mark and will be replaced.`}
          {cost > 0 && ` That is ${cost} ${cost === 1 ? 'day' : 'days'} off the salary.`}
        </p>

        <div className="button-row">
          <button
            className="primary"
            disabled={!changing.length}
            onClick={() => {
              onApply(row, start, end, code);
              onClose();
            }}
          >
            {changing.length
              ? `Mark ${changing.length} ${changing.length === 1 ? 'day' : 'days'} ${codes[code]?.label}`
              : 'Nothing to change'}
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/**
 * One day, many people.
 *
 * Festival holidays are the reason this exists: Eid is a paid holiday for some
 * of the staff and an ordinary working day for the rest, so "mark everyone" is
 * the wrong tool. Pick the mark, then pick who - everyone shown, everyone of a
 * religion, or names ticked off a list.
 */
function DayMarker({ codes, day, period, rows, entryOf, onApply, onClose }) {
  const [code, setCode] = useState('PH');
  const [replaceExisting, setReplaceExisting] = useState(true);
  const [chosen, setChosen] = useState(() => new Set(rows.map((r) => r.employee_id)));
  const [query, setQuery] = useState('');

  const religions = useMemo(() => {
    const names = new Set();
    for (const row of rows) if (row.religion) names.add(row.religion);
    return [...names].sort();
  }, [rows]);

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.employee_name.toLowerCase().includes(q) ||
        (r.company_name || '').toLowerCase().includes(q) ||
        (r.religion || '').toLowerCase().includes(q)
    );
  }, [rows, query]);

  const toggle = (id) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };

  const selectOnly = (ids) => setChosen(new Set(ids));

  // What pressing Apply would actually do, so it is never a surprise.
  const picked = rows.filter((r) => chosen.has(r.employee_id));
  const already = picked.filter((r) => {
    const existing = entryOf(r, day).code;
    return existing && existing !== code;
  });
  const willChange = replaceExisting
    ? picked.filter((r) => entryOf(r, day).code !== code).length
    : picked.filter((r) => !entryOf(r, day).code).length;

  const label = `${weekday(period.year, period.month, day)} ${day} ${new Date(
    period.year,
    period.month - 1,
    1
  ).toLocaleString('en-IN', { month: 'long' })}`;

  return (
    <div className="picker-backdrop" onClick={onClose}>
      <div className="picker day-marker card" onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <strong>{label}</strong>
          <span className="muted small">Mark this one day for several people at once</span>
        </div>

        <label className="field">
          Mark
          <select value={code} onChange={(e) => setCode(e.target.value)}>
            {Object.entries(offered(codes)).map(([value, meta]) => (
              <option key={value} value={value}>
                {meta.label}
                {meta.absent > 0 ? ` (−${meta.absent} day${meta.absent === 1 ? '' : 's'})` : ''}
                {meta.sunday > 0 ? " (+1 day's pay)" : ''}
              </option>
            ))}
          </select>
        </label>

        <div className="who">
          <div className="who-head">
            <strong>Who</strong>
            <span className="muted small">{chosen.size} of {rows.length} chosen</span>
          </div>
          <div className="who-shortcuts">
            <button onClick={() => selectOnly(rows.map((r) => r.employee_id))}>Everyone</button>
            <button onClick={() => selectOnly([])}>Nobody</button>
            {religions.map((name) => (
              <button
                key={name}
                title={`Everyone whose religion is ${name}`}
                onClick={() => selectOnly(rows.filter((r) => r.religion === name).map((r) => r.employee_id))}
              >
                {name}
              </button>
            ))}
          </div>
          <input
            className="search"
            placeholder="Search to narrow the list"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <ul className="who-list">
            {listed.map((row) => (
              <li key={row.employee_id}>
                <label>
                  <input
                    type="checkbox"
                    checked={chosen.has(row.employee_id)}
                    onChange={() => toggle(row.employee_id)}
                  />
                  <span>{row.employee_name}</span>
                  <span className="muted small">
                    {row.religion || row.company_name}
                    {entryOf(row, day).code ? ` · now ${entryOf(row, day).code}` : ''}
                  </span>
                </label>
              </li>
            ))}
            {!listed.length && <li className="muted small">Nobody matches that.</li>}
          </ul>
        </div>

        <label className="check">
          <input
            type="checkbox"
            checked={replaceExisting}
            onChange={(e) => setReplaceExisting(e.target.checked)}
          />
          Replace marks already on this day
          {already.length > 0 && <span className="muted small"> ({already.length} would change)</span>}
        </label>

        <div className="button-row">
          <button
            className="primary"
            disabled={!willChange}
            onClick={() => {
              onApply(day, code, [...chosen], replaceExisting);
              onClose();
            }}
          >
            {willChange
              ? `Mark ${willChange} ${willChange === 1 ? 'person' : 'people'} ${codes[code]?.label}`
              : 'Nothing to change'}
          </button>
          <button onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** The menu for one day: the mark by name, then that day's short hours. */
/*
 * THE MARKS A DAY IS USUALLY GIVEN, shown at once in the day menu.
 *
 * Dinesh, at the menu: *"ye option bahut jyada he, isko kam karne he"* -
 * sixteen buttons for a choice that is nearly always P, A or a leave. The
 * rest (a holiday, Sunday or holiday worked, 24-hour duty, absent-double)
 * are one press away under "More marks", and a day already carrying one of
 * them still shows it. Nothing is removed: every mark is still one press.
 */
const EVERYDAY_MARKS = new Set(['P', 'A', 'HF', 'CL', 'SL', 'PL', 'UL', 'WH', 'OD', 'S']);
/* A retired mark (PL, once casual and sick leave are unpaid) is offered only
   where it is already the day's mark - a day carrying it has to stay readable. */
const offered = (codes, current) =>
  Object.fromEntries(Object.entries(codes).filter(([code, meta]) => !meta?.retired || code === current));

function DayPicker({
  codes, picker, period, entry, perMinute, row, hoursPerDay = 9, deductLunch = true,
  stillToday = false, onChange, onClose,
}) {
  const [custom, setCustom] = useState('');
  const [punches, setPunches] = useState(null);
  // The rarer marks fold away (see EVERYDAY_MARKS); the day's own mark is always shown.
  const [allMarks, setAllMarks] = useState(false);
  const date = new Date(period.year, period.month - 1, picker.day);
  const rate = Number(perMinute) || 0;
  const cost = (mins) => Math.round(Math.abs(mins) * rate);

  /*
   * WHERE THE MINUTES CAME FROM.
   *
   * Dinesh, hovering a cell reading "P / −50": *"yaha click karne se uske
   * time log bhi open ho esa ho sakta he, jisse −50 minute ka hisab mil
   * sake"*. The figure was on the grid and the sum behind it was two screens
   * away.
   *
   * It ASSEMBLES, it does not recalculate. `readTimes` and `minutesForMark`
   * are the same two functions the Time tab, the server and the payslip use,
   * so this cannot become a second opinion about the day.
   */
  const read = readTimes(entry, { deductLunch });
  const fromClock = minutesForMark(entry, {
    hoursPerDay,
    code: entry.code || '',
    deductLunch,
    graceMinutes: dayGrace(period || {}),
  });
  const expected = Math.round(Number(hoursPerDay) * 60);
  /* A figure somebody typed over the clock. Saying so is the whole point:
     otherwise the sum below reads as not adding up. */
  const typedOver = read.worked !== null && entry.minutes !== fromClock;

  /* The day's punches, fetched only when somebody actually asks. The office
     route; a month at a time, because that is what it answers. */
  const loadPunches = async () => {
    if (punches !== null || !row?.employee_id) return;
    try {
      const got = await api.get(`/employees/${row.employee_id}/punches?period_id=${period.id}`);
      setPunches(got);
    } catch {
      setPunches({ days: {}, matched_on: '', error: true });
    }
  };
  useEffect(() => {
    loadPunches();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row?.employee_id, picker.day]);

  const dayPunches = punches?.days?.[picker.day] || [];

  return (
    <div className="picker-backdrop" onClick={onClose}>
      <div className="picker card" onClick={(e) => e.stopPropagation()}>
        <div className="picker-head">
          <strong>{picker.name}</strong>
          <span className="muted small">
            {weekday(period.year, period.month, picker.day)} {picker.day}{' '}
            {date.toLocaleString('en-IN', { month: 'long' })}
          </span>
        </div>

        {/*
          * THE SUM, SPELT OUT. Clock times, then the punches behind them,
          * then what the minutes come to and whether anybody typed over it.
          */}
        <div className="picker-clock">
          <div className="picker-minutes-head">
            <strong>The clock on this day</strong>
            <span className="muted small">
              {read.worked === null ? 'hours not known' : formatDuration(read.worked)}
            </span>
          </div>

          {/*
            * TYPE THEM HERE, not on another tab.
            *
            * HR, on this very screen: *"punch krna bhul jye aur add krna ho
            * toh?"* — and when asked where the option was, *"na nhi hai"*.
            * It existed on the Time tab all along, which is a different tab
            * from the one somebody is standing on when they notice a missing
            * punch. Eleventh time for that shape.
            *
            * The same `TimeInput` the Time tab uses, so "930", "9.30" and
            * "6pm" are read the same way on both screens.
            */}
          <div className="picker-times">
            {TIME_FIELDS.map((field) => (
              <span key={field}>
                <em>{TIME_LABELS[field]}</em>
                <TimeInput
                  value={entry[field] || ''}
                  label={TIME_LABELS[field]}
                  onCommit={(next) => onChange({ [field]: next })}
                />
              </span>
            ))}
          </div>

          {Number(entry.times_by_hand) === 1 ? (
            <p className="muted small">
              These times were typed by hand, so the punch import will not change them. Clear them
              to let the machine fill the day again.
            </p>
          ) : null}

          {/*
            * A half day the no-out-punch rule wrote (shared/missingOut.js).
            * Said here, beside the OUT box, because typing the departure is
            * what undoes it - and picking any mark below overrules it for good.
            */}
          {Number(entry.missing_out) === 1 ? (
            <p className="warn small">
              Marked <strong>half day</strong> automatically: there is no out punch. Type the out time
              above and the day goes back to what its hours say — or pick a mark below, and that stays.
            </p>
          ) : !stillToday && entry.in_time && !entry.out_time && ['', 'P'].includes(entry.code || '') ? (
            /* A day imported before the half-day rule, or marked by hand: the
               rule does not reach back, so say what to do instead. */
            <p className="warn small">
              <strong>No out punch.</strong> Type the out time if you know it, or pick{' '}
              <strong>Half Day</strong> below. The automatic half day only marks days the punch
              machine brings in from v2.34 on.
            </p>
          ) : null}

          {read.worked === null ? (
            <p className="muted small">
              {read.warning
                ? `${read.warning} — so the hours are not known${
                    Number(entry.missing_out) === 1 ? '' : ', and nothing is charged for them'
                  }.`
                : 'No clock times on this day, so the hours are not known. A dash is not nought hours.'}
            </p>
          ) : (
            <p className="muted small">
              {formatDuration(read.worked)} worked against {formatDuration(expected)} expected
              {read.lunch > 0
                ? read.lunchDeducted
                  ? `, after taking the ${read.lunch}-minute lunch out`
                  : `, with the ${read.lunch}-minute lunch inside the paid day`
                : ''}
              {' '}= <strong>{fromClock > 0 ? `+${fromClock}` : fromClock} minutes</strong> by the
              clock.
            </p>
          )}

          {typedOver ? (
            <p className="note small">
              This day carries <strong>{entry.minutes > 0 ? `+${entry.minutes}` : entry.minutes}</strong>,
              not the {fromClock > 0 ? `+${fromClock}` : fromClock} the clock comes to — somebody
              typed over it, and the typed figure is what the salary uses.
            </p>
          ) : null}

          {/*
            * The readers are door locks, so a day is six or eight openings and
            * In/Out are only the first and the last. This is the answer to
            * "I left at 6:30, that 5:45 one was tea".
            */}
          {dayPunches.length ? (
            <>
              <div className="picker-minutes-head">
                <strong>Every punch that day</strong>
                <span className="muted small">
                  {dayPunches.length} punch{dayPunches.length === 1 ? '' : 'es'}
                </span>
              </div>
              {/* The times in one line - unless every punch is a phone one,
                  which the list below already names with its time. */}
              {dayPunches.some((p) => !p.phone) ? (
                <p className="mono small">{punchTimes(dayPunches)}</p>
              ) : null}
              {/* Punched from a phone: when, from where, and the photo
                  taken with it (v2.65.1). The face is for a person to judge. */}
              {dayPunches.some((p) => p.phone) ? (
                <ul className="picker-phone">
                  {dayPunches.filter((p) => p.phone).map((p) => (
                    <li key={`${p.at}-${p.photo_id || ''}`}>
                      <span className="mono">{p.at.slice(0, 5)}</span>
                      <span className="muted small">from {p.where}</span>
                      {p.photo_id ? (
                        <PunchPhotoButton
                          punchId={p.photo_id}
                          employeeId={row?.employee_id}
                          name={picker.name}
                          when={`${picker.day} ${date.toLocaleString('en-IN', { month: 'long' })}, ${p.at.slice(0, 5)}`}
                        />
                      ) : (
                        <span className="muted small">no photo</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
              <p className="muted small">
                Only the first and the last count towards the hours.
              </p>
            </>
          ) : punches && !punches.matched_on ? (
            <p className="muted small">
              No punch ID on this employee, so no reader punch can reach them — any times above
              were typed in.
            </p>
          ) : punches ? (
            <p className="muted small">
              No punches held for this day — nothing from a reader, and no phone punch.
            </p>
          ) : null}

          {/*
            * PUNCHED, BUT NOT ON THE DAY (v2.65.1). Dinesh: "PH SE PUNCH KIYA
            * HE TO YAHA PE DIKHNA HCIAYE NA IN OUT ME". A phone punch writes
            * the day's In/Out by itself - but the grid on screen was loaded
            * before it, or the month was not open when they punched. Say so,
            * and offer to write the first and last punch here.
            */}
          {dayPunches.length && !entry.in_time && !entry.out_time ? (
            <p className="warn small">
              Punched at <strong>{dayPunches[0].at.slice(0, 5)}</strong>
              {dayPunches.length > 1 ? <> and last at <strong>{dayPunches.at(-1).at.slice(0, 5)}</strong></> : null},
              but In and Out above are empty — the page may have been opened before the punch (reload it).{' '}
              <button
                type="button"
                className="ghost tiny"
                onClick={() =>
                  onChange({
                    in_time: dayPunches[0].at.slice(0, 5),
                    out_time: departureTime(dayPunches[0].at.slice(0, 5), dayPunches.at(-1).at.slice(0, 5)),
                  })
                }
              >
                Put them on the day
              </button>
            </p>
          ) : null}
        </div>

        <ul className="picker-list">
          {Object.entries(offered(codes, entry.code))
            .filter(([code]) => allMarks || EVERYDAY_MARKS.has(code) || entry.code === code)
            .map(([code, meta]) => (
            <li key={code}>
              <button
                type="button"
                className={entry.code === code ? 'active' : undefined}
                onClick={() => onChange({ code })}
              >
                <span className={`brush code-${code}`}>{code}</span>
                <span className="picker-label">{meta.label}</span>
                <span className="picker-effect">
                  {meta.absent > 0
                    ? `−${meta.absent} day${meta.absent === 1 ? '' : 's'}`
                    : meta.sunday > 0
                      ? '+1 day'
                      : '—'}
                </span>
              </button>
            </li>
          ))}
          <li>
            <button
              type="button"
              className={!entry.code ? 'active clear' : 'clear'}
              onClick={() => onChange({ code: '' })}
            >
              <span className="brush">✕</span>
              <span className="picker-label">No mark</span>
              <span className="picker-effect">—</span>
            </button>
          </li>
          {Object.keys(offered(codes, entry.code)).some((c) => !EVERYDAY_MARKS.has(c) && c !== entry.code) ? (
            <li>
              <button type="button" className="clear picker-more" onClick={() => setAllMarks((v) => !v)}>
                <span className="brush">{allMarks ? '−' : '+'}</span>
                <span className="picker-label">
                  {allMarks
                    ? 'Fewer marks'
                    : `More marks — ${Object.keys(offered(codes, entry.code))
                        .filter((c) => !EVERYDAY_MARKS.has(c) && c !== entry.code)
                        .join(', ')}`}
                </span>
                <span className="picker-effect" />
              </button>
            </li>
          ) : null}
        </ul>

        {/*
          * Why, and was it allowed.
          *
          * In the day menu as well as on the dashboard's roll call, because
          * this is where somebody is standing when they mark the absence - and
          * a reason that has to be typed on another screen is a reason nobody
          * types. Both live on the day itself, so the two screens are showing
          * one record, not two.
          *
          * NEITHER MOVES A RUPEE. An allowed absence is still an absence; paid
          * time off is CL/SL/PL, which it already was.
          */}
        <div className="picker-why">
          <div className="picker-minutes-head">
            <strong>Why, if they were not in</strong>
            <span className="muted small">
              {entry.approved === true
                ? 'allowed'
                : entry.approved === false
                  ? 'not allowed'
                  : 'nobody has decided'}
            </span>
          </div>
          {/*
            * A day the double-deduction rule marked. Said where the tick
            * that undoes it is, because "why does this say two days" is
            * asked by somebody looking at exactly this menu.
            */}
          {entry.doubled_from ? (
            <p className="warn small">
              Marked <strong>double</strong> by the rule: this absence was not approved. Tick{' '}
              <strong>Allowed</strong> below and it goes back to one day.
            </p>
          ) : null}
          <input
            placeholder="rang in — fever"
            value={entry.reason || ''}
            onChange={(e) => onChange({ reason: e.target.value })}
          />
          <div className="minute-presets">
            <button
              type="button"
              className={entry.approved === true ? 'active' : undefined}
              onClick={() => onChange({ approved: entry.approved === true ? null : true })}
            >
              Allowed
            </button>
            <button
              type="button"
              className={entry.approved === false ? 'active' : undefined}
              onClick={() => onChange({ approved: entry.approved === false ? null : false })}
            >
              Not allowed
            </button>
            <button
              type="button"
              className={entry.approved === null || entry.approved === undefined ? 'active' : undefined}
              onClick={() => onChange({ approved: null })}
            >
              Not decided
            </button>
          </div>
          <div className="picker-minutes-head" style={{ marginTop: '0.5rem' }}>
            <strong>Uniform</strong>
            <span className="muted small">
              {entry.uniform === true
                ? 'proper'
                : entry.uniform === false
                  ? 'not proper'
                  : 'nobody looked'}
            </span>
          </div>
          <div className="minute-presets">
            <button
              type="button"
              className={entry.uniform === true ? 'active' : undefined}
              onClick={() => onChange({ uniform: entry.uniform === true ? null : true })}
            >
              Proper
            </button>
            <button
              type="button"
              className={entry.uniform === false ? 'active' : undefined}
              onClick={() => onChange({ uniform: entry.uniform === false ? null : false })}
            >
              Not proper
            </button>
            <button
              type="button"
              className={entry.uniform === null || entry.uniform === undefined ? 'active' : undefined}
              onClick={() => onChange({ uniform: null })}
            >
              Not checked
            </button>
          </div>
          <p className="muted small">
            None of this changes the pay — it records what happened, and shows on the roll call.
          </p>
        </div>

        <div className="picker-minutes">
          <div className="picker-minutes-head">
            <strong>Short hours this day</strong>
            {entry.minutes !== 0 && (
              <span className={entry.minutes < 0 ? 'deduct' : 'muted'}>
                {entry.minutes > 0 ? `+${entry.minutes} min overtime` : `${-entry.minutes} min short`}
                {rate > 0 && ` · ₹${cost(entry.minutes)}`}
              </span>
            )}
          </div>

          <div className="minute-presets">
            {MINUTE_PRESETS.map((mins) => (
              <button
                type="button"
                key={mins}
                className={entry.minutes === -mins ? 'active' : undefined}
                title={rate > 0 ? `Deducts about ₹${cost(mins)}` : undefined}
                onClick={() => onChange({ minutes: entry.minutes === -mins ? 0 : -mins })}
              >
                −{mins}
              </button>
            ))}
            <button
              type="button"
              className={entry.minutes === 0 ? 'active' : undefined}
              onClick={() => onChange({ minutes: 0 })}
            >
              None
            </button>
          </div>

          <div className="inline-form minute-custom">
            <label>
              Or type minutes
              <input
                inputMode="numeric"
                placeholder="e.g. 25"
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  const mins = Math.abs(Number(custom));
                  if (Number.isFinite(mins) && mins > 0) {
                    onChange({ minutes: -mins });
                    setCustom('');
                  }
                }}
              />
            </label>
            <button
              type="button"
              onClick={() => {
                const mins = Math.abs(Number(custom));
                if (Number.isFinite(mins) && mins > 0) {
                  onChange({ minutes: -mins });
                  setCustom('');
                }
              }}
            >
              Deduct
            </button>
            <button
              type="button"
              onClick={() => {
                const mins = Math.abs(Number(custom));
                if (Number.isFinite(mins) && mins > 0) {
                  onChange({ minutes: mins });
                  setCustom('');
                }
              }}
            >
              Overtime
            </button>
          </div>

          <p className="muted small">
            {rate > 0
              ? `One minute is worth ₹${rate.toFixed(2)} for this employee.`
              : 'Set the salary first to see what a minute is worth.'}
          </p>
        </div>

        <button className="picker-done primary" onClick={onClose}>Done</button>
      </div>
    </div>
  );
}
