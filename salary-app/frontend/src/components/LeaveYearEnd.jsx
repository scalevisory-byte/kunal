import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { DEFAULT_RULES } from '../../../shared/leaveYearEnd.js';
import { days } from '../format.js';
import { col, num, printReport } from '../printReport.js';
import { saveCsv } from '../saveCsv.js';
import { LeftOffNote } from './LeaveYearly.jsx';

/**
 * THE END OF A LEAVE YEAR: what carries, what lapses.
 *
 * Dinesh's brief asks for carry-forward with a cap and an expiry.
 *
 * ---------------------------------------------------------------------------
 * NOTHING HAPPENS BY ITSELF. There is no year-end job. Somebody opens this,
 * reads what it would do to every person by name, and presses the button.
 * A balance that moved overnight because the calendar turned is a balance
 * nobody can explain to the person it belongs to.
 * ---------------------------------------------------------------------------
 *
 * A PREVIEW BEFORE IT IS AN ACTION, and the same plan is what gets posted -
 * so what was read is exactly what happens.
 */
/**
 * v2.57.7, "leave encashment report me bhi same karo" - answered as: the
 * year end, the Leave tab's way. On the 20-a-year rule CL and SL are unpaid
 * and PL is retired, so there is no per-type balance to carry and nothing to
 * encash: what is left of the 20 at the end of the year LAPSES. The contract's
 * leave bonus is what rewards leave not taken. This view only READS the Leave
 * tab's own register (GET /leave) - it computes nothing and posts nothing.
 * The old per-type carry-forward stays below, folded, for the months before
 * the rule.
 */
export default function LeaveYearEnd(props) {
  const { year, companyId } = props;
  const [register, setRegister] = useState(null);
  useEffect(() => {
    let live = true;
    setRegister(null);
    api
      .get(`/leave?year=${year}`)
      .then((r) => live && setRegister(r))
      .catch(() => live && setRegister({ policy: { on: false } }));
    return () => {
      live = false;
    };
  }, [year]);
  if (!register) return <p className="muted small">Loading…</p>;
  if (!register.policy?.on) return <CarryForward {...props} />;
  const mine = (r) => !companyId || Number(r.company_id) === Number(companyId);
  const rows = (register.rows || []).filter(mine);
  return (
    <div className="stack">
      <RuleYearEnd year={year} rows={rows} limit={register.policy.yearly_limit} leftOff={(register.left_off || []).filter(mine)} />
      <details className="card fold">
        <summary>The old per-type carry-forward (CL / SL / PL quotas, for months before the rule)</summary>
        <CarryForward {...props} />
      </details>
    </div>
  );
}

const lapseOf = (y) => Math.max(0, Number(y?.left) || 0);

export const RULE_YEAR_END_COLUMNS = [
  ['Code', 'code'], ['Name', 'name'], ['Company', 'company_name'], ['Department', 'department'],
  ['CL', 'cl'], ['SL', 'sl'], ['UL', 'ul'], ['Absent', 'a'], ['No approval (AD counts 2)', 'ad'],
  ['Half day (not counted)', 'hf'], ['Used', 'used'], ['Left', 'left'], ['Lapses at year end', 'lapses'],
  ['Carried', 'carried'], ['Encashed', 'encashed'],
];

export function ruleYearEndRows(rows) {
  return rows.map((r) => {
    const y = r.yearly || {};
    return {
      code: r.code || '', name: r.name, company_name: r.company_name || '', department: r.department || '',
      cl: y.CL || 0, sl: y.SL || 0, ul: y.off?.UL || 0, a: y.off?.A || 0, ad: y.off?.AD || 0, hf: y.off?.HF || 0,
      used: y.used || 0, left: y.left ?? 0, lapses: lapseOf(y), carried: 0, encashed: 0,
    };
  });
}

