import { useMemo } from 'react';
import { LEAVE_TYPES, calculateRow } from '../../../shared/calc.js';
import { leaveRegister, leaveRegisterCsv } from '../../../shared/leaveRegister.js';
import { rupees } from '../format.js';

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
export default function LeaveRegister({ payroll }) {
  const { lines, totals } = useMemo(() => {
    if (!payroll) return { lines: [], totals: null };
    const rows = (payroll.rows || []).map((row) => ({
      ...row,
      ...calculateRow(row, payroll.period, row.attendance),
    }));
    return leaveRegister(rows, payroll.period);
  }, [payroll]);

  const save = () => {
    const rows = (payroll.rows || []).map((row) => ({
      ...row,
      ...calculateRow(row, payroll.period, row.attendance),
    }));
    const blob = new Blob([leaveRegisterCsv(rows, payroll.period)], { type: 'text/csv;charset=utf-8' });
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
              <th>Company / department</th>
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
                <td className="muted">{l.department || l.company_name || ''}</td>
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
