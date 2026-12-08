import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api.js';
import { describeSlabs, genderOf, rulesOf } from '../../../../shared/professionalTax.js';

/**
 * Professional tax, state by state (v2.64.0).
 *
 * Each person's PT follows where they work: their branch's state, else their
 * company's. Gujarat reads the month's own PT line, exactly as before, so an
 * office that is all in Gujarat sees no figure move.
 *
 * A month carries the rules it was opened on. One opened before this release
 * charges everybody on its own line until an admin puts the state rules on it
 * here - and a closed month never changes.
 */
export default function ProfessionalTax({ companies, period, locked, onError, onReload }) {
  const [data, setData] = useState(null);
  const [branches, setBranches] = useState([]);
  const [people, setPeople] = useState([]);
  const [said, setSaid] = useState('');
  const [draft, setDraft] = useState(null);

  const load = async () => {
    try {
      const [rules, br, emp] = await Promise.all([
        api.get('/companies/pt-rules'),
        api.get('/companies/branches'),
        api.get('/employees?active=true'),
      ]);
      setData(rules);
      setBranches(br.branches || []);
      setPeople(emp.employees || emp || []);
    } catch (err) {
      onError(err);
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const all = useMemo(() => (data ? [...data.states, ...data.custom] : []), [data]);
  const byCode = useMemo(() => Object.fromEntries(all.map((s) => [s.code, s])), [all]);

  if (!data) return <p className="muted small">Loading…</p>;

  const act = async (fn) => {
    try {
      await fn();
      setSaid('');
      await load();
      onReload?.();
    } catch (err) {
      setSaid(err.message);
    }
  };

  const setCompanyState = (company, state) => act(() => api.patch(`/companies/${company.id}`, { state }));
  const setBranchState = (branch, state) => act(() => api.patch(`/companies/branches/${branch.id}`, { state }));

  // Anybody whose state charges women differently and whose record says nothing.
  const genderMissing = people.filter(
    (p) => Array.isArray(byCode[p.pt_state || 'GJ']?.women) && !genderOf(p.gender)
  );

  const snapshot = rulesOf(period);
  const stale =
    snapshot &&
    JSON.stringify(
      Object.fromEntries(Object.entries(snapshot.states).map(([k, v]) => [k, { s: v.slabs, w: v.women || null }]))
    ) !== JSON.stringify(Object.fromEntries(all.map((v) => [v.code, { s: v.slabs, w: v.women || null }])));

  const takeRules = () => {
    const ask = snapshot
      ? `Put today's professional-tax rules on ${period.label}? Anybody whose state's slabs changed since the month was opened is charged on the new ones.`
      : `Charge ${period.label} by state? Until now this month charges everybody on its own line (above ${Number(period.pt_threshold).toLocaleString('en-IN')} - ${period.pt_amount}). Gujarat stays on that line; anybody in another state moves to that state's slabs.`;
    if (!window.confirm(ask)) return;
    act(() => api.post(`/periods/${period.id}/pt-rules`, {}));
  };

  const save = () =>
    act(async () => {
      const body = { name: draft.name, source: draft.source, slabs: draft.slabs };
      if (draft.code) await api.put(`/companies/pt-rules/${draft.code}`, body);
      else await api.post('/companies/pt-rules', body);
      setDraft(null);
    });

  const remove = (rule) => {
    if (!window.confirm(`Remove ${rule.name}? Months already opened keep it.`)) return;
    act(() => api.del(`/companies/pt-rules/${rule.code}`));
  };

  const editRule = (rule) =>
    setDraft({
      code: rule.code,
      name: rule.name,
      source: rule.source || '',
      slabs: [...rule.slabs.map((s) => ({ over: s.over, amount: s.amount, february: s.months?.[2] ?? '' })), { over: '', amount: '', february: '' }],
    });

  return (
    <section className="stack">
      <div className="card">
        <h3>How it works</h3>
        <p className="muted small">
          Each person's professional tax follows where they work — <strong>their branch's state, else their
          company's</strong>. It is charged on the month's gross, as it always has been. <strong>Gujarat uses the
          month's own PT line</strong> (Settings), so an office entirely in Gujarat sees nothing change.
        </p>
        {period && (
          <p className="small">
            <strong>{period.label}</strong>{' '}
            {snapshot ? (
              <>
                is charged by state, on the rules as they stood {snapshot.taken_on ? `on ${snapshot.taken_on}` : 'when it was opened'}.
                {stale && <span className="warn-text"> The rules have changed since.</span>}
              </>
            ) : (
              <>was opened before state rules, so it charges everybody on its own line — nothing a state setting changes reaches it.</>
            )}{' '}
            {!locked && (!snapshot || stale) && (
              <button className="ghost small" onClick={takeRules}>
                {snapshot ? 'Take the current rules' : 'Charge this month by state'}
              </button>
            )}
            {locked && <span className="muted"> It is closed, so its PT stays as paid.</span>}
          </p>
        )}
        {said && <p className="error">{said}</p>}
      </div>

      <div className="card">
        <h3>Where each company is</h3>
        <table className="sheet pt-where">
          <thead>
            <tr>
              <th>Company</th>
              <th>State</th>
              <th className="num">People</th>
            </tr>
          </thead>
          <tbody>
            {companies.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>
                  <select value={c.state || 'GJ'} onChange={(e) => setCompanyState(c, e.target.value)}>
                    {all.map((s) => (
                      <option key={s.code} value={s.code}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="num">{c.employee_count ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {branches.length > 0 && (
          <>
            <h4>Branches in another state</h4>
            <p className="muted small">Leave a branch on “Same as the company” unless it is across a state line.</p>
            <table className="sheet pt-where">
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>State</th>
                  <th className="num">People</th>
                </tr>
              </thead>
              <tbody>
                {branches.map((b) => (
                  <tr key={b.id}>
                    <td>
                      {b.company_name} — {b.name}
                    </td>
                    <td>
                      <select value={b.state || ''} onChange={(e) => setBranchState(b, e.target.value)}>
                        <option value="">Same as the company</option>
                        {all.map((s) => (
                          <option key={s.code} value={s.code}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="num">{b.people}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {genderMissing.length > 0 && (
          <p className="warn-text small">
            <strong>
              {genderMissing.length} {genderMissing.length === 1 ? 'person has' : 'people have'} no gender on their
              record
            </strong>{' '}
            in a state that charges women on their own schedule, so they are charged on the general one:{' '}
            {genderMissing.slice(0, 12).map((p) => p.name).join(', ')}
            {genderMissing.length > 12 ? ` and ${genderMissing.length - 12} more` : ''}. Fill it in on the employee record.
          </p>
        )}
      </div>

      <div className="card">
        <h3>The rules</h3>
        <p className="warn-text small">
          Check each figure against the state's current notification before the first payday on it. These were
          checked in {data.checked}; states change them by act, and the sources do not always agree.
        </p>
        <div className="pt-states">
          {all.map((s) => {
            const used = data.usage[s.code];
            return (
              <div key={s.code} className="pt-state">
                <h4>
                  {s.name} {s.custom && <span className="pill">typed in</span>}
                  {used?.people ? <span className="muted small"> · {used.people} {used.people === 1 ? "person" : "people"}</span> : null}
                </h4>
                {s.monthLine ? (
                  <p className="small">
                    The month's own line
                    {period ? ` — above ${Number(period.pt_threshold).toLocaleString('en-IN')}, ${period.pt_amount}` : ''}.
                  </p>
                ) : (
                  <ul className="small pt-slabs">
                    {describeSlabs(s.slabs).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
                {s.women && (
                  <>
                    <p className="small"><strong>Women</strong></p>
                    <ul className="small pt-slabs">
                      {describeSlabs(s.women).map((line) => (
                        <li key={line}>{line}</li>
                      ))}
                    </ul>
                  </>
                )}
                {s.note && <p className="muted small">{s.note}</p>}
                <p className="muted small">{s.source}</p>
                {used && (used.companies.length > 0 || used.branches.length > 0) && (
                  <p className="muted small">In it: {[...used.companies, ...used.branches].join(', ')}</p>
                )}
                {s.custom && !data.offline && (
                  <p>
                    <button className="ghost small" onClick={() => editRule(s)}>change</button>{' '}
                    <button className="ghost small" onClick={() => remove(s)}>remove</button>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <h3>A state that is not on the list</h3>
        {data.offline ? (
          <p className="muted small">Typing in a state of your own needs the server copy of the HRMS.</p>
        ) : !draft ? (
          <button onClick={() => setDraft({ code: '', name: '', source: '', slabs: [{ over: '', amount: '', february: '' }] })}>
            Type in a state's slabs
          </button>
        ) : (
          <div className="stack">
            <div className="form-grid">
              <label>
                State
                <input value={draft.name} placeholder="e.g. Kerala" onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </label>
              <label>
                Where the figures come from
                <input
                  value={draft.source}
                  placeholder="e.g. state notification, its date"
                  onChange={(e) => setDraft({ ...draft, source: e.target.value })}
                />
              </label>
            </div>
            <p className="muted small">
              One line per slab, in monthly figures: the tax charged once the month's gross is <strong>above</strong>{' '}
              the figure. Below the first line nothing is charged. A different February figure is optional.
            </p>
            <table className="sheet pt-where">
              <thead>
                <tr>
                  <th>Gross above</th>
                  <th>Tax a month</th>
                  <th>In February</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {draft.slabs.map((s, i) => (
                  <tr key={i}>
                    {['over', 'amount', 'february'].map((k) => (
                      <td key={k}>
                        <input
                          inputMode="numeric"
                          value={s[k]}
                          onChange={(e) => {
                            const slabs = draft.slabs.map((x, j) => (j === i ? { ...x, [k]: e.target.value } : x));
                            // Always one empty line to type into.
                            const last = slabs[slabs.length - 1];
                            if (last.over !== '' || last.amount !== '') slabs.push({ over: '', amount: '', february: '' });
                            setDraft({ ...draft, slabs });
                          }}
                        />
                      </td>
                    ))}
                    <td>
                      {draft.slabs.length > 1 && (
                        <button className="ghost small" onClick={() => setDraft({ ...draft, slabs: draft.slabs.filter((_, j) => j !== i) })}>
                          remove
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              <button onClick={save} disabled={!draft.name.trim()}>
                Save
              </button>{' '}
              <button className="ghost" onClick={() => setDraft(null)}>
                Cancel
              </button>
            </p>
          </div>
        )}
        <p className="muted small">
          A state typed in reaches a month only when the month is opened, or when “Take the current rules” is pressed
          on it — never a month already closed.
        </p>
      </div>
    </section>
  );
}
