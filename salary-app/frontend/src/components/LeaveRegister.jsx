import { useMemo } from 'react';
import { LEAVE_TYPES, calculateRow } from '../../../shared/calc.js';
import { leaveRegister, leaveRegisterCsv, lopRegister, lopRegisterCsv } from '../../../shared/leaveRegister.js';
import { rupees } from '../format.js';
import { todayIso } from '../../../shared/today.js';
import { col, num, printReport } from '../printReport.js';
import { leftOffMeta } from './LeaveYearly.jsx';

/**
 * The leave register — paid and unpaid, counted apart from the salary.
 *
 * Dinesh: "unpaid ka alag se gina jayega, paid leave ka alag se — alag hi
 * register banega dono ka."
 *
 * The thing to be clear about, and the page says it too: **this moves no
 * money.** Both figures are what the salary sheet already did, pulled out and
 * shown on their own — paid leave is a day the company paid for and is
 * already inside the salary; unpaid leave is a day it did not and is already
 * deducted. The register assembles; it never re-prices a day, so it and the
 * payslip cannot disagree.
 */
export default function LeaveRegister({ payroll, lop = false }) {
  if (lop) return <LopRegister payroll={payroll} />;
  return <MonthRegister payroll={payroll} />;
}

const calculated = (payroll) =>
  (payroll?.rows || []).map((row) => ({ ...row, ...calculateRow(row, payroll.period, row.attendance) }));

/**
 * Reports -> Unpaid leave / LOP (v2.57.8): only the people who lost pay this
 * month, counted the Leave tab's way, beside the days and rupees the salary
 * sheet already docked. It moves no money.
 */
