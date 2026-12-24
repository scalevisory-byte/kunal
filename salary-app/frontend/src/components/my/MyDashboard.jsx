import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import { rupees } from '../../format.js';
import { formatDuration } from '../../../../shared/timesheet.js';
import { comingUp, leaveFor, monthFor, todayFor, trendFor } from '../../../../shared/myDashboard.js';
import { recordSummary } from '../../../../shared/myRecord.js';
import { kindIcon } from '../../../../shared/announcements.js';
import { hoursForEmployee } from '../../../../shared/lateEarly.js';
import PunchNow from '../PunchNow.jsx';
import Celebration from './Celebration.jsx';
import MyCelebrations from './MyCelebrations.jsx';
import StarOfMonth from '../StarOfMonth.jsx';
import { isClosed, isOverdue } from '../../../../shared/taskDesk.js';
import { todayIso } from '../../../../shared/today.js';

/**
 * WHAT ONE PERSON SEES WHEN THEY SIGN IN.
 *
 * Dinesh's brief for the self-service portal. Every figure comes from
 * `/api/me`, which reads the employee id off the LOGIN - there is no id in
 * any URL on this page, so there is nothing to tamper with and nothing of
 * anybody else's to show.
 *
 * AND IT INVENTS NOTHING. *"If some dashboard data is unavailable, display a
 * proper empty state instead of inventing values."* Where there is no answer
 * the card says so: a day nobody has marked is "not marked yet", not an
 * absence; hours with no out time are "still in", not nought.
 */

const STATES = {
  'at-work': ['At work', 'ok'],
  'on-leave': ['On leave', 'info'],
  absent: ['Absent', 'bad'],
  holiday: ['Holiday', 'info'],
  'weekly-off': ['Weekly off', 'info'],
  'not-marked': ['Not marked yet', 'muted'],
  'other-month': ['—', 'muted'],
};

