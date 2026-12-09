import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import Brand from './admin/Brand.jsx';
import OfficeRules from './admin/OfficeRules.jsx';
import { PolicyEditor } from './WeeklyOff.jsx';
import { DEFAULT_POLICY } from '../../../shared/weeklyOff.js';
import { MONTH_NAMES, OT_RATES, SUNDAY_RATES } from '../../../shared/calc.js';
import { PT_STATES, describeSlabs } from '../../../shared/professionalTax.js';

/**
 * The first-run setup screen for a new install (v2.61.0).
 *
 * It decides nothing of its own. Every step calls the route its own screen
 * already uses - the brand is Admin -> Brand, a company is the Companies route,
 * a branch is Admin -> Branches, the weekly off is Leave -> The day off, the
 * first month is the month picker's Open, the rules are Admin -> Office rules.
 * So whatever is set here can be changed later in the place that owns it.
 *
 * An install already running (BOOKNFLY's) is marked done on load and never
 * sees this. A new one sees it once, for an admin, until finished or skipped.
 */

export const SETUP_STEPS = [
  ['brand', 'Your name and logo'],
  ['companies', 'Companies and branches'],
  ['day', 'Working day and first month'],
  ['rules', 'Office rules'],
  ['staff', 'Staff and logins'],
];

/* Professional tax by state (v2.64.0). Every ready-made state from
   shared/professionalTax.js - the same list Admin → Professional tax offers -
   plus a single typed line for anywhere else, saved as a state of its own.
   A state with no PT is a real answer, not a missing one. */
const PT_CHOICES = [
  ...PT_STATES.map((s) => ({ key: s.code, label: s.name, rule: s })),
  { key: 'own', label: 'Another state - type its figure', rule: null },
];

