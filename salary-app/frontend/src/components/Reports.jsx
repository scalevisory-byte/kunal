import SlipReport from './SlipReport.jsx';
import SundayReport from './SundayReport.jsx';
import { printFooter } from '../brand.js';
import Leaving from './people/Leaving.jsx';
import LeaveLedger from './LeaveLedger.jsx';
import LeaveCalendar from './LeaveCalendar.jsx';
import LeaveYearEnd from './LeaveYearEnd.jsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  STANDALONE,
  api,
  download,
  downloadBackup,
  eraseEverything,
  restoreBackup,
} from '../api.js';
import AttendanceReport from './AttendanceReport.jsx';
import { LeaveBonusRegisterReport } from './LeaveBonus.jsx';
import AttendanceRequests from './AttendanceRequests.jsx';
import PunchImport from './PunchImport.jsx';
import MonthlyStatusImport from './MonthlyStatusImport.jsx';
import BizcompassImport from './BizcompassImport.jsx';
import Statutory from './Statutory.jsx';
import LeaveRegister from './LeaveRegister.jsx';
import { LeaveApplications, LeaveBalanceReport, LeaveByDepartment } from './LeaveReports.jsx';
import AppraisalSheet from './AppraisalSheet.jsx';
import { DeductionStatement, SalaryByDepartment } from './PayReports.jsx';
import MissingPunch from './MissingPunch.jsx';
import PunchIdReport from './PunchIdReport.jsx';
import PunchTotals from './PunchTotals.jsx';
import PunchLog from './PunchLog.jsx';
import InOutRegister from './InOutRegister.jsx';
import LoanSettlement from './LoanSettlement.jsx';
import ContactList from './ContactList.jsx';
import DocumentRegister from './DocumentRegister.jsx';
import ReportFilters, { dropsLeavers } from './ReportFilters.jsx';
import { CATEGORIES, REPORTS, STATUS, aboutOf, catalogueTotals, reportsIn } from '../../../shared/reportCatalog.js';
import Glyph from '../icons.jsx';
import { rupees } from '../format.js';
import { todayIso } from '../../../shared/today.js';
import { hasLeft, salaryLeavers } from '../../../shared/leaveRegister.js';
import { sundayLeavers } from '../../../shared/sundayDuty.js';
import { printFromCsv } from '../printCsv.js';

import AttendanceSheet from './AttendanceSheet.jsx';
import {
  AbsenteeismReport,
  BankReport,
  CashReport,
  ComparisonReport,
  CostReport,
  CsvView,
  DailyAttendanceReport,
  DamagedReport,
  DepartmentListReport,
  EmiReport,
  JoinersReport,
  LateEarlyReport,
  LateSummaryReport,
  LeaversReport,
  LoanReport,
  MovementReport,
  OpeningsReport,
  OutstandingReport,
  OvertimeReport,
  PayrollTrendReport,
  PtStatementReport,
  SundayHolidayReport,
  VerificationReport,
} from './PartReports.jsx';
/**
 * Every report in one place, by category.
 *
 * This screen used to be a card of download buttons, with the rest of the
 * reports scattered across six other tabs. Somebody looking for "the late
 * coming report" had no way to know where it was — or whether it existed.
 *
 * Now the listing comes from `shared/reportCatalog.js`, so it cannot claim a
 * report the system does not have, or quietly leave one out. A report that is
 * not built yet is LISTED and says so, rather than being hidden to make the
 * screen look finished.
 *
 * Nothing here recalculates anything. Each report opens the panel or the file
 * that already produces it, which is why the totals reconcile with payroll by
 * construction rather than by checking.
 */
/** The icon each category wears, in the sidebar and on its cards. */
const CATEGORY_ICON = {
  attendance: 'attendance', payroll: 'rupee', leave: 'leave', statutory: 'sheet', employee: 'employees',
  loans: 'loans', assets: 'asset', hiring: 'hiring', mis: 'bars',
};

/*
 * Favourites and recently used are THIS DESK'S conveniences, kept in the
 * browser: which reports somebody reaches for is not a fact about the office,
 * and losing it in a private window costs a click, not a figure. Every touch
 * is wrapped, because a private window throws on even reading storage.
 */
const FAV_KEY = 'reports.favourites';
const RECENT_KEY = 'reports.recent';
const RECENT_MAX = 9;
const readList = (key) => {
  try {
    const got = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(got) ? got.filter((id) => REPORTS.some((r) => r.id === id)) : [];
  } catch {
    return [];
  }
};
const writeList = (key, list) => {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* a convenience, not a record */
  }
};

