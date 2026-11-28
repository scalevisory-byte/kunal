import { useMemo, useState } from 'react';
import { calculateRow } from '../../../shared/calc.js';
import { rupees } from '../format.js';
import { printSlips } from '../printReport.js';
import Payslip, { slipFor } from './Payslip.jsx';

/**
 * REPORTS → SALARY SLIP, ON THE SCREEN (v2.56.1).
 *
 * Dinesh: *"salary slip yaha nahi dikha raha he"*. The report was only a
 * pointer to the Salary sheet tab, where a slip opens from a name - so the
 * Reports screen had a "Salary slip" that showed no slip. Now it lists the
 * month's people (narrowed by the filter bar, an employee picked there
 * included), opens any one's slip, and prints every slip shown in one go.
 *
 * It is the SAME Payslip.jsx the salary sheet opens - one slip, never a
 * second one that drifts the first time a line is added.
 */
export default function SlipReport({ payroll }) {
  const [open, setOpen] = useState(null);
  const [q, setQ] = useState('');
  const period = payroll?.period || {};
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (payroll?.rows || [])
      .filter((r) => !needle || `${r.employee_name || ''} ${r.employee_code || ''}`.toLowerCase().includes(needle))
      .map((row) => ({ row, calc: calculateRow(row, period, row.attendance || {}) }));
  }, [payroll, period, q]);

  if (!payroll) return null;
  const printAll = () => printSlips({ slips: rows.map(({ row, calc }) => slipFor(row, period, calc)) });

  return (
    <div className="slip-report">
      <div className="rt-bar">
        <input className="rt-search" type="search" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="muted small">{rows.length} {rows.length === 1 ? 'slip' : 'slips'}</span>
        <span className="rt-actions">
          <button className="primary" disabled={!rows.length} onClick={printAll}>
            Print {rows.length === 1 ? 'this slip' : `all ${rows.length} slips`}
          </button>
        </span>
      </div>
      {!rows.length ? (
        <p className="muted small">Nobody on this month matches.</p>
      ) : (
        <div className="table-wrap">
          <table className="sheet rt-table">
            <thead>
              <tr>
                <th>#</th>
                <th>Employee</th>
                <th>Company</th>
                <th className="num">Gross</th>
                <th className="num">Deductions</th>
                <th className="num">Net payable</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(({ row, calc }, i) => (
                <tr key={row.employee_id}>
                  <td className="row-no">{i + 1}</td>
                  <td>
                    <button className="link" onClick={() => setOpen(row)}>{row.employee_name}</button>
                    {row.employee_code ? <span className="muted small"> {row.employee_code}</span> : null}
                  </td>
                  <td className="small">{row.company_name || ''}</td>
                  <td className="num">{rupees(calc.gross_salary)}</td>
                  <td className="num">{rupees((Number(calc.gross_salary) || 0) - (Number(calc.net_salary) || 0))}</td>
                  <td className="num"><b>{rupees(calc.net_salary)}</b></td>
                  <td><button className="ghost tiny" onClick={() => setOpen(row)}>Open slip</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open ? <Payslip period={period} row={open} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
