import { useMemo, useState } from 'react';
import {
  SUMMARY_COLUMNS,
  attendanceDaywise,
  attendanceSummary,
  daywiseCsv,
} from '../../../shared/attendanceReport.js';
import { toCsv } from '../../../shared/statutory.js';
import ScrollFrame from './ScrollFrame.jsx';
import { col, num, printReport } from '../printReport.js';
import { hasLeft } from '../../../shared/leaveRegister.js';
import { todayIso } from '../../../shared/today.js';
import { LeftOffNote, leftOffMeta } from './LeaveYearly.jsx';

const save = (body, filename, type = 'text/csv;charset=utf-8') => {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
};

/**
 * The absent / present report, asked for by name.
 *
 * It counts the same marks the salary sheet is paid from, so the two can never
 * disagree — which is why "Payable days" sits next to "Days lost" rather than
 * being worked out again here.
 */
export default function AttendanceReport({ payroll }) {
  const [view, setView] = useState('summary');
  const [query, setQuery] = useState('');

  /*
   * v2.57.21, "attendance report me bhi left wale hata do": somebody who has
   * left - switched off, or a leaving date already past - is off this report
   * and NAMED, the same `hasLeft` every leave report uses. Only the REPORT
   * narrows: the month's payroll still carries them while they are owed
   * money, and the salary sheet and their payslip are unchanged.
   */
  const today = todayIso();
  const { kept, leftOff } = useMemo(() => {
    if (!payroll) return { kept: null, leftOff: [] };
    const gone = payroll.rows.filter((r) => hasLeft(r, today));
    return {
      kept: { ...payroll, rows: payroll.rows.filter((r) => !hasLeft(r, today)) },
      leftOff: gone.map((r) => ({ name: r.employee_name || r.name || '' })),
    };
  }, [payroll, today]);
  const summary = useMemo(() => attendanceSummary(kept), [kept]);
  const daywise = useMemo(() => attendanceDaywise(kept), [kept]);

  if (!payroll) return null;
  const month = payroll.period.label;

  const match = (row) =>
    !query ||
    `${row.name} ${row.code} ${row.company_name}`.toLowerCase().includes(query.toLowerCase());

  const rows = summary.rows.filter(match);
  const dayRows = daywise.rows.filter(match);

  /*
   * The same rows, as a document. It computes nothing: every figure is the
   * one already on screen, and the summary line is `summary.totals`, which
   * the table's own footer shows.
   */
  const print = () => {
    if (view === 'summary') {
      printReport({
        title: 'Absent and present',
        subtitle: month,
        meta: [
          `${rows.length} ${rows.length === 1 ? 'person' : 'people'}`,
          query ? `found by "${query}"` : null,
          summary.totals.unmarked_days
            ? `${summary.totals.unmarked_days} day(s) across the month still unmarked`
            : null,
          leftOffMeta(leftOff),
        ].filter(Boolean),
        /* `SUMMARY_COLUMNS` is [heading, key] - the same pairs the CSV is
           written from, so the paper and the file carry the same columns in
           the same order. The first three are words; the rest are counts. */
        columns: SUMMARY_COLUMNS.map(([head, key], i) =>
          i < 3 ? col(head, (r) => r[key] ?? '') : num(head, (r) => r[key] ?? '')
        ),
        rows,
        landscape: true,
        compact: true,
        footer:
          'Counted off the same marks the salary sheet is paid from. Days lost is in days of PAY \u2014 a half day costs 0.5, a double absence 2.',
      });
      return;
    }
    printReport({
      title: 'Muster roll',
      subtitle: month,
      meta: [
        `${dayRows.length} ${dayRows.length === 1 ? 'person' : 'people'}`,
        query ? `found by "${query}"` : null,
        leftOffMeta(leftOff),
      ].filter(Boolean),
      columns: [
        col('Name', (r) => r.name, '16%'),
        /* `marks` is an array in the same order as `days`, so the column
           reads it by POSITION - not by day number, which would be off by
           one for every month that does not start on the 1st of the array. */
        ...daywise.days.map((d, i) => ({
          head: String(d.day),
          get: (r) => r.marks[i] || '',
          align: 'mid',
          tint: d.sunday,
        })),
      ],
      rows: dayRows,
      landscape: true,
      compact: true,
      footer: 'One line per person, one column per day. Shaded columns are the weekly off.',
    });
  };

  return (
    <section className="card">
      <div className="row" style={{ marginBottom: '0.7rem' }}>
        <h2 style={{ margin: 0 }}>Absent / present report — {month}</h2>
        <span className="spacer" />
        <div className="chips">
          <button
            className={`chip ${view === 'summary' ? 'active' : ''}`}
            onClick={() => setView('summary')}
          >
            Month summary
          </button>
          <button
            className={`chip ${view === 'daywise' ? 'active' : ''}`}
            onClick={() => setView('daywise')}
          >
            Day by day
          </button>
        </div>
        <input
          value={query}
          placeholder="Find somebody…"
          onChange={(e) => setQuery(e.target.value)}
        />
        <button
          onClick={() =>
            view === 'summary'
              ? save(toCsv(SUMMARY_COLUMNS, rows), `attendance-${month.replace(/\s+/g, '-')}.csv`)
              : save(daywiseCsv({ ...daywise, rows: dayRows }), `muster-${month.replace(/\s+/g, '-')}.csv`)
          }
        >
          Export CSV
        </button>
        {/*
          * PRINT, beside the export.
          *
          * Dinesh: *"sare reports me proper printing reports dalo"*. This is
          * the absent/present report he asked for by name, and it could only
          * be downloaded. It prints what is ON SCREEN - the view chosen and
          * the search already applied - because a page that quietly widened
          * to the whole staff would be a different document from the one
          * somebody asked for.
          */}
        <button onClick={print}>Print</button>
      </div>

      <LeftOffNote people={leftOff} />

      {summary.totals.unmarked_days > 0 ? (
        <p className="banner">
          {summary.totals.unmarked_days} day
          {summary.totals.unmarked_days === 1 ? '' : 's'} across the month are still unmarked.
          Nothing is guessed — an unmarked day is paid as a working day, so mark the grid or
          import the machine&apos;s report before this is filed.
        </p>
      ) : null}

      {view === 'summary' ? (
        <ScrollFrame box="scroll">
          <table className="sheet">
            <thead>
              <tr>
                <th>Code</th>
                <th>Name</th>
                <th>Company</th>
                <th className="num">P</th>
                <th className="num">HF</th>
                <th className="num">A</th>
                <th className="num">CL</th>
                <th className="num">SL</th>
                <th className="num">PL</th>
                <th className="num">UL</th>
                <th className="num">Hol</th>
                <th className="num">Sun off</th>
                <th className="num">Sun worked</th>
                <th className="num">At work</th>
                <th className="num">Days lost</th>
                <th className="num">Payable</th>
                <th className="num">Not marked</th>
                <th className="num">%</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.employee_id}>
                  <td className="small muted num">{r.code}</td>
                  <td className="name-cell">{r.name}</td>
                  <td className="small muted">{r.company_name}</td>
                  <td className="num">{r.present || ''}</td>
                  <td className="num">{r.half_day || ''}</td>
                  <td className="num" style={{ color: r.absent ? 'var(--bad)' : undefined }}>
                    {r.absent || ''}
                  </td>
                  <td className="num">{r.casual_leave || ''}</td>
                  <td className="num">{r.sick_leave || ''}</td>
                  <td className="num">{r.paid_leave || ''}</td>
                  <td className="num">{r.unpaid_leave || ''}</td>
                  <td className="num">{r.holiday || ''}</td>
                  <td className="num">{r.sunday_off || ''}</td>
                  <td className="num">{r.sunday_worked || ''}</td>
                  <td className="num">{r.worked_days}</td>
                  <td className="num">{r.days_lost || ''}</td>
                  <td className="num">
                    {r.payable_days}
                    {r.overridden ? <span className="muted small" title="typed over the formula"> ✎</span> : null}
                  </td>
                  <td className="num" style={{ color: r.unmarked_days ? 'var(--warn)' : undefined }}>
                    {r.unmarked_days || ''}
                  </td>
                  <td className="num">{r.attendance_percent == null ? '—' : `${r.attendance_percent}%`}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={3}>
                  <strong>{summary.totals.people} people</strong>
                </td>
                <td className="num">{summary.totals.present}</td>
                <td className="num">{summary.totals.half_day}</td>
                <td className="num">{summary.totals.absent}</td>
                <td className="num">{summary.totals.casual_leave}</td>
                <td className="num">{summary.totals.sick_leave}</td>
                <td className="num">{summary.totals.paid_leave}</td>
                <td className="num">{summary.totals.unpaid_leave}</td>
                <td className="num">{summary.totals.holiday}</td>
                <td className="num">{summary.totals.sunday_off}</td>
                <td className="num">{summary.totals.sunday_worked}</td>
                <td className="num">{summary.totals.worked_days}</td>
                <td className="num">{summary.totals.days_lost}</td>
                <td className="num">{summary.totals.payable_days}</td>
                <td className="num">{summary.totals.unmarked_days}</td>
                <td className="num">
                  {summary.totals.attendance_percent == null ? '—' : `${summary.totals.attendance_percent}%`}
                </td>
              </tr>
            </tfoot>
          </table>
        </ScrollFrame>
      ) : (
        <ScrollFrame box="scroll">
          <table className="sheet">
            <thead>
              <tr>
                <th className="sticky-name">Name</th>
                {daywise.days.map((d) => (
                  <th key={d.day} className="num" style={{ color: d.sunday ? 'var(--muted)' : undefined }}>
                    {d.day}
                    <div className="muted" style={{ fontWeight: 400 }}>{d.weekday.slice(0, 2)}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {dayRows.map((r) => (
                <tr key={r.employee_id}>
                  <td className="sticky-name name-cell">{r.name}</td>
                  {r.marks.map((mark, i) => (
                    <td
                      key={i}
                      className="num"
                      style={{
                        color: mark === 'A' || mark === 'AD' || mark === 'UL' ? 'var(--bad)' : undefined,
                      }}
                    >
                      {mark || <span className="muted">·</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollFrame>
      )}

      <p className="muted small" style={{ marginTop: '0.6rem' }}>
        Counted from the same marks the salary sheet is paid from — if a figure here looks
        wrong, the mark is wrong, and it is wrong on the payslip too. <strong>Days lost</strong>{' '}
        is in days of pay, not in marks: a half day costs 0.5 and an AD costs 2.{' '}
        <strong>Payable days</strong> is what the sheet actually charges, so a figure typed over
        the formula shows here as well, marked ✎.
      </p>
    </section>
  );
}
