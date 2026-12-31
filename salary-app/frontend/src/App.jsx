import AutoAbsent from './components/AutoAbsent.jsx';
import { codesFor } from '../../shared/calc.js';
import { useCallback, useEffect, useRef, useState } from 'react';
import PageSearch from './components/PageSearch.jsx';
import { AuthError, STANDALONE, api, clearToken } from './api.js';
import { MONTHS, todayLong } from './format.js';
import Attendance from './components/Attendance.jsx';
import Dashboard from './components/Dashboard.jsx';
import Employees from './components/Employees.jsx';
import Festivals from './components/Festivals.jsx';
import PunchSetup from './components/PunchSetup.jsx';
import PunchDevices from './components/PunchDevices.jsx';
import KioskSetup from './components/KioskSetup.jsx';
import HolidayDetail from './components/HolidayDetail.jsx';
import Apply from './components/hiring/Apply.jsx';
import Hiring from './components/hiring/Hiring.jsx';
import FrontOffice from './components/FrontOffice.jsx';
import TaskDesk from './components/desk/TaskDesk.jsx';
import Jobs from './components/hiring/Jobs.jsx';
import PunchPage from './components/PunchPage.jsx';
import KioskPage from './components/KioskPage.jsx';
import SitTest from './components/hiring/SitTest.jsx';
import CandidateInterviewForm from './components/hiring/CandidateInterviewForm.jsx';
import AssetScanPage, { takeReturnTo } from './components/AssetScanPage.jsx';
import JoinPage from './components/JoinPage.jsx';
import Leave from './components/Leave.jsx';
import Loans from './components/Loans.jsx';
import Login from './components/Login.jsx';
import Payslip from './components/Payslip.jsx';
import PeriodBar from './components/PeriodBar.jsx';
import Reports from './components/Reports.jsx';
import SalarySheet from './components/SalarySheet.jsx';
import SundayRegister from './components/SundayRegister.jsx';
import TimeSheet from './components/TimeSheet.jsx';
import Admin from './components/admin/Admin.jsx';
import MyPage from './components/MyPage.jsx';
import ChangePassword from './components/ChangePassword.jsx';
import Setup from './components/Setup.jsx';
import People from './components/people/People.jsx';
import AssetsTab from './components/AssetsTab.jsx';
import Renewals from './components/people/Renewals.jsx';
import Glyph from './icons.jsx';
import Help, { WhatsNew } from './components/Help.jsx';
import RequestReminder from './components/RequestReminder.jsx';
import { VERSION, hasNews } from '../../shared/version.js';
import { THEMES, applyTheme, readTheme, writeTheme } from '../../shared/theme.js';


/* The logo file itself. Vite inlines it as a data URI in the single-file
   build (assetsInlineLimit) and serves it as a hashed asset otherwise, so
   the offline copy stays offline - it loads nothing from the internet. */
import { logoOf, setBrand, setEdition, useBrand, useEdition } from './brand.js';
/*
 * Which tabs are about a MONTH. The month picker and its settings - working
 * days, hours a day, the PT slab, lock, delete - were on every screen, so the
 * asset register carried "Working days 26 · PT above 12000" across the top of
 * it. None of that means anything to a laptop, a candidate or a staff note.
 *
 * These tabs READ a month, so they keep the picker. Only the Salary sheet
 * SETS one, so only it gets the settings (see PeriodBar's allowSettings) -
 * otherwise Reports carried a Delete month button two clicks from a report.
 */
/* Tabs reached from inside another tab rather than from the rail: key -> the tab they sit under. */
const OFF_RAIL = { loans: 'sheet' };

const MONTHLY_TABS = new Set([
  'dashboard', 'sheet', 'attendance', 'time', 'leave', 'loans', 'reports',
]);

/* key, what it is called, its icon */
/*
 * The tabs, and which RIGHT each one needs.
 *
 * Hiding a tab somebody may not use is a courtesy, not the rule - the server
 * refuses the data whatever this list does, and there are tests for that. Its
 * job here is simply that nobody is shown a door that opens onto an error.
 *
 * Dashboard and Admin carry no area: the dashboard is the page the app opens
 * on, and Admin is governed by the `admin` ability instead - locking somebody
 * out of their own Logins screen with a tick is how an installation ends up
 * with nobody who can fix it.
 */
const TABS = [
  ['dashboard', 'Dashboard', 'dashboard', ''],
  ['sheet', 'Salary sheet', 'sheet', 'salary'],
  ['attendance', 'Attendance', 'attendance', 'attendance'],
  ['time', 'Time', 'clock', 'attendance'],
  /*
   * SUNDAY IS ITS OWN TAB, and the help topic that said otherwise was wrong.
   *
   * The register has been a fold at the bottom of Attendance since it was
   * built, and Reports offers it only as a CSV to open in Excel. Dinesh:
   * *"sunay register kaha dikhata he? / sunday ka alag se atedecne register
   * and salary calckation bhi chaiye"* - he was asking for something that
   * existed twice over and could not be found either way.
   *
   * NINTH time for that exact shape. A fold is where a thing goes when it is
   * looked at once a month; the money that is paid from it is looked at by
   * whoever is handing it over, and they need to be able to find it.
   */
  ['sunday', 'Sunday', 'sunday', 'attendance'],
  ['leave', 'Leave', 'leave', 'leave'],
  ['loans', 'Loans', 'loans', 'loans'],
  ['employees', 'Employees', 'employees', 'employees'],
  ['assets', 'Assets', 'asset', 'assets'],
  ['license', 'License', 'license', 'license'],
  ['hiring', 'Hiring', 'hiring', 'hiring'],
  ['people', 'People', 'person', 'people'],
  ['frontoffice', 'Front office', 'frontdesk', 'frontoffice'],
  /*
   * THE TASK & APPROVAL DESK is a tab of its own and belongs to no area.
   *
   * Dinesh sent the desk his office ran on a Google Sheet and said "ye bhi
   * add karo". An area is something a login is given or not; the desk is
   * everybody's own - their tasks, their requests - so narrowing a login to
   * Front office must not take its desk away. What somebody SEES on it is
   * decided by their rank on the desk, on the server.
   */
  ['desk', 'Task desk', 'desk', ''],
  ['reports', 'Reports', 'reports', 'reports'],
  ['admin', 'Admin', 'admin', ''],
];

const PERIOD_KEY = 'salary-app-period';

/** Screens whose tables are wider than they are tall, so paper turns. */
const LANDSCAPE_TABS = new Set(['sheet', 'attendance']);

/** "Dinesh Parmar" -> "DP". One letter when there is only one word. */
const initialsOf = (name) =>
  String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('') || '·';

const newsFor = (seen, edition) => (hasNews(seen, edition) ? 'Something new in this version' : 'What changed, and when');

/**
 * The date this file was built, stamped in by vite.config.js. Every download
 * lands as "SalarySheet (2).html", "(3)" and so on, so there is otherwise no
 * way to tell an old copy from the newest one.
 */