function Companies({ onError }) {
  const [companies, setCompanies] = useState([]);
  const [branches, setBranches] = useState([]);
  const [name, setName] = useState('');
  const [branch, setBranch] = useState({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [c, b] = await Promise.all([api.get('/companies'), api.get('/companies/branches')]);
      setCompanies(c.companies || []);
      setBranches(b.branches || []);
    } catch (err) {
      onError(err);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  const addCompany = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.post('/companies', { name: name.trim(), sort_order: companies.length });
      setName('');
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const addBranch = async (companyId) => {
    const text = String(branch[companyId] || '').trim();
    if (!text) return;
    setBusy(true);
    try {
      await api.post('/companies/branches', { company_id: companyId, name: text });
      setBranch((b) => ({ ...b, [companyId]: '' }));
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <p className="muted">
        A company is who pays the salary - its name goes on the payslip and the registers. A branch is
        an office of that company; it is optional, and decides where a phone punch counts.
      </p>
      {companies.length === 0 ? (
        <p className="banner">No company yet. Add at least one - nobody can be put on the payroll without it.</p>
      ) : (
        <ul className="setup-list">
          {companies.map((c) => {
            const own = branches.filter((b) => b.company_id === c.id);
            return (
              <li key={c.id}>
                <b>{c.name}</b>
                <span className="muted small">
                  {own.length ? ` · ${own.map((b) => b.name).join(', ')}` : ' · no branches'}
                </span>
                <span className="setup-inline">
                  <input
                    placeholder="e.g. Head office"
                    value={branch[c.id] || ''}
                    onChange={(e) => setBranch((b) => ({ ...b, [c.id]: e.target.value }))}
                    onKeyDown={(e) => e.key === 'Enter' && addBranch(c.id)}
                  />
                  <button className="ghost" disabled={busy || !String(branch[c.id] || '').trim()} onClick={() => addBranch(c.id)}>
                    Add branch
                  </button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <span className="setup-inline">
        <input
          placeholder="Company name, as on the payslip"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addCompany()}
        />
        <button disabled={busy || !name.trim()} onClick={addCompany}>
          Add company
        </button>
      </span>
    </div>
  );
}

function WorkingDay({ onError, onOpened }) {
  const today = new Date();
  const [companies, setCompanies] = useState([]);
  const [periods, setPeriods] = useState(null);
  const [offDay, setOffDay] = useState(JSON.stringify(DEFAULT_POLICY));
  const [form, setForm] = useState({
    year: today.getFullYear(),
    month: today.getMonth() + 1,
    hours_per_day: 9,
    shift_in: '09:30',
    shift_out: '18:30',
    shift_lunch_out: '13:30',
    shift_lunch_in: '14:00',
    lunch_paid: true,
    ot_rate: 1,
    sunday_hours: 6,
    sunday_rate: 1,
    /* Most offices pay Sunday duty with the month's salary, so a new install
       starts there. The office this was first built for pays it apart, on
       its own register - its database never sees this screen, and every
       month it opens carries 0 from the month before. */
    sunday_in_salary: 1,
    pt: 'GJ',
    pt_threshold: 12000,
    pt_amount: 200,
    pt_state_name: '',
  });
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));

  useEffect(() => {
    (async () => {
      try {
        const [c, p] = await Promise.all([api.get('/companies'), api.get('/periods')]);
        setCompanies(c.companies || []);
        setPeriods(p.periods || p || []);
        const first = (c.companies || []).find((x) => x.weekly_off);
        if (first) setOffDay(first.weekly_off);
      } catch (err) {
        onError(err);
      }
    })();
  }, [onError]);

  const pickPt = (key) => setForm((f) => ({ ...f, pt: key }));

  const open = async () => {
    setBusy(true);
    setSaid('');
    try {
      // The state each company is in decides its professional tax. A typed
      // figure becomes a state of its own (Admin → Professional tax's route).
      let state = form.pt;
      if (form.pt === 'own') {
        const typed = await api.post('/companies/pt-rules', {
          name: form.pt_state_name || 'Our state',
          slabs: [{ over: Number(form.pt_threshold) || 0, amount: Number(form.pt_amount) || 0 }],
        });
        state = typed.code;
      }
      // The weekly off is each company's house rule (Leave -> The day off).
      for (const c of companies) await api.patch(`/companies/${c.id}`, { weekly_off: offDay, state });
      const period = await api.post('/periods', {
        year: Number(form.year),
        month: Number(form.month),
        hours_per_day: Number(form.hours_per_day),
        shift_in: form.shift_in,
        shift_out: form.shift_out,
        shift_lunch_out: form.shift_lunch_out,
        shift_lunch_in: form.shift_lunch_in,
        lunch_paid: form.lunch_paid,
        ot_rate: Number(form.ot_rate) || 1,
        sunday_hours: Number(form.sunday_hours) || 6,
        sunday_rate: Number(form.sunday_rate) || 1,
        sunday_in_salary: Number(form.sunday_in_salary) ? 1 : 0,
        // The month's own line, which only Gujarat reads - its 12,000 / 200.
        pt_threshold: 12000,
        pt_amount: 200,
      });
      setPeriods([period]);
      setSaid(`${period.label} is open. Every later month starts from these settings.`);
      onOpened?.();
    } catch (err) {
      setSaid(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (periods === null) return <p className="muted">Loading…</p>;

  if (periods.length) {
    return (
      <div className="stack">
        <p>
          {said || (
            <>
              <b>{periods[0].label}</b> is already open, so the working day is set.
            </>
          )}{' '}
          Change it from the salary sheet's Settings; the weekly off is under Leave → The day off.
        </p>
      </div>
    );
  }

  const years = [today.getFullYear() - 1, today.getFullYear(), today.getFullYear() + 1];

  return (
    <div className="stack">
      <p className="muted">
        Every month is paid on 26 working days. What is set here is the usual day the clock is
        judged against, and it is carried into each new month - change it there whenever it changes.
      </p>

      <fieldset className="setup-group">
        <legend>Weekly off{companies.length > 1 ? ' (all companies)' : ''}</legend>
        <PolicyEditor value={offDay} onChange={setOffDay} />
        <p className="muted small">One person can carry their own later, under Leave → The day off.</p>
      </fieldset>

      <fieldset className="setup-group">
        <legend>The usual day</legend>
        <div className="form-grid">
          <label>
            Hours a day
            <input type="number" min="1" max="16" step="0.5" value={form.hours_per_day} onChange={(e) => set('hours_per_day', e.target.value)} />
          </label>
          <label>
            In
            <input type="time" value={form.shift_in} onChange={(e) => set('shift_in', e.target.value)} />
          </label>
          <label>
            Out
            <input type="time" value={form.shift_out} onChange={(e) => set('shift_out', e.target.value)} />
          </label>
          <label>
            Lunch out
            <input type="time" value={form.shift_lunch_out} onChange={(e) => set('shift_lunch_out', e.target.value)} />
          </label>
          <label>
            Lunch in
            <input type="time" value={form.shift_lunch_in} onChange={(e) => set('shift_lunch_in', e.target.value)} />
          </label>
        </div>
        <label className="check">
          <input type="checkbox" checked={form.lunch_paid} onChange={(e) => set('lunch_paid', e.target.checked)} />
          Lunch is inside the paid day (it is not taken off the hours)
        </label>
        <label>
          Overtime is paid at
          <select value={String(form.ot_rate)} onChange={(e) => set('ot_rate', Number(e.target.value))}>
            {OT_RATES.map((r) => (
              <option key={r} value={String(r)}>
                {r === 1 ? 'The ordinary rate (1\u00d7)' : r === 2 ? 'Double (2\u00d7)' : `${r}\u00d7 the ordinary rate`}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      <fieldset className="setup-group">
        <legend>Sunday and holiday duty</legend>
        <div className="form-grid">
          <label>
            Hours for a full day
            <input type="number" min="1" max="24" step="0.5" value={form.sunday_hours} onChange={(e) => set('sunday_hours', e.target.value)} />
          </label>
          <label>
            Paid at
            <select value={String(form.sunday_rate)} onChange={(e) => set('sunday_rate', Number(e.target.value))}>
              {SUNDAY_RATES.map((r) => (
                <option key={r} value={String(r)}>
                  {r === 1 ? 'One day\u2019s pay (1\u00d7)' : r === 2 ? 'Double (2\u00d7)' : `${r}\u00d7 a day\u2019s pay`}
                </option>
              ))}
            </select>
          </label>
          <label>
            Paid
            <select value={String(form.sunday_in_salary)} onChange={(e) => set('sunday_in_salary', Number(e.target.value))}>
              <option value="0">Separately (Sunday register)</option>
              <option value="1">With the month&rsquo;s salary</option>
            </select>
          </label>
        </div>
      </fieldset>

      <fieldset className="setup-group">
        <legend>Professional tax</legend>
        <select value={form.pt} onChange={(e) => pickPt(e.target.value)}>
          {PT_CHOICES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        {PT_CHOICES.find((c) => c.key === form.pt)?.rule && (
          <ul className="muted small pt-slabs">
            {PT_CHOICES.find((c) => c.key === form.pt).rule.monthLine
              ? ['₹200 a month once the gross is above ₹12,000']
                  .map((line) => <li key={line}>{line}</li>)
              : describeSlabs(PT_CHOICES.find((c) => c.key === form.pt).rule.slabs).map((line) => <li key={line}>{line}</li>)}
          </ul>
        )}
        <p className="muted small">
          A company or a branch in another state is set later under Admin → Professional tax, where every
          state's slabs are listed with where they come from. Check them against the state's notification.
        </p>
        {form.pt === 'own' ? (
          <div className="form-grid">
            <label>
              State
              <input value={form.pt_state_name} placeholder="e.g. Kerala" onChange={(e) => set('pt_state_name', e.target.value)} />
            </label>
            <label>
              Charged when the month's gross is above ₹
              <input type="number" min="0" value={form.pt_threshold} onChange={(e) => set('pt_threshold', e.target.value)} />
            </label>
            <label>
              Amount ₹
              <input type="number" min="0" value={form.pt_amount} onChange={(e) => set('pt_amount', e.target.value)} />
            </label>
          </div>
        ) : null}
      </fieldset>

      <fieldset className="setup-group">
        <legend>The first month</legend>
        <span className="setup-inline">
          <select value={form.month} onChange={(e) => set('month', e.target.value)}>
            {MONTH_NAMES.map((m, i) => (
              <option key={m} value={i + 1}>
                {m}
              </option>
            ))}
          </select>
          <select value={form.year} onChange={(e) => set('year', e.target.value)}>
            {years.map((y) => (
              <option key={y} value={y}>
                {y}
              </option>
            ))}
          </select>
          <button disabled={busy || !companies.length} onClick={open}>
            Open {MONTH_NAMES[form.month - 1]} {form.year}
          </button>
        </span>
        {!companies.length ? <p className="warn-text">Add a company first (step 2).</p> : null}
        {said ? <p className="muted">{said}</p> : null}
      </fieldset>
    </div>
  );
}

export default function Setup({ onDone, onError }) {
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const fail = useCallback((err) => onError?.(err), [onError]);

  const finish = async (skipped, go) => {
    setBusy(true);
    try {
      await api.post('/auth/setup-done', { skipped });
      onDone(go);
    } catch (err) {
      fail(err);
      setBusy(false);
    }
  };

  const [key, title] = SETUP_STEPS[step];
  const last = step === SETUP_STEPS.length - 1;

  return (
    <div className="setup">
      <div className="setup-card">
        <header className="setup-head">
          <div>
            <h1>Set up this install</h1>
            <p className="muted small">
              Five short steps. Everything here can be changed later where it lives; nothing is
              decided for you.
            </p>
          </div>
          <button className="ghost" disabled={busy} onClick={() => finish(true, null)}>
            Skip - I will set it up myself
          </button>
        </header>

        <ol className="setup-steps">
          {SETUP_STEPS.map(([k, label], i) => (
            <li key={k} className={i === step ? 'on' : i < step ? 'done' : undefined}>
              <button className="link" onClick={() => setStep(i)}>
                <span className="setup-n">{i + 1}</span> {label}
              </button>
            </li>
          ))}
        </ol>

        <section className="setup-body">
          <h2>{title}</h2>
          {key === 'brand' ? (
            <>
              <p className="muted">
                The name on the sign-in page, the menu and every printed report. Leave it as HRMS if
                you like - the letters for each company carry that company's own logo.
              </p>
              <Brand onError={fail} />
            </>
          ) : null}
          {key === 'companies' ? <Companies onError={fail} /> : null}
          {key === 'day' ? <WorkingDay onError={fail} /> : null}
          {key === 'rules' ? (
            <>
              <p className="muted">
                Every rule starts OFF on a new install. Switch on only what this office actually works
                by - each one says whether it moves pay.
              </p>
              <OfficeRules onError={fail} />
            </>
          ) : null}
          {key === 'staff' ? (
            <div className="stack">
              <p>The last thing is the people. Pick where to start - setup is finished either way.</p>
              <div className="setup-go">
                <button disabled={busy} onClick={() => finish(false, { tab: 'employees', employee: 'new' })}>
                  Add an employee
                </button>
                <button className="ghost" disabled={busy} onClick={() => finish(false, { tab: 'employees', employee: 'import' })}>
                  Import staff from Excel
                </button>
                <button className="ghost" disabled={busy} onClick={() => finish(false, { tab: 'admin' })}>
                  Make office logins
                </button>
              </div>
              <p className="muted small">
                Staff logins come after the staff list: Admin → Staff access makes one for each person.
              </p>
            </div>
          ) : null}
        </section>

        <footer className="setup-foot">
          <button className="ghost" disabled={step === 0} onClick={() => setStep(step - 1)}>
            ← Back
          </button>
          {last ? (
            <button disabled={busy} onClick={() => finish(false, null)}>
              Finish
            </button>
          ) : (
            <button onClick={() => setStep(step + 1)}>Next →</button>
          )}
        </footer>
      </div>
    </div>
  );
}
