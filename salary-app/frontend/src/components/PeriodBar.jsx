import { useState } from 'react';
import { MONTHS } from '../format.js';

/*
 * What a month calculates with - the hours in a day, the PT slab, the lock,
 * Delete month - is set once and then not touched again, but it was sitting
 * across the top of every screen. On a phone that is the entire first screen
 * before a single figure: Dinesh sent a photograph of it.
 *
 * So it folds away behind one button, and the choice is remembered. Only the
 * month picker stays out, because which month you are in is not a setting -
 * it is the first thing you need to know.
 *
 * And then folding was not enough. Reports, Attendance, Time, Leave and Loans
 * all read a month but none of them SET one, so "Working days 26 - PT above
 * 12000 - Delete month" was clutter on five screens and a delete button two
 * clicks from a report. Dinesh sent a second photograph, of Reports.
 *
 * So `allowSettings` is what divides them. The month PICKER is everywhere a
 * month is read; the month's SETTINGS live on the Salary sheet alone, which is
 * the one screen those figures actually pay from. Everywhere else the strip is
 * a single dropdown, with a tooltip saying where the settings went. The one
 * exception: with no month open at all, "New month"
 * has to be reachable from wherever you are standing, or a fresh app with the
 * Dashboard in front of it has no way forward.
 */
const SETTINGS_KEY = 'salary-app-month-settings-open';
const rememberedOpen = () => {
  try {
    return localStorage.getItem(SETTINGS_KEY) === 'yes';
  } catch {
    return false;
  }
};

/**
 * Month picker, plus - on the Salary sheet only - the settings that month
 * calculates with.
 *
 * @param allowSettings Does this screen set the month, or only read it?
 */
