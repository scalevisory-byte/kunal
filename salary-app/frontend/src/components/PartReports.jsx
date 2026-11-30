import { useEffect, useMemo, useState } from 'react';
import { STANDALONE, api, fetchText } from '../api.js';
import { looksNumeric, numericColumns, parseCsv } from '../../../shared/csvTable.js';
import {
  absenteeism,
  bankRegister,
  byDepartment,
  cashRegister,
  dailyAttendance,
  damagedOrMissing,
  emiDeductions,
  employeeCost,
  joiners,
  lateOrEarly,
  lateSummary,
  leavers,
  loanOutstanding,
  loanRegister,
  monthOnMonth,
  movement,
  openingsFilling,
  overtime,
  payrollTrend,
  ptStatement,
  sundayHolidayPay,
  verificationRound,
} from '../../../shared/moreReports.js';
import { todayIso } from '../../../shared/today.js';
import { weekday } from '../format.js';
import ReportTable from './ReportTable.jsx';

/**
 * The reports that were "Partly there", each drawn on the screen.
 *
 * Every one ASSEMBLES: the figures come out of the builders in
 * `shared/moreReports.js`, which read `calculateRow`, `lateEarlyLine` and the
 * loan repayments - the things the payslip is paid from. Nothing here writes.
 */

const slug = (s) => String(s || '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The employee list narrowed by the report's filter bar. */
const narrowPeople = (employees = [], filters = {}) =>
  employees.filter(
    (e) =>
      (!filters.company_id || String(e.company_id) === String(filters.company_id)) &&
      (!filters.department || String(e.department || '') === String(filters.department))
  );

/** Months before (and including) this one, oldest first. */
async function monthsUpTo(period, count) {
  const { periods = [] } = await api.get('/periods');
  const key = (p) => p.year * 12 + p.month;
  return periods
    .filter((p) => key(p) <= key(period))
    .sort((a, b) => key(a) - key(b))
    .slice(-count);
}

const readMonth = (p, current, filters) =>
  api.get(`/periods/${p.id}/payroll?sync=${p.id === current.id}`).then((data) => ({
    period: p,
    rows: (data.rows || []).filter(
      (r) =>
        (!filters.company_id || String(r.company_id) === String(filters.company_id)) &&
        (!filters.department || String(r.department || '') === String(filters.department))
    ),
  }));

function useLoad(load, deps) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    let off = false;
    setState({ data: null, error: '' });
    load()
      .then((data) => !off && setState({ data, error: '' }))
      .catch((err) => !off && setState({ data: null, error: err.message }));
    return () => {
      off = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

const Waiting = ({ error }) =>
  error ? <p className="error">{error}</p> : <p className="muted small">Reading…</p>;

const ServerOnly = () => (
  <p className="muted small">This report reads records kept on the server, so it is not in the single-file copy.</p>
);

/* ------------------------------------------------------------------ */

export function DailyAttendanceReport({ payroll }) {
  const period = payroll.period;
  const days = new Date(period.year, period.month, 0).getDate();
  const today = todayIso();
  const thisMonth = today.startsWith(`${period.year}-${String(period.month).padStart(2, '0')}`);
  const [day, setDay] = useState(thisMonth ? Number(today.slice(8, 10)) : 1);
  const built = useMemo(() => dailyAttendance(payroll, day), [payroll, day]);
  const iso = `${period.year}-${String(period.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return (
    <ReportTable
      title="Daily attendance"
      subtitle={`${weekday(period.year, period.month, day)} ${day} ${period.label}`}
      filename={`Daily-attendance-${iso}.csv`}
      {...built}
    >
      <label className="rt-pick">
        Day
        <button type="button" disabled={day <= 1} onClick={() => setDay(day - 1)} aria-label="Previous day">‹</button>
        <select value={day} onChange={(e) => setDay(Number(e.target.value))}>
          {Array.from({ length: days }, (_, i) => i + 1).map((d) => {
            return (
              <option key={d} value={d}>
                {weekday(period.year, period.month, d)} {d}
              </option>
            );
          })}
        </select>
        <button type="button" disabled={day >= days} onClick={() => setDay(day + 1)} aria-label="Next day">›</button>
      </label>
    </ReportTable>
  );
}

export function LateEarlyReport({ payroll, kind }) {
  // Late coming and early leaving both leave out people who have left, named
  // in a note. So does the late summary (v2.57.42).
  const today = todayIso();
  const built = useMemo(() => lateOrEarly(payroll, kind, { today }), [payroll, kind, today]);
  const name = kind === 'late' ? 'Late coming' : 'Early leaving';
  return (
    <ReportTable title={name} subtitle={payroll.period.label} filename={`${slug(name)}-${slug(payroll.period.label)}.csv`} {...built} />
  );
}

export function LateSummaryReport({ payroll }) {
  const today = todayIso();
  const built = useMemo(() => lateSummary(payroll, { today }), [payroll, today]);
  return <ReportTable title="Late coming summary" subtitle={payroll.period.label} filename={`Late-summary-${slug(payroll.period.label)}.csv`} {...built} />;
}

export function OvertimeReport({ payroll }) {
  const today = todayIso();
  const built = useMemo(() => overtime(payroll, { today }), [payroll, today]);
  return <ReportTable title="Overtime" subtitle={payroll.period.label} filename={`Overtime-${slug(payroll.period.label)}.csv`} {...built} />;
}

export function SundayHolidayReport({ payroll, only }) {
  // Leavers come off both reports this renders - Sunday and holiday payment
  // (v2.57.30) and the holiday working register (v2.57.31).
  const today = todayIso();
  const built = useMemo(() => sundayHolidayPay(payroll, { only, today }), [payroll, only, today]);
  const name = only === 'holiday' ? 'Holiday working register' : 'Sunday and holiday payment';
  return <ReportTable title={name} subtitle={payroll.period.label} filename={`${slug(name)}-${slug(payroll.period.label)}.csv`} {...built} />;
}

export function BankReport({ payroll }) {
  const today = todayIso();
  const built = useMemo(() => bankRegister(payroll, { today }), [payroll, today]);
  return <ReportTable title="Bank payment register" subtitle={payroll.period.label} filename={`Bank-register-${slug(payroll.period.label)}.csv`} {...built} />;
}

export function CashReport({ payroll }) {
  const today = todayIso();
  const built = useMemo(() => cashRegister(payroll, { today }), [payroll, today]);
  return <ReportTable title="Cash payment register" subtitle={payroll.period.label} filename={`Cash-register-${slug(payroll.period.label)}.csv`} {...built} />;
}

export function PtStatementReport({ payroll }) {
  const built = useMemo(() => ptStatement(payroll), [payroll]);
  return <ReportTable title="PT statement" subtitle={payroll.period.label} filename={`PT-statement-${slug(payroll.period.label)}.csv`} {...built} />;
}

export function CostReport({ payroll }) {
  const built = useMemo(() => employeeCost(payroll), [payroll]);
  return <ReportTable title="Monthly employee cost" subtitle={payroll.period.label} filename={`Employee-cost-${slug(payroll.period.label)}.csv`} {...built} />;
}

/** This month against the one before, person by person. */
export function ComparisonReport({ payroll, filters }) {
  const period = payroll.period;
  const { data, error } = useLoad(async () => {
    const months = await monthsUpTo(period, 2);
    const before = months.length > 1 ? months[0] : null;
    return before ? readMonth(before, period, filters) : { period: { label: 'No earlier month' }, rows: [] };
  }, [period.id, filters.company_id, filters.department]);
  const built = useMemo(() => (data ? monthOnMonth(payroll, data) : null), [payroll, data]);
  if (STANDALONE && !data && error) return <Waiting error={error} />;
  if (!built) return <Waiting error={error} />;
  return <ReportTable title="Month on month comparison" subtitle={`${data.period.label} → ${period.label}`} filename={`Comparison-${slug(period.label)}.csv`} {...built} />;
}

/** Months down the page, oldest first. */
function useMonths(period, filters, count) {
  return useLoad(async () => {
    const months = await monthsUpTo(period, count);
    return Promise.all(months.map((p) => readMonth(p, period, filters)));
  }, [period.id, filters.company_id, filters.department, count]);
}

export function PayrollTrendReport({ payroll, filters }) {
  const [count, setCount] = useState(6);
  const { data, error } = useMonths(payroll.period, filters, count);
  const built = useMemo(() => (data ? payrollTrend(data) : null), [data]);
  if (!built) return <Waiting error={error} />;
  return (
    <ReportTable title="Monthly payroll comparison" subtitle={`Up to ${payroll.period.label}`} filename={`Payroll-by-month-${slug(payroll.period.label)}.csv`} {...built}>
      <MonthsPick count={count} setCount={setCount} />
    </ReportTable>
  );
}

export function AbsenteeismReport({ payroll, filters }) {
  const [count, setCount] = useState(6);
  const { data, error } = useMonths(payroll.period, filters, count);
  const built = useMemo(() => (data ? absenteeism(data) : null), [data]);
  if (!built) return <Waiting error={error} />;
  return (
    <ReportTable title="Absenteeism summary" subtitle={`Up to ${payroll.period.label}`} filename={`Absenteeism-${slug(payroll.period.label)}.csv`} {...built}>
      <MonthsPick count={count} setCount={setCount} />
    </ReportTable>
  );
}

const MonthsPick = ({ count, setCount }) => (
  <label className="rt-pick">
    Months
    <select value={count} onChange={(e) => setCount(Number(e.target.value))}>
      {[3, 6, 12].map((m) => (
        <option key={m} value={m}>Last {m}</option>
      ))}
    </select>
  </label>
);

/* ---------------- people ---------------- */

export function JoinersReport({ employees, filters }) {
  const built = useMemo(() => joiners(narrowPeople(employees, filters), filters), [employees, filters]);
  return <ReportTable title="New joining report" subtitle={rangeLabel(filters)} filename="New-joiners.csv" {...built} />;
}

export function LeaversReport({ employees, filters }) {
  const { data, error } = useLoad(
    () => (STANDALONE ? Promise.resolve({ exits: [] }) : api.get('/people/exits')),
    []
  );
  const built = useMemo(
    () => (data ? leavers(narrowPeople(employees, filters), data.exits || [], filters) : null),
    [employees, filters, data]
  );
  if (!built) return <Waiting error={error} />;
  return <ReportTable title="Resigned employee list" subtitle={rangeLabel(filters)} filename="Leavers.csv" {...built} />;
}

export function DepartmentListReport({ employees, filters }) {
  const built = useMemo(() => byDepartment(narrowPeople(employees, filters)), [employees, filters]);
  return <ReportTable title="Department-wise employee list" filename="Employees-by-department.csv" {...built} />;
}

export function MovementReport({ employees, filters }) {
  const built = useMemo(() => movement(narrowPeople(employees, filters), filters), [employees, filters]);
  return <ReportTable title="Joining and exit summary" subtitle={rangeLabel(filters)} filename="Joining-and-exits.csv" {...built} />;
}

const rangeLabel = (f) => (f.from || f.to ? `${f.from || 'the start'} to ${f.to || 'today'}` : 'All dates');

/* ---------------- loans ---------------- */

function useLoans(period) {
  return useLoad(async () => {
    const [settlement, month] = await Promise.all([
      api.get('/loans/settlement'),
      period ? api.get(`/loans?period_id=${period.id}`) : Promise.resolve({ repayments: [] }),
    ]);
    return { settlement, repayments: month.repayments || [] };
  }, [period?.id]);
}

const narrowLoans = (settlement, filters, employees) => {
  const company = filters.company_id
    ? employees.find((e) => String(e.company_id) === String(filters.company_id))?.company_name
    : null;
  const keep = (l) =>
    (!filters.employee_id || String(l.employee_id) === String(filters.employee_id)) &&
    (!company || l.company_name === company);
  return { ...settlement, running: (settlement.running || []).filter(keep), closed: (settlement.closed || []).filter(keep) };
};

export function LoanReport({ period, filters, employees, kind }) {
  const { data, error } = useLoans(period);
  const built = useMemo(
    () => (data ? loanRegister(narrowLoans(data.settlement, filters, employees), { kind }) : null),
    [data, filters, employees, kind]
  );
  if (STANDALONE && error) return <ServerOnly />;
  if (!built) return <Waiting error={error} />;
  const name = kind === 'advance' ? 'Salary advance register' : 'Employee loan register';
  return <ReportTable title={name} filename={`${slug(name)}.csv`} {...built} />;
}

export function OutstandingReport({ period, filters, employees }) {
  const { data, error } = useLoans(period);
  const built = useMemo(
    () => (data ? loanOutstanding(narrowLoans(data.settlement, filters, employees), todayIso()) : null),
    [data, filters, employees]
  );
  if (STANDALONE && error) return <ServerOnly />;
  if (!built) return <Waiting error={error} />;
  return <ReportTable title="Outstanding loan report" subtitle={`As on ${todayIso()}`} filename="Outstanding-loans.csv" {...built} />;
}

export function EmiReport({ period, payroll, filters, employees }) {
  const { data, error } = useLoans(period);
  const built = useMemo(
    () => (data ? emiDeductions(narrowLoans(data.settlement, filters, employees), data.repayments, payroll) : null),
    [data, filters, employees, payroll]
  );
  if (STANDALONE && error) return <ServerOnly />;
  if (!built) return <Waiting error={error} />;
  return <ReportTable title="EMI deduction report" subtitle={period.label} filename={`EMI-${slug(period.label)}.csv`} {...built} />;
}

/* ---------------- assets ---------------- */

export function VerificationReport({ filters }) {
  const [round, setRound] = useState('');
  const rounds = useLoad(() => (STANDALONE ? Promise.resolve({ rounds: [] }) : api.get('/people/rounds')), []);
  const list = rounds.data?.rounds || [];
  const chosen = round || list[0]?.round || '';
  const assets = useLoad(
    () =>
      chosen
        ? api.get(`/people/assets?round=${encodeURIComponent(chosen)}${filters.company_id ? `&company_id=${filters.company_id}` : ''}`)
        : Promise.resolve({ assets: [] }),
    [chosen, filters.company_id]
  );
  const built = useMemo(() => (assets.data ? verificationRound(assets.data.assets || []) : null), [assets.data]);
  if (STANDALONE) return <ServerOnly />;
  if (!rounds.data) return <Waiting error={rounds.error} />;
  if (!list.length) return <p className="muted small">No stock-take round has been started. Start one on Assets → Stock Audit.</p>;
  if (!built) return <Waiting error={assets.error} />;
  return (
    <ReportTable title="Asset verification" subtitle={`Round: ${chosen}`} filename={`Asset-verification-${slug(chosen)}.csv`} {...built}>
      <label className="rt-pick">
        Round
        <select value={chosen} onChange={(e) => setRound(e.target.value)}>
          {list.map((r) => (
            <option key={r.round} value={r.round}>{r.round}</option>
          ))}
        </select>
      </label>
    </ReportTable>
  );
}

export function DamagedReport({ filters }) {
  const { data, error } = useLoad(
    () => api.get(`/people/assets${filters.company_id ? `?company_id=${filters.company_id}` : ''}`),
    [filters.company_id]
  );
  const built = useMemo(() => (data ? damagedOrMissing(data.assets || []) : null), [data]);
  if (!built) return <Waiting error={error} />;
  return <ReportTable title="Damaged or missing assets" filename="Damaged-or-missing-assets.csv" {...built} />;
}

/* ---------------- hiring ---------------- */

export function OpeningsReport({ filters }) {
  const { data, error } = useLoad(
    () => (STANDALONE ? Promise.resolve({ vacancies: [] }) : api.get(`/hiring/vacancies${filters.company_id ? `?company_id=${filters.company_id}` : ''}`)),
    [filters.company_id]
  );
  const built = useMemo(() => (data ? openingsFilling(data.vacancies || []) : null), [data]);
  if (STANDALONE) return <ServerOnly />;
  if (!built) return <Waiting error={error} />;
  return <ReportTable title="Openings and how they are filling" filename="Openings.csv" {...built} />;
}

/* ------------------------------------------------------------------ */

/**
 * A REPORT THAT WAS ONLY A DOWNLOAD, ON THE SCREEN.
 *
 * Dinesh, on the Sunday register: *"data view hi nahi ho rahe"*. The file is
 * fetched - the same one the Download button hands over - and drawn as a
 * table, narrowed by the filter bar where the file has the column for it.
 */
// One empty list, so a CsvView with no notes does not re-parse its file every render.
const NO_NOTES = [];

export function CsvView({ path, title, subtitle, filters = {}, companies = [], employees = [], filename, notes: extra = NO_NOTES }) {
  const { data, error } = useLoad(() => fetchText(path), [path]);
  const built = useMemo(() => {
    if (data === null) return null;
    const parsed = parseCsv(data);
    if (!parsed.length) return { columns: [], rows: [] };
    const [head, ...body] = parsed;
    const isNum = numericColumns(head, body);
    const columns = head.map((h, i) => [h || `Column ${i + 1}`, `c${i}`, isNum[i] ? 'num' : 'text']);
    const find = (re) => head.findIndex((h) => re.test(h));
    const company = filters.company_id ? companies.find((c) => String(c.id) === String(filters.company_id))?.name : null;
    const person = filters.employee_id ? employees.find((e) => String(e.id) === String(filters.employee_id))?.name : null;
    const ci = find(/^company/i);
    const di = find(/department/i);
    const ni = find(/^(name|employee|employee name|held by|holder)$/i);
    const rows = body
      .filter(
        (r) =>
          (!company || ci < 0 || String(r[ci]).trim() === company) &&
          (!filters.department || di < 0 || String(r[di]).trim() === filters.department) &&
          (!person || ni < 0 || String(r[ni]).trim() === person)
      )
      .map((r) => Object.fromEntries(r.map((v, i) => [`c${i}`, isNum[i] ? looksNumeric(v) : v])));
    const ignored = [
      company && ci < 0 ? 'company' : null,
      filters.department && di < 0 ? 'department' : null,
      person && ni < 0 ? 'person' : null,
    ].filter(Boolean);
    return {
      columns,
      rows,
      notes: [
        ...extra,
        ...(ignored.length ? [`This file has no ${ignored.join(' or ')} column, so that filter does not narrow it.`] : []),
      ],
    };
  }, [data, filters, companies, employees, extra]);
  if (!built) return <Waiting error={error} />;
  return <ReportTable title={title} subtitle={subtitle} filename={filename || 'report.csv'} {...built} />;
}