const BUILT_ON = (() => {
  try {
    /*
     * The TIME as well as the date.
     *
     * Three updates went out on one afternoon and all three read "14 Nov
     * 2026", so there was no way to tell from the screen which one was
     * running - "version nahi dikh raha he". The build stamp IS the version
     * here; a date alone stops being one the moment two builds share a day.
     */
    return new Date(__BUILT__)
      .toLocaleString('en-IN', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      })
      .replace(/\u202f/g, ' ');
  } catch {
    return '';
  }
})();
/** Is this the blank copy? It keeps its own data, apart from the real file. */
const IS_BLANK = typeof __BLANK__ !== 'undefined' && __BLANK__ === true;
/*
 * A test copy built WITH a seed is not empty, and the badge must not say it
 * is. A demo file full of invented names is the one to hand somebody who
 * wants to click around - but "starts empty" over eighteen people is the
 * small kind of lie that costs trust in every other line on the screen.
 */
const IS_BLANK_SEEDED =
  IS_BLANK && typeof __SEED__ !== 'undefined' && !!__SEED__ && (__SEED__.employees || []).length > 0;

const COMPANY_KEY = 'salary-app-company';

/**
 * Two surfaces in one bundle, told apart by the path. /apply/JOB-003 and /jobs
 * are the candidate's side and have no password; everything else is the
 * office's and does. No router: there are two public paths and the rest is tabs.
 *
 * Only on the server build - the single-file build is opened from a file:// URL
 * by one person and has no public address to hand out.
 */
export default function App() {
  // The tab's content, for the search box in the navy bar to narrow.
  if (!STANDALONE) {
    const applying = window.location.pathname.match(/^\/apply\/([^/]+)/);
    if (applying) return <Apply ref_no={decodeURIComponent(applying[1])} />;
    if (/^\/jobs\/?$/.test(window.location.pathname)) return <Jobs />;
    // An employee's own punch link. No password - the token is the identity.
    const punching = window.location.pathname.match(/^\/punch\/([^/]+)/);
    if (punching) return <PunchPage token={decodeURIComponent(punching[1])} />;
    // The office's shared punch device (v2.67.0). The link is the DEVICE,
    // never a person: each punch still needs a name, a PIN and a photo.
    const kiosk = window.location.pathname.match(/^\/kiosk\/([^/]+)/);
    if (kiosk) return <KioskPage token={decodeURIComponent(kiosk[1])} />;
    // A candidate sitting an in-house test. Same rule as the punch link: the
    // token IS the identity, and it reaches exactly one attempt.
    const sitting = window.location.pathname.match(/^\/sit\/([^/]+)/);
    if (sitting) return <SitTest token={decodeURIComponent(sitting[1])} />;
    // A candidate filling in their own interview form before coming in. Same
    // rule again: the token IS the identity, and it reaches one interview.
    const filling = window.location.pathname.match(/^\/interview\/([^/]+)/);
    if (filling) return <CandidateInterviewForm token={decodeURIComponent(filling[1])} />;
    /* Somebody filling in their own joining form before they are an
       employee. Same rule again: the token IS the identity, and it reaches
       exactly one invitation. */
    const joining = window.location.pathname.match(/^\/join\/([^/]+)/);
    if (joining) return <JoinPage token={decodeURIComponent(joining[1])} />;
    /* A sticker scanned with a phone (v2.66.0). Not behind the sign-in: the
       server decides what a stranger, a staff login and the office each see. */
    const sticker = window.location.pathname.match(/^\/a\/([^/]+)/);
    if (sticker) {
      return (
        <AssetScanPage code={decodeURIComponent(sticker[1])} k={new URLSearchParams(window.location.search).get('k') || ''} />
      );
    }
  }
  return <Shell />;
}