function LopRegister({ payroll }) {
  const { lines, totals, rule, left_off: leftOff = [] } = useMemo(
    () => (payroll ? lopRegister(calculated(payroll), payroll.period, { today: todayIso() }) : { lines: [], totals: null, rule: false }),
    [payroll]
  );
  if (!payroll) return null;
  const label = payroll.period?.label || `${payroll.period?.month}/${payroll.period?.year}`;
  const save = () => {
    const blob = new Blob([lopRegisterCsv(calculated(payroll), payroll.period, { today: todayIso() })], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'unpaid-leave-lop.csv';
    a.click();
    URL.revokeObjectURL(url);
  };
  const print = () =>
    printReport({
      title: `Unpaid leave / LOP — ${label}`,
      meta: [`${totals.people} people`, `${totals.lop_days} day(s) of pay lost`, `${rupees(totals.pay_lost)} docked`, leftOffMeta(leftOff)].filter(Boolean),
      landscape: true,
      columns: [
        col('Code', (r) => r.employee_code || '', '9%'),
        col('Name', (r) => r.employee_name, '20%'),
        num('CL', (r) => r.marks.CL || '', '5%'),
        num('SL', (r) => r.marks.SL || '', '5%'),
        num('UL', (r) => r.marks.UL || '', '5%'),
        num('Absent', (r) => r.marks.A || '', '6%'),
        num('No appr.', (r) => r.marks.AD || '', '6%'),
        num('Half day', (r) => r.marks.HF || '', '6%'),
        ...(rule ? [num('Counted', (r) => r.counted || 0, '6%')] : []),
        num('Days lost', (r) => r.lop_days, '7%'),
        num('Per day', (r) => rupees(r.per_day), '8%'),
        num('Pay lost', (r) => rupees(r.pay_lost), '9%'),
      ],
      rows: lines,
      totals: { 'Days lost': totals.lop_days, 'Pay lost': rupees(totals.pay_lost) },
      footer:
        'Days marked as on the Leave tab. Days lost and pay lost are what the salary sheet already docked: ' +
        'a half day is half a day, an absence without approval two' + (rule ? ', and casual and sick leave are unpaid on this month.' : '.'),
    });
  return (
    <div className="card">
      <div className="late-head">
        <div>
          <h2>Unpaid leave / LOP — {label}</h2>
          <p className="muted small">
            Everybody who <strong>lost pay</strong> this month, with the days marked counted the same way as the{' '}
            <strong>Leave</strong> tab{rule ? ' — on this month casual and sick leave are unpaid too, and Counted is what the month adds towards the yearly limit' : ''}.{' '}
            <strong>Days lost</strong> and <strong>Pay lost</strong> are the salary sheet&apos;s own figures: a half day
            costs half a day, an absence without approval costs two. Nothing here changes anybody&apos;s pay.
          </p>
        </div>
        {lines.length > 0 && (
          <span className="row">
            <button onClick={print}>Print</button>
            <button className="ghost" onClick={save}>CSV</button>
          </span>
        )}
      </div>
      {leftOff.length ? (
        <p className="muted small" title={leftOff.join(', ')}>
          <strong>{leftOff.length} {leftOff.length === 1 ? 'person who has left is' : 'people who have left are'} not listed</strong>{' '}
          — {leftOff.slice(0, 5).join(', ')}{leftOff.length > 5 ? ` and ${leftOff.length - 5} more` : ''}. Nothing about their pay
          changes; what was docked from them is still on the salary sheet and their payslip.
        </p>
      ) : null}
      {!lines.length ? (
        <p className="muted small">Nobody lost pay for leave or absence this month.</p>
      ) : (
        <>
          <div className="figures">
            <div className="figure"><span className="n">{totals.people}</span><span className="k">People who lost pay</span></div>
            <div className="figure"><span className="n">{totals.lop_days}</span><span className="k">Days of pay lost</span></div>
            {rule ? <div className="figure"><span className="n">{totals.counted}</span><span className="k">Counted towards the limit</span></div> : null}
            <div className="figure"><span className="n">{rupees(totals.pay_lost)}</span><span className="k">Pay lost (already docked)</span></div>
          </div>
          <div className="table-wrap">
            <table className="sheet numbered leave-month lop">
              <thead>
                <tr>
                  <th className="row-no">#</th>
                  <th className="sticky-name">Employee</th>
                  <th className="num" title="Casual leave">CL</th>
                  <th className="num" title="Sick leave">SL</th>
                  <th className="num" title="Unpaid leave">UL</th>
                  <th className="num">Absent</th>
                  <th className="num" title="Absent without approval - two days docked">No approval</th>
                  <th className="num" title="Shown, not counted towards the limit">Half day</th>
                  {rule ? <th className="num" title="What this month adds towards the yearly limit">Counted</th> : null}
                  <th className="num" title="Days of pay the salary sheet docked">Days lost</th>
                  <th className="num">Pay lost ₹</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l, i) => (
                  <tr key={l.employee_id}>
                    <td className="row-no">{i + 1}</td>
                    <td className="sticky-name" title={l.employee_code || ''}>
                      {l.employee_name}
                      <div className="muted small">{[l.company_name, l.department].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td className="num">{dash(l.marks.CL)}</td>
                    <td className="num">{dash(l.marks.SL)}</td>
                    <td className="num">{dash(l.marks.UL)}</td>
                    <td className="num">{dash(l.marks.A)}</td>
                    <td className="num">{dash(l.marks.AD)}</td>
                    <td className="num">{dash(l.marks.HF)}</td>
                    {rule ? <td className="num strong">{l.counted || 0}</td> : null}
                    <td className="num strong">{l.lop_days}</td>
                    <td className="num deduct" title={`${rupees(l.per_day)} a day`}>{rupees(l.pay_lost)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="row-no" />
                  <td className="sticky-name"><strong>Total</strong> — {totals.people}</td>
                  <td className="num">{totals.marks.CL || '—'}</td>
                  <td className="num">{totals.marks.SL || '—'}</td>
                  <td className="num">{totals.marks.UL || '—'}</td>
                  <td className="num">{totals.marks.A || '—'}</td>
                  <td className="num">{totals.marks.AD || '—'}</td>
                  <td className="num">{totals.marks.HF || '—'}</td>
                  {rule ? <td className="num">{totals.counted}</td> : null}
                  <td className="num">{totals.lop_days}</td>
                  <td className="num deduct">{rupees(totals.pay_lost)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

function MonthRegister({ payroll }) {
  const { lines, totals, left_off: leftOff = [] } = useMemo(() => {
    if (!payroll) return { lines: [], totals: null };
    const rows = (payroll.rows || []).map((row) => ({
      ...row,
      ...calculateRow(row, payroll.period, row.attendance),
    }));
    return leaveRegister(rows, payroll.period, { today: todayIso() });
  }, [payroll]);

  const save = () => {
    const rows = (payroll.rows || []).map((row) => ({
      ...row,
      ...calculateRow(row, payroll.period, row.attendance),
    }));
    const blob = new Blob([leaveRegisterCsv(rows, payroll.period, { today: todayIso() })], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'leave-this-month.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (!payroll) return null;
  // A month under the twenty-a-year rule reads exactly like the Leave tab.
  const onRule = Boolean(payroll.period?.leave_unpaid);

  return (
    <div className="card">
      <div className="late-head">
        <div>
          <h2>Leave this month — paid and unpaid</h2>
          <p className="muted small">
            {onRule ? (
              <>
                Everybody who took leave or was absent this month, counted the same way as the{' '}
                <strong>Leave</strong> tab: casual, sick and unpaid leave and absences are days marked on the
                grid, and <strong>Counted</strong> is what this month adds towards the yearly limit — an
                absence without approval (AD) counts as two, a half day is shown but not counted.{' '}
                <strong>Pay lost</strong> is what the salary sheet already docked for those days.
              </>
            ) : (
              <>
                Paid leave and unpaid leave, each counted on its own and apart from the salary
                sheet, with absences beside them. Everybody who took leave or was absent is listed.
              </>
            )}{' '}(The{' '}
            <strong>Leave register ({payroll.period?.year})</strong> file above is a different
            thing — that is the year&apos;s balances against each person&apos;s quota.)
          </p>
        </div>
        {lines.length > 0 && (
          <button className="ghost" onClick={save}>
            Leave this month (CSV)
          </button>
        )}
      </div>

      {leftOff.length ? (
        <p className="muted small" title={leftOff.join(', ')}>
          <strong>{leftOff.length} {leftOff.length === 1 ? 'person who has left is' : 'people who have left are'} not listed</strong>{' '}
          — {leftOff.slice(0, 5).join(', ')}{leftOff.length > 5 ? ` and ${leftOff.length - 5} more` : ''}. Their pay is untouched;
          what was docked from them is still on the salary sheet and their payslip.
        </p>
      ) : null}

      {!lines.length ? (
        <p className="muted small">Nobody took leave or was absent this month.</p>
      ) : onRule ? (
        <RuleMonth lines={lines} totals={totals} />
      ) : (
        <>
          <div className="figures">
            <div className="figure">
              <span className="n">{totals.paid_days}</span>
              <span className="k">Paid leave days</span>
            </div>
            <div className="figure">
              <span className="n">{rupees(totals.paid_amount)}</span>
              <span className="k">Paid for those days</span>
            </div>
            <div className="figure">
              <span className="n">{totals.unpaid_days}</span>
              <span className="k">Unpaid leave days</span>
            </div>
            <div className="figure">
              <span className="n">{rupees(totals.unpaid_amount)}</span>
              <span className="k">Not paid for those</span>
            </div>
          </div>

          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th className="sticky-name">Name</th>
                  {LEAVE_TYPES.map((k) => (
                    <th key={k.code} className="num" title={`${k.label} leave, days`}>
                      {k.label}
                      {lines[0]?.paid.find((x) => x.code === k.code)?.unpaid ? <span className="muted small"> (unpaid)</span> : null}
                    </th>
                  ))}
                  <th className="num">Paid days</th>
                  <th className="num">Paid ₹</th>
                  <th className="num">Unpaid days</th>
                  <th className="num">Unpaid ₹</th>
                  <th className="num" title="Plain absence — not leave, shown so the two are not confused">
                    Absent
                  </th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.employee_id}>
                    <td className="sticky-name">{l.employee_name}</td>
                    {l.paid.map((k) => (
                      <td key={k.code} className="num">
                        {k.days || <span className="muted">—</span>}
                      </td>
                    ))}
                    <td className="num">{l.paid_days || <span className="muted">—</span>}</td>
                    <td className="num">{l.paid_amount ? rupees(l.paid_amount) : <span className="muted">—</span>}</td>
                    <td className="num">{l.unpaid_days || <span className="muted">—</span>}</td>
                    <td className="num deduct">
                      {l.unpaid_amount ? rupees(l.unpaid_amount) : <span className="muted">—</span>}
                    </td>
                    <td className="num muted">{l.absent_days || '—'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td className="sticky-name">
                    <strong>Total</strong> — {totals.people} {totals.people === 1 ? 'person' : 'people'}
                  </td>
                  {LEAVE_TYPES.map((k) => (
                    <td key={k.code} className="num">{totals.by_kind[k.code].days || '—'}</td>
                  ))}
                  <td className="num">{totals.paid_days}</td>
                  <td className="num">{rupees(totals.paid_amount)}</td>
                  <td className="num">{totals.unpaid_days}</td>
                  <td className="num deduct">{rupees(totals.unpaid_amount)}</td>
                  <td className="num">{totals.absent_days || '—'}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="muted small">
            <strong>Nothing here changes anybody&apos;s pay.</strong> A paid leave day is paid
            in full and that money is already in the month&apos;s salary; an unpaid day is
            already deducted from it. This register says what those days came to, separately,
            so the two can be read apart — the amounts are the salary sheet&apos;s own, never
            worked out a second time. Plain absence is shown on the right and is deliberately
            counted as neither: somebody who simply did not come in has not taken leave.
          </p>
        </>
      )}
    </div>
  );
}

const dash = (n) => (n ? n : <span className="muted">—</span>);

/*
 * The month on the twenty-a-year rule (v2.57.2): the Leave tab's columns, in
 * the Leave tab's order, so one person reads the same on both screens. Paid
 * leave and privilege leave are not offered on such a month, so their empty
 * columns are not drawn.
 */
function RuleMonth({ lines, totals }) {
  return (
    <>
      <div className="figures">
        <div className="figure">
          <span className="n">{totals.people}</span>
          <span className="k">People away</span>
        </div>
        <div className="figure">
          <span className="n">{totals.counted}</span>
          <span className="k">Days counted towards the limit</span>
        </div>
        <div className="figure">
          <span className="n">{totals.marks.HF}</span>
          <span className="k">Half days</span>
        </div>
        <div className="figure">
          <span className="n">{rupees(totals.pay_lost)}</span>
          <span className="k">Pay lost (already docked)</span>
        </div>
      </div>

      <div className="table-wrap">
        <table className="sheet numbered leave-month">
          <thead>
            <tr>
              <th className="row-no">#</th>
              <th className="sticky-name">Employee</th>
              <th>Company</th>
              <th>Department</th>
              <th className="num" title="Casual leave">CL</th>
              <th className="num" title="Sick leave">SL</th>
              <th className="num" title="Unpaid leave">UL</th>
              <th className="num" title="Absent">Absent</th>
              <th className="num" title="Absent without approval - each day counts as two towards the limit">No approval</th>
              <th className="num" title="CL + SL + UL + absent + no approval x 2 - what this month adds towards the yearly limit">Counted</th>
              <th className="num" title="Half days - shown, not counted towards the limit">Half day</th>
              <th className="num" title="What the salary sheet docked for these days">Pay lost ₹</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.employee_id}>
                <td className="row-no">{i + 1}</td>
                <td className="sticky-name" title={l.employee_code || ''}>{l.employee_name}</td>
                <td className="muted">{l.company_name || '-'}</td>
                <td className="muted">{l.department || '-'}</td>
                <td className="num">{dash(l.marks.CL)}</td>
                <td className="num">{dash(l.marks.SL)}</td>
                <td className="num">{dash(l.marks.UL)}</td>
                <td className="num deduct">{dash(l.marks.A)}</td>
                <td className="num deduct">{dash(l.marks.AD)}</td>
                <td className="num strong">{l.counted || 0}</td>
                <td className="num">{dash(l.marks.HF)}</td>
                <td className="num deduct">{l.pay_lost ? rupees(l.pay_lost) : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td className="row-no" />
              <td className="sticky-name">
                <strong>Total</strong> — {totals.people} {totals.people === 1 ? 'person' : 'people'}
              </td>
              <td />
              <td className="num">{totals.marks.CL || '—'}</td>
              <td className="num">{totals.marks.SL || '—'}</td>
              <td className="num">{totals.marks.UL || '—'}</td>
              <td className="num">{totals.marks.A || '—'}</td>
              <td className="num">{totals.marks.AD || '—'}</td>
              <td className="num">{totals.counted}</td>
              <td className="num">{totals.marks.HF || '—'}</td>
              <td className="num deduct">{rupees(totals.pay_lost)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
      <p className="muted small">
        <strong>Nothing here changes anybody&apos;s pay.</strong> Every day was already docked on the salary sheet;
        this says what was taken, the same way the Leave tab counts it. The year&apos;s balance — how many of the
        twenty are left — is on the Leave tab.
      </p>
    </>
  );
}