export default function Reports({ period, payroll, onReload, onGo, employees = [], companies = [], focus, onFocused}) {
  const tools = useRef(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  /*
   * Arriving here with "import" means somebody pressed a button on another
   * tab to get to it. Open the fold, scroll to it, and hand the request back
   * so switching away and returning does not keep re-opening it.
   */
  useEffect(() => {
    if (focus !== 'import') return;
    setToolsOpen(true);
    const at = tools.current;
    if (at) requestAnimationFrame(() => at.scrollIntoView({ behavior: 'smooth', block: 'start' }));
    onFocused?.();
  }, [focus, onFocused]);

  const [openId, setOpenId] = useState(null);
  const [filters, setFilters] = useState({
    company_id: '', branch_id: '', department: '', employee_id: '', from: '', to: '', q: '',
  });
  /*
   * THE FILTER BAR HAS TO ACTUALLY FILTER.
   *
   * Dinesh sent a screenshot of Salary deductions with Company set to
   * BOOKNFLY PRIVATE LIMITED and all 86 people still in it, on screen and in
   * the print. Nine panels took `payroll` whole and never looked at
   * `filters` - the bar was drawn because the catalogue says those reports
   * accept a company and a department, and then nothing read it.
   *
   * Narrowed ONCE here and handed to every panel that takes a month, rather
   * than nine panels each growing their own idea of what a filter means.
   * The original object is passed through untouched when nothing is
   * narrowed, so a report that was right stays byte-identical.
   */
  const shown = useMemo(() => {
    if (!payroll) return null;
    const rows = (payroll.rows || []).filter(
      (r) =>
        (!filters.company_id || String(r.company_id) === String(filters.company_id)) &&
        (!filters.department || String(r.department || '') === String(filters.department)) &&
        (!filters.employee_id || String(r.employee_id) === String(filters.employee_id))
    );
    return rows.length === (payroll.rows || []).length ? payroll : { ...payroll, rows };
  }, [payroll, filters.company_id, filters.department, filters.employee_id]);

  /*
   * The two pay registers drawn from a CSV drop leavers the month does not
   * pay (v2.57.32 Sunday, v2.57.34 salary). The file cannot carry a note, so
   * the same shared rule runs here over the loaded month to name them.
   */
  const leaverNotes = useMemo(() => {
    const rule =
      openId === 'salary-register' || openId === 'unpaid-salary' ? salaryLeavers : openId === 'sunday-register' ? sundayLeavers : null;
    if (!rule || !shown) return [];
    const rows =
      openId === 'sunday-register'
        ? (shown.rows || []).filter((r) => r.sundays_worked > 0)
        : openId === 'unpaid-salary'
          ? (shown.rows || []).filter((r) => r.final_payable > 0 && r.status !== 'paid')
          : shown.rows || [];
    const { rows: kept, left_off } = rule(rows, todayIso());
    const out = [];
    if (left_off.length) {
      out.push(`${left_off.length} who ${left_off.length === 1 ? 'has' : 'have'} left not listed: ${left_off.map((p) => p.name).join(', ')}`);
    }
    const tagged = kept.filter((r) => r.left);
    if (tagged.length) {
      out.push(
        `Still listed though they have left, because this month ${openId === 'sunday-register' ? 'still owes them Sunday pay' : 'pays them salary'}: ${tagged.map((r) => r.employee_name).join(', ')}`
      );
    }
    return out;
  }, [openId, shown]);

  const [query, setQuery] = useState('');
  const [openCategory, setOpenCategory] = useState('attendance');

  /*
   * Arriving with "approvals" means somebody clicked the dashboard line
   * saying staff are waiting on a decision. That line used to open People,
   * which does not hold this queue - so the one line telling the office
   * somebody had applied for leave led nowhere.
   *
   * It has to run after `openId` exists, which is why it is here rather than
   * beside the "import" effect above.
   */
  useEffect(() => {
    if (focus !== 'approvals') return;
    setOpenCategory('attendance');
    setOpenId('attendance-approvals');
    onFocused?.();
  }, [focus, onFocused]);
  /* "N documents not checked yet" on the dashboard opens the register that
     can check them, already narrowed to those. */
  const [docsOnly, setDocsOnly] = useState('');
  useEffect(() => {
    if (focus !== 'documents') return;
    setOpenCategory('employee');
    setOpenId('employee-documents');
    setDocsOnly('unchecked');
    onFocused?.();
  }, [focus, onFocused]);
  const [file, setFile] = useState(null);
  const [sheets, setSheets] = useState([]);
  const [sheet, setSheet] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const pickFile = async (chosen) => {
    setFile(chosen);
    setSheets([]);
    setSheet('');
    setResult(null);
    setError('');
    if (!chosen) return;
    setBusy('Reading…');
    try {
      const form = new FormData();
      form.append('file', chosen);
      const { sheets: found } = await api.upload('/import/sheets', form);
      setSheets(found);
      // The salary tab is usually the one named after the month.
      const match = found.find((s) => s.name.trim().toLowerCase() === (period?.label || '').split(' ')[0].toLowerCase());
      setSheet((match || found[0])?.name || '');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const runImport = async (dryRun) => {
    if (!file || !sheet) return;
    setBusy(dryRun ? 'Checking…' : 'Importing…');
    setError('');
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('sheet', sheet);
      form.append('dry_run', String(dryRun));
      if (period) form.append('period_id', String(period.id));
      const res = await api.upload('/import', form);
      setResult(res);
      if (!dryRun) await onReload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  };

  const [printing, setPrinting] = useState(false);

  const grab = async (path, filename) => {
    setError('');
    try {
      await download(path, filename);
    } catch (err) {
      setError(err.message);
    }
  };

  /*
   * PRINTING ONE.
   *
   * The lines under the title say what this document IS - the month and the
   * filters that were on when it was taken. A printed register with no
   * month on it is a page somebody has to ask about.
   */
  const printOne = async (report) => {
    setError('');
    setPrinting(true);
    try {
      const narrowed = [
        period ? period.label : null,
        filters.company_id
          ? companies.find((c) => String(c.id) === String(filters.company_id))?.name
          : null,
        filters.department || null,
        filters.employee_id
          ? employees.find((e) => String(e.id) === String(filters.employee_id))?.name
          : null,
      ].filter(Boolean);
      const [file, , printable] = FILES[report.id];
      const rows = await printFromCsv(printable || file, {
        title: report.name,
        subtitle: CATEGORIES.find((c) => c.key === report.category)?.label || '',
        meta: narrowed,
        footer: printFooter(),
      });
      if (!rows) setError('There is nothing in this report for the month and filters chosen.');
    } catch (err) {
      setError(err.message);
    } finally {
      setPrinting(false);
    }
  };

  /*
   * Where each report actually comes from. A panel renders inline; a file is
   * downloaded; a tab is somewhere it has not been moved off yet, and says so
   * rather than pretending to live here.
   */
  /* A month's report with no month open says so, rather than drawing nothing. */
  const monthly = (draw) =>
    shown ? draw(shown) : <p className="muted small">No month is open. Open one at the top of the page and this report fills in.</p>;

  /*
   * THE LAST THREE POINTERS (v2.57.1, "yaha pe bhi kuch nahi aa raha"): the
   * full and final, the leave ledger and the year end were each a sentence
   * pointing at another tab. They are the SAME screens as there, opened here.
   */
  const pickedPerson = filters.employee_id ? employees.find((e) => String(e.id) === String(filters.employee_id)) : null;
  const PANELS = {
    payslip: () => (shown ? <SlipReport payroll={shown} /> : null),
    settlement: () => (
      <Leaving key={filters.employee_id || 'all'} employees={employees} onReload={onReload} onError={(err) => setError(err.message)} only={pickedPerson} />
    ),
    'leave-ledger': () =>
      pickedPerson ? (
        <LeaveLedger key={pickedPerson.id} employeeId={pickedPerson.id} year={period?.year} onClose={() => setFilters((f) => ({ ...f, employee_id: '' }))} />
      ) : (
        (() => {
          /*
           * v2.57.15, "leave ledger me bhi left wale hata do": the names offered
           * here leave out anybody who has left - switched off, or a leaving date
           * already past - by the same `hasLeft` the leave reports use, and say
           * who. Since v2.57.20 the Employee box above leaves them out too: their
           * unused leave is settled with their exit, which is where to look.
           */
          const today = todayIso();
          const gone = employees.filter((e) => hasLeft(e, today));
          return (
            <div className="report-pick">
              <p className="muted small">Pick a person in the Employee box above, or click a name:</p>
              {gone.length ? (
                <p className="muted small">
                  <strong>{gone.length} {gone.length === 1 ? 'person who has left is' : 'people who have left are'} not listed</strong>
                  {' '}— {gone.map((e) => e.name).sort((a, b) => String(a).localeCompare(String(b))).join(', ')}. Their leave is settled with their exit (People → Exits).
                </p>
              ) : null}
              <div className="chips">
                {employees
                  .filter((e) => !hasLeft(e, today))
                  .sort((a, b) => String(a.name).localeCompare(String(b.name)))
                  .map((e) => (
                    <button key={e.id} className="chip" onClick={() => setFilters((f) => ({ ...f, employee_id: String(e.id) }))}>
                      {e.name}
                    </button>
                  ))}
              </div>
            </div>
          );
        })()
      ),
    'leave-year-end': () => (
      <LeaveYearEnd year={period?.year} companyId={filters.company_id || null} onDone={() => onReload?.()} onError={(m) => setError(typeof m === 'string' ? m : m?.message)} />
    ),
    'leave-calendar': () => (
      <LeaveCalendar period={period} companyId={filters.company_id || null} onGo={onGo} onError={(m) => setError(m)} />
    ),
    'leave-bonus-register': () => <LeaveBonusRegisterReport period={period} companyId={filters.company_id || null} />,
    'payroll-by-company': () => <Totals period={period} payroll={shown} grab={grab} />,
    'cost-company': () => <Totals period={period} payroll={shown} grab={grab} />,
    'attendance-register': () => (shown ? <AttendanceReport payroll={shown} /> : null),
    'attendance-percent': () => (shown ? <AttendanceReport payroll={shown} /> : null),
    'attendance-approvals': () => (
      <AttendanceRequests period={period} onReload={onReload} onGo={onGo} onError={(err) => setError(err.message)} />
    ),
    'leave-status': () => (
      <LeaveApplications period={period} companyId={filters.company_id || null} onGo={onGo} />
    ),
    'missing-punch': () => (shown ? <MissingPunch payroll={shown} onGo={onGo} /> : null),
    /* Not a month's report: it reads the staff list as it is today, so it
       takes `employees` and not `shown`. */
    'punch-ids': () => <PunchIdReport employees={employees} onGo={onGo} />,
    'punch-totals': () => <PunchTotals period={period} onGo={onGo} />,
    'punch-log': () => <PunchLog period={period} employees={employees} onGo={onGo} />,
    'working-hours': () => (shown ? <InOutRegister payroll={shown} filters={filters} /> : null),
    'loan-settled': () => <LoanSettlement period={period} />,
    'employee-contacts': () => (
      <ContactList
        employees={employees}
        companyId={filters.company_id || null}
        department={filters.department || null}
      />
    ),
    deductions: () => (shown ? <DeductionStatement payroll={shown} /> : null),
    'cost-department': () => (shown ? <SalaryByDepartment payroll={shown} /> : null),
    'leave-by-department': () => (
      <LeaveByDepartment period={period} companyId={filters.company_id || null} />
    ),
    'appraisal-sheet': () => (shown ? <AppraisalSheet payroll={shown} onReload={onReload} onGo={onGo} /> : null),
    'leave-balance': () => (
      <LeaveBalanceReport
        period={period}
        companyId={filters.company_id || null}
        department={filters.department || null}
      />
    ),
    'leave-month': () => (shown ? <LeaveRegister payroll={shown} /> : null),
    'leave-lop': () => (shown ? <LeaveRegister payroll={shown} lop /> : null),
    'employee-documents': () => (
      <DocumentRegister
        startOn={docsOnly}
        companyId={filters.company_id || null}
        onGo={onGo}
        onError={(m) => setError(m)}
      />
    ),
    'pf-register': () => <Statutory period={period} show="pf" />,
    'esi-register': () => <Statutory period={period} show="esi" />,
    'pt-register': () => <Statutory period={period} show="pt" />,
    'wage-register': () => <Statutory period={period} show="wages" />,

    /*
     * THE TWENTY-SEVEN THAT WERE "PARTLY THERE".
     *
     * Dinesh: *"partly wale sare report baki he abhi"*. Each one is now a
     * table on the screen with its own search, total, Print and CSV - built
     * in shared/moreReports.js from the same calculation the payslip uses.
     */
    'attendance-daily': () => monthly((p) => <DailyAttendanceReport payroll={p} />),
    'late-coming': () => monthly((p) => <LateEarlyReport payroll={p} kind="late" />),
    'early-leaving': () => monthly((p) => <LateEarlyReport payroll={p} kind="early" />),
    'late-summary': () => monthly((p) => <LateSummaryReport payroll={p} />),
    overtime: () => monthly((p) => <OvertimeReport payroll={p} />),
    'holiday-register': () => monthly((p) => <SundayHolidayReport payroll={p} only="holiday" />),
    'sunday-holiday-pay': () => monthly((p) => <SundayHolidayReport payroll={p} />),
    /* The Sunday tab's own layout, read only (v2.80.1): a column per Sunday
       and paid holiday with the tick and the hours, not the flat CSV. */
    'sunday-register': () => monthly((p) => <SundayReport payroll={p} />),
    'bank-register': () => monthly((p) => <BankReport payroll={p} />),
    'cash-register': () => monthly((p) => <CashReport payroll={p} />),
    'salary-comparison': () => monthly((p) => <ComparisonReport payroll={p} filters={filters} />),
    'payroll-comparison': () => monthly((p) => <PayrollTrendReport payroll={p} filters={filters} />),
    'pt-statement': () => monthly((p) => <PtStatementReport payroll={p} />),
    'cost-employee': () => monthly((p) => <CostReport payroll={p} />),
    absenteeism: () => monthly((p) => <AbsenteeismReport payroll={p} filters={filters} />),
    'employee-joined': () => <JoinersReport employees={employees} filters={filters} />,
    'employee-left': () => <LeaversReport employees={employees} filters={filters} />,
    'employee-by-department': () => <DepartmentListReport employees={employees} filters={filters} />,
    movement: () => <MovementReport employees={employees} filters={filters} />,
    'loan-register': () => <LoanReport period={period} filters={filters} employees={employees} />,
    'advance-register': () => <LoanReport period={period} filters={filters} employees={employees} kind="advance" />,
    'loan-outstanding': () => <OutstandingReport period={period} filters={filters} employees={employees} />,
    'emi-deductions': () => monthly((p) => <EmiReport period={period} payroll={p} filters={filters} employees={employees} />),
    'asset-verification': () => <VerificationReport filters={filters} />,
    'asset-damaged': () => <DamagedReport filters={filters} />,
    'hiring-openings': () => <OpeningsReport filters={filters} />,
  };

  const FILES = period
    ? {
        /* The download is the workbook, with its formulas and its sheets.
           PRINTING one takes the same month as a flat CSV - a spreadsheet
           is a zip, and there is nothing honest to lay out from it without
           a parser the standalone file cannot carry. Both come off the same
           calculated month. */
        'salary-register': [
          `/periods/${period.id}/export.xlsx`,
          `Salary-${period.label}.xlsx`,
          `/periods/${period.id}/export.csv`,
        ],
        'sunday-register': [`/periods/${period.id}/sunday.csv`, `Sunday-${period.label}.csv`],
        'unpaid-salary': [`/periods/${period.id}/bank.csv`, `Bank-${period.label}.csv`],
        'leave-balance': [
          `/leave.csv?year=${period.year}${filters.company_id ? `&company_id=${filters.company_id}` : ''}${
            filters.department ? `&department=${encodeURIComponent(filters.department)}` : ''
          }`,
          `Leave-${period.year}.csv`,
        ],
        'employee-master': ['/employees.csv', 'Employee-master.csv'],
        /*
         * THE ACTIVE LIST HAS TO BE NARROWED TO THE ACTIVE.
         *
         * Both entries fetched the same unfiltered file, so "Active employee
         * list" handed over everybody, leavers included - under a name that
         * says it does not. The route has taken `?active=` all along;
         * nothing was asking it to. They also shared one filename, so taking
         * both left the second as "Employees (1).csv" with nothing on the
         * name to tell them apart.
         */
        'employee-active': ['/employees.csv?active=1', 'Active-employees.csv'],
      }
    : {};

  /*
   * These do not belong to a month, so they are available whether or not one
   * is open — and they are real files the app already serves. The asset and
   * hiring rows used to send somebody off to another tab, which is not a
   * report, which is why those categories looked empty from here.
   */
  if (period) {
    /* The four statutory registers each have a CSV of their own - the panel
       shows them, and this is the same figures on paper. */
    Object.assign(FILES, {
      'pf-register': [`/periods/${period.id}/statutory/pf.csv`, `PF-${period.label}.csv`],
      'esi-register': [`/periods/${period.id}/statutory/esi.csv`, `ESI-${period.label}.csv`],
      'pt-register': [`/periods/${period.id}/statutory/pt.csv`, `PT-${period.label}.csv`],
      'wage-register': [`/periods/${period.id}/statutory/wages.csv`, `Wages-${period.label}.csv`],
    });
  }

  Object.assign(FILES, {
    'employee-documents': ['/documents/register.csv', 'Employee-documents.csv'],
    'asset-register': ['/people/assets/register.csv', 'Asset-register.csv'],
    'asset-allocation': ['/people/assets/register.csv', 'Asset-register.csv'],
    'asset-handovers': ['/people/assets/handovers.csv', 'Asset-handovers.csv'],
    'asset-services': ['/people/maintenance/services.csv', 'Asset-services.csv'],
    'asset-maintenance': ['/people/maintenance/services.csv', 'Asset-services.csv'],
    'asset-cost': ['/people/maintenance/ownership.csv', 'Asset-cost-of-ownership.csv'],
    'hiring-pipeline': ['/hiring/export/pipeline.csv', 'Hiring-pipeline.csv'],
    'hiring-candidates': ['/hiring/export/candidates.csv', 'Hiring-candidates.csv'],
  });

  const TAB_LABEL = {
    hiring: 'Hiring',
    dashboard: 'Dashboard', time: 'Time', attendance: 'Attendance', sheet: 'Salary sheet',
    people: 'People', employees: 'Employees', assets: 'Assets', loans: 'Loans',
    leave: 'Leave', sunday: 'Sunday',
  };

  const open = REPORTS.find((r) => r.id === openId) || null;
  const totals = catalogueTotals();

  /* v2.57.20, "employee box me se bhi left wale hata do": a leave report does
     not offer anybody who has left in its Employee box (ReportFilters), so a
     leaver picked on another report is let go on arriving at one - otherwise
     the box would read "Everyone" while a leaver's ledger sat underneath it. */
  const leaveReport = dropsLeavers(open);
  useEffect(() => {
    if (!leaveReport || !filters.employee_id) return;
    const picked = employees.find((e) => String(e.id) === String(filters.employee_id));
    if (picked && hasLeft(picked, todayIso())) setFilters((f) => ({ ...f, employee_id: '' }));
  }, [leaveReport, filters.employee_id, employees]);

  const [shelf, setShelf] = useState('all'); // all | recent | favourites
  const [category, setCategory] = useState(''); // '' = every category
  const [favourites, setFavourites] = useState(() => readList(FAV_KEY));
  const [recent, setRecent] = useState(() => readList(RECENT_KEY));

  // Whatever opened a report - a card, the sidebar, or a line on another tab
  // that sent somebody here - it is recently used.
  useEffect(() => {
    if (!openId) return;
    setRecent((list) => {
      const next = [openId, ...list.filter((id) => id !== openId)].slice(0, RECENT_MAX);
      writeList(RECENT_KEY, next);
      return next;
    });
  }, [openId]);

  const toggleFavourite = (id) =>
    setFavourites((list) => {
      const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
      writeList(FAV_KEY, next);
      return next;
    });

  const openReport = (report) => {
    setOpenId(report.id);
    setOpenCategory(report.category);
  };
  const backToList = () => setOpenId(null);
  const pickCategory = (key) => {
    setCategory(key);
    setShelf('all');
    setOpenId(null);
  };

  /*
   * One search across every category at once - somebody who knows a report
   * is called "Wage register" should not have to know it lives under
   * Statutory. It reads the name, the line on the card and the category.
   */
  const hunt = query.trim().toLowerCase();
  // The name and category match anywhere; the card's line only at the start
  // of a word - otherwise "late" finds every report whose line says
  // "calculated" or "template", and the search reads as broken.
  const atWordStart = hunt ? new RegExp(`\\b${hunt.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') : null;
  const hits = (r) =>
    !hunt ||
    r.name.toLowerCase().includes(hunt) ||
    atWordStart.test(aboutOf(r)) ||
    (CATEGORIES.find((c) => c.key === r.category)?.label || '').toLowerCase().includes(hunt);

  const byId = (id) => REPORTS.find((r) => r.id === id);
  const shelfList =
    shelf === 'recent' ? recent.map(byId).filter(Boolean) : shelf === 'favourites' ? favourites.map(byId).filter(Boolean) : null;
  const visible = (shelfList || REPORTS).filter((r) => (!category || r.category === category) && hits(r));
  // "All" with no search and no category reads as the catalogue, in sections;
  // anything narrower is one grid, because headings over three cards are noise.
  const sectioned = !shelfList && !category && !hunt;
  const countIn = (key) => reportsIn(key).length;
  const categoryLabel = (key) => CATEGORIES.find((c) => c.key === key)?.label || '';

  const Card = ({ report }) => {
    const fav = favourites.includes(report.id);
    return (
      <div className={`rp-card s-${report.status}`}>
        <button type="button" className="rp-card-main" onClick={() => openReport(report)}>
          <span className={`rp-card-icon c-${report.category}`}>
            <Glyph name={CATEGORY_ICON[report.category] || 'reports'} size={18} />
          </span>
          <span className="rp-card-text">
            <span className="rp-card-name">{report.name}</span>
            <span className="rp-card-about">{aboutOf(report)}</span>
            <span className="rp-card-foot">
              {report.status !== 'ready' ? (
                <span className={`chip ${STATUS[report.status].tone}`}>{STATUS[report.status].label}</span>
              ) : (
                <span className="rp-ready">Ready</span>
              )}
              {FILES[report.id] ? <span className="muted">· download</span> : null}
              {report.at?.startsWith('tab:') && !FILES[report.id] && !PANELS[report.id] ? (
                <span className="muted">· on the {TAB_LABEL[report.at.slice(4)]} tab</span>
              ) : null}
            </span>
          </span>
        </button>
        <button
          type="button"
          className={`rp-star${fav ? ' on' : ''}`}
          aria-pressed={fav}
          aria-label={fav ? `Remove ${report.name} from favourites` : `Add ${report.name} to favourites`}
          title={fav ? 'Remove from favourites' : 'Add to favourites'}
          onClick={() => toggleFavourite(report.id)}
        >
          {fav ? '★' : '☆'}
        </button>
      </div>
    );
  };

  const Grid = ({ list }) => (
    <div className="rp-grid">
      {list.map((r) => (
        <Card key={r.id} report={r} />
      ))}
    </div>
  );

  const emptyShelf =
    shelf === 'favourites'
      ? 'No favourites yet. Press the ☆ on any report to keep it here.'
      : shelf === 'recent'
        ? 'Nothing opened yet. The reports you open show here, newest first.'
        : hunt
          ? `No report called “${query.trim()}”. Try a shorter word — “late”, “PF”, “leave”.`
          : 'Nothing in this category.';

  return (
    <section className="report-shell">
      <aside className="report-tree rp-side">
        <input
          className="search"
          type="search"
          placeholder="Search reports"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            if (e.target.value) setOpenId(null);
          }}
        />
        <nav className="rp-cats" aria-label="Report categories">
          <button type="button" className={!category && shelf === 'all' && !open ? 'on' : undefined} onClick={() => pickCategory('')}>
            <Glyph name="reports" size={16} /> <span>All reports</span> <em>{totals.total}</em>
          </button>
          <button type="button" className={shelf === 'recent' && !open ? 'on' : undefined} onClick={() => { setShelf('recent'); setCategory(''); setOpenId(null); }}>
            <Glyph name="clock" size={16} /> <span>Recently used</span> <em>{recent.length}</em>
          </button>
          <button type="button" className={shelf === 'favourites' && !open ? 'on' : undefined} onClick={() => { setShelf('favourites'); setCategory(''); setOpenId(null); }}>
            <span className="rp-star-ico" aria-hidden="true">★</span> <span>Favourites</span> <em>{favourites.length}</em>
          </button>
          <p className="rp-cats-head">Categories</p>
          {CATEGORIES.map((c) => (
            <button
              type="button"
              key={c.key}
              title={c.hint}
              className={(open ? open.category === c.key : category === c.key) ? 'on' : undefined}
              onClick={() => pickCategory(c.key)}
            >
              <Glyph name={CATEGORY_ICON[c.key] || 'reports'} size={16} /> <span>{c.label}</span> <em>{countIn(c.key)}</em>
            </button>
          ))}
        </nav>
      </aside>

      <div className="report-body stack">
        {!open ? (
          <>
            <div className="rp-banner">
              <div>
                <h2>Reports at your fingertips</h2>
                <p>
                  {totals.total} reports — {totals.ready} ready, {totals.partial} that work but are not yet a report of
                  their own, and {totals.planned} still to be built, marked as such rather than hidden. Open one to
                  narrow it by company, department, person or dates, wherever that report takes them.
                </p>
              </div>
              <div className="rp-banner-month">
                <span className="muted small">Month</span>
                <strong>{period ? period.label : 'none open'}</strong>
                <span className="muted small">change it at the top</span>
              </div>
            </div>

            <div className="rp-bar">
              <div className="sub-tabs toolbar rp-shelves">
                {[['all', 'All'], ['recent', 'Recently used'], ['favourites', 'Favourites']].map(([key, label]) => (
                  <button key={key} className={shelf === key ? 'active' : undefined} onClick={() => setShelf(key)}>
                    {label}
                  </button>
                ))}
              </div>
              <span className="muted small">
                {category ? `${categoryLabel(category)} · ` : ''}
                {visible.length} {visible.length === 1 ? 'report' : 'reports'}
                {category ? (
                  <>
                    {' '}
                    <button className="link" onClick={() => setCategory('')}>show all categories</button>
                  </>
                ) : null}
              </span>
            </div>

            {!visible.length ? (
              <p className="empty rp-empty">{emptyShelf}</p>
            ) : sectioned ? (
              CATEGORIES.map((c) => {
                const list = visible.filter((r) => r.category === c.key);
                if (!list.length) return null;
                return (
                  <section key={c.key} className="rp-section">
                    <h3>
                      <Glyph name={CATEGORY_ICON[c.key] || 'reports'} size={15} /> {c.label}
                      <span className="muted small"> — {c.hint}</span>
                    </h3>
                    <Grid list={list} />
                  </section>
                );
              })
            ) : (
              <Grid list={visible} />
            )}
            {!period && <p className="muted small">No month is open, so the month&apos;s reports have nothing to show yet.</p>}
          </>
        ) : (
          <>
            <nav className="rp-crumbs" aria-label="Where you are">
              <button className="link" onClick={backToList}>← All reports</button>
              <span aria-hidden="true">›</span>
              <button className="link" onClick={() => pickCategory(open.category)}>{categoryLabel(open.category)}</button>
              <span aria-hidden="true">›</span>
              <strong>{open.name}</strong>
              <button
                type="button"
                className={`rp-star inline${favourites.includes(open.id) ? ' on' : ''}`}
                aria-pressed={favourites.includes(open.id)}
                title={favourites.includes(open.id) ? 'Remove from favourites' : 'Add to favourites'}
                onClick={() => toggleFavourite(open.id)}
              >
                {favourites.includes(open.id) ? '★' : '☆'}
              </button>
            </nav>
          <div className="card">
            <div className="late-head rp-head">
              <div>
                <p className="muted small">
                  {CATEGORIES.find((c) => c.key === open.category)?.label}
                  {period ? ` · ${period.label}` : ''}
                </p>
                <h2>{open.name}</h2>
                {open.status !== 'ready' && (
                  <p className="small">
                    <span className={`chip ${STATUS[open.status].tone}`}>
                      {STATUS[open.status].label}
                    </span>{' '}
                    <span className="muted">{open.note}</span>
                  </p>
                )}
              </div>
              {FILES[open.id] && (
                <button className="primary" onClick={() => grab(...FILES[open.id])}>
                  Download
                </button>
              )}
              {/*
                * PRINT, beside Download.
                *
                * Dinesh: *"sare reports me proper printing reports dalo"*.
                * Half these reports were a download and nothing else, which
                * is right for a bank file and useless for a register the
                * office has to sign and file. The file is fetched and laid
                * out as a document - the same printer the muster roll and
                * the payslip use - with the month, the filters that were on
                * and a total under every column that is actually figures.
                *
                * Only a CSV: an .xlsx is a zip, and there is nothing honest
                * to print from it without a parser the standalone build
                * cannot carry.
                */}
              {PANELS[open.id] && FILES[open.id] && open.id !== 'sunday-register' && (FILES[open.id][2] || FILES[open.id][0]).includes('.csv') && (
                <button
                  disabled={printing}
                  onClick={() => printOne(open)}
                  title="Lays the same file out as a printed report"
                >
                  {printing ? 'Preparing…' : 'Print'}
                </button>
              )}
              {!FILES[open.id] && open.at?.startsWith('tab:') && (
                <button onClick={() => onGo?.(open.at.slice(4))}>
                  Open the {TAB_LABEL[open.at.slice(4)] || ''} tab
                </button>
              )}
            </div>

            <ReportFilters
              report={open}
              employees={employees}
              companies={companies}
              value={filters}
              onChange={setFilters}
            />

            {PANELS[open.id] ? (
              PANELS[open.id]()
            ) : FILES[open.id] ? (
              /*
               * A FILE REPORT, ON THE SCREEN.
               *
               * Dinesh, on the Sunday register: *"bahut sare register me esa aa
               * raha he, data view hi nahi ho rahe"*. The page said "Downloads
               * as a CSV" and showed nothing. The same file the Download button
               * hands over is now read and drawn here, narrowed by the filter
               * bar, with its own Print of exactly what is on screen.
               */
              <CsvView
                key={open.id}
                path={(FILES[open.id][2] || FILES[open.id][0]).includes('.csv') ? FILES[open.id][2] || FILES[open.id][0] : FILES[open.id][0]}
                title={open.name}
                subtitle={period ? period.label : ''}
                filters={filters}
                companies={companies}
                employees={employees}
                filename={FILES[open.id][1].replace(/\.xlsx$/, '.csv')}
                notes={leaverNotes}
              />
            ) : open.at?.startsWith('tab:') ? (
              <p className="muted small">
                {open.note ? `${open.note} ` : ''}It opens on the {TAB_LABEL[open.at.slice(4)] || open.at.slice(4)} tab —
                the button above takes you there.
              </p>
            ) : (
              <p className="muted small">
                Not built yet. {open.note}
              </p>
            )}
          </div>
          </>
        )}

      {error && <p className="error">{error}</p>}

      {/*
        * Open on demand, and say so by scrolling to itself.
        *
        * Everything that brings data in lives behind this fold, and Dinesh
        * asked for "excel import ka option" that was already here - which
        * means it was not findable. The Attendance toolbar now sends people
        * straight to it, so it has to arrive open and on screen rather than
        * as one more closed line to notice.
        */}
      <details className="card fold" ref={tools} open={toolsOpen} onToggle={(e) => setToolsOpen(e.currentTarget.open)}>
        <summary>
          <strong>Tools</strong>
          <span className="muted small"> — bringing data in, and taking a backup out</span>
        </summary>
        <div className="stack">
          {/*
            * With no month open, both attendance importers simply VANISHED -
            * they write onto a month's grid and there was none. What was left
            * was the salary-sheet importer, which is the one Dinesh then put
            * his BasicWorkDurationReport.xls into, and it told him to re-save
            * the file as .xlsx. Perfectly true, and completely the wrong
            * advice: his file was fine, the month was missing.
            *
            * So the gap says what it is and offers the way out of it.
            */}
          {period ? (
            <>
              <AttendanceSheet
                period={period}
                locked={!!period.locked}
                onReload={onReload}
                onError={setError}
              />
              {/*
                * The punch machines moved to Attendance -> Punching setup: adding a
                * machine is configuration, and Dinesh asked for it there. One
                * screen owns them; this line is the way across for anybody who
                * still looks here.
                */}
              <div className="card">
                <h2>Punch machines</h2>
                <p className="muted small">
                  The head office readers and the branch machines are set up and collected on the{' '}
                  <strong>Attendance</strong> tab, under <strong>Punching setup</strong>.{' '}
                  {onGo ? (
                    <button className="link" onClick={() => onGo('attendance', 'punch-setup')}>
                      Open it →
                    </button>
                  ) : null}
                </p>
              </div>
              <BizcompassImport period={period} onReload={onReload} onGo={onGo} />
              <MonthlyStatusImport period={period} onReload={onReload} />
              <PunchImport period={period} onReload={onReload} />
            </>
          ) : (
            <div className="card">
              <h2>Attendance needs a month first</h2>
              <p className="muted small">
                The two attendance importers — the machine's month-wide report and the punch log —
                write onto a month's grid, and no month is open yet. Open one with{' '}
                <strong>New month</strong> at the top of this page and they will appear here.
              </p>
              <p className="muted small">
                Importing the staff list below works without one; attendance does not.
              </p>
            </div>
          )}
      <div className="card">
        <h2>Import a salary sheet</h2>
        <p className="muted small">
          Reads a tab laid out like the April sheet: company in column A, name in C, day marks in D–AG,
          monthly salary in AL. Employees are matched by company and name, so importing the same sheet
          twice updates rather than duplicates.
        </p>
        {/* .xls is listed although this one needs a .xlsx - see PunchImport.
            An invisible file is a worse answer than an explained one. */}
        <input
          type="file"
          accept=".xls,.xlsx,.xlsm"
          onChange={(e) => pickFile(e.target.files?.[0] || null)}
        />

        {sheets.length > 0 && (
          <div className="inline-form">
            <label>
              Tab
              <select value={sheet} onChange={(e) => setSheet(e.target.value)}>
                {sheets.map((s) => (
                  <option key={s.name} value={s.name}>{s.name} ({s.rows} rows)</option>
                ))}
              </select>
            </label>
            <button disabled={!!busy} onClick={() => runImport(true)}>Check first</button>
            <button className="primary" disabled={!!busy || !period} onClick={() => runImport(false)}>
              Import into {period?.label || '…'}
            </button>
          </div>
        )}

        {busy && <p className="muted">{busy}</p>}
        {error && <p className="error">{error}</p>}

        {result && (
          <div className="result">
            {result.dryRun ? (
              <p>
                <strong>{result.parsed}</strong> employees found on <strong>{result.sheet}</strong>
                {result.skipped.length > 0 && <> · {result.skipped.length} rows could not be read</>}.
                Nothing has been saved yet.
              </p>
            ) : (
              <p>
                Imported <strong>{result.parsed}</strong> rows from <strong>{result.sheet}</strong>:{' '}
                {result.created} new employees, {result.updated} updated, {result.rowsWritten} payroll
                rows{result.attendanceMarks ? `, ${result.attendanceMarks} attendance marks` : ''}.
              </p>
            )}
            {result.skipped?.length > 0 && (
              <ul className="skipped">
                {result.skipped.slice(0, 10).map((s) => (
                  <li key={s.row}>Row {s.row} {s.name ? `(${s.name})` : ''} — {s.reason}</li>
                ))}
              </ul>
            )}
            {result.preview?.length > 0 && (
              <div className="table-wrap">
                <table className="sheet">
                  <thead>
                    <tr><th className="sticky-name">Name</th><th>Company</th><th>Salary</th><th>Absent</th><th>Sun</th></tr>
                  </thead>
                  <tbody>
                    {result.preview.map((p) => (
                      <tr key={p.row}>
                        <td className="sticky-name">{p.name}</td>
                        <td>{p.company}</td>
                        <td className="num">{rupees(p.salary)}</td>
                        <td className="num">{p.absent ?? '-'}</td>
                        <td className="num">{p.sundays ?? '-'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
      {STANDALONE && (
        <div className="card">
          <h2>This file holds your data</h2>
          <p className="muted small">
            Everything lives in this browser, on this device. Nobody else can see it, and it is not
            on any server — which also means it is not backed up anywhere. Take a backup before
            clearing browsing data, changing computer, or at the end of a payroll run.
          </p>
          <div className="button-row">
            <button onClick={downloadBackup}>Download backup</button>
            <label className="restore">
              Restore a backup
              <input
                type="file"
                accept=".json"
                onChange={async (e) => {
                  const chosen = e.target.files?.[0];
                  e.target.value = '';
                  if (!chosen) return;
                  if (!window.confirm('Replace everything in this browser with the backup?')) return;
                  setError('');
                  try {
                    await restoreBackup(chosen);
                    await onReload();
                  } catch (err) {
                    setError(`That backup could not be read: ${err.message}`);
                  }
                }}
              />
            </label>
          </div>

          {/*
            * Empty it.
            *
            * Asked for by name — a clean file to test with, or to hand on. It
            * is the one button here with no undo, so it asks twice: once for
            * the backup, once for the word. The backup taken beside it is the
            * only way back.
            */}
          <h3 style={{ margin: '1.1rem 0 0.3rem', fontSize: '0.84rem' }}>Start again, empty</h3>
          <p className="muted small">
            Clears every company, person, month, mark and record from this browser. The staff
            list this file was sent with goes too. <strong>There is no undo</strong> — take the
            backup above first, or it is gone.
          </p>
          <button
            onClick={async () => {
              if (
                !window.confirm(
                  'Erase everything in this browser?\n\n' +
                    'Every company, person, month and mark. There is no undo.\n\n' +
                    'Have you taken the backup above?'
                )
              )
                return;
              const said = window.prompt('Type ERASE to confirm.');
              if (String(said || '').trim().toUpperCase() !== 'ERASE') return;
              setError('');
              try {
                await eraseEverything();
                await onReload();
              } catch (err) {
                setError(`Could not erase: ${err.message}`);
              }
            }}
          >
            Erase everything
          </button>
        </div>
      )}
        </div>
      </details>
      </div>
    </section>
  );
}

function Stat({ label, value, strong, plain }) {
  return (
    <div className={`stat${strong ? ' strong' : ''}`}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{plain ? value : rupees(value)}</span>
    </div>
  );
}

/** The month's figures and the files that go out — Payroll → company summary. */
function Totals({ period, payroll, grab }) {
  if (!payroll) return <p className="muted">Open a month first.</p>;
  return (
    <>

            <div className="stat-row">
              <Stat label="Employees" value={payroll.totals.count} plain />
              <Stat label="Gross" value={payroll.totals.gross_salary} />
              <Stat label="PT" value={payroll.totals.pt} />
              <Stat label="ESI" value={payroll.totals.esi} />
              <Stat label="PF" value={payroll.totals.pf} />
              <Stat label="Net payable" value={payroll.totals.net_salary} strong />
              <Stat label="Sunday (paid apart)" value={payroll.totals.sunday_salary} />
            </div>

            <div className="table-wrap">
              <table className="sheet">
                <thead>
                  <tr>
                    <th className="sticky-name">Company</th>
                    <th>Staff</th>
                    <th>Gross</th>
                    <th>PT</th>
                    <th>ESI</th>
                    <th>PF</th>
                    <th>Net payable</th>
                    <th title="Settled on the Sunday register, not in the salary above">Sunday</th>
                  </tr>
                </thead>
                <tbody>
                  {payroll.companies.map((c) => (
                    <tr key={c.company_id}>
                      <td className="sticky-name">{c.company_name}</td>
                      <td className="num">{c.totals.count}</td>
                      <td className="num">{rupees(c.totals.gross_salary)}</td>
                      <td className="num">{rupees(c.totals.pt)}</td>
                      <td className="num">{rupees(c.totals.esi)}</td>
                      <td className="num">{rupees(c.totals.pf)}</td>
                      <td className="num grand">{rupees(c.totals.net_salary)}</td>
                      <td className="num">{rupees(c.totals.sunday_salary)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="button-row">
              <button
                className="primary"
                title="The three sheets you send out: bank salary, cash salary, and Sunday + Festival"
                onClick={() =>
                  grab(`/periods/${period.id}/pack.xlsx`, `Salary-Pack-${period.label}.xlsx`)
                }
              >
                Monthly report pack
              </button>
              <button onClick={() => grab(`/periods/${period.id}/export.xlsx`, `Salary-${period.label}.xlsx`)}>
                Download Excel
              </button>
              <button onClick={() => grab(`/periods/${period.id}/export.csv`, `Salary-${period.label}.csv`)}>
                Download CSV
              </button>
              <button onClick={() => grab(`/periods/${period.id}/bank.csv`, `Bank-${period.label}.csv`)}>
                Payment list (unpaid)
              </button>
              <button onClick={() => grab(`/periods/${period.id}/sunday.csv`, `Sunday-${period.label}.csv`)}>
                Sunday register
              </button>
              {/*
                * These two do not belong to a month - the leave register is a
                * year and the staff list is right now - so they sit beside the
                * month's files rather than inside them.
                */}
              {!STANDALONE && (
                <>
                  <button onClick={() => grab(`/leave.csv?year=${period.year}`, `Leave-${period.year}.csv`)}>
                    Leave register ({period.year})
                  </button>
                  <button onClick={() => grab('/employees.csv', 'Employees.csv')}>Staff list</button>
                </>
              )}
            </div>
            <p className="muted small">
              <strong>Monthly report pack</strong> is the one that goes out: three sheets in the
              layout you already circulate — <em>{period.label.split(' ')[0].slice(0, 3)}-
              {String(period.year).slice(2)}</em> for everyone paid by bank, the same again for
              everyone paid in cash, and <em>Sunday + Festival</em> for the days settled apart.
              Your marks (P / A / HF / W/O / H/O), your columns, live formulas. <strong>Download
              Excel</strong> is the app's own fuller layout, with the hours and OT columns.
            </p>
    </>
  );
}
