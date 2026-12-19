import { useEffect, useMemo, useState } from 'react';
import { calculateRow, sundayDaysFromAttendance, sundayInSalary } from '../../../shared/calc.js';
import { sundayDutyFor, sundayHoursFor, sundayLeavers } from '../../../shared/sundayDuty.js';
import { formatDuration } from '../../../shared/timesheet.js';
import { todayIso } from '../../../shared/today.js';
import { printFooter } from '../brand.js';
import { col, num, printReport } from '../printReport.js';
import { saveCsv } from '../saveCsv.js';
import { daysInMonth, isSunday, rupees, rupees2, weekday } from '../format.js';
import { STANDALONE, api } from '../api.js';
import SundayDayDetail from './SundayDayDetail.jsx';
import ScrollFrame from './ScrollFrame.jsx';

/**
 * THE SUNDAY REGISTER, IN REPORTS, IN THE SUNDAY TAB'S OWN SHAPE (v2.80.1).
 *
 * Dinesh, with the two side by side: *"report me sunday register me bhi
 * format change karo"*. The report was the flat CSV - one "6, 13" cell for the
 * dates - while the Sunday tab has a column per Sunday (and per paid holiday)
 * with a tick and the hours worked under it. This is that layout, READ ONLY:
 * the Sunday tab is still where an amount is typed, approved and ticked paid.
 *
 * It assembles, it does not decide: the figures come from `calculateRow` and
 * the hours from `sundayDutyFor`, the same two the Sunday tab draws from, and
 * the same leaver rule (`sundayLeavers`) as the tab and the CSV.
 */
const approvalWord = (row) => {
  const amount = Math.round(Number(row.sunday_salary) || 0);
  if (amount <= 0) return '';
  if (!row.sunday_approved_at) return 'waiting';
  const was = Math.round(Number(row.sunday_approved_amount) || 0);
  if (was !== amount) return `was ${rupees(was)}`;
  return row.sunday_approved_by || 'approved';
};