export default function MyDashboard({ employee, months, onGo, onError }) {
  const [current, setCurrent] = useState(null);
  const [history, setHistory] = useState([]);
  const [leave, setLeave] = useState(null);
  const [requests, setRequests] = useState([]);
  const [holidays, setHolidays] = useState([]);
  const [pay, setPay] = useState(null);
  const [record, setRecord] = useState(null);
  const [notices, setNotices] = useState([]);
  const [openings, setOpenings] = useState(0);
  const [loading, setLoading] = useState(true);
  /* Bumped after a punch: the punch rolls up onto the day's in/out, so the
     Today and Working hours cards beside the button are now out of date. */
  const [tick, setTick] = useState(0);

  const today = todayIso();
  /*
   * `/me/months` calls it `period_id`, not `id` - the list is of a person's
   * MONTHS, and `id` on one of those rows would be ambiguous. Reading `id`
   * asked the server for `/me/attendance/undefined`, which 404s, which
   * rejected the whole batch and left the page with nothing to render.
   */
  const latest = months[0] || null;
  const latestId = latest?.period_id ?? latest?.id ?? null;

  useEffect(() => {
    if (!latestId) { setLoading(false); return; }
    (async () => {
      try {
        const want = months.slice(0, 6);
        const [mine, lv, rq, hol, slip, rec, board, jobs, ...rest] = await Promise.all([
          api.get(`/me/attendance/${latestId}`),
          api.get('/me/leave').catch(() => null),
          api.get('/me/requests').catch(() => ({ requests: [] })),
          api.get('/me/holidays').catch(() => ({ holidays: [] })),
          api.get(`/me/months/${latestId}`).catch(() => null),
          api.get('/me/record').catch(() => null),
          api.get('/me/announcements').catch(() => ({ announcements: [] })),
          api.get('/me/openings').catch(() => ({ openings: [] })),
          ...want.slice(1).map((m) => api.get(`/me/attendance/${m.period_id ?? m.id}`).catch(() => null)),
        ]);
        setCurrent(mine);
        setLeave(lv);
        setRequests(rq?.requests || []);
        setHolidays(hol?.holidays || []);
        setPay(slip);
        setRecord(rec);
        setNotices(board?.announcements || []);
        setOpenings((jobs?.openings || []).length);
        setHistory([mine, ...rest.filter(Boolean)]);
      } catch (err) {
        onError?.(err);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [latestId, tick]);

  const day = useMemo(
    () => (current
      ? todayFor({
          attendance: current.attendance,
          period: current.period,
          today,
          /* Their own shift's length where they have one, so the hours on
             their page match the hours the sheet pays them on. */
          hoursPerDay: hoursForEmployee(employee || {}, { period: current.period || {} }),
          lunchPaid: current.period?.lunch_paid,
        })
      : null),
    [current, today, employee]
  );
  const month = useMemo(() => (current ? monthFor(current) : null), [current]);
  const balance = useMemo(
    () => (leave
      ? leaveFor(leave, requests.filter((r) => r.status === 'pending' || r.status === 'recommended').length)
      : null),
    [leave, requests]
  );
  const trend = useMemo(
    () => trendFor([...history].reverse().map((h) => ({ period: h.period, marks: h.marks }))),
    [history]
  );
  /* Warnings, appreciations and penalties. The summary is worked out from
     the same lists the My record page shows, so a count here and the page
     behind it cannot disagree. */
  const onRecord = useMemo(
    () => (record ? recordSummary(record) : null),
    [record]
  );
  const upcoming = useMemo(
    () => comingUp({ holidays, employee: employee || {}, today }),
    [holidays, employee, today]
  );

  if (loading) return <p className="muted small">Loading your month…</p>;

  /*
   * NOTHING ON THE BOOKS YET is a real state, and it is not an error.
   *
   * TWO ways to get here, and both are ordinary: no month has been opened at
   * all, or a month exists and this person has no row in it - somebody who
   * joined after it was prepared. The second one crashed the whole page,
   * because everything below reads `current.period`.
   */
  if (!latest || !current) {
    /* Punching does not wait for a payroll month (v2.58.0): somebody who
       joined at a new branch this morning has to be able to punch today, and
       the punch is kept until a month is opened to roll it onto. */
    return (
      <div className="my-dash">
      <MyPunch onPunched={() => setTick((n) => n + 1)} />
      <div className="card my-empty">
        <h3>Nothing on your record yet</h3>
        <p className="muted small">
          {latest
            ? `You are not on ${latest.label} yet. Once the office adds you to a payroll month,
               your attendance, hours, leave and payslip all appear here.`
            : `No month has been opened for you. Once the office runs your first payroll month,
               your attendance, hours, leave and payslip will all appear here.`}
        </p>
      </div>
      </div>
    );
  }

  const [stateLabel, stateTone] = STATES[day?.state] || STATES['not-marked'];
  const worked = day?.worked_minutes;

  return (
    <div className="my-dash">
      {/* FIRST, because this is what somebody opens the portal at half past
          nine to do. Everything below is a report on a day already worked. */}
      <MyPunch onPunched={() => setTick((n) => n + 1)} />
      <Celebration name={employee?.name} />
      {/* The month's star, on every staff login for the whole month. */}
      <StarOfMonth staff />
      <MyCelebrations name={employee?.name} />

      <div className="my-cards">
        <article className={`my-card tone-${stateTone}`}>
          <header><span className="my-ico">&#128203;</span><h3>Today</h3></header>
          <strong className="my-big">{stateLabel}</strong>
          <p className="muted small">
            {day?.day
              ? `${day.label || 'No mark on the grid'} · ${current.period.label}`
              : `Nothing for today in ${current.period.label}`}
          </p>
          <button className="my-link" onClick={() => onGo('attendance')}>My attendance &rarr;</button>
        </article>

        <article className="my-card">
          <header><span className="my-ico">&#128338;</span><h3>Working hours</h3></header>
          <strong className="my-big">
            {worked === null || worked === undefined ? '—' : formatDuration(worked)}
          </strong>
          <p className="muted small">
            {day?.in_time || day?.out_time
              ? `In ${day.in_time || '—'} · Out ${day.out_time || '—'}${day.still_in ? ' · still in' : ''}`
              : 'No clock times today'}
            {day?.remaining_minutes ? ` · ${formatDuration(day.remaining_minutes)} left of the day` : ''}
          </p>
          <button className="my-link" onClick={() => onGo('attendance')}>This month&rsquo;s hours &rarr;</button>
        </article>

        <article className="my-card">
          <header><span className="my-ico">&#127796;</span><h3>Leave balance</h3></header>
          <strong className="my-big">
            {balance ? balance.total_left : '—'}
            {balance ? <span className="my-of"> of {balance.total_quota}</span> : null}
          </strong>
          <p className="muted small">
            {balance
              ? `${balance.total_used} taken${balance.unpaid_taken ? ` · ${balance.unpaid_taken} unpaid` : ''}${balance.pending ? ` · ${balance.pending} waiting` : ''}`
              : 'No leave quota set on your record'}
          </p>
          <button className="my-link" onClick={() => onGo('leave')}>Apply for leave &rarr;</button>
        </article>

        <MyTasksCard onGo={onGo} />

        <article className="my-card">
          <header><span className="my-ico">&#8377;</span><h3>My salary</h3></header>
          <strong className="my-big">{pay?.row ? rupees(pay.row.net_salary) : '—'}</strong>
          <p className="muted small">
            {pay?.row
              ? `${pay.period?.label || current.period.label} · ${pay.row.status === 'paid' ? 'paid' : pay.row.status || 'not paid yet'}`
              : 'No payslip for this month yet'}
          </p>
          <button className="my-link" onClick={() => onGo('pay')}>Payslip and working &rarr;</button>
        </article>
      </div>

      <div className="my-grid">
        <section className="card">
          <div className="row">
            <h3>My attendance</h3>
            <span className="grow" />
            <button className="ghost small" onClick={() => onGo('attendance')}>See every day</button>
          </div>
          {trend.some((t) => t.marked_days > 0) ? (
            <>
              <div className="my-trend">
                {trend.map((t) => {
                  const total = Math.max(1, t.at_work + t.on_leave + t.absent);
                  const h = (v) => `${(v / total) * 100}%`;
                  return (
                    <div
                      className="my-bar"
                      key={t.period_id}
                      title={`${t.label}: ${t.at_work} at work, ${t.on_leave} on leave, ${t.absent} absent`}
                    >
                      <div className="my-stack">
                        <span className="seg-absent" style={{ height: h(t.absent) }} />
                        <span className="seg-leave" style={{ height: h(t.on_leave) }} />
                        <span className="seg-work" style={{ height: h(t.at_work) }} />
                      </div>
                      <span className="my-bar-label">{(t.label || '').slice(0, 3)}</span>
                      <span className="my-bar-pct">{t.percent === null ? '—' : `${t.percent}%`}</span>
                    </div>
                  );
                })}
              </div>
              <div className="my-legend">
                <span><i className="seg-work" /> At work</span>
                <span><i className="seg-leave" /> On leave</span>
                <span><i className="seg-absent" /> Absent</span>
              </div>
              <p className="muted small">
                This month: <strong>{month.at_work}</strong> days at work, {month.on_leave} on leave,{' '}
                {month.absent} absent{month.half_days ? `, ${month.half_days} half` : ''}
                {month.worked_minutes ? ` · ${formatDuration(month.worked_minutes)} clocked` : ''}.
              </p>
            </>
          ) : (
            <p className="empty fo-empty">
              Nothing is marked for you yet. Once the office marks the grid or imports the
              machine&rsquo;s file, your month appears here.
            </p>
          )}
        </section>

        <section className="card">
          <h3>Quick actions</h3>
          <div className="my-actions">
            <button onClick={() => onGo('leave')}>Apply for leave</button>
            <button onClick={() => onGo('attendance')}>View attendance</button>
            <button onClick={() => onGo('pay')}>View payslip</button>
            <button onClick={() => onGo('documents')}>My documents</button>
            <button onClick={() => onGo('holidays')}>Company holidays</button>
            <button onClick={() => onGo('help')}>Contact HR</button>
          </div>
          <p className="muted small">
            Every one of these opens a page on this portal. Nothing here can see or change
            anybody else&rsquo;s record.
          </p>
        </section>

        <section className="card">
          <h3>Coming up</h3>
          {upcoming.length ? (
            <ul className="plain-list my-upcoming">
              {upcoming.map((e) => (
                <li key={`${e.kind}-${e.date}`}>
                  <span className="my-when">
                    {e.days_away === 0 ? 'today' : e.days_away === 1 ? 'tomorrow' : `in ${e.days_away} days`}
                  </span>
                  <span>
                    {e.kind === 'holiday' ? '\u{1F38A}' : e.kind === 'birthday' ? '\u{1F382}' : '\u{1F389}'} {e.title}
                    {e.note ? <span className="muted small"> · {e.note}</span> : null}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">
              Nothing in the next two months. Company holidays appear here once the office adds them.
            </p>
          )}
          <button className="my-link" onClick={() => onGo('holidays')}>All holidays &rarr;</button>
        </section>

        {/*
          * ANNOUNCEMENTS. This card used to say, honestly, that there was no
          * noticeboard in the system to read from. There is one now, so it
          * reads it - the live notices for this person's company, newest
          * first with anything pinned on top.
          */}
        <section className="card">
          <div className="row">
            <h3>Announcements</h3>
            <span className="grow" />
            <button className="ghost small" onClick={() => onGo('notices')}>Open</button>
          </div>
          {notices.length ? (
            <ul className="plain-list my-notices">
              {notices.slice(0, 3).map((n) => (
                <li key={n.id} className={`my-notice${n.pinned ? ' pinned' : ''}`}>
                  <span className="my-notice-ico" aria-hidden="true">{kindIcon(n.kind)}</span>
                  <div>
                    <strong>{n.title}</strong>
                    {n.body ? <p className="muted small">{n.body.slice(0, 120)}{n.body.length > 120 ? '…' : ''}</p> : null}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="empty fo-empty">
              Nothing on the board today. Office notices, celebrations and holidays appear here.
            </p>
          )}
          {openings ? (
            <p className="muted small">
              <strong>{openings}</strong> {openings === 1 ? 'opening' : 'openings'} at the moment
              — <button className="link" onClick={() => onGo('notices')}>pass one on</button> if
              you know somebody who would fit.
            </p>
          ) : null}
        </section>

        {/* APPRECIATIONS, WARNINGS AND PENALTIES - asked for by name. Only
            what was issued to them; the rule is in shared/myRecord.js. */}
        <section className="card">
          <div className="row">
            <h3>My record</h3>
            <span className="grow" />
            <button className="ghost small" onClick={() => onGo('record')}>Open</button>
          </div>
          {!onRecord ? (
            <p className="muted small">Not available.</p>
          ) : onRecord.empty ? (
            <p className="empty fo-empty">
              Nothing on your record &mdash; no warning, and no penalty. An appreciation the
              office puts on your record appears here too.
            </p>
          ) : (
            <ul className="plain-list my-rec-sum">
              <li>
                <span className="my-when">&#127942;</span>
                <span>
                  <strong>{onRecord.appreciations}</strong> appreciation
                  {onRecord.appreciations === 1 ? '' : 's'}
                </span>
              </li>
              <li>
                <span className="my-when">&#9888;</span>
                <span>
                  <strong>{onRecord.warnings}</strong> warning{onRecord.warnings === 1 ? '' : 's'}
                  {onRecord.warnings_unacknowledged
                    ? <span className="muted small"> &middot; {onRecord.warnings_unacknowledged} to acknowledge</span>
                    : null}
                </span>
              </li>
              <li>
                <span className="my-when">&#8377;</span>
                <span>
                  {onRecord.penalties
                    ? <><strong>&#8377;{rupees(onRecord.outstanding)}</strong> still to come out
                        <span className="muted small"> &middot; &#8377;{rupees(onRecord.recovered)} already recovered</span></>
                    : <span className="muted">No penalty on your record</span>}
                </span>
              </li>
            </ul>
          )}
        </section>

        <section className="card">
          <h3>Help &amp; support</h3>
          <p className="muted small">
            Anything about your attendance, leave or pay goes to the office. A request raised here
            is on the record with a date, which a conversation in a corridor is not.
          </p>
          <div className="my-actions">
            <button className="primary" onClick={() => onGo('help')}>Raise a request</button>
            <button onClick={() => onGo('leave')}>My requests</button>
          </div>
        </section>
      </div>
    </div>
  );
}

/* ---------------- punching, from their own login ---------------- */

/**
 * PUNCH IN / PUNCH OUT, on the page they already have open.
 *
 * Punching used to live only on the personal link, which was right while
 * nobody had a login - but somebody who signs in should not need a second
 * bookmark for the one thing the portal could not do. Dinesh asked this
 * directly, looking at his own staff dashboard: *"punch in wala kaha he"*.
 *
 * The BUTTON is the shared `PunchNow`, the same component the link uses, so
 * the location helper and every refusal message are one implementation. Only
 * the door differs: this one posts to `/api/me/punch`, where the login says
 * who is punching.
 *
 * It renders NOTHING while punching is switched off on the server and nothing
 * has been punched. A dead button on everybody's dashboard reads as a fault;
 * the office turning it on is what makes it appear.
 */
function MyPunch({ onPunched }) {
  const [state, setState] = useState(null);

  const load = async () => {
    try {
      setState(await api.get('/me/punch'));
    } catch {
      /* The portal needs a server, so this only fails where there is none.
         Showing nothing is the honest answer - never a button that cannot work. */
      setState(null);
    }
  };

  useEffect(() => {
    load();
  }, []);

  if (!state) return null;
  if (!state.settings?.enabled && !state.punches?.length) return null;

  return (
    <section className="card my-punch">
      <h3>Attendance</h3>
      <PunchNow
        settings={state.settings}
        next={state.next}
        punches={state.punches || []}
        place={state.place}
        post={(payload) =>
          payload instanceof FormData ? api.upload('/me/punch', payload) : api.post('/me/punch', payload)
        }
        onDone={async () => {
          await load();
          await onPunched?.();
        }}
        heading="Punched today"
      />
    </section>
  );
}

/*
 * THE TASK DESK, ON THE EMPLOYEE'S DASHBOARD.
 *
 * Dinesh: *"task wala employee dashboard me bhi do"*. The desk was a tab on
 * the portal; somebody who opens the dashboard and nothing else never saw
 * the work given to them. This card reads the SAME /desk bootstrap the tab
 * draws from - work given to them that is not finished, the overdue first -
 * so the card and the tab cannot disagree, and the tab is one tap away.
 * Nothing on the card changes a task: an update needs its words, and the
 * words are written on the desk.
 */
function MyTasksCard({ onGo }) {
  const [desk, setDesk] = useState(null);
  useEffect(() => {
    let alive = true;
    api
      .get('/desk')
      .then((got) => alive && setDesk(got))
      .catch(() => alive && setDesk({ tasks: [], me: null }));
    return () => {
      alive = false;
    };
  }, []);
  const today = desk?.today || todayIso();
  const mine = (desk?.tasks || [])
    .filter((t) => desk?.me && t.to === desk.me.key && !isClosed(t))
    .sort((a, b) => {
      const ao = isOverdue(a, today) ? 0 : 1;
      const bo = isOverdue(b, today) ? 0 : 1;
      if (ao !== bo) return ao - bo;
      return String(a.due_on || '9999').localeCompare(String(b.due_on || '9999'));
    });
  const overdue = mine.filter((t) => isOverdue(t, today)).length;
  const toDecide = desk?.waiting?.approvals || 0;
  return (
    <article className={`my-card${overdue ? ' tone-bad' : ''}`}>
      <header><span className="my-ico">&#9745;</span><h3>My tasks</h3></header>
      <strong className="my-big">{desk ? mine.length : '—'}</strong>
      <p className="muted small">
        {!desk
          ? 'Loading…'
          : mine.length
            ? `open${overdue ? ` · ${overdue} past its date` : ''}${toDecide ? ` · ${toDecide} approval${toDecide === 1 ? '' : 's'} to decide` : ''}`
            : toDecide
              ? `Nothing open · ${toDecide} approval${toDecide === 1 ? '' : 's'} to decide`
              : 'Nothing given to you is open'}
      </p>
      {mine.length ? (
        <ul className="my-task-list">
          {mine.slice(0, 3).map((t) => (
            <li key={t.id} className={isOverdue(t, today) ? 'late' : undefined}>
              <span className="my-task-title">{t.title}</span>
              {t.due_on ? <span className="muted small"> · due {t.due_on.slice(8, 10)}/{t.due_on.slice(5, 7)}</span> : null}
            </li>
          ))}
          {mine.length > 3 ? <li className="muted small">and {mine.length - 3} more</li> : null}
        </ul>
      ) : null}
      <button className="my-link" onClick={() => onGo('desk')}>Tasks &amp; approvals &rarr;</button>
    </article>
  );
}