function RuleYearEnd({ year, rows, limit, leftOff }) {
  const lines = ruleYearEndRows(rows);
  const lapsing = lines.reduce((t, l) => t + l.lapses, 0);
  const over = lines.filter((l) => l.left < 0).length;
  const print = () =>
    printReport({
      title: `Leave at the end of ${year} — ${limit} a year`,
      meta: [`${lines.length} people`, `${days(lapsing)} day(s) lapse`, over ? `${over} past the limit` : null].filter(Boolean),
      landscape: true,
      columns: [
        col('Code', (r) => r.code, '9%'),
        col('Name', (r) => r.name, '20%'),
        num('CL', (r) => r.cl, '5%'),
        num('SL', (r) => r.sl, '5%'),
        num('UL', (r) => r.ul, '5%'),
        num('Absent', (r) => r.a, '6%'),
        num('No appr.', (r) => r.ad, '6%'),
        num('Half day', (r) => r.hf, '6%'),
        num('Used', (r) => days(r.used), '6%'),
        num(`Left of ${limit}`, (r) => days(r.left), '7%'),
        num('Lapses', (r) => days(r.lapses), '7%'),
        num('Carried', () => '0', '6%'),
        num('Encashed', () => '0', '6%'),
      ],
      rows: lines,
      totals: { Lapses: days(lapsing) },
      footer:
        'Counted as on the Leave tab: CL, SL, UL and absent count one day each, an absence without approval counts two, ' +
        'a half day is shown and not counted. What is left lapses: nothing is carried and nothing is encashed — ' +
        'the yearly leave bonus is what rewards leave not taken.',
    });
  return (
    <div className="card">
      <div className="row">
        <h3>End of {year} — the Leave tab’s way</h3>
        <span className="grow" />
        <button onClick={print}>Print</button>
        <button className="ghost" onClick={() => saveCsv(`Leave-year-end-${year}.csv`, RULE_YEAR_END_COLUMNS, lines)}>CSV</button>
      </div>
      <p className="muted small">
        On the {limit}-a-year rule casual and sick leave are unpaid, so there is no balance to carry and nothing to
        encash. <strong>What is left of the {limit} lapses</strong> on 31 December and the new year starts again at{' '}
        {limit}. Leave not taken is rewarded by the yearly <strong>leave bonus</strong> (Leave → Bonus), not paid out
        here. Nothing on this screen posts anything.
      </p>
      <LeftOffNote people={leftOff} />
      <div className="late-figs">
        <span><b>{lines.length}</b><em>people</em></span>
        <span><b>{days(lapsing)}</b><em>days lapse</em></span>
        <span><b>0</b><em>carried</em></span>
        <span><b>0</b><em>encashed</em></span>
        {over ? <span><b className="deduct">{over}</b><em>past the limit</em></span> : null}
      </div>
      <div className="table-wrap">
        <table className="sheet wide numbered leave-month">
          <thead>
            <tr>
              <th className="row-no">#</th>
              <th className="sticky-name">Employee</th>
              <th className="num">CL</th>
              <th className="num">SL</th>
              <th className="num">UL</th>
              <th className="num">Absent</th>
              <th className="num" title="Counts two towards the limit">No approval</th>
              <th className="num" title="Shown, not counted">Half day</th>
              <th className="num">Used</th>
              <th className="num">Left of {limit}</th>
              <th className="num">Lapses</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={`${l.code}-${i}`}>
                <td className="row-no">{i + 1}</td>
                <td className="sticky-name">
                  {l.name}
                  <div className="muted small">{[l.code, l.department || l.company_name].filter(Boolean).join(' · ')}</div>
                </td>
                <td className="num">{l.cl || '—'}</td>
                <td className="num">{l.sl || '—'}</td>
                <td className="num">{l.ul || '—'}</td>
                <td className="num">{l.a || '—'}</td>
                <td className="num">{l.ad || '—'}</td>
                <td className="num muted">{l.hf || '—'}</td>
                <td className="num strong">{days(l.used)}</td>
                <td className={`num${l.left < 0 ? ' deduct' : ''}`}>{days(l.left)}</td>
                <td className="num">{l.lapses ? days(l.lapses) : '—'}</td>
              </tr>
            ))}
            {!lines.length && (
              <tr><td colSpan={11} className="empty">Nobody on the staff list.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {over ? (
        <p className="muted small">
          <strong>{over} past the limit</strong> — a negative Left is shown, never zeroed. It is not carried into next year
          as a debt; the office decides about it.
        </p>
      ) : null}
    </div>
  );
}

