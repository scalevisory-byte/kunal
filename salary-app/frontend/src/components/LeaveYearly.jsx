import { Fragment, useMemo, useState } from 'react';
import { api } from '../api.js';
import { col, num, printReport } from '../printReport.js';
import { days } from '../format.js';
import { usedOf } from '../../../shared/leavePolicy.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const BLANK = { CL: 0, SL: 0, UL: 0, A: 0, AD: 0, HF: 0 };

/**
 * THE YEAR'S LEAVE, ONE BALANCE (v2.38.0).
 *
 * Dinesh: *"need only 2 leaves / casual leave / sick leave / both are unpaid"*
 * and *"20 unpaid leave me se kitni leave le li he"*. So the register is one
 * figure per person - casual and sick together, against the yearly limit -
 * not three quotas nobody had set. Taken is counted off the attendance grid,
 * only on months that charge it.
 *
 * Both kinds are UNPAID: each day already came off that month's salary. The
 * limit is not a quota to be paid out; it is where applications stop.
 */
/** v2.57.14: who the register left out because they have left - named, never silently dropped. */
/**
 * The same line for a printed register: paper that quietly lists fewer people
 * reads as people missing, so the print says how many were left out and why.
 * Takes names or `{ name }` objects. Null when nobody was left out.
 */
export function leftOffMeta(people) {
  const n = people?.length || 0;
  if (!n) return null;
  return `${n} who ${n === 1 ? 'has' : 'have'} left not listed`;
}

export function LeftOffNote({ people }) {
  if (!people?.length) return null;
  return (
    <p className="muted small">
      <strong>{people.length} {people.length === 1 ? 'person who has left is' : 'people who have left are'} not listed</strong>
      {' '}— {people.map((p) => p.name).join(', ')}.
    </p>
  );
}

