import { useMemo, useState } from 'react';
import { cellText, totalsOf } from '../../../shared/moreReports.js';
import { col, num, printReport } from '../printReport.js';
import { saveCsv } from '../saveCsv.js';
import ScrollFrame from './ScrollFrame.jsx';

/**
 * ONE TABLE FOR EVERY REPORT THAT WAS "PARTLY THERE".
 *
 * Dinesh: *"bahut sare register me esa aa raha he, data view hi nahi ho
 * rahe"* - a report that is only a Download button is a report nobody can
 * read before taking it away. So every report draws here: on the screen
 * first, with a search, a total under the figures, and the same rows sent to
 * Print and to the CSV - what is printed is what is on the screen, narrowed
 * the way it is narrowed, never a second fetch.
 *
 * `columns` is [[heading, key, kind]]: kind 'num' | 'money' | 'mins' is added
 * up; anything else is text.
 */
export default function ReportTable({
  title,
  subtitle = '',
  columns = [],
  rows = [],
  notes = [],
  filename = 'report.csv',
  total = true,
  groupBy = null,
  empty = 'Nothing in this report for the month and filters chosen.',
  children = null,
}) {
  const [q, setQ] = useState('');
  const hunt = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      hunt
        ? rows.filter((r) => columns.some(([, key]) => String(r[key] ?? '').toLowerCase().includes(hunt)))
        : rows,
    [rows, columns, hunt]
  );
  const sums = useMemo(() => (total ? totalsOf(columns, shown) : {}), [columns, shown, total]);
  const anySum = Object.keys(sums).length > 0;
  const figure = (kind) => ['num', 'money', 'mins'].includes(kind);

  const csv = () =>
    saveCsv(
      filename,
      columns.map(([head, key]) => [head, key]),
      shown.map((r) => {
        const out = {};
        for (const [, key, kind] of columns) {
          const v = r[key];
          out[key] = kind === 'mins' ? cellText(v, 'mins').replace('—', '') : v === null || v === undefined ? '' : v;
        }
        return out;
      })
    );

  const print = () =>
    printReport({
      title,
      subtitle,
      meta: [...notes.filter(Boolean), hunt ? `Search: “${q.trim()}”` : null].filter(Boolean),
      columns: columns.map(([head, key, kind]) =>
        figure(kind) ? num(head, (r) => cellText(r[key], kind)) : col(head, (r) => cellText(r[key], kind))
      ),
      rows: shown,
      totals:
        anySum
          ? columns.reduce(
              (out, [head, key, kind]) => {
                if (key in sums) out[head] = cellText(sums[key], kind);
                return out;
              },
              { label: `Total · ${shown.length} ${shown.length === 1 ? 'line' : 'lines'}` }
            )
          : null,
      landscape: columns.length > 7,
      compact: columns.length > 10,
      empty,
      footer: 'Booknfly HRMS — the same records the salary sheet is paid from.',
    });

  let lastGroup = null;
  return (
    <div className="rt stack">
      <div className="rt-bar">
        {children}
        <input
          className="search rt-search"
          type="search"
          placeholder="Search this report"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <span className="muted small">
          {shown.length} {shown.length === 1 ? 'line' : 'lines'}
          {hunt && shown.length !== rows.length ? ` of ${rows.length}` : ''}
        </span>
        <span className="rt-actions">
          <button type="button" onClick={print} disabled={!shown.length}>Print</button>
          <button type="button" onClick={csv} disabled={!shown.length}>Download CSV</button>
        </span>
      </div>
      {notes.filter(Boolean).length > 0 && (
        <ul className="rt-notes muted small">
          {notes.filter(Boolean).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {!shown.length ? (
        <p className="empty">{empty}</p>
      ) : (
        <ScrollFrame>
          <table className="sheet rt-table">
            <thead>
              <tr>
                <th className="row-no">#</th>
                {columns.map(([head, key, kind]) => (
                  <th key={key} className={figure(kind) ? 'num' : undefined}>{head}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((r, i) => {
                const group = groupBy ? r[groupBy] : null;
                const heading = groupBy && group !== lastGroup;
                lastGroup = group;
                return [
                  heading ? (
                    <tr key={`g-${group}-${i}`} className="rt-group">
                      <td colSpan={columns.length + 1}>{group}</td>
                    </tr>
                  ) : null,
                  <tr key={i}>
                    <td className="row-no">{i + 1}</td>
                    {columns.map(([, key, kind]) => (
                      <td key={key} className={figure(kind) ? 'num' : undefined}>{cellText(r[key], kind)}</td>
                    ))}
                  </tr>,
                ];
              })}
            </tbody>
            {anySum && (
              <tfoot>
                <tr>
                  <td className="row-no" />
                  {columns.map(([, key, kind], idx) => (
                    <td key={key} className={figure(kind) ? 'num' : undefined}>
                      {key in sums ? cellText(sums[key], kind) : idx === 0 ? 'Total' : ''}
                    </td>
                  ))}
                </tr>
              </tfoot>
            )}
          </table>
        </ScrollFrame>
      )}
    </div>
  );
}