export default function SundayReport({ payroll, title = 'Sunday working register' }) {
  const period = payroll.period;
  const separate = !sundayInSalary(period);
  const needsApproval = !STANDALONE && separate;
  const sundayHours = sundayHoursFor(period);
  const [q, setQ] = useState('');
  const [openDay, setOpenDay] = useState(null);
  /* Every punch of the month, once, so a clicked day can show them all
     (v2.80.2). The offline file has no punch record and says so. */
  const [punchRecord, setPunchRecord] = useState(STANDALONE ? null : {});
  useEffect(() => {
    if (STANDALONE) return undefined;
    let alive = true;
    const month = `${period.year}-${String(period.month).padStart(2, '0')}`;
    api
      .get(`/punches/month?month=${month}`)
      .then((got) => alive && setPunchRecord(got?.punches || {}))
      .catch(() => alive && setPunchRecord(null));
    return () => {
      alive = false;
    };
  }, [period.id, period.year, period.month]);

  const computed = useMemo(
    () =>
      (payroll.rows || []).map((r) => ({
        ...r,
        ...calculateRow(r, period, r.attendance),
        sunday_days: r.attendance ? sundayDaysFromAttendance(r.attendance) : r.sunday_days || [],
      })),
    [payroll, period]
  );
  const leavers = useMemo(() => sundayLeavers(computed, todayIso()), [computed]);
  const listed = useMemo(
    () => leavers.rows.filter((r) => r.sundays_worked > 0 || r.sunday_salary > 0),
    [leavers]
  );

  const holidayDays = useMemo(() => {
    const set = new Set();
    for (const row of payroll.rows || []) {
      for (const [day, entry] of Object.entries(row.attendance || {})) {
        const code = typeof entry === 'string' ? entry : entry?.code;
        if (code === 'PH' || code === 'HP') set.add(Number(day));
      }
    }
    return set;
  }, [payroll]);
  const dates = useMemo(() => {
    const set = new Set(holidayDays);
    for (let d = 1; d <= daysInMonth(period.year, period.month); d++) {
      if (isSunday(period.year, period.month, d)) set.add(d);
    }
    for (const row of computed) for (const d of row.sunday_days || []) set.add(d);
    return [...set].sort((a, b) => a - b);
  }, [computed, period, holidayDays]);
  const headOf = (d) => {
    const hol = holidayDays.has(d) && !isSunday(period.year, period.month, d);
    return `${hol ? 'Hol ' : ''}${weekday(period.year, period.month, d)} ${d}`;
  };

  // One line per person, in the shape both the screen and the print use.
  const lines = useMemo(
    () =>
      listed.map((row) => {
        const duty = sundayDutyFor(row, period);
        const cells = {};
        for (const d of dates) {
          if (!(row.sunday_days || []).includes(d)) {
            cells[d] = null;
            continue;
          }
          const seen = duty.days.find((x) => x.day === d);
          cells[d] = {
            short: Boolean(seen && seen.full === false),
            worked: seen && seen.worked !== null ? seen.worked : null,
            times: seen && seen.worked !== null ? `${seen.in_time || '?'}–${seen.out_time || '?'}` : '',
          };
        }
        const total = duty.clocked ? duty.days.reduce((s, x) => s + (x.worked || 0), 0) : null;
        return {
          row,
          cells,
          name: `${row.employee_name}${row.left ? ' (left)' : ''}`,
          company: row.company_name || '',
          days: row.sundays_worked || 0,
          hours: total,
          rate: row.per_day || 0,
          amount: Math.round(Number(row.sunday_salary) || 0),
          approved: approvalWord(row),
          mode: row.sunday_mode || '',
          status: row.sunday_status === 'paid' ? 'Paid' : 'Pending',
        };
      }),
    [listed, dates, period]
  );

  const hunt = q.trim().toLowerCase();
  const shown = hunt
    ? lines.filter((l) => `${l.name} ${l.company} ${l.status} ${l.mode}`.toLowerCase().includes(hunt))
    : lines;
  const sum = (key) => shown.reduce((n, l) => n + (Number(l[key]) || 0), 0);
  const tickText = (c) => (c ? `${c.short ? '✓!' : '✓'} ${c.worked === null ? 'no times' : formatDuration(c.worked)}` : '');

  const notes = [];
  if (leavers.left_off.length) {
    notes.push(
      `${leavers.left_off.length} who ${leavers.left_off.length === 1 ? 'has' : 'have'} left not listed: ${leavers.left_off
        .map((p) => p.name)
        .join(', ')}`
    );
  }
  notes.push(`✓! = under the ${sundayHours}-hour line. "no times" = nobody clocked that day.`);

  const print = () =>
    printReport({
      title,
      subtitle: period.label,
      meta: [...notes, hunt ? `Search: “${q.trim()}”` : null].filter(Boolean),
      columns: [
        col('Employee', (l) => l.name),
        col('Company', (l) => l.company),
        ...dates.map((d) => col(headOf(d), (l) => tickText(l.cells[d]))),
        num('Days', (l) => l.days),
        num('Hours', (l) => (l.hours === null ? '—' : formatDuration(l.hours))),
        num('Day rate', (l) => rupees2(l.rate)),
        num('Amount', (l) => rupees(l.amount)),
        ...(needsApproval ? [col('Approved', (l) => l.approved || '—')] : []),
        ...(separate ? [col('Paid by', (l) => l.mode || '-'), col('Status', (l) => l.status)] : []),
      ],
      rows: shown,
      totals: {
        label: `Total · ${shown.length} ${shown.length === 1 ? 'person' : 'people'}`,
        Days: String(sum('days')),
        Amount: rupees(sum('amount')),
      },
      landscape: true,
      compact: dates.length > 4,
      empty: 'Nobody worked a Sunday or a paid holiday this month.',
      footer: printFooter(),
    });

  const csv = () =>
    saveCsv(
      `Sunday-${period.label}.csv`,
      [
        ['Employee', 'name'],
        ['Company', 'company'],
        ...dates.map((d) => [headOf(d), `d${d}`]),
        ['Days', 'days'],
        ['Hours', 'hoursText'],
        ['Day rate', 'rate'],
        ['Amount', 'amount'],
        ...(needsApproval ? [['Approved', 'approved']] : []),
        ...(separate ? [['Paid by', 'mode'], ['Status', 'status']] : []),
      ],
      shown.map((l) => {
        const out = { ...l, hoursText: l.hours === null ? '' : formatDuration(l.hours) };
        for (const d of dates) out[`d${d}`] = tickText(l.cells[d]);
        return out;
      })
    );

  return (
    <div className="rt stack">
      <div className="rt-bar">
        <input
          className="search rt-search"
          type="search"
          placeholder="Search this report"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="muted small">
          {shown.length} {shown.length === 1 ? 'person' : 'people'}
          {hunt && shown.length !== lines.length ? ` of ${lines.length}` : ''}
        </span>
        <span className="rt-actions">
          <button type="button" onClick={print} disabled={!shown.length}>Print</button>
          <button type="button" onClick={csv} disabled={!shown.length}>Download CSV</button>
        </span>
      </div>
      <ul className="rt-notes muted small">
        {notes.map((line) => (
          <li key={line}>{line}</li>
        ))}
        <li>Click a tick to see every time and every punch of that day.</li>
        <li>To change an amount, approve it or tick it paid, open the Sunday tab - this report only shows it.</li>
      </ul>
      {openDay ? (
        <SundayDayDetail row={openDay.row} day={openDay.day} period={period} punches={punchRecord} onClose={() => setOpenDay(null)} />
      ) : null}
      <ScrollFrame>
        <table className="sheet numbered sunday-report">
          <thead>
            <tr>
              <th className="row-no">#</th>
              <th className="sticky-name">Employee</th>
              <th>Company</th>
              {dates.map((d) => (
                <th
                  key={d}
                  className={isSunday(period.year, period.month, d) ? 'sunday' : holidayDays.has(d) ? 'holiday' : undefined}
                >
                  <span className="dow">
                    {holidayDays.has(d) && !isSunday(period.year, period.month, d) ? 'Hol ' : ''}
                    {weekday(period.year, period.month, d)}
                  </span>
                  <span>{d}</span>
                </th>
              ))}
              <th>Days</th>
              <th title={`A Sunday's duty is ${sundayHours} hours.`}>Hours</th>
              <th>Day rate</th>
              <th>Amount</th>
              {needsApproval && <th>Approved</th>}
              {separate && <th>Paid by</th>}
              {separate && <th>Status</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((l, i) => (
              <tr key={l.row.id} className={l.status === 'Paid' ? 'paid' : undefined}>
                <td className="row-no">{i + 1}</td>
                <td className="sticky-name">
                  {l.row.employee_name}
                  {l.row.left && <span className="pill">left</span>}
                </td>
                <td className="muted">{l.company}</td>
                {dates.map((d) => {
                  const c = l.cells[d];
                  return (
                    <td
                      key={d}
                      className={`num${isSunday(period.year, period.month, d) ? ' sunday' : ''}${c ? ' sun-open' : ''}`}
                      title={c ? `${c.times ? `${c.times} · ${formatDuration(c.worked)}` : 'no clock times on this day'} - click for every punch` : undefined}
                      onClick={c ? () => setOpenDay({ row: l.row, day: d }) : undefined}
                    >
                      {c ? (c.short ? '✓!' : '✓') : ''}
                      {c ? (
                        <span className={`sun-hrs${c.short ? ' short' : ''}`}>
                          {c.worked === null ? 'no times' : formatDuration(c.worked)}
                        </span>
                      ) : null}
                    </td>
                  );
                })}
                <td className="num strong">{l.days}</td>
                <td className="num muted">{l.hours === null ? '—' : formatDuration(l.hours)}</td>
                <td className="num muted">{rupees2(l.rate)}</td>
                <td className="num strong">{rupees(l.amount)}</td>
                {needsApproval && (
                  <td>
                    {!l.approved ? (
                      <span className="muted">—</span>
                    ) : l.approved === 'waiting' ? (
                      <span className="muted small" title="Waiting for a manager to approve">waiting</span>
                    ) : l.approved.startsWith('was ') ? (
                      <span className="pill warning">{l.approved}</span>
                    ) : (
                      <span className="pill ok">✓ {l.approved}</span>
                    )}
                  </td>
                )}
                {separate && <td>{l.mode || '-'}</td>}
                {separate && <td>{l.status}</td>}
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={dates.length + 7 + (needsApproval ? 1 : 0) + (separate ? 2 : 0)} className="empty">
                  Nobody worked a Sunday or a paid holiday this month.
                </td>
              </tr>
            )}
          </tbody>
          {shown.length > 0 && (
            <tfoot>
              <tr>
                <td className="row-no" />
                <td className="sticky-name">Total ({shown.length})</td>
                <td />
                {dates.map((d) => (
                  <td key={d} />
                ))}
                <td className="num strong">{sum('days')}</td>
                <td />
                <td />
                <td className="num strong">{rupees(sum('amount'))}</td>
                {needsApproval && <td />}
                {separate && <td />}
                {separate && <td />}
              </tr>
            </tfoot>
          )}
        </table>
      </ScrollFrame>
    </div>
  );
}
