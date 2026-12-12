import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { rupees } from '../format.js';
import { todayIso } from '../../../shared/today.js';
import { rejoinProblem } from '../../../shared/rejoin.js';
import { EXIT_TYPES } from '../../../shared/settlement.js';

/**
 * PUTTING SOMEBODY WHO LEFT BACK ON THE STAFF LIST.
 *
 * Asked how to bring back somebody who had left: *"allready left tha
 * usko rejoin kese karna he"*. The Add employee form only warned "already on
 * the list, left" and then made a second record. This dialog puts back the one
 * record they already have, so the code, PAN, UAN, bank details, documents and
 * past payslips all stay where they are. The rules are in
 * backend/src/rejoin.js and shared/rejoin.js. This screen only collects the
 * date and says what will happen before anything is pressed.
 */
export default function RejoinDialog({ employee, companies = [], onClose, onDone }) {
  const [check, setCheck] = useState(null);
  const [form, setForm] = useState({
    joined_on: todayIso(),
    monthly_salary: employee.monthly_salary ?? '',
    company_id: employee.company_id || '',
    designation: employee.designation || '',
    note: '',
  });
  const [ask, setAsk] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.get(`/employees/${employee.id}/rejoin`).then(setCheck).catch(() => setCheck({ exit: null, stints: [] }));
  }, [employee.id]);

  const set = (key) => (e) => {
    setAsk(null);
    setForm((f) => ({ ...f, [key]: e.target.value }));
  };
  const problem = rejoinProblem({ ...employee, active: 0 }, { joined_on: form.joined_on, today: todayIso() });
  const exit = check?.exit;
  const exitLabel = exit ? EXIT_TYPES.find((t) => t.code === exit.type)?.label || exit.type : '';

  const go = async (confirm = false) => {
    setBusy(true);
    setError('');
    try {
      const done = await api.post(`/employees/${employee.id}/rejoin`, { ...form, confirm });
      onDone?.(done.employee);
    } catch (err) {
      if (err.status === 409) setAsk(err.message);
      else setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop wd-over" onClick={onClose}>
      <div className="modal wd-modal rejoin-modal" role="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="rr-head">
          <h3>Rejoin {employee.name}</h3>
          <button className="link" onClick={onClose}>Close</button>
        </div>

        <p className="muted small">
          {employee.code ? `${employee.code} · ` : ''}
          Last time: joined {employee.joined_on || 'date not recorded'}, left {employee.left_on || 'date not recorded'}
          {exit ? ` · ${exitLabel}` : ''}
          {exit?.settled_on ? ` · full and final settled ${String(exit.settled_on).slice(0, 10)}` : ''}
        </p>

        <div className="vf-grid">
          <label className="vf-field">
            <span className="vf-label">Rejoining date <b>*</b></span>
            <input type="date" value={form.joined_on} onChange={set('joined_on')} />
            {problem && form.joined_on ? <span className="vf-error">{problem}</span> : null}
          </label>
          <label className="vf-field">
            <span className="vf-label">Monthly salary (₹)</span>
            <input type="number" min="0" value={form.monthly_salary} onChange={set('monthly_salary')} />
            <span className="vf-hint">Was {rupees(employee.monthly_salary || 0)}. Change it if they come back on a new figure.</span>
          </label>
          {companies.length > 1 && (
            <label className="vf-field">
              <span className="vf-label">Company</span>
              <select value={form.company_id} onChange={set('company_id')}>
                {companies.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
          )}
          <label className="vf-field">
            <span className="vf-label">Designation</span>
            <input value={form.designation} onChange={set('designation')} />
          </label>
          <label className="vf-field wide">
            <span className="vf-label">Note</span>
            <input value={form.note} onChange={set('note')} placeholder="e.g. came back after three months" />
          </label>
        </div>

        <ul className="plain-list small rejoin-effect">
          <li><b>Same record:</b> code, PAN, Aadhaar, UAN, bank account, documents and every past payslip stay as they are.</li>
          <li><b>Joining date</b> becomes the rejoining date, so leave, bonus and service count from the new start.</li>
          <li><b>Last time</b> (dates{exit ? ', exit and full and final' : ''}) is kept as a previous stint on their history.</li>
          <li>They go back on the open month's salary sheet and the attendance grid. Mark any days before they rejoin as absent.</li>
        </ul>

        {check?.stints?.length ? (
          <p className="muted small">
            Has rejoined before:{' '}
            {check.stints.map((s) => `${s.joined_on || '?'} to ${s.left_on || '?'}`).join(', ')}
          </p>
        ) : null}

        {ask ? (
          <div className="banner">
            <p>{ask}</p>
            <div className="row">
              <button className="primary" disabled={busy} onClick={() => go(true)}>Rejoin anyway</button>
              <button className="ghost" onClick={() => setAsk(null)}>Not yet</button>
            </div>
          </div>
        ) : null}
        {error ? <p className="error">{error}</p> : null}

        {!ask && (
          <div className="row">
            <button className="primary" disabled={busy || Boolean(problem)} onClick={() => go(false)}>
              {busy ? 'Saving…' : `Rejoin on ${form.joined_on || '…'}`}
            </button>
            <button className="ghost" onClick={onClose}>Cancel</button>
          </div>
        )}
      </div>
    </div>
  );
}
