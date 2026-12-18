import { useEffect, useMemo, useRef, useState } from 'react';
import { STANDALONE, api } from '../api.js';
import { days } from '../format.js';

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/**
 * LEAVE TAKEN BEFORE THE APP (v2.76.0).
 *
 * One figure per person per year, covering January to a chosen month, brought
 * in from the sheet the office kept before those months were on the grid. It
 * counts towards the yearly limit; the grid's own months in that span stop
 * counting for those people, so nothing is counted twice. It moves no pay.
 *
 * Look first, then write: the sheet is read and each name proposed against
 * the staff list. Only an exact name arrives ticked - a near miss is shown
 * with how close it is and left for somebody to tick, because a wrong pair
 * puts one person's leave on another's limit.
 */
export default function LeaveCarriedIn({ year, onSaved, onClose, employees = [], editFor = null }) {
  const [stored, setStored] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [file, setFile] = useState(null);
  const [upTo, setUpTo] = useState('');
  const [plan, setPlan] = useState(null);
  const [ticked, setTicked] = useState({});
  // Who each line of the sheet is - proposed by the server, changeable here.
  const [who, setWho] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');
  /*
   * BY HAND (v2.79.6). HR: "yaha pe manually leave dalne ka option bhi do".
   * One person at a time, through the same POST the sheet uses, so the same
   * rules hold (one figure per person per year, replaced not added, audited).
   */
  const [hand, setHand] = useState({ employee_id: '', days: '', up_to: '' });

  const loadStored = () =>
    api
      .get(`/leave/carried-in?year=${year}`)
      .then((r) => {
        setStored(r.rows || []);
        setLoaded(true);
      })
      .catch((err) => setError(err.message));

  useEffect(() => {
    if (!STANDALONE) loadStored();
    setPlan(null);
    setDone('');
  }, [year]);

  // The month most figures already run to - a new one usually runs to the same.
  const usualUpTo = useMemo(() => {
    const count = new Map();
    for (const r of stored) count.set(r.up_to_month, (count.get(r.up_to_month) || 0) + 1);
    let best = '';
    let most = 0;
    for (const [m, n] of count) if (n > most) [best, most] = [m, n];
    return best ? String(best) : '';
  }, [stored]);

  const handFor = (row) => {
    const mine = stored.find((r) => r.employee_id === Number(row.employee_id));
    setHand({
      employee_id: String(row.employee_id),
      days: mine ? String(mine.days) : '',
      up_to: mine ? String(mine.up_to_month) : usualUpTo,
    });
    setDone('');
    setError('');
  };

  // Opened from a figure on the register: that person is already chosen -
  // once per click, and only after the stored figures have arrived, so a
  // later save for somebody else does not snap the form back to them.
  const applied = useRef(null);
  useEffect(() => {
    if (!editFor || !loaded || applied.current === editFor) return;
    applied.current = editFor;
    handFor(editFor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editFor, loaded]);

  const staffList = useMemo(
    () => employees.filter((e) => e.active !== 0 && !e.is_draft).sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [employees]
  );
  const handPerson = staffList.find((e) => String(e.id) === hand.employee_id) || null;
  const handStored = stored.find((r) => String(r.employee_id) === hand.employee_id) || null;

  const saveHand = async () => {
    const n = Number(hand.days);
    if (!hand.employee_id || !hand.up_to || hand.days === '' || !Number.isFinite(n) || n < 0) return;
    const who = handPerson?.name || handStored?.employee_name || 'them';
    const month = MONTH_LONG[Number(hand.up_to) - 1];
    const ok = window.confirm(
      `${handStored ? `Change ${who}'s figure from ${handStored.days} to ${n}` : `Put ${n} days on ${who}`} ` +
        `for January to ${month} ${year}?\n\n` +
        `The grid's own months from January to ${month} stop counting for them, so nothing is counted twice. ` +
        `Nobody's pay changes.`
    );
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const got = await api.post('/leave/carried-in', {
        year,
        up_to_month: Number(hand.up_to),
        lines: [{ employee_id: Number(hand.employee_id), days: n }],
        note: 'typed by hand',
      });
      setStored(got.rows || []);
      setDone(`${who}: ${days(n)} days saved, January to ${month}.`);
      setHand({ employee_id: '', days: '', up_to: hand.up_to });
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const read = async (chosenFile = file, month = upTo) => {
    if (!chosenFile) return;
    setBusy(true);
    setError('');
    setDone('');
    try {
      const form = new FormData();
      form.append('file', chosenFile);
      form.append('year', String(year));
      if (month) form.append('up_to_month', String(month));
      const got = await api.upload('/leave/carried-in/read', form);
      setPlan(got);
      if (!month && got.up_to_month) setUpTo(String(got.up_to_month));
      setTicked(Object.fromEntries(got.pairs.map((p) => [p.row, Boolean(p.suggest)])));
      setWho(Object.fromEntries(got.pairs.map((p) => [p.row, String(p.employee_id)])));
    } catch (err) {
      setPlan(null);
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const staffById = useMemo(() => new Map((plan?.staff || []).map((e) => [String(e.id), e])), [plan]);
  // Every line of the sheet: the proposed pairs first, then the names nobody
  // was proposed for, which a person can still point at somebody.
  const lines = useMemo(
    () => (plan ? [...plan.pairs, ...plan.unmatched.map((u) => ({ ...u, employee_id: null, unmatched: true }))] : []),
    [plan]
  );
  const chosen = useMemo(
    () =>
      lines
        .filter((l) => ticked[l.row] && who[l.row])
        .map((l) => ({ ...l, employee_id: Number(who[l.row]), person: staffById.get(String(who[l.row])) })),
    [lines, ticked, who, staffById]
  );
  const clashes = useMemo(() => {
    const count = new Map();
    for (const c of chosen) count.set(c.employee_id, (count.get(c.employee_id) || 0) + 1);
    return chosen.filter((c) => count.get(c.employee_id) > 1).map((c) => c.person?.name || c.name);
  }, [chosen]);
  const total = Math.round(chosen.reduce((t, p) => t + p.days, 0) * 100) / 100;
  const replacing = chosen.filter((p) => p.person?.stored).length;

  const write = async () => {
    if (!chosen.length || !upTo || clashes.length) return;
    const ok = window.confirm(
      `Bring in leave taken before the app for ${chosen.length} ${chosen.length === 1 ? 'person' : 'people'} ` +
        `(${days(total)} days in all), January to ${MONTH_LONG[Number(upTo) - 1]} ${year}?\n\n` +
        `For these people the grid's own months from January to ${MONTH_LONG[Number(upTo) - 1]} stop counting ` +
        `towards the yearly limit, so nothing is counted twice.` +
        (replacing ? `\n\n${replacing} already have a figure for ${year}; it will be replaced.` : '') +
        `\n\nNobody's pay changes.`
    );
    if (!ok) return;
    setBusy(true);
    setError('');
    try {
      const got = await api.post('/leave/carried-in', {
        year,
        up_to_month: Number(upTo),
        lines: chosen.map((p) => ({ employee_id: p.employee_id, days: p.days })),
        note: plan.sheet ? `from ${file?.name || 'the sheet'}` : '',
      });
      setStored(got.rows || []);
      setDone(`${got.saved} brought in.`);
      setPlan(null);
      setFile(null);
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async (row) => {
    if (!window.confirm(`Remove the ${row.days} days brought in for ${row.employee_name} (${year})? The grid's own months will count for them again.`)) return;
    setBusy(true);
    try {
      const got = await api.del(`/leave/carried-in/${year}/${row.employee_id}`);
      setStored(got.rows || []);
      onSaved?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (STANDALONE) {
    return (
      <div className="card">
        <h3>Leave from before the app</h3>
        <p className="muted small">This needs the server copy of the HRMS; it cannot be kept in this single file.</p>
      </div>
    );
  }

  return (
    <div className="card carried-in">
      <div className="late-head">
        <div>
          <h3>Leave from before the app — {year}</h3>
          <p className="muted small">
            One figure per person, for January up to a month, from the sheet kept before those months were in the app.
            It counts towards the yearly limit; for those people the grid&apos;s own months in that span stop counting,
            so nothing is counted twice. <strong>It changes nobody&apos;s pay.</strong>
          </p>
        </div>
        {onClose ? (
          <button type="button" className="ghost small" onClick={onClose}>
            Close
          </button>
        ) : null}
      </div>

      <div className="toolbar">
        <label className="file-pick">
          Excel file (.xlsx) — a name column and a figure column
          <input
            type="file"
            accept=".xlsx"
            onChange={(e) => {
              const f = e.target.files?.[0] || null;
              setFile(f);
              setUpTo('');
              if (f) read(f, '');
            }}
          />
        </label>
        <label className="inline-num">
          Covers January to
          <select
            value={upTo}
            onChange={(e) => {
              setUpTo(e.target.value);
              if (file) read(file, e.target.value);
            }}
          >
            <option value="">choose…</option>
            {MONTH_LONG.map((m, i) => (
              <option key={m} value={i + 1}>{m}</option>
            ))}
          </select>
        </label>
      </div>

      <div className="carried-hand">
        <p className="small strong">Or type one person's figure</p>
        <div className="toolbar">
          <label className="inline-num">
            Employee
            <select
              value={hand.employee_id}
              onChange={(e) => handFor({ employee_id: e.target.value })}
              aria-label="whose leave"
            >
              <option value="">choose…</option>
              {staffList.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}{e.code ? ` (${e.code})` : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="inline-num">
            Days
            <input
              type="number"
              min="0"
              step="0.5"
              value={hand.days}
              onChange={(e) => setHand({ ...hand, days: e.target.value })}
              aria-label="days of leave before the app"
              style={{ width: '6rem' }}
            />
          </label>
          <label className="inline-num">
            January to
            <select value={hand.up_to} onChange={(e) => setHand({ ...hand, up_to: e.target.value })} aria-label="up to which month">
              <option value="">choose…</option>
              {MONTH_LONG.map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="primary"
            disabled={busy || !hand.employee_id || !hand.up_to || hand.days === '' || Number(hand.days) < 0}
            onClick={saveHand}
          >
            {handStored ? 'Change it' : 'Save'}
          </button>
        </div>
        {handStored ? (
          <p className="muted small">
            Now on record: {days(handStored.days)} days, January to {MONTH_LONG[handStored.up_to_month - 1]}
            {handStored.by_whom ? ` (by ${handStored.by_whom})` : ''}. Saving replaces it.
          </p>
        ) : null}
      </div>

      {busy && <p className="muted small">Working…</p>}
      {error && <p className="error">{error}</p>}
      {done && <p className="banner good">{done}</p>}

      {plan && (
        <>
          <p className="small">
            Read <strong>{plan.pairs.length + plan.unmatched.length}</strong> names from sheet “{plan.sheet}”, column “{plan.heading}”.
            {plan.up_to_month ? ` The heading names ${MONTH_LONG[plan.up_to_month - 1]}.` : ' The heading names no month — choose one above.'}
            {' '}<strong>{chosen.length}</strong> ticked, {days(total)} days in all.
          </p>
          {plan.problems.length ? (
            <p className="muted small">
              Not read: {plan.problems.map((p) => `row ${p.row}${p.name ? ` (${p.name})` : ''} — ${p.why}`).join('; ')}.
            </p>
          ) : null}
          <div className="table-wrap">
            <table className="sheet carried-plan">
              <thead>
                <tr>
                  <th />
                  <th>On the sheet</th>
                  <th className="num">Days</th>
                  <th>On the staff list</th>
                  <th>Match</th>
                  <th className="num" title="What the grid itself counts for the same months - the sheet's figure takes its place">Grid, same months</th>
                  <th className="num">Already brought in</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((p) => {
                  const picked = who[p.row] || '';
                  const person = staffById.get(picked);
                  const byHand = picked && String(p.employee_id || '') !== picked;
                  return (
                    <tr key={p.row} className={ticked[p.row] && picked ? undefined : 'muted'}>
                      <td>
                        <input
                          type="checkbox"
                          checked={Boolean(ticked[p.row] && picked)}
                          disabled={!picked}
                          onChange={(e) => setTicked({ ...ticked, [p.row]: e.target.checked })}
                          aria-label={`bring in ${p.name}`}
                        />
                      </td>
                      <td>{p.name}</td>
                      <td className="num" title={String(p.days)}>{days(p.days)}</td>
                      <td>
                        <select
                          value={picked}
                          onChange={(e) => {
                            setWho({ ...who, [p.row]: e.target.value });
                            setTicked({ ...ticked, [p.row]: Boolean(e.target.value) });
                          }}
                          aria-label={`who ${p.name} is`}
                        >
                          <option value="">{p.unmatched ? 'choose who this is…' : 'nobody — leave it out'}</option>
                          {plan.staff.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.name}{e.code ? ` (${e.code})` : ''}
                            </option>
                          ))}
                        </select>
                        {person?.company_name ? <div className="muted small">{person.company_name}</div> : null}
                      </td>
                      <td className={!picked || byHand || !p.exact ? 'warn-text' : undefined}>
                        {byHand
                          ? 'chosen by hand'
                          : p.unmatched
                            ? `not matched${p.nearest ? ` — nearest ${p.nearest}` : ''}`
                            : p.why}
                      </td>
                      <td className="num">{person?.grid_days ? days(person.grid_days) : '-'}</td>
                      <td className="num">{person?.stored ? days(person.stored.days) : '-'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {clashes.length ? (
            <p className="warn-text small">
              Two lines point at the same person — {[...new Set(clashes)].join(', ')}. Untick or change one.
            </p>
          ) : null}
          {plan.notInFile.length ? (
            <details className="small">
              <summary>
                {plan.notInFile.length} on the staff list are not on the sheet — their grid months keep counting as before
              </summary>
              <p className="muted">{plan.notInFile.map((e) => e.name).join(', ')}</p>
            </details>
          ) : null}
          <div className="toolbar">
            <button type="button" className="primary" disabled={busy || !chosen.length || !upTo || clashes.length > 0} onClick={write}>
              Bring in {chosen.length} {chosen.length === 1 ? 'figure' : 'figures'}
            </button>
            {!upTo && <span className="warn-text small">Choose which month the figures run to.</span>}
          </div>
        </>
      )}

      {stored.length ? (
        <details className="small" open={!plan}>
          <summary>
            Brought in for {year}: {stored.length} {stored.length === 1 ? 'person' : 'people'},{' '}
            {days(stored.reduce((t, r) => t + r.days, 0))} days
          </summary>
          <div className="table-wrap">
            <table className="sheet carried-stored">
              <thead>
                <tr>
                  <th>Employee</th>
                  <th className="num">Days</th>
                  <th>Covers</th>
                  <th>By</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {stored.map((r) => (
                  <tr key={r.employee_id}>
                    <td>{r.employee_name}</td>
                    <td className="num" title={String(r.days)}>{days(r.days)}</td>
                    <td>January to {MONTH_LONG[r.up_to_month - 1]}</td>
                    <td className="muted">{r.by_whom || ''}</td>
                    <td>
                      <button type="button" className="ghost small" disabled={busy} onClick={() => handFor(r)}>
                        Change
                      </button>{' '}
                      <button type="button" className="ghost small" disabled={busy} onClick={() => remove(r)}>
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </div>
  );
}