function CarryForward({ year, companyId, onDone, onError }) {
  const [rules, setRules] = useState(DEFAULT_RULES);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');

  const look = async () => {
    setBusy(true);
    setDone('');
    try {
      setPlan(
        await api.get(
          `/leave/year-end/${year}?rules=${encodeURIComponent(JSON.stringify(rules))}` +
            (companyId ? `&company_id=${companyId}` : '')
        )
      );
    } catch (err) {
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  };

  const apply = async (again = false) => {
    if (
      !window.confirm(
        `Carry ${days(plan.totals.carried)} day(s) into ${Number(year) + 1} and lapse ` +
          `${days(plan.totals.lapsed)}, across ${plan.totals.people} people?\n\n` +
          'Each entry goes on the ledger and can be taken off one at a time, but there is no undo for the run.'
      )
    ) {
      return;
    }
    setBusy(true);
    try {
      const got = await api.post(`/leave/year-end/${year}`, { rules, company_id: companyId, again });
      setDone(`${got.posted} entries posted.`);
      setPlan(got.plan);
      onDone?.();
    } catch (err) {
      /* Already run is a 409 that names how many entries are there. Offered
         as a deliberate second run rather than silently doubling. */
      if (/already been run/.test(err.message) && window.confirm(`${err.message}\n\nRun it again anyway?`)) {
        return apply(true);
      }
      onError?.(err.message);
    } finally {
      setBusy(false);
    }
  };

  const print = () => {
    if (!plan) return;
    printReport({
      title: `Leave carried forward — end of ${year}`,
      meta: [
        `${plan.totals.people} people`,
        `${days(plan.totals.carried)} day(s) carried · ${days(plan.totals.lapsed)} lapsed`,
        plan.totals.owing ? `${plan.totals.owing} with leave taken beyond the entitlement` : null,
      ].filter(Boolean),
      columns: [
        col('Code', (r) => r.code, '9%'),
        col('Name', (r) => r.name, '22%'),
        col('Leave', (r) => r.code, '8%'),
        num('Closing', (r) => days(r.closing), '9%'),
        num('Carried', (r) => days(r.carried), '9%'),
        num('Lapsed', (r) => days(r.lapsed), '9%'),
        col('Why', (r) => r.why),
      ],
      rows: plan.rows,
      footer: 'Taken from each ledger’s own closing balance. Nothing here was worked out twice.',
    });
  };

  return (
    <div className="stack">
      <div className="card narrow">
        <h3>End of {year}</h3>
        <p className="muted small">
          What is left at the end of the year either <strong>carries</strong> into next year, up
          to a cap, or <strong>lapses</strong>. Nothing happens by itself — read what it would do
          and then press the button.
        </p>
        <table className="sheet">
          <thead>
            <tr><th>Leave</th><th>Carries?</th><th className="num">Up to</th><th>Why</th></tr>
          </thead>
          <tbody>
            {Object.entries(rules).map(([code, rule]) => (
              <tr key={code}>
                <td><strong>{code}</strong></td>
                <td>
                  <label className="ef-check">
                    <input
                      type="checkbox"
                      checked={!!rule.carry}
                      onChange={(e) =>
                        setRules({ ...rules, [code]: { ...rule, carry: e.target.checked } })
                      }
                    />
                    <span>{rule.carry ? 'carries' : 'lapses'}</span>
                  </label>
                </td>
                <td className="num">
                  <input
                    style={{ width: '5rem' }}
                    inputMode="decimal"
                    disabled={!rule.carry}
                    value={rule.max ?? ''}
                    onChange={(e) =>
                      setRules({
                        ...rules,
                        [code]: { ...rule, max: e.target.value === '' ? null : Number(e.target.value) },
                      })
                    }
                  />
                </td>
                <td className="muted small">{rule.why}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="row">
          <button className="primary" disabled={busy} onClick={look}>
            {busy ? 'Working it out…' : 'Show me what it would do'}
          </button>
          {done ? <span className="muted small">{done}</span> : null}
        </div>
      </div>

      {plan ? (
        <div className="card">
          <div className="row">
            <h3>What it would do</h3>
            <span className="grow" />
            <button onClick={print}>Print</button>
          </div>
          <LeftOffNote people={plan.left_off} />
          <div className="stat-row">
            <div className="stat plain"><span className="value">{plan.totals.people}</span><span className="label">People</span></div>
            <div className="stat plain"><span className="value">{days(plan.totals.carried)}</span><span className="label">Days carried</span></div>
            <div className="stat plain"><span className="value">{days(plan.totals.lapsed)}</span><span className="label">Days lapsed</span></div>
            <div className="stat plain">
              <span className="value" style={plan.totals.owing ? { color: 'var(--bad)' } : undefined}>
                {plan.totals.owing}
              </span>
              <span className="label">Taken beyond entitlement</span>
            </div>
          </div>

          <div className="table-wrap">
            <table className="sheet wide">
              <thead>
                <tr>
                  <th className="sticky-name">Name</th>
                  <th>Leave</th>
                  <th className="num">Closing</th>
                  <th className="num">Carries</th>
                  <th className="num">Lapses</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r, i) => (
                  <tr key={`${r.employee_id}-${r.code}-${i}`} className={r.skipped ? 'r0' : undefined}>
                    <td className="sticky-name">{r.name}</td>
                    <td>{r.code}</td>
                    <td className="num">{days(r.closing)}</td>
                    <td className="num strong">{r.carried ? days(r.carried) : '—'}</td>
                    <td className={`num${r.lapsed ? ' deduct' : ''}`}>{r.lapsed ? days(r.lapsed) : '—'}</td>
                    <td className="muted small">{r.why}</td>
                  </tr>
                ))}
                {!plan.rows.length && (
                  <tr><td colSpan={6} className="empty">Nothing to carry and nothing to lapse.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="row">
            <button className="primary" disabled={busy || !plan.rows.length} onClick={() => apply(false)}>
              {busy ? 'Posting…' : 'Do it'}
            </button>
          </div>
          <p className="muted small">
            <strong>A negative balance is left alone.</strong> Leave taken beyond the entitlement
            is a debt somebody has to decide about — carrying it as a negative opening would hide
            that decision, and zeroing it would forgive it.
          </p>
        </div>
      ) : null}
    </div>
  );
}