export default function LeaveYearly({ rows, year, policy, loading, onOpen, onPolicy, canChange, leftOff, onBefore = null }) {
  const [query, setQuery] = useState('');
  const [onlyNear, setOnlyNear] = useState(false);
  const [onlyAway, setOnlyAway] = useState(false);
  const [limit, setLimit] = useState(policy.yearly_limit);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /*
   * MONTH BY MONTH (v2.55.4). Dinesh: *"monthwise leave dekhni he to"*.
   * 'year' is the register as it was; a number is that one month's days;
   * 'months' puts the months side by side. Every figure is a slice of the
   * same counts the year is made of, so the months add up to the year.
   */
  const [show, setShow] = useState('year');
  /*
   * ONE PERSON, MONTH BY MONTH (v2.57.49). Dinesh, on this register:
   * *"employee wise month wise bhi ek option do, konse month me kitni leave
   * he dikho"*. The side-by-side view above gives one figure per month for
   * everybody; this opens one person's months under their own row with what
   * each was made of. Same counts, so the months still add up to the year.
   */
  const [openMonths, setOpenMonths] = useState(null);
  const monthOf = (r, m) => ({ ...BLANK, ...(r.yearly.months?.[m] || {}) });
  const monthsWithData = useMemo(() => {
    const set = new Set();
    for (const r of rows) for (const m of Object.keys(r.yearly.months || {})) set.add(Number(m));
    return [...set].sort((a, b) => a - b);
  }, [rows]);
  /*
   * EVERY MONTH OF THE YEAR, January to December (v2.57.54). Dinesh: *"month
   * wise ka option bhi chiaye, april may june july wese"*. Only months with
   * something counted used to get a column, so on his data the view had two
   * and read as if the months were missing. The limit runs over the calendar
   * year, so the columns do too; a month with nothing in it reads as a dash.
   */
  const ALL_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
  const oneMonth = typeof show === 'number';
  /*
   * ONE LEAVE COLUMN (v2.57.54). Dinesh: *"isme cl sl ul ka bifucation nahi
   * chioaye"*. CL, SL and UL are all unpaid and all count the same towards
   * the limit, so on this register they are one figure; the split is on the
   * tooltip and in the person's ledger. Absent and No approval stay apart,
   * because those are not leave anybody applied for, and AD counts two.
   */
  const leaveOf = (x) => (Number(x.CL) || 0) + (Number(x.SL) || 0) + (Number(x.UL) || 0);
  const leaveSplit = (x) =>
    ['CL', 'SL', 'UL'].filter((k) => x[k]).map((k) => `${k} ${x[k]}`).join(' · ') || 'no leave';

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter((r) => !onlyNear || r.yearly.left <= 3)
      .filter((r) => {
        if (!onlyAway) return true;
        if (oneMonth) {
          const m = monthOf(r, show);
          return usedOf(m) + m.HF > 0;
        }
        return (r.yearly.away || 0) > 0;
      })
      .filter(
        (r) =>
          !q ||
          r.name.toLowerCase().includes(q) ||
          (r.company_name || '').toLowerCase().includes(q) ||
          (r.department || '').toLowerCase().includes(q)
      );
  }, [rows, query, onlyNear, onlyAway, show]);

  const used = filtered.reduce((s, r) => s + r.yearly.used, 0);
  const off = (r, code) => r.yearly.off?.[code] || 0;
  const dash = (n) => (n ? days(n) : '-');
  /* v2.76.0: leave taken before the app - already inside Used; its own
     column only appears once somebody has one, so the register is unchanged
     for an office that never brought any in. */
  /* v2.79.6: the figure is a way in - clicking it opens the panel on that person. */
  const beforeCell = (row, extra = '') =>
    onBefore ? (
      <td className={`num${extra}`} title={`${beforeTitle(row)} - click to change it`}>
        <button type="button" className="link" onClick={() => onBefore(row)}>
          {beforeOf(row) === null || beforeOf(row) === undefined ? 'add' : days(beforeOf(row))}
        </button>
      </td>
    ) : (
      <td className={`num${extra}`} title={beforeTitle(row)}>{dash(beforeOf(row))}</td>
    );
  const anyBefore = rows.some((r) => r.yearly.before !== null && r.yearly.before !== undefined);
  const beforeOf = (r) => r.yearly.before;
  /* The last month the old sheet's total covers for this person, 0 if none. */
  const coveredUpTo = (r) =>
    r.yearly.before === null || r.yearly.before === undefined ? 0 : Math.min(12, Number(r.yearly.before_up_to) || 0);
  const beforeTitle = (r) =>
    r.yearly.before === null || r.yearly.before === undefined
      ? 'nothing brought in'
      : `${r.yearly.before} days brought in for January to ${MONTH_LONG[(r.yearly.before_up_to || 1) - 1]}; the grid's own months in that span are not counted for them`;
  const fromLabel = (() => {
    const [y, m] = String(policy.from || '').split('-').map(Number);
    return y && m ? new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }) : policy.from;
  })();
  const done = rows.filter((r) => r.yearly.left <= 0).length;
  const oldPaid = rows.filter((r) => r.taken?.PL > 0).length;


  /* Leave brought in from before the app is its own first line (v2.76.0),
     so one person's lines still add up to their year. */
  const beforeLine = (row) =>
    row.yearly.before === null || row.yearly.before === undefined
      ? []
      : [{ m: 0, ...BLANK, before: row.yearly.before, upTo: row.yearly.before_up_to }];
  const monthLines = (row) => [
    ...beforeLine(row),
    ...Object.keys(row.yearly.months || {})
      .map(Number)
      .sort((a, b) => a - b)
      .map((m) => ({ m, ...monthOf(row, m) }))
      .filter((l) => usedOf(l) + l.HF > 0),
  ];
  const monthName = (l) => (l.m === 0 ? `Before the app (January to ${MONTH_LONG[(l.upTo || 1) - 1]})` : MONTH_LONG[l.m - 1]);

  const printPerson = (row) =>
    printReport({
      title: `${row.name} — leave month by month`,
      subtitle: `${year} · ${[row.company_name, row.department].filter(Boolean).join(' · ')}`,
      meta: [`Used ${days(row.yearly.used)} of ${policy.yearly_limit}`, `Left ${days(row.yearly.left)}`],
      columns: [
        col('Month', (l) => monthName(l)),
        num('Leave', (l) => dash(leaveOf(l))),
        num('Absent', (l) => dash(l.A)),
        num('No approval', (l) => dash(l.AD)),
        num('Half day', (l) => dash(l.HF)),
        num('Counted', (l) => days(usedOf(l))),
      ],
      rows: monthLines(row),
      footer: 'An absence without approval (AD) counts as two. Half days are not counted.',
    });

  const saveLimit = async () => {
    const value = Math.round(Number(limit));
    if (!value || value < 1 || value === policy.yearly_limit) return;
    setBusy(true);
    setError('');
    try {
      const got = await api.put('/leave/policy', { ...policy, yearly_limit: value });
      onPolicy(got.policy);
    } catch (err) {
      setError(err.message);
      setLimit(policy.yearly_limit);
    } finally {
      setBusy(false);
    }
  };

  const print = () =>
    show === 'months'
      ? printReport({
          title: 'Leave register — month by month',
          subtitle: `${year} · days counted towards the ${policy.yearly_limit}-day limit, each month`,
          meta: [`${filtered.length} people`, leftOffMeta(leftOff)].filter(Boolean),
          columns: [
            col('#', (_r, i) => i + 1, '4%'),
            col('Employee', (r) => r.name),
            ...ALL_MONTHS.map((m) =>
              num(MONTHS[m - 1], (r) => (m <= coveredUpTo(r) ? '·' : dash(usedOf(monthOf(r, m)))))
            ),
            ...(anyBefore ? [num('Before app', (r) => dash(beforeOf(r)))] : []),
            num('Year', (r) => days(r.yearly.used)),
            num('Left', (r) => days(r.yearly.left)),
          ],
          rows: filtered,
          landscape: true,
          footer:
            'An absence without approval (AD) counts as two. Half days are not counted.' +
            (anyBefore ? ' · = inside the Before app total, which the old sheet gave as one figure with no month split.' : ''),
        })
      : oneMonth
        ? printReport({
            title: `Leave register — ${MONTH_LONG[show - 1]} ${year}`,
            subtitle: `casual, sick and unpaid leave and absences in ${MONTH_LONG[show - 1]}`,
            meta: [`${filtered.length} people`, leftOffMeta(leftOff)].filter(Boolean),
            columns: [
              col('#', (_r, i) => i + 1, '4%'),
              col('Employee', (r) => r.name),
              col('Company', (r) => r.company_name || ''),
              col('Department', (r) => r.department || ''),
              num('Leave', (r) => dash(leaveOf(monthOf(r, show)))),
              num('Absent (A)', (r) => dash(monthOf(r, show).A)),
              num('No approval (AD)', (r) => dash(monthOf(r, show).AD)),
              num('Used this month', (r) => days(usedOf(monthOf(r, show)))),
              num('Left of the year', (r) => days(r.yearly.left)),
              num('Half day', (r) => dash(monthOf(r, show).HF)),
            ],
            rows: filtered,
            footer: 'An absence without approval (AD) counts as two towards the limit. Half days are not counted.',
          })
        : printReport({
      title: 'Leave register',
      subtitle: `${year} · casual, sick and unpaid leave and absences, against ${policy.yearly_limit} days`,
      meta: [`${filtered.length} people`, `${days(used)} days taken`, `${done} at or past the limit`, leftOffMeta(leftOff)].filter(Boolean),
      columns: [
        col('#', (_r, i) => i + 1, '4%'),
        col('Employee', (r) => r.name),
        col('Company', (r) => r.company_name || ''),
              col('Department', (r) => r.department || ''),
        num('Leave', (r) => dash(r.yearly.CL + r.yearly.SL + off(r, 'UL'))),
        num('Absent (A)', (r) => dash(off(r, 'A'))),
        num('No approval (AD)', (r) => dash(off(r, 'AD'))),
        ...(anyBefore ? [num('Before app', (r) => dash(beforeOf(r)))] : []),
        num('Used', (r) => days(r.yearly.used)),
        num('Left', (r) => days(r.yearly.left)),
        num('Half day', (r) => dash(off(r, 'HF'))),
      ],
      rows: filtered,
      totals: { label: `Total (${filtered.length})`, Used: days(used) },
      footer:
        'Casual, sick and unpaid leave and absences all count towards the yearly limit; each day came off that month\'s salary. Once it is used, no more leave can be applied for. A half day is not counted.',
        });

  return (
    <div className="card">
      <LeftOffNote people={leftOff} />
      <div className="toolbar">
        <input
          className="search"
          placeholder="Search employee, company or department"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {/* The two views as buttons, not options hidden in a box - "month by
            month" was an option nobody opened the box to find (v2.57.54). */}
        <span className="time-seg" role="group" aria-label="Show">
          <button type="button" className={show === 'year' ? 'on' : ''} aria-pressed={show === 'year'} onClick={() => setShow('year')}>
            Whole year
          </button>
          <button type="button" className={show === 'months' ? 'on' : ''} aria-pressed={show === 'months'} onClick={() => setShow('months')}>
            Month by month
          </button>
        </span>
        <label className="inline-num ly-show">
          One month
          <select
            value={oneMonth ? String(show) : ''}
            onChange={(e) => setShow(e.target.value ? Number(e.target.value) : 'year')}
          >
            <option value="">choose…</option>
            {MONTH_LONG.map((label, i) => (
              <option key={label} value={i + 1}>
                {label}
                {monthsWithData.includes(i + 1) ? '' : ' (nothing)'}
              </option>
            ))}
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={onlyNear} onChange={(e) => setOnlyNear(e.target.checked)} />
          Only 3 days or fewer left
        </label>
        <label className="check">
          <input type="checkbox" checked={onlyAway} onChange={(e) => setOnlyAway(e.target.checked)} />
          Only people with days away
        </label>
        <button className="ghost" onClick={print} disabled={!filtered.length}>
          {show === 'year' ? 'Print the leave register' : 'Print this view'}
        </button>
        <span className="grow" />
        {/* Where it cannot be changed (a report, a login without the right) the
            limit is a fact, not a greyed-out box that looks broken. */}
        {canChange ? (
          <label className="inline-num" title="Casual and sick leave together, per calendar year">
            Yearly limit
            <input
              className="cell-input narrow"
              inputMode="numeric"
              value={limit}
              disabled={busy}
              onChange={(e) => setLimit(e.target.value)}
              onBlur={saveLimit}
            />
            days
          </label>
        ) : (
          <span className="muted small">Yearly limit: <strong>{policy.yearly_limit} days</strong></span>
        )}
        {loading && <span className="pill saving">Loading…</span>}
        {done > 0 && <span className="pill locked">{done} at or past the limit</span>}
      </div>
      {error && <p className="error">{error}</p>}

      <p className="muted small">
        Only <strong>casual (CL)</strong> and <strong>sick (SL)</strong> leave are given, and{' '}
        <strong>both are unpaid</strong> — each day costs a day's salary, from {fromLabel}. Together
        they may come to {policy.yearly_limit} days in a calendar year; after that an application is
        refused. Privilege leave is no longer given; days already marked PL keep their mark.
        <strong> Unpaid leave (UL) and absences count towards the {policy.yearly_limit} too</strong> — an
        absence without approval (AD) counts as <strong>two</strong>, as the salary docks two. Half days are shown
        but not counted.
      </p>

      {show === 'months' ? (
        <div className="table-wrap unboxed">
          <table className="sheet leave-register leave-yearly ly-months">
            <thead>
              <tr>
                <th className="sticky-name">Employee</th>
                <th>Company</th>
                <th>Department</th>
                {ALL_MONTHS.map((m) => (
                  <th key={m} className="num" title={`Days counted towards the limit in ${MONTH_LONG[m - 1]}`}>
                    {MONTHS[m - 1]}
                  </th>
                ))}
                {anyBefore ? (
                  <th className="num" title="Leave taken before these months were in the app, brought in from the old sheet">Before app</th>
                ) : null}
                <th className="num">Year</th>
                <th className="num">Left of {policy.yearly_limit}</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => (
                <tr key={row.employee_id}>
                  <td className="sticky-name">
                    {onOpen ? (
                      <button type="button" className="link name-link" onClick={() => onOpen(row.employee_id)}>
                        {row.name}
                      </button>
                    ) : row.name}
                  </td>
                  <td className="muted">{row.company_name || '-'}</td>
                  <td className="muted">{row.department || '-'}</td>
                  {/* THE MONTHS THE OLD SHEET COVERS ARE ONE CELL (v2.79.1).
                      The old sheet gave a single "leave till November" total,
                      with no month split, and the grid's own months in that
                      span are not counted for this person. A dash in each of
                      those squares read as "no leave that month", which is
                      not what anybody knows. So the span is one cell that
                      says what it is, and the figure stays in Before app. */}
                  {coveredUpTo(row) ? (
                    <td
                      colSpan={coveredUpTo(row)}
                      className="ly-covered"
                      title={beforeTitle(row)}
                    >
                      {MONTHS[0]}{coveredUpTo(row) > 1 ? `–${MONTHS[coveredUpTo(row) - 1]}` : ''}: one total from the old sheet, no month split →
                    </td>
                  ) : null}
                  {ALL_MONTHS.filter((m) => m > coveredUpTo(row)).map((m) => {
                    const line = monthOf(row, m);
                    const n = usedOf(line);
                    const parts = [
                      leaveOf(line) ? `Leave ${leaveOf(line)}` : '',
                      line.A ? `Absent ${line.A}` : '',
                      line.AD ? `No approval ${line.AD}` : '',
                      line.HF ? `Half day ${line.HF}` : '',
                    ].filter(Boolean);
                    return (
                      <td key={m} className="num" title={parts.join(' · ') || 'nothing'}>
                        {n ? days(n) : '-'}
                      </td>
                    );
                  })}
                  {anyBefore ? beforeCell(row) : null}
                  <td className="num strong">{days(row.yearly.used)}</td>
                  <td className={`num strong${row.yearly.left <= 0 ? ' deduct' : ''}`}>{days(row.yearly.left)}</td>
                </tr>
              ))}
              {!filtered.length && (
                <tr>
                  <td colSpan={ALL_MONTHS.length + 5 + (anyBefore ? 1 : 0)} className="empty">Nobody on the list.</td>
                </tr>
              )}
            </tbody>
          </table>
          {!monthsWithData.length && <p className="muted small">No month of {year} has any leave or absence counted yet.</p>}
        </div>
      ) : (
      <>
      {oneMonth && rows.some((r) => coveredUpTo(r) >= show) ? (
        <p className="banner">
          For {rows.filter((r) => coveredUpTo(r) >= show).length} people, {MONTH_LONG[show - 1]} is inside the one
          total brought in from the old sheet, which has no month split — so their figure for this month is blank
          here, not nil. The total is in <strong>Before app</strong> on the whole-year view.
        </p>
      ) : null}
      <div className="table-wrap unboxed">
        <table className="sheet leave-register leave-yearly">
          <thead>
            <tr>
              <th className="sticky-name">Employee</th>
              <th>Company</th>
                <th>Department</th>
              <th className="num" title="Casual, sick and unpaid leave together - hover a figure for the split">Leave</th>
              <th className="num" title="Absent">Absent</th>
              <th className="num" title="Absent without approval - each day counts as two towards the limit, as the salary docks two">No approval</th>
              {anyBefore && !oneMonth ? (
                <th className="num" title="Leave taken before these months were in the app, brought in from the old sheet">Before app</th>
              ) : null}
              <th className="num" title="Leave + absent + no approval (counted two)">{oneMonth ? `Used in ${MONTHS[show - 1]}` : 'Used'}</th>
              <th className="num">Left of {policy.yearly_limit}</th>
              <th className="leave-bar-col">Of the year</th>
              <th className="num ly-away" title="Half days - shown, not counted towards the limit">Half day</th>
              <th className="ly-by-month">By month</th>
            </tr>
          </thead>
          <tbody>
            {filtered.map((row) => {
              const y = row.yearly;
              const share = Math.min(100, Math.round((y.used / y.limit) * 100));
              // One month's slice, or the year as it always was.
              const src = oneMonth
                ? monthOf(row, show)
                : { CL: y.CL, SL: y.SL, UL: off(row, 'UL'), A: off(row, 'A'), AD: off(row, 'AD'), HF: off(row, 'HF') };
              const isOpen = openMonths === row.employee_id;
              const lines = isOpen ? monthLines(row) : [];
              return (
                <Fragment key={row.employee_id}>
                <tr className={isOpen ? 'ly-open' : undefined}>
                  <td className="sticky-name">
                    {/* A name is a way in only where there is somewhere to go:
                        Reports shows this register read-only (v2.57.0). */}
                    {onOpen ? (
                      <button
                        type="button"
                        className="link name-link"
                        onClick={() => onOpen(row.employee_id)}
                        title={`${row.name} — their leave ledger`}
                      >
                        {row.name}
                      </button>
                    ) : row.name}
                  </td>
                  <td className="muted">{row.company_name || '-'}</td>
                  <td className="muted">{row.department || '-'}</td>
                  <td className="num" title={leaveSplit(src)}>{dash(leaveOf(src))}</td>
                  <td className={`num${src.A ? ' deduct' : ''}`}>{dash(src.A)}</td>
                  <td className={`num${src.AD ? ' deduct' : ''}`}>{dash(src.AD)}</td>
                  {anyBefore && !oneMonth ? beforeCell(row) : null}
                  <td className="num strong">{days(oneMonth ? usedOf(src) : y.used)}</td>
                  <td className={`num strong${y.left <= 0 ? ' deduct' : ''}`}>{days(y.left)}</td>
                  <td className="leave-bar-col">
                    <span className="leave-bar" title={`${y.used} of ${y.limit}`}>
                      <i style={{ width: `${share}%` }} className={y.left <= 0 ? 'full' : share >= 85 ? 'near' : ''} />
                    </span>
                  </td>
                  <td className="num ly-away">{dash(src.HF)}</td>
                  <td className="ly-by-month">
                    <button
                      type="button"
                      className="ghost small"
                      aria-expanded={isOpen}
                      onClick={() => setOpenMonths(isOpen ? null : row.employee_id)}
                      title={`${row.name} — how much leave in each month of ${year}`}
                    >
                      {isOpen ? 'Hide months' : 'Months'}
                    </button>
                  </td>
                </tr>
                {isOpen && (
                  <tr className="ly-person-months">
                    <td colSpan={11 + (anyBefore && !oneMonth ? 1 : 0)}>
                      {lines.length ? (
                        <table className="sheet ly-person">
                          <thead>
                            <tr>
                              <th>Month</th>
                              <th className="num">Leave</th>
                              <th className="num">Absent</th>
                              <th className="num">No approval</th>
                              <th className="num">Half day</th>
                              <th className="num">Counted</th>
                            </tr>
                          </thead>
                          <tbody>
                            {lines.map((l) => (
                              <tr key={l.m}>
                                <td>{monthName(l)}</td>
                                <td className="num" title={leaveSplit(l)}>{dash(leaveOf(l))}</td>
                                <td className={`num${l.A ? ' deduct' : ''}`}>{dash(l.A)}</td>
                                <td className={`num${l.AD ? ' deduct' : ''}`}>{dash(l.AD)}</td>
                                <td className="num">{dash(l.HF)}</td>
                                <td className="num strong">{days(usedOf(l))}</td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr>
                              <td>Year</td>
                              <td colSpan={4} className="muted small">
                                {days(row.yearly.left)} of {policy.yearly_limit} left
                              </td>
                              <td className="num strong">{days(lines.reduce((t, l) => t + usedOf(l), 0))}</td>
                            </tr>
                          </tfoot>
                        </table>
                      ) : (
                        <p className="muted small">No leave or absence counted in any month of {year}.</p>
                      )}
                      <div className="ly-person-actions">
                        <button type="button" className="ghost small" onClick={() => printPerson(row)} disabled={!lines.length}>
                          Print {row.name.split(' ')[0]}&apos;s months
                        </button>
                      </div>
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
            {!filtered.length && (
              <tr>
                <td colSpan={11 + (anyBefore && !oneMonth ? 1 : 0)} className="empty">
                  {onlyNear ? 'Nobody is close to the limit.' : onlyAway ? 'Nobody has a day away this year.' : 'Nobody on the list yet.'}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      </>
      )}
      {oneMonth && (
        <p className="muted small">
          Showing {MONTH_LONG[show - 1]} only. <strong>Left of {policy.yearly_limit}</strong> is still the whole year&apos;s.
        </p>
      )}
      {oldPaid ? (
        <p className="muted small">
          {oldPaid} {oldPaid === 1 ? 'person has' : 'people have'} privilege leave marked earlier in {year}.
          Those days were paid under the old rule and are not part of this limit.
        </p>
      ) : null}
    </div>
  );
}