function Shell() {
  const mainRef = useRef(null);
  const brand = useBrand();
  const brandLogo = logoOf(brand);
  const [ready, setReady] = useState(false);
  // Declared with the rest: this sits above two early returns, and a hook
  // after one of those is React error #310.
  const [navOpen, setNavOpen] = useState(false);
  /*
   * A sticker on a laptop lid was scanned. The path is read once, at the top,
   * and then taken out of the address bar - so a refresh does not reopen the
   * same asset, and the link can still be pasted to somebody.
   *
   * It survives the sign-in screen on purpose: an asset register is not public,
   * so scanning while signed out should ask who you are and THEN show the
   * laptop, rather than losing it and landing on the dashboard.
   */
  const [scanned, setScanned] = useState(() => {
    if (STANDALONE) return '';
    // "Open in the asset register" on the scan page lands as /?asset=<code>.
    const asked = new URLSearchParams(window.location.search).get('asset');
    const found = window.location.pathname.match(/^\/a\/([^/]+)/);
    if (!found && !asked) return '';
    window.history.replaceState({}, '', '/');
    return asked || decodeURIComponent(found[1]);
  });
  const [authed, setAuthed] = useState(false);
  // Who is signed in, and what their role carries. Used to hide what they
  // cannot do - the server refuses it regardless, so this is courtesy rather
  // than the control.
  const [me, setMe] = useState(null);
  // A new install's first-run screen, for an admin (Setup.jsx).
  const [setupPending, setSetupPending] = useState(false);
  // Trial days left, a licence running out, or read-only (shared/licence.js).
  const [licence, setLicence] = useState(null);
  const [adminFocus, setAdminFocus] = useState(null);
  const refreshLicence = useCallback(async () => {
    try {
      const state = await api.get('/auth/state');
      setLicence(state.licence || null);
    } catch {
      // The banner is a courtesy; the server's gate is the rule.
    }
  }, []);
  /*
   * ASK BEFORE FETCHING.
   *
   * A login narrowed to attendance has no salary sheet and no employee
   * master, and asking for them anyway opened the app on a red banner saying
   * so - which reads as a fault rather than as a right somebody set. Exactly
   * the bug a staff sign-in had, in a new coat.
   *
   * Courtesy, not the control: the server refuses these whatever the browser
   * asks, and there are tests for that.
   */
  const mayUse = useCallback(
    (area) => {
      if (STANDALONE || !area) return true;
      const mine = me?.areas;
      return !Array.isArray(mine) || mine.length === 0 || mine.includes(area);
    },
    [me]
  );


  const [tab, setTab] = useState('dashboard');
  /* Which view of the Salary sheet to open on when coming back from Loans. */
  const [sheetView, setSheetView] = useState('sheet');
  /*
   * Which person a tab change is about, when it is about one.
   *
   * "View" on the dashboard's attendance register opens that employee's
   * record rather than dropping somebody on a list of eighty names to find
   * them again. Employees clears it once it has opened them, so coming back
   * to the tab later does not reopen a drawer nobody asked for.
   */
  const [openEmployee, setOpenEmployee] = useState(null);
  /*
   * What the tab we are about to switch to should open ON.
   *
   * Third time now: the importers, the hiring vacancy form and the asset
   * paperwork were all reported missing while sitting behind a fold on
   * another tab. A feature reachable only from somewhere nobody is standing
   * is a feature that does not exist, so the way in goes where the person
   * already is and carries the destination with it.
   */
  const [focusOn, setFocusOn] = useState(null);
  /* Attendance -> Punching setup. Open on demand, and opened (and scrolled
     to) when another screen sends somebody here with focus 'punch-setup'. */
  const [punchSetupOpen, setPunchSetupOpen] = useState(false);
  const punchSetupRef = useRef(null);
  useEffect(() => {
    if (tab !== 'attendance' || focusOn !== 'punch-setup') return;
    setPunchSetupOpen(true);
    setFocusOn(null);
    requestAnimationFrame(() => punchSetupRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }, [tab, focusOn]);
  /*
   * A person and a day to open the Time tab on, from a report that found a
   * day needing a clock time. `null` means "wherever it was" - the tab must
   * not jump about on an ordinary visit.
   */
  const [timeAt, setTimeAt] = useState(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [newsOpen, setNewsOpen] = useState(false);
  const [whoOpen, setWhoOpen] = useState(false);
  /* Changing a password because you WANT to. Until now the screen only ever
     appeared when the server forced it after an admin reset. */
  const [changingPassword, setChangingPassword] = useState(false);
  /*
   * The last version whose history was read, so the rail can carry a dot for
   * anything newer. It is per browser and purely a convenience - wrapped,
   * because a private window throws on even touching localStorage and a help
   * dot must not take the app down.
   */
  const edition = useEdition();
  const [seenVersion, setSeenVersion] = useState(() => {
    try {
      return localStorage.getItem('bnf-hrms-seen-version') || '';
    } catch {
      return '';
    }
  });
  /*
   * APPLICATIONS WAITING, ON EVERY TAB.
   *
   * Dinesh: *"employee leave apply karta he to uska sahi se notification uske
   * reporting manager ko or hr ko nahi ja raha"*. For the office the only
   * sign was one line on the dashboard - so somebody working on the salary
   * sheet all morning never saw that a leave had come in. This is a count in
   * the bar that is on every screen, asked for again every minute.
   *
   * It is a count in the app, not a message sent anywhere: nothing here has
   * a WhatsApp or email channel to send through.
   */
  const [waiting, setWaiting] = useState({ office: 0, with_manager: 0 });
  /*
   * What is waiting on THIS login on the task desk: work given to them and
   * not picked up, a request to decide, a question on a request of theirs.
   * The desk it replaces emailed people; this app has no channel, so the
   * count on the tab is how somebody learns there is something for them.
   */
  const [deskWaiting, setDeskWaiting] = useState(0);
  useEffect(() => {
    if (STANDALONE || !authed || me?.role === 'employee') return undefined;
    let alive = true;
    const ask = () =>
      api
        .get('/desk/waiting')
        .then((got) => alive && setDeskWaiting(got?.total || 0))
        .catch(() => {});
    ask();
    const timer = setInterval(ask, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authed, me?.role, tab]);
  useEffect(() => {
    if (STANDALONE || !authed || me?.role === 'employee') return undefined;
    let alive = true;
    const ask = () =>
      api
        .get('/attendance/requests/waiting')
        .then((got) => alive && setWaiting({ office: got?.office || 0, with_manager: got?.with_manager || 0 }))
        // Somebody whose rights do not reach attendance simply has no count.
        .catch(() => {});
    ask();
    const timer = setInterval(ask, 60000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [authed, me?.role, tab]);

  const markNewsRead = () => {
    setSeenVersion(VERSION);
    try {
      localStorage.setItem('bnf-hrms-seen-version', VERSION);
    } catch {
      /* nice to have, never required */
    }
  };
  /*
   * Light, dark, or whatever the device says.
   *
   * The attribute is already on <html> by now - index.html put it there
   * before the first paint, so the page never flashes white on its way to
   * dark. This only has to keep it in step once somebody uses the switch.
   */
  const [theme, setTheme] = useState(() => readTheme(window.localStorage));
  const pickTheme = (next) => {
    setTheme(applyTheme(document.documentElement, writeTheme(window.localStorage, next)));
  };

  const [periods, setPeriods] = useState([]);
  const [periodId, setPeriodId] = useState(Number(localStorage.getItem(PERIOD_KEY)) || null);
  const [payroll, setPayroll] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [codes, setCodes] = useState({});
  const [payslip, setPayslip] = useState(null);
  // Clicking a company anywhere narrows every tab to it. Null is all of them.
  const [companyId, setCompanyId] = useState(Number(localStorage.getItem(COMPANY_KEY)) || null);
  const [saving, setSaving] = useState(0);
  const [error, setError] = useState('');
  /*
   * WHY THE SIGN-IN SCREEN IS BACK.
   *
   * `handle` below called `setAuthError`, which did not exist and was never
   * rendered anywhere - so being signed out mid-afternoon dropped somebody
   * onto the sign-in screen with nothing said, which reads as the app having
   * lost its place rather than as a rule doing its job. Now that a login
   * signs itself out after a spell of doing nothing, that sentence matters.
   */
  const [authNotice, setAuthNotice] = useState('');

  const handle = useCallback((err) => {
    if (err instanceof AuthError) {
      clearToken();
      setAuthed(false);
      setAuthNotice('You were signed out after a spell of doing nothing. Sign in again.');
      return;
    }
    setError(err.message);
  }, []);

  /* ---- loading ---- */

  /*
   * A MONTH BELONGS TO THE SALARY SHEET AND THE ATTENDANCE GRID.
   *
   * A login that has neither - the front desk, say - cannot open one and
   * cannot be shown one, so asking anyway collected a 403 and opened the app
   * on a red banner reading "this login covers neither the salary sheet nor
   * attendance". The right that was set deliberately looked like a fault.
   * Same bug as the employee master above, same fix: do not ask.
   */
  const mayHaveMonths = useCallback(
    () => mayUse('salary') || mayUse('attendance'),
    [mayUse]
  );

  const loadPeriods = useCallback(async () => {
    if (!mayHaveMonths()) {
      setPeriods([]);
      setPeriodId(null);
      return [];
    }
    const { periods: list, codes: marks } = await api.get('/periods');
    setPeriods(list);
    setCodes(marks);
    setPeriodId((current) => {
      if (current && list.some((p) => p.id === current)) return current;
      return list[0]?.id || null;
    });
    return list;
  }, [mayHaveMonths]);

  const loadPayroll = useCallback(
    async (id) => {
      if (!id || !mayUse('salary')) {
        setPayroll(null);
        return;
      }
      setPayroll(await api.get(`/periods/${id}/payroll`));
    },
    [mayUse]
  );

  const loadMaster = useCallback(async () => {
    /*
     * The company list is needed on every screen and is open to anybody
     * signed in. The employee master is not - a login narrowed away from
     * Employees must not be asking for it.
     */
    const { companies: c } = await api.get('/companies');
    setCompanies(c);
    if (!mayUse('employees')) {
      setEmployees([]);
      return;
    }
    const { employees: e } = await api.get('/employees');
    setEmployees(e);
  }, [mayUse]);

  const loadAll = useCallback(async () => {
    setError('');
    try {
      const list = await loadPeriods();
      const id = periodId && list.some((p) => p.id === periodId) ? periodId : list[0]?.id || null;
      await Promise.all([loadPayroll(id), loadMaster()]);
    } catch (err) {
      handle(err);
    }
  }, [handle, loadMaster, loadPayroll, loadPeriods, periodId]);

  // First load: a 401 sends us to the sign-in screen instead of an error.
  useEffect(() => {
    (async () => {
      try {
        const [, state] = await Promise.all([api.get('/config'), api.get('/auth/state')]);
        setBrand(state.brand);
        setEdition(state.edition);
        setMe(state.signed_in);
        setSetupPending(!!state.setup_pending);
        setLicence(state.licence || null);
        setAuthed(true);
      } catch (err) {
        if (!(err instanceof AuthError)) setError(err.message);
      } finally {
        setReady(true);
      }
    })();
  }, []);

  /* Signed in from a scanned sticker: back to that sticker's page. */
  useEffect(() => {
    if (!authed || STANDALONE || me?.must_change) return;
    const to = takeReturnTo();
    if (to) window.location.replace(to);
  }, [authed, me]);

  useEffect(() => {
    if (authed && scanned) setTab('assets');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authed, scanned]);

  /*
   * A staff login must not load the office at all.
   *
   * The server refuses it - every office router carries `requireRead` and the
   * staff role has none - so this is not the control. But firing them anyway
   * meant a staff sign-in opened with three 403s and an error banner about
   * periods, which is what somebody reports as "it is broken".
   */
  const office = authed && me?.role !== 'employee';

  useEffect(() => {
    if (office) loadAll();
    // loadAll changes with periodId, which would loop; the period effect below
    // handles switching months.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [office]);

  useEffect(() => {
    if (!office || !periodId) return;
    localStorage.setItem(PERIOD_KEY, String(periodId));
    loadPayroll(periodId).catch(handle);
  }, [office, periodId, loadPayroll, handle]);

  /* ---- mutations ---- */

  /**
   * Applies the edit to the on-screen row first so the sheet recalculates
   * instantly, then saves. If the save fails the row is flagged rather than
   * silently reverted, so nothing typed disappears without a word.
   */
  const patchRow = useCallback(
    async (rowId, patch) => {
      setPayroll((current) => {
        if (!current) return current;
        return {
          ...current,
          rows: current.rows.map((r) =>
            r.id === rowId
              ? { ...r, ...Object.fromEntries(Object.entries(patch).map(([k, v]) => [k, v === '' ? null : v])), error: null }
              : r
          ),
        };
      });
      setSaving((n) => n + 1);
      try {
        const saved = await api.patch(`/periods/${periodId}/rows/${rowId}`, patch);
        setPayroll((current) =>
          current
            ? { ...current, rows: current.rows.map((r) => (r.id === rowId ? { ...r, ...saved, error: null } : r)) }
            : current
        );
      } catch (err) {
        if (err instanceof AuthError) return handle(err);
        setPayroll((current) =>
          current
            ? { ...current, rows: current.rows.map((r) => (r.id === rowId ? { ...r, error: err.message } : r)) }
            : current
        );
        setError(`Could not save: ${err.message}`);
      } finally {
        setSaving((n) => n - 1);
      }
    },
    [periodId, handle]
  );

  const saveAttendance = useCallback(
    async (entries) => {
      await api.post(`/periods/${periodId}/attendance`, { entries });
      await loadPayroll(periodId);
    },
    [periodId, loadPayroll]
  );

  const patchPeriod = useCallback(
    async (patch) => {
      try {
        await api.patch(`/periods/${periodId}`, patch);
        await loadPeriods();
        await loadPayroll(periodId);
      } catch (err) {
        handle(err);
      }
    },
    [periodId, loadPeriods, loadPayroll, handle]
  );

  const createPeriod = async (body) => {
    const created = await api.post('/periods', body);
    await loadPeriods();
    /* A month opened ahead of time (v2.81.4) is for staff to apply for leave
       in - the office stays on the month it is working in. */
    const now = new Date();
    const ahead = Number(body.year) * 12 + Number(body.month) > now.getFullYear() * 12 + now.getMonth() + 1;
    if (!ahead) setPeriodId(created.id);
    return created;
  };

  const deletePeriod = async () => {
    try {
      await api.del(`/periods/${periodId}`);
      setPeriodId(null);
      localStorage.removeItem(PERIOD_KEY);
      const list = await loadPeriods();
      await loadPayroll(list[0]?.id || null);
    } catch (err) {
      handle(err);
    }
  };

  const syncPeriod = async () => {
    try {
      await api.post(`/periods/${periodId}/sync`);
      await loadPayroll(periodId);
    } catch (err) {
      handle(err);
    }
  };

  // Hands back whatever the call returned, so a caller that needs the row it
  // just created - "Add employee", which then opens that person's record to
  // attach their documents - has it.
  const masterAction = (fn) => async (...args) => {
    try {
      const made = await fn(...args);
      await loadMaster();
      await loadPayroll(periodId);
      return made;
    } catch (err) {
      handle(err);
      throw err;
    }
  };

  /* ---- render ---- */

  if (!ready) return <div className="loading">Loading…</div>;

  // The single-file build stores everything in this browser; there is nothing
  // on a server to put a password in front of.
  if (!authed && !STANDALONE) {
    return (
      <Login
        notice={authNotice}
        onSignedIn={async () => {
          setAuthNotice('');
          /*
           * Read the actor back off /auth/state rather than trusting what the
           * login call returned. The login response is a user row and carries
           * no `via`, so taking it at face value made somebody signed in with a
           * username read as being here on the API key - which the audit-trail
           * page then said out loud.
           */
          try {
            const state = await api.get('/auth/state');
            setMe(state.signed_in);
            setSetupPending(!!state.setup_pending);
            setLicence(state.licence || null);
          } catch {
            // Signed in but could not read the state back: carry on rather
            // than bouncing them to the login screen they just used.
          }
          setAuthed(true);
        }}
        onError={(err) => setError(err.message)}
      />
    );
  }

  /*
   * A password somebody else chose is replaced before anything else.
   *
   * It stands in front of BOTH apps - the office one and the staff one -
   * because an admin reset sets the same flag. Until this was here the flag was
   * written, shown on the admin list and never acted on, so the one-time
   * password on the handover slip kept working for ever.
   */
  if (!STANDALONE && me?.must_change) {
    return (
      <ChangePassword
        me={me}
        forced
        onDone={async () => {
          const state = await api.get('/auth/state');
          setMe(state.signed_in);
        }}
      />
    );
  }

  /*
   * A new install opens on its setup screen, once, for an admin. The server
   * only says `setup_pending` to an admin, and an install already running
   * (BOOKNFLY's) is marked done on load, so it never appears there.
   */
  if (!STANDALONE && setupPending && me?.role !== 'employee') {
    return (
      <Setup
        onError={(err) => setError(err.message)}
        onDone={async (go) => {
          setSetupPending(false);
          refreshLicence();
          await loadAll();
          if (go?.tab) setTab(go.tab);
          if (go?.employee) setOpenEmployee(go.employee);
        }}
      />
    );
  }

  /*
   * A staff login gets a different app, not the office one with the tabs
   * hidden. The server lets that role reach exactly one router, so there is
   * nothing of the office left to hide - and a screen built by subtraction is
   * how somebody ends up seeing a company total through a gap.
   */
  if (!STANDALONE && me?.role === 'employee') {
    return (
      <MyPage
        me={me}
        onError={(err) => setError(err.message)}
        onSignOut={async () => {
          await api.post('/auth/logout', {}).catch(() => {});
          setMe(null);
          setAuthed(false);
        }}
      />
    );
  }

  const period = periods.find((p) => p.id === periodId) || null;
  /* The marks as THIS month prices them: on a month where casual and sick
     leave are unpaid they read "(unpaid)" and cost a day, and PL is retired
     from the pickers. One list, read by the grid and every menu on it. */
  const monthCodes = codesFor(period, codes);
  const locked = !!period?.locked;

  /*
   * Admin is hidden from everybody else. Courtesy rather than the control - the
   * server refuses those calls by role whoever asks - but a tab that only ever
   * says "this is not yours" is a tab worth not showing. The single-file build
   * has no server to sign in to, so it keeps it and explains itself inside.
   */
const allowedTabs = TABS.filter(([key, , , area]) => {
    if (key === 'admin') return STANDALONE || me?.abilities?.includes('admin');
    /*
     * The areas this login was given. Absent means nobody narrowed it, which
     * is everything - the single-file build has no login at all and so is
     * never narrowed.
     */
    if (STANDALONE || !area) return true;
    const mine = me?.areas;
    return !Array.isArray(mine) || mine.length === 0 || mine.includes(area);
  });
  /*
   * LOANS ARE NOT ON THE RAIL. Dinesh: "loan ko front se hata k kahi or dal
   * do". A loan is a deduction on the salary, so it lives as a tab inside the
   * Salary sheet (Loans & advances) and the rail lights Salary sheet while it
   * is open. A login that may see loans but NOT the salary sheet keeps it on
   * the rail - otherwise it would have no way in at all.
   */
  const canSee = (key) => allowedTabs.some(([k]) => k === key);
  const visibleTabs = allowedTabs.filter(([key]) => !(OFF_RAIL[key] && canSee(OFF_RAIL[key])));

  // A company that has been deleted must not keep filtering everything away.
  const activeCompany = companies.find((c) => c.id === companyId) || null;
  const pickCompany = (id) => {
    const next = id === companyId ? null : id || null;
    setCompanyId(next);
    if (next) localStorage.setItem(COMPANY_KEY, String(next));
    else localStorage.removeItem(COMPANY_KEY);
  };
  const visibleRows = payroll
    ? activeCompany
      ? payroll.rows.filter((r) => r.company_id === activeCompany.id)
      : payroll.rows
    : [];

  return (
    <div className={`app${navOpen ? ' nav-open' : ''}`}>
      {/*
        * The modules live down the side, not across the top. Twelve of them
        * wrapped onto three lines on a phone and pushed every figure off the
        * screen; down the side they are one list, and the top of the page is
        * left for what this month is.
        *
        * On a phone the list slides in over the page and closes on the way
        * out, so it costs nothing until it is asked for.
        */}
      <aside className="sidebar">
        <div className="side-brand">
          {/*
            * The logo is a dark-navy wordmark, so it cannot sit straight on
            * the navy rail - it would disappear into it. It gets a white
            * plate, which is how the brand is used on his own stationery.
            * Recolouring somebody's logo is not ours to do.
            */}
          <span className="side-id">
            {brandLogo && (
              <span className="side-plate">
                <img className="side-logo" src={brandLogo} alt={brand.company || brand.name} />
              </span>
            )}
            <span className="side-name">
              <strong>{brandLogo ? 'HRMS' : brand.name}</strong>
              {/*
                * Two different questions, so both are here. The VERSION says
                * which release this is; the build stamp says which copy of it
                * you are holding, which is the figure that settles "the
                * update did not take". Clicking says what changed.
                */}
              <button
                className="side-version"
                title="What changed, and when"
                onClick={() => {
                  setNewsOpen(true);
                  markNewsRead();
                }}
              >
                {hasNews(seenVersion, edition) ? <span className="pip" /> : null}
                <span>
                  v{VERSION} · updated {BUILT_ON}
                </span>
              </button>
              {/*
                * The switch, in the rail under the version.
                *
                * Three choices and not two: "follow the device" is a real
                * answer, and the one most people want. A two-way toggle has
                * to pick one at install time and then quietly stops
                * following a phone that goes dark at sunset.
                */}
              <div className="theme-switch" role="group" aria-label="Theme">
                {THEMES.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    className={theme === key ? 'active' : undefined}
                    onClick={() => pickTheme(key)}
                    title={label}
                  >
                    {key === 'system' ? 'Auto' : label}
                  </button>
                ))}
              </div>
              {/*
                * A blank copy says so, on every screen.
                *
                * Two files that look identical and keep separate data is how
                * somebody spends an evening typing into the wrong one.
                */}
              {IS_BLANK ? (
                <span
                  className="built blank-badge"
                  title="A test copy. It keeps its own data, separate from the real file - nothing typed here can reach the real payroll, and nothing there can be seen from here."
                >
                  TEST COPY{IS_BLANK_SEEDED ? ' — made-up people' : ' — starts empty'}
                </span>
              ) : null}
            </span>
          </span>
          <button
            className="ghost side-close"
            onClick={() => setNavOpen(false)}
            title="Close the menu"
          >
            <Glyph name="close" size={16} />
          </button>
        </div>

        <nav className="side-nav">
          {visibleTabs.map(([key, label, icon]) => (
            <button
              key={key}
              className={tab === key || OFF_RAIL[tab] === key ? 'active' : undefined}
              onClick={() => {
                if (key === 'sheet') setSheetView('sheet');
                setTab(key);
                setNavOpen(false);
              }}
            >
              <Glyph name={icon} size={16} />
              <span>{label}</span>
              {key === 'desk' && deskWaiting > 0 ? (
                <span className="desk-count" title={`${deskWaiting} waiting on you`}>{deskWaiting}</span>
              ) : null}
            </button>
          ))}
          {/*
            * Help sits with the tabs because that is where somebody looks for
            * a thing in this app - a feature reachable only from somewhere
            * nobody is standing is a feature that does not exist, which this
            * app has now proved four times.
            */}
          <button className="side-help" onClick={() => setHelpOpen(true)}>
            <Glyph name="help" size={16} />
            <span>Help</span>
          </button>
        </nav>

        {!STANDALONE && (
          <div className="side-foot">
            <button
              className="ghost"
              title={me ? `${me.name} — ${me.role}` : 'Sign out'}
              onClick={async () => {
                try {
                  await api.post('/auth/logout', {});
                } catch {
                  // Signing out locally still matters even if that call failed.
                }
                clearToken();
                setMe(null);
                setAuthed(false);
              }}
            >
              {me?.name ? `Sign out (${me.name})` : 'Sign out'}
            </button>
          </div>
        )}
      </aside>

      {helpOpen && (
        <Help
          onClose={() => setHelpOpen(false)}
          onGo={(toTab) => {
            setTab(toTab);
            setNavOpen(false);
          }}
        />
      )}
      {changingPassword && me ? (
        <ChangePassword
          me={me}
          onDone={() => setChangingPassword(false)}
          onCancel={() => setChangingPassword(false)}
        />
      ) : null}
      {newsOpen && <WhatsNew onClose={() => setNewsOpen(false)} seen={seenVersion} edition={edition} />}
      {!STANDALONE && authed && me?.role !== 'employee' ? (
        <RequestReminder
          onGo={(toTab, what) => {
            setTab(toTab);
            if (typeof what === 'string') setFocusOn(what);
          }}
        />
      ) : null}

      {/* Tapping the page behind the menu closes it, as it should. */}
      <div className="side-scrim" onClick={() => setNavOpen(false)} />

      <div className="page">
        <header>
        <button
          className="ghost side-open"
          onClick={() => setNavOpen(true)}
          title="Menu"
          aria-label="Menu"
        >
          <Glyph name="menu" size={18} />
        </button>
        <h1 className="here">{allowedTabs.find(([k]) => k === tab)?.[1] || 'Dashboard'}</h1>
        {/* One search box for whatever is on this tab; it steps aside where the
            screen already has its own (PageSearch.jsx). */}
        <PageSearch scopeRef={mainRef} resetKey={tab} />
        {/*
          * The right-hand end of the navy bar: who is signed in.
          *
          * Initials rather than a photograph. The office logins are not
          * employees and have no photograph to show, and inventing an avatar
          * service would be a request this app makes to somewhere else on
          * every page load.
          */}
        <span className="who-strip">
          {waiting.office + waiting.with_manager > 0 ? (
            <button
              className={`who-waiting${waiting.office ? ' due' : ''}`}
              title={
                `${waiting.office} waiting for the office to decide` +
                (waiting.with_manager ? ` · ${waiting.with_manager} still with a reporting manager` : '')
              }
              onClick={() => {
                setTab('reports');
                setFocusOn('approvals');
              }}
            >
              {waiting.office
                ? `${waiting.office} to approve`
                : `${waiting.with_manager} with managers`}
            </button>
          ) : null}
          <button
            className="who-bell"
            title={newsFor(seenVersion, edition)}
            onClick={() => {
              setNewsOpen(true);
              markNewsRead();
            }}
          >
            <Glyph name="bell" size={17} />
            {hasNews(seenVersion, edition) ? <span className="pip" /> : null}
          </button>
          {/*
            * IT LOOKED LIKE A WAY IN AND WAS NOT.
            *
            * Dinesh: *"profile pe clcik larne se kuch nahi aata"*. It was a
            * `<span>` - round, in the corner where every app puts an account
            * menu, and inert. The same lesson as the asset invoice and the
            * candidate row, the other way round: something that reads as a
            * control has to be one.
            *
            * It also gave the office its first voluntary way to change a
            * password. Until now ChangePassword only ever appeared when the
            * server forced it.
            */}
          <span className="who-menu">
            <button
              className="who-face"
              title={me ? `${me.name} — ${me.role}` : 'Signed in'}
              aria-haspopup="menu"
              aria-expanded={whoOpen}
              onClick={() => setWhoOpen((o) => !o)}
            >
              {initialsOf(me?.name)}
            </button>
            {whoOpen ? (
              <>
                <button className="who-scrim" aria-label="Close" onClick={() => setWhoOpen(false)} />
                <div className="who-pop" role="menu">
                  <div className="who-head">
                    <strong>{me?.name || 'Signed in'}</strong>
                    <span className="muted small">{me?.role || ''}</span>
                  </div>
                  {!STANDALONE && me ? (
                    <button
                      onClick={() => {
                        setWhoOpen(false);
                        setChangingPassword(true);
                      }}
                    >
                      Change my password
                    </button>
                  ) : null}
                  <button
                    onClick={() => {
                      setWhoOpen(false);
                      setNewsOpen(true);
                      markNewsRead();
                    }}
                  >
                    What&rsquo;s new
                  </button>
                  <button
                    onClick={() => {
                      setWhoOpen(false);
                      setHelpOpen(true);
                    }}
                  >
                    Help
                  </button>
                  {!STANDALONE ? (
                    <button
                      className="danger"
                      onClick={async () => {
                        setWhoOpen(false);
                        try {
                          await api.post('/auth/logout', {});
                        } catch {
                          // Signing out locally still matters if that call failed.
                        }
                        clearToken();
                        setMe(null);
                        setAuthed(false);
                      }}
                    >
                      Sign out
                    </button>
                  ) : null}
                </div>
              </>
            ) : null}
          </span>
        </span>
        </header>

        {/* The licence: trial days left, an end date near, or read-only. */}
        {!STANDALONE && licence?.level ? (
          <div className={`licence-banner ${licence.level}`} role="status">
            <span>{licence.message}</span>
            {me?.abilities?.includes('admin') || !Array.isArray(me?.abilities) ? (
              <button
                className="link"
                onClick={() => {
                  setAdminFocus('licence');
                  setTab('admin');
                }}
              >
                Admin → Licence
              </button>
            ) : null}
          </div>
        ) : null}

        {/*
          * The month and the company filter, on their own strip BELOW the
          * navy bar rather than inside it.
          *
          * The bar says where you are and who you are - two things that never
          * change as you work. These two do, constantly, and putting a
          * control somebody changes forty times a day into the title bar made
          * that bar three lines tall on a laptop.
          *
          * The companies were a row of chips, which is five of them across
          * two lines on a phone before a single figure - and the names are
          * long. A picker is one control, and the list scrolls as far as it
          * needs to. Renaming and deleting a company stays on the Employees
          * tab, where it always was; this is only the filter.
          */}
        <div className="page-filters">
        <div className="top-row">
          {/*
            * TODAY'S DATE, on the strip somebody reads first.
            *
            * The month picker beside it says *November 2026* and the roll
            * call carries the day half a screen down, so the page the office
            * opens every morning could not say what morning it was.
            */}
          <span className="today-is" title="Today">{todayLong()}</span>
          {/* A login with neither the salary sheet nor attendance has no month
              to pick and cannot open one, so the picker would offer nothing
              but "No months yet" and a New month button that is refused. */}
          {MONTHLY_TABS.has(tab) && mayHaveMonths() && (
          <PeriodBar
            periods={periods}
            period={period}
            onSelect={setPeriodId}
            onCreate={createPeriod}
            onPatch={patchPeriod}
            onSync={syncPeriod}
            onDelete={deletePeriod}
            /* The Salary sheet is the one screen those settings pay from. */
            allowSettings={tab === 'sheet'}
            /* The server refuses a login that cannot write; do not offer it. */
            mayOpen={STANDALONE || !Array.isArray(me?.abilities) || me.abilities.includes('write')}
          />
          )}
          {/* The company filter stays everywhere but Admin: assets, candidates
              and staff notes all belong to a company, even though none of them
              belong to a month. */}
          <label className="company-pick" title="Show one company, or all of them">
            Company
            <select
              value={activeCompany?.id || ''}
              onChange={(e) => pickCompany(Number(e.target.value) || null)}
            >
              {/*
                * No total beside "All": the per-company counts are of people on
                * the master, and the month can carry somebody who has since
                * left - a total that reads 84 beside a payroll of 85 looks
                * like an error rather than the two true things it is.
                */}
              <option value="">All companies</option>
              {companies.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.employee_count})
                </option>
              ))}
            </select>
          </label>
        </div>
        </div>

      {error && (
        <p className="error banner">
          {error}
          <button className="ghost tiny" onClick={() => setError('')}>dismiss</button>
        </p>
      )}

      {/* `dash` scopes the corporate look - tinted tiles, navy card heads,
          charts - to this one page. Every other tab keeps the quiet hairline
          sheet it was built with, which is what they are read for. */}
      <main ref={mainRef} className={tab === 'dashboard' ? 'dash' : undefined}>
        {/*
          * WHAT THIS PAGE IS, printed only on paper.
          *
          * The browser prints its own header — a date and the address — and
          * nothing in this app can turn that off. What it cannot say is
          * which screen this is and which company it was narrowed to, and
          * the one control that DID say so, the company picker, was reaching
          * paper as a dropdown somebody could not use. So that strip is
          * hidden on paper and this line is printed instead.
          */}
        {/*
          * LANDSCAPE PAPER FOR THE WIDE SCREENS.
          *
          * The salary sheet is twenty-odd columns and the attendance grid is
          * a month across; on A4 portrait the right-hand columns fall off
          * the page, and shrinking them far enough to fit makes the figures
          * unreadable. `@page` cannot be scoped by a class and Chrome
          * ignores a named page (`page: wide`) on a nested element - both
          * were tried and read back off the printed PDF. A stylesheet that
          * exists only while one of those tabs is open can say it, and it
          * works for Ctrl+P as well as for a Print button.
          */}
        {LANDSCAPE_TABS.has(tab) && <style>{'@page { size: A4 landscape; margin: 10mm 8mm; }'}</style>}
        <div className="print-head">
          <strong>{TABS.find(([key]) => key === tab)?.[1] || 'HRMS'}</strong>
          <span className="muted">
            {' · '}
            {activeCompany?.name || 'All companies'}
            {period ? ` · ${MONTHS[period.month - 1]} ${period.year}` : ''}
            {' · printed '}
            {new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
          </span>
        </div>
        {/*
          * Assets do not belong to a month: a laptop bought in March is on
          * the register in November. The banner telling somebody to open one
          * was noise on that tab, and noise above the figures is how a real
          * warning stops being read.
          */}
        {!period &&
          mayHaveMonths() &&
          !['employees', 'dashboard', 'hiring', 'assets', 'license'].includes(tab) && (
          <p className="card muted">
            No month is open yet. Use <strong>New month</strong> above to start one — then add
            employees, or import last month's sheet from <strong>Reports</strong>.
          </p>
        )}

        {tab === 'dashboard' && (
          <Dashboard
            mayUse={mayUse}
            mayWrite={!Array.isArray(me?.abilities) || me.abilities.includes('write')}
            period={period}
            periods={periods}
            payroll={payroll && { ...payroll, rows: visibleRows }}
            employees={employees}
            companyId={companyId}
            companyName={companies.find((c) => c.id === companyId)?.name || ''}
            onGo={(toTab, what) => {
              setTab(toTab);
              if (typeof what === 'number') setOpenEmployee(what);
              else if (typeof what === 'string') setFocusOn(what);
            }}
            onPeriod={setPeriodId}
            onSaveAttendance={saveAttendance}
            locked={locked}
          />
        )}

        {tab === 'sheet' && period && payroll && (
          <SalarySheet
            period={period}
            rows={visibleRows}
            companyId={companyId}
            saving={saving}
            locked={locked}
            onPatchRow={patchRow}
            onPatchPeriod={patchPeriod}
            onPayslip={setPayslip}
            onCompany={pickCompany}
            me={me}
            onGo={setTab}
            startView={sheetView}
            onLoans={canSee('loans') ? () => setTab('loans') : null}
            onReload={() => loadPayroll(periodId)}
          />
        )}

        {tab === 'sunday' && period && payroll && (
          <div className="stack">
            {/*
              * The register IS the Sunday attendance register and the Sunday
              * salary calculation, both: a tick per date somebody worked, the
              * hours the clock says, the day rate, what that comes to, and
              * whether it has been handed over. It is not a second idea of
              * any of those - `SundayRegister` recomputes with calculateRow,
              * the same engine the salary sheet is paid from.
              */}
            <SundayRegister
              period={period}
              rows={visibleRows}
              locked={locked}
              onPatchRow={patchRow}
              onSaveAttendance={saveAttendance}
              onReload={() => loadPayroll(periodId)}
              abilities={me?.abilities || []}
            />
          </div>
        )}

        {tab === 'attendance' && period && payroll && (
          <div className="stack">
            <AutoAbsent onChanged={() => loadPayroll(periodId)} />
            {/*
              * Folded away by default. It is half a screen of explanation and
              * it is needed a few times a year, while the grid under it is
              * needed every day - it was pushing the actual work below the
              * fold. Still one click away, and it says what it is.
              */}
            <details className="card fold">
              <summary>
                <strong>Festivals &amp; holidays</strong>
                <span className="muted small">
                  {' '}
                  — a paid day off for some or all of the staff
                </span>
              </summary>
              <Festivals
                period={period}
                codes={codes}
                employees={employees}
                locked={locked}
                onApplied={() => loadPayroll(periodId)}
              />
            </details>
            {/*
              * PUNCHING SETUP - how staff punch and where it counts: phone
              * punching on/off, the photo rule, the office locations, and the
              * punch machines (head office and branch). It was split across
              * Reports, and Dinesh asked why configuration sat in reports
              * rather than with attendance. Folded: it is set up once and
              * looked at rarely, and the grid below is the daily work.
              */}
            <details
              className="card fold"
              ref={punchSetupRef}
              open={punchSetupOpen}
              onToggle={(e) => setPunchSetupOpen(e.currentTarget.open)}
            >
              <summary>
                <strong>Punching setup</strong>
                <span className="muted small">
                  {' '}
                  — phone punching, photo, office locations, a shared punch tablet, punch machines (head office and branch)
                </span>
              </summary>
              {punchSetupOpen ? (
                <div className="stack">
                  <PunchSetup onError={(err) => setError(err.message)} />
                  <KioskSetup onError={(err) => setError(err.message)} />
                  <PunchDevices period={period} onReload={() => loadPayroll(periodId)} onGo={(toTab) => setTab(toTab)} />
                </div>
              ) : null}
            </details>
            <Attendance
            period={period}
            rows={visibleRows}
            codes={monthCodes}
              locked={locked}
              onSave={saveAttendance}
              onGo={(toTab, what) => {
                setTab(toTab);
                if (typeof what === 'string') setFocusOn(what);
              }}
            />

            {/*
              * The Sunday register moved here from its own tab, as asked, and
              * it is still the ONLY place Sunday pay is settled - it is not
              * in the month's net, so losing it would lose the money. Folded,
              * because it is looked at once a month.
              */}
            <details className="card fold">
              <summary>
                <strong>Sunday working</strong>
                <span className="muted small">
                  {' '}
                  — who worked which Sundays, and what they are owed for them.
                  Paid from here, never in the month&apos;s salary.
                </span>
              </summary>
              <SundayRegister
                period={period}
                rows={visibleRows}
                locked={locked}
                onPatchRow={patchRow}
                onSaveAttendance={saveAttendance}
                onReload={() => loadPayroll(periodId)}
                abilities={me?.abilities || []}
              />
            </details>

            <details className="card fold">
              <summary>
                <strong>Paid holidays</strong>
                <span className="muted small">
                  {' '}
                  — which days were given off, and who worked them anyway
                </span>
              </summary>
              <HolidayDetail period={period} rows={visibleRows} />
            </details>
          </div>
        )}

        {tab === 'time' && period && payroll && (
          <TimeSheet
            period={period}
            rows={visibleRows}
            locked={locked}
            onSave={saveAttendance}
            onPatchPeriod={patchPeriod}
            onReload={loadPayroll}
            openAt={timeAt}
            onOpened={() => setTimeAt(null)}
          />
        )}

        {tab === 'leave' && (
          <Leave
            periods={periods}
            employees={employees}
            companies={companies}
            companyId={companyId}
            onGo={(toTab, what) => {
              setTab(toTab);
              if (typeof what === 'string') setFocusOn(what);
              if (typeof what === 'number') setOpenEmployee(what);
            }}
            period={period}
            payrollRows={visibleRows}
            locked={locked}
            onPatch={masterAction((id, patch) => api.patch(`/employees/${id}`, patch))}
            onPatchCompany={masterAction((id, patch) => api.patch(`/companies/${id}`, patch))}
            onSaveAttendance={saveAttendance}
            onReload={() => periodId && loadPayroll(periodId).catch(handle)}
          />
        )}

        {tab === 'loans' && (
          <div className="stack">
          {canSee('sheet') ? (
            <nav className="tabs sub-tabs">
              <button onClick={() => { setSheetView('sheet'); setTab('sheet'); }}>Salary sheet</button>
              <button onClick={() => { setSheetView('summary'); setTab('sheet'); }}>Monthly summary</button>
              <button onClick={() => { setSheetView('payments'); setTab('sheet'); }}>Payment tracking</button>
              <button className="active">Loans &amp; advances</button>
            </nav>
          ) : null}
          <Loans
            period={period}
            employees={employees}
            onReload={() => loadPayroll(periodId)}
          />
          </div>
        )}

        {tab === 'employees' && (
          <Employees
            openFor={openEmployee}
            onOpened={() => setOpenEmployee(null)}
            companies={companies}
            employees={employees}
            companyId={companyId}
            onCompany={pickCompany}
            onCreate={masterAction((body) => api.post('/employees', body))}
            onPatch={masterAction((id, patch) => api.patch(`/employees/${id}`, patch))}
            onDelete={masterAction(async (id, name) => {
              /*
               * Ask the server what would go, THEN ask the person.
               *
               * A count the browser worked out from the rows it happens to
               * have on screen would be a guess; this is the same query the
               * delete itself is guarded by, so the warning and the rule
               * cannot disagree.
               */
              const check = await api.get(`/employees/${id}/delete-check`);
              if (check.problem) {
                window.alert(check.problem);
                return null;
              }
              const losing = [
                check.months ? `${check.months} month${check.months === 1 ? '' : 's'} of payroll` : '',
                check.attendance_days
                  ? `${check.attendance_days} day${check.attendance_days === 1 ? '' : 's'} of attendance`
                  : '',
                check.documents
                  ? `${check.documents} document${check.documents === 1 ? '' : 's'} (deleted off the disk)`
                  : '',
                check.loans ? `${check.loans} loan record${check.loans === 1 ? '' : 's'}` : '',
                check.reports
                  ? `${check.reports} person${check.reports === 1 ? '' : 's'} reporting to them (left without a manager)`
                  : '',
              ].filter(Boolean);

              const question = losing.length
                ? `Delete ${name || 'this employee'}?\n\nThis also removes:\n· ${losing.join('\n· ')}\n\nIt cannot be undone.`
                : `Delete ${name || 'this employee'}?\n\nNothing is recorded against them — no payroll, no attendance, no documents. Nothing else is lost.`;

              // Saying no is not an error: masterAction shows whatever is
              // thrown, and a banner for "I changed my mind" is noise.
              if (!window.confirm(question)) return null;
              return api.del(`/employees/${id}`);
            })}
            onBulkPatch={masterAction((ids, patch) =>
              // One reload at the end rather than one per employee.
              Promise.all(ids.map((id) => api.patch(`/employees/${id}`, patch)))
            )}
            // The spreadsheet import writes straight to the server, so it
            // needs a plain reload rather than one of the master actions.
            onReload={loadAll}
            onError={setError}
            onCreateCompany={masterAction((body) => api.post('/companies', body))}
            onPatchCompany={masterAction((id, patch) => api.patch(`/companies/${id}`, patch))}
            onDeleteCompany={masterAction((id) => api.del(`/companies/${id}`))}
          />
        )}

        {/*
          * The front desk: the housekeeping walk, the visitor book and
          * courier in and out. Dinesh sent the single-file tool he had made
          * for this and said "need this all feature in this".
          */}
        {tab === 'desk' &&
          (STANDALONE ? (
            <p className="banner">
              The task desk needs the server: a task is given by one login and seen by another, and this single file has
              no logins. Open the HRMS on the office address to use it.
            </p>
          ) : (
            <TaskDesk onError={handle} onCount={setDeskWaiting} />
          ))}
        {tab === 'frontoffice' && (
          <FrontOffice
            onError={handle}
            employees={employees}
            companies={companies}
            companyId={companyId}
            onGo={setTab}
          />
        )}

        {tab === 'hiring' && (
          <>
            {/*
              * This used to be the whole tab: one card saying hiring needs the
              * server, and nothing else. But only two things actually need it
              * - a candidate opening an apply link, and a CV file - and both
              * of those are at the edges. The openings, the people, the board,
              * interviews, the test results and, above all, putting somebody
              * on the payroll are just records, and this file already keeps
              * records. So they work here, and the two that cannot say so
              * where they are rather than blanking the module.
              */}
            {STANDALONE && (
              <p className="muted small">
                Offline: vacancies, candidates, the board, interviews, test scores and
                “Add to payroll” all work in this file. What needs the server version is
                the apply link a candidate opens and keeping their CV — an address on the
                internet and somewhere to put a file, neither of which a file on your
                laptop has.
              </p>
            )}
            <Hiring
              companies={companies}
              companyId={companyId}
              abilities={me?.abilities || []}
              onEmployeesChanged={loadAll}
              onError={handle}
            />
          </>
        )}

        {tab === 'people' && (
          <People
            employees={employees}
            companies={companies}
            /* The app-wide company filter never reached People, so picking
               BOOKNFLY above still showed SCALE's staff here. */
            companyId={companyId}
            period={period}
            me={me}
            onError={handle}
            onReload={loadAll}
            focus={focusOn}
            onFocused={() => setFocusOn(null)}
            onAddEmployee={() => {
              setOpenEmployee('new');
              setTab('employees');
            }}
            onOpenRecord={(id) => {
              setOpenEmployee(id);
              setTab('employees');
            }}
          />
        )}

        {tab === 'assets' && (
          <AssetsTab
            employees={employees}
            companies={companies}
            period={period}
            me={me}
            scanned={scanned}
            onScanned={() => setScanned('')}
            onError={handle}
            onReload={loadAll}
            focus={focusOn}
            onFocused={() => setFocusOn(null)}
          />
        )}

        {tab === 'license' && (
          <Renewals
            employees={employees}
            companies={companies}
            companyId={companyId}
            onError={handle}
          />
        )}

        {tab === 'reports' && (
          <Reports
            period={period}
            payroll={payroll}
            onReload={loadAll}
            onGo={(toTab, what) => {
              setTab(toTab);
              /* A report can ask for one person on one day - Missing punch
                 opens the Time tab there so the boxes are already in front
                 of whoever is going to type the time. */
              if (what && typeof what === 'object') setTimeAt(what);
              else if (typeof what === 'string') setFocusOn(what);
            }}
            focus={focusOn}
            onFocused={() => setFocusOn(null)}
            employees={employees}
            companies={companies}
          />
        )}

        {tab === 'admin' && (
          <Admin
            me={me}
            companies={companies}
            period={period}
            locked={locked}
            onPatchPeriod={patchPeriod}
            onError={handle}
            onReload={loadAll}
            onGo={setTab}
            onLicenceChanged={refreshLicence}
            focus={adminFocus}
            onFocused={() => setAdminFocus(null)}
          />
        )}
      </main>
      </div>

      {payslip && period && (
        <Payslip
          period={period}
          row={payroll.rows.find((r) => r.id === payslip.id) || payslip}
          onClose={() => setPayslip(null)}
        />
      )}
    </div>
  );
}