export default function PeriodBar({
  periods, period, onSelect, onCreate, onPatch, onSync, onDelete, allowSettings = true,
  mayOpen = true,
}) {
  const [open, setOpen] = useState(false);
  const [settings, setSettings] = useState(rememberedOpen);

  const toggleSettings = () => {
    setSettings((was) => {
      const now = !was;
      try {
        localStorage.setItem(SETTINGS_KEY, now ? 'yes' : 'no');
      } catch {
        // A browser that will not remember it is not a reason to refuse it.
      }
      return now;
    });
  };
  /*
   * On a read-only screen there is nothing to show but the picker - except
   * when no month exists yet, when New month is the only way out.
   */
  const showSettings = allowSettings && settings;
  const canCreate = allowSettings || !periods.length;

  const now = new Date();
  const [form, setForm] = useState({
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    hours_per_day: 9,
  });
  const [error, setError] = useState('');

  /*
   * THE CALENDAR MONTH, OPENED FROM WHEREVER YOU ARE STANDING.
   *
   * Dinesh, on 1 December, looking at a picker that still offered only
   * November: "december start ho gaya, new month show nahi kar raha". Nothing
   * opens a month by itself - that is deliberate, the punch pull refuses to
   * as well - but the only way to open one was Salary sheet -> Settings ->
   * New month, two clicks behind a button that reads as month settings.
   *
   * So when the month the calendar is in has not been opened, the strip says
   * so on every screen that carries it, and one press (after a confirmation)
   * opens it. It carries the hours and the PT slab from the newest month,
   * because a figure somebody changed there should not quietly go back to
   * the default; everything else is what any new month starts on.
   */
  /*
   * WHICH MONTH THE BUTTON OFFERS. The calendar's month while it is missing;
   * otherwise, from the 20th, NEXT month (v2.81.4) - staff could not apply for
   * leave in January on the 31st of December, because a leave application
   * belongs to a month and January did not exist yet. Opening it early writes
   * no attendance: the grid will not fill a month that has not started, and
   * the punch feeds only ever write into the calendar's month.
   */
  const has = (y, m) => periods.some((p) => Number(p.year) === y && Number(p.month) === m);
  const calYear = now.getFullYear();
  const calMonth = now.getMonth() + 1;
  const nextYear = calMonth === 12 ? calYear + 1 : calYear;
  const nextMonth = calMonth === 12 ? 1 : calMonth + 1;
  const offerNext = periods.length > 0 && has(calYear, calMonth) && now.getDate() >= 20 && !has(nextYear, nextMonth);
  const thisYear = offerNext ? nextYear : calYear;
  const thisMonth = offerNext ? nextMonth : calMonth;
  const calendarMonthMissing = offerNext || (periods.length > 0 && !has(calYear, calMonth));
  const newest = periods.reduce(
    (best, p) => (!best || p.year * 12 + p.month > best.year * 12 + best.month ? p : best),
    null
  );
  const thisMonthName = `${MONTHS[thisMonth - 1]} ${thisYear}`;
  const openThisMonth = async () => {
    const ok = window.confirm(
      `Open ${thisMonthName}?\n\nEverybody on the staff list goes onto it. ` +
        (offerNext ? 'It has not started yet: nothing is marked in it until its days come, but staff can apply for leave in it straight away. ' : '') +
        `${newest ? `${newest.label} stays exactly as it is. ` : ''}` +
        'It is paid on 26 working days' +
        (newest ? `, ${newest.hours_per_day || 9} hours a day, PT as in ${newest.label}.` : '.')
    );
    if (!ok) return;
    setError('');
    try {
      const created = await onCreate({
        year: thisYear,
        month: thisMonth,
        hours_per_day: Number(newest?.hours_per_day) || 9,
        ...(newest?.pt_threshold != null ? { pt_threshold: Number(newest.pt_threshold) } : {}),
        ...(newest?.pt_amount != null ? { pt_amount: Number(newest.pt_amount) } : {}),
      });
      /* Punches already collected are written as the month opens (only where
         an automatic feed is switched on) - say how many, or why none. */
      const fed = created?.punches;
      if (fed) {
        const parts = [];
        for (const [name, f] of [['Bizcompass', fed.spool], ['Readers', fed.readers]]) {
          if (f) parts.push(`${name}: ${f.written} marks written${f.why ? ` (${f.why})` : ''}`);
        }
        if (fed.error) parts.push(`Could not read the punches: ${fed.error}`);
        if (parts.length) window.alert(`${thisMonthName} is open.\n\n${parts.join('\n')}`);
      }
    } catch (err) {
      setError(err.message);
    }
  };

  const create = async (e) => {
    e.preventDefault();
    setError('');
    try {
      await onCreate({
        year: Number(form.year),
        month: Number(form.month),
        hours_per_day: Number(form.hours_per_day) || 9,
      });
      setOpen(false);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="period-bar">
      <select
        value={period?.id || ''}
        onChange={(e) => onSelect(Number(e.target.value))}
        disabled={!periods.length}
        /* Where the settings went, said in a tooltip rather than as a line of
           text repeated across six screens - which would be the same clutter
           again, only politer. */
        title={allowSettings ? 'Which month' : 'Which month. Its settings are on the Salary sheet.'}
      >
        {!periods.length && <option value="">No months yet</option>}
        {periods.map((p) => (
          <option key={p.id} value={p.id}>{p.label}{p.locked ? ' (locked)' : ''}</option>
        ))}
      </select>

      {allowSettings && (
        <button
          className={settings ? 'active' : undefined}
          onClick={toggleSettings}
          aria-expanded={settings}
          title={settings ? 'Hide the month settings' : 'Working days, hours, PT, lock, delete'}
        >
          {settings ? 'Hide settings' : 'Settings'}
        </button>
      )}

      {mayOpen && calendarMonthMissing && (
        <button
          className="primary open-this-month"
          onClick={openThisMonth}
          title={offerNext
            ? `${thisMonthName} starts soon - open it now so staff can apply for leave in it`
            : `${thisMonthName} has started and has not been opened yet`}
        >
          Open {thisMonthName}
        </button>
      )}
      {error && !open && <span className="error small">{error}</span>}

      {canCreate && (showSettings || !periods.length) && (
        <button onClick={() => setOpen((v) => !v)}>{open ? 'Cancel' : 'New month'}</button>
      )}

      {period && showSettings && (
        <>
          <span
            className="fixed-setting"
            title="Every month is paid on 26 working days, whatever the calendar says. The day rate is salary ÷ 26."
          >
            Working days <strong>{period.working_days}</strong>
          </span>
          <label className="inline-num" title="Hours in a working day - used for the overtime rate">
            Hours/day
            <input
              inputMode="decimal"
              defaultValue={period.hours_per_day}
              disabled={!!period.locked}
              onBlur={(e) =>
                Number(e.target.value) !== period.hours_per_day &&
                onPatch({ hours_per_day: Number(e.target.value) || 9 })
              }
            />
          </label>
          <label className="inline-num" title="Professional tax charged above this gross">
            PT above
            <input
              inputMode="decimal"
              defaultValue={period.pt_threshold}
              disabled={!!period.locked}
              onBlur={(e) =>
                Number(e.target.value) !== period.pt_threshold &&
                onPatch({ pt_threshold: Number(e.target.value) })
              }
            />
          </label>
          <label className="inline-num" title="How much professional tax">
            PT ₹
            <input
              inputMode="decimal"
              defaultValue={period.pt_amount}
              disabled={!!period.locked}
              onBlur={(e) =>
                Number(e.target.value) !== period.pt_amount && onPatch({ pt_amount: Number(e.target.value) })
              }
            />
          </label>

          <button onClick={onSync} disabled={!!period.locked} title="Pull in employees added since this month was opened">
            Refresh staff
          </button>
          <label className="check" title="A locked month cannot be edited">
            <input
              type="checkbox"
              checked={!!period.locked}
              onChange={(e) => onPatch({ locked: e.target.checked ? 1 : 0 })}
            />
            Lock
          </label>
          <button
            className="danger tiny"
            onClick={() => {
              if (window.confirm(`Delete ${period.label} and everything entered in it?`)) onDelete();
            }}
          >
            Delete month
          </button>
        </>
      )}

      {open && (
        <form className="new-period card" onSubmit={create}>
          <label>
            Month
            <select value={form.month} onChange={(e) => setForm({ ...form, month: e.target.value })}>
              {MONTHS.map((name, i) => (
                <option key={name} value={i + 1}>{name}</option>
              ))}
            </select>
          </label>
          <label>
            Year
            <input value={form.year} onChange={(e) => setForm({ ...form, year: e.target.value })} />
          </label>
          <label>
            Hours/day
            <input value={form.hours_per_day} onChange={(e) => setForm({ ...form, hours_per_day: e.target.value })} />
          </label>
          <button className="primary" type="submit">Open month</button>
          <p className="muted small">Every month is paid on 26 working days.</p>
          {error && <p className="error">{error}</p>}
        </form>
      )}
    </div>
  );
}
