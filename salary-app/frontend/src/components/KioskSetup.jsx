import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, STANDALONE } from '../api.js';
import { col, printReport } from '../printReport.js';

/**
 * THE SHARED PUNCH DEVICE - the office's side (v2.67.0).
 *
 * Dinesh, with no eSSL machine at a site: "ek device me photo se punch
 * kare". A tablet at the gate, opened with a link made here. Each person
 * taps their name, types a four-digit PIN and is photographed.
 *
 * Two things are shown ONCE and never again, because only a scrambled copy
 * is kept: a device's link, and the PINs. So this screen says so and offers
 * a print at the moment they appear.
 */
const BLANK = { name: '', company_id: '', branch_id: '' };
/* SQLite's datetime('now') is UTC with no zone on it; shown in the office's own time. */
const seenAt = (stamp) => {
  const d = new Date(`${String(stamp).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime())
    ? stamp
    : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
};

export default function KioskSetup({ onError }) {
  const [kiosks, setKiosks] = useState([]);
  const [pins, setPins] = useState({});
  const [faces, setFaces] = useState({});
  const [companies, setCompanies] = useState([]);
  const [branches, setBranches] = useState([]);
  const [people, setPeople] = useState([]);
  const [form, setForm] = useState(BLANK);
  const [shown, setShown] = useState(null); // { name, url, link }
  const [slips, setSlips] = useState(null); // [{ name, code, pin }]
  const [find, setFind] = useState('');
  const [problem, setProblem] = useState('');

  const load = useCallback(async () => {
    if (STANDALONE) return;
    try {
      const [k, c, b, e] = await Promise.all([
        api.get('/attendance/kiosks'),
        api.get('/companies'),
        api.get('/companies/branches'),
        api.get('/employees?active=true'),
      ]);
      setKiosks(k.kiosks || []);
      setPins(k.pins || {});
      setFaces(k.faces || {});
      setCompanies(c.companies || []);
      setBranches(b.branches || []);
      setPeople((e.employees || e || []).filter((p) => p.active !== 0 && !p.is_draft));
    } catch (err) {
      onError(err);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  const listed = useMemo(() => {
    const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? people.filter((p) => words.every((w) => `${p.name} ${p.code || ''}`.toLowerCase().includes(w))) : people;
  }, [people, find]);
  const withoutPin = people.filter((p) => !pins[p.id]);

  if (STANDALONE) {
    return (
      <section className="card">
        <h2>Shared punch device</h2>
        <p className="muted small">A punch tablet needs the server - it opens a link the server answers.</p>
      </section>
    );
  }

  const showLink = (made) => {
    const full = made.url || `${window.location.origin}${made.link}`;
    setShown({ name: made.kiosk?.name || '', url: full, note: made.url ? '' : made.address_note });
  };

  const add = async (e) => {
    e.preventDefault();
    setProblem('');
    try {
      const made = await api.post('/attendance/kiosks', {
        name: form.name,
        company_id: form.company_id ? Number(form.company_id) : null,
        branch_id: form.branch_id ? Number(form.branch_id) : null,
      });
      showLink(made);
      setForm(BLANK);
      load();
    } catch (err) {
      setProblem(err.message);
    }
  };

  const give = async (ids, onlyMissing) => {
    try {
      const { given } = await api.post('/attendance/kiosk-pins', { employee_ids: ids, only_missing: onlyMissing });
      setSlips(given);
      load();
    } catch (err) {
      onError(err);
    }
  };

  const printSlips = () =>
    printReport({
      title: 'Punch PINs',
      subtitle: 'Hand each person their own slip. These PINs are not stored anywhere readable and cannot be shown again.',
      columns: [col('Name', (r) => r.name), col('Code', (r) => r.code || ''), col('PIN', (r) => r.pin)],
      rows: slips,
    });

  const branchesOf = (companyId) => branches.filter((b) => String(b.company_id) === String(companyId));

  return (
    <section className="card kiosk-setup">
      <h2>Shared punch device</h2>
      <p className="muted small">
        A tablet or phone kept at the office, for places with no punch machine. Each person taps their name, types their
        4-digit PIN and the front camera takes their photo; IN or OUT is worked out from what they already punched today.
        The photo sits beside the punch for a person to look at. A PIN can be told to a friend; the photo is what shows
        it. Tick <strong>Recognise faces</strong> on a device and people can punch by looking at it instead: the tablet
        suggests the name, the person taps to confirm, and nobody is recognised until they agree on the tablet after a
        PIN punch. Before a face is named the tablet asks the person to close and open their eyes, then to turn their
        head left or right (picked at random) - a printed photo can do neither; a video of them played on a phone
        might, so check the photo when something looks wrong. If a tablet's camera cannot see the blink, untick{' '}
        <strong>Ask for a blink</strong> on it - the head turn still stands. The tablet needs the <strong>https</strong> address, or the camera
        will not open.
      </p>

      {shown ? (
        <div className="kiosk-link">
          <span>
            Link for <strong>{shown.name}</strong> — open it on the tablet and add it to the home screen. It is shown only
            now.
          </span>
          <code>{shown.url}</code>
          <button type="button" onClick={() => navigator.clipboard?.writeText(shown.url)}>
            Copy
          </button>
          <button type="button" className="ghost" onClick={() => setShown(null)}>
            Done
          </button>
          {shown.note ? <span className="muted small">{shown.note}</span> : null}
        </div>
      ) : null}

      <form className="row" onSubmit={add}>
        <input
          placeholder="e.g. Gate tablet"
          value={form.name}
          onChange={(e) => setForm({ ...form, name: e.target.value })}
          aria-label="Device name"
        />
        <select
          value={form.company_id}
          onChange={(e) => setForm({ ...form, company_id: e.target.value, branch_id: '' })}
          aria-label="Company"
        >
          <option value="">Every company</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        {form.company_id && branchesOf(form.company_id).length ? (
          <select value={form.branch_id} onChange={(e) => setForm({ ...form, branch_id: e.target.value })} aria-label="Branch">
            <option value="">Every branch</option>
            {branchesOf(form.company_id).map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : null}
        <button type="submit" className="primary">
          Add a device
        </button>
      </form>
      {problem ? <div className="banner bad">{problem}</div> : null}

      {kiosks.length ? (
        <div className="table-wrap">
          <table className="sheet">
            <thead>
              <tr>
                <th>Device</th>
                <th>Who it offers</th>
                <th>Last used</th>
                <th>Today</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {kiosks.map((k) => (
                <tr key={k.id}>
                  <td>
                    <strong>{k.name}</strong>
                    {k.active ? null : <span className="muted small"> — switched off</span>}
                    <label className="kiosk-face-switch small">
                      <input
                        type="checkbox"
                        checked={k.face}
                        onChange={async (e) => {
                          const on = e.target.checked;
                          if (
                            !window.confirm(
                              on
                                ? `Recognise faces on ${k.name}? Nobody is recognised until they agree on the tablet, straight after punching with their PIN. A recognised person still taps "Yes, that is me", and the photo is kept with every punch.`
                                : `Stop recognising faces on ${k.name}? Everybody punches with name and PIN again. Saved faces are kept until deleted below.`
                            )
                          )
                            return;
                          try {
                            await api.patch(`/attendance/kiosks/${k.id}`, { face: on });
                            load();
                          } catch (err) {
                            onError(err);
                          }
                        }}
                      />{' '}
                      Recognise faces
                    </label>
                    {k.face ? (
                      <label className="kiosk-face-switch small">
                        <input
                          type="checkbox"
                          checked={k.blink !== false}
                          onChange={async (e) => {
                            const on = e.target.checked;
                            if (
                              !window.confirm(
                                on
                                  ? `Ask for a blink on ${k.name}? Before a face is named the person closes and opens their eyes, as well as turning their head.`
                                  : `Stop asking for a blink on ${k.name}? The head turn is still asked for. Untick this only if the tablet keeps failing to see a real blink.`
                              )
                            )
                              return;
                            try {
                              await api.patch(`/attendance/kiosks/${k.id}`, { blink: on });
                              load();
                            } catch (err) {
                              onError(err);
                            }
                          }}
                        />{' '}
                        Ask for a blink
                      </label>
                    ) : null}
                  </td>
                  <td>{[k.company_name || 'Every company', k.branch_name].filter(Boolean).join(' · ')}</td>
                  <td className="muted small">{k.last_seen_at ? seenAt(k.last_seen_at) : 'not opened yet'}</td>
                  <td className="num">{k.punches_today || 0}</td>
                  <td className="kiosk-actions">
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(`Make a new link for ${k.name}? The old link stops working at once.`)) return;
                        try {
                          showLink(await api.post(`/attendance/kiosks/${k.id}/link`));
                        } catch (err) {
                          onError(err);
                        }
                      }}
                    >
                      New link
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.patch(`/attendance/kiosks/${k.id}`, { active: !k.active });
                          load();
                        } catch (err) {
                          onError(err);
                        }
                      }}
                    >
                      {k.active ? 'Switch off' : 'Switch on'}
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={async () => {
                        if (!window.confirm(`Remove ${k.name}? Every punch it took stays on the record.`)) return;
                        try {
                          await api.del(`/attendance/kiosks/${k.id}`);
                          load();
                        } catch (err) {
                          onError(err);
                        }
                      }}
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="muted small">No device yet.</p>
      )}

      <h3>PINs</h3>
      <p className="muted small">
        {people.length - withoutPin.length} of {people.length} have a PIN. A PIN is shown once, when it is made - print the
        slips then. Making a new one for somebody replaces their old one and lifts a lock-out (5 wrong tries lock that
        person for 15 minutes).
      </p>
      <div className="row">
        <button
          type="button"
          className="primary"
          disabled={!withoutPin.length}
          onClick={() => {
            if (!window.confirm(`Give a PIN to the ${withoutPin.length} people without one? Nobody who has one is changed.`)) return;
            give(
              withoutPin.map((p) => p.id),
              true
            );
          }}
        >
          Give a PIN to everybody without one ({withoutPin.length})
        </button>
        <input type="search" placeholder="Find a person" value={find} onChange={(e) => setFind(e.target.value)} />
      </div>

      {slips ? (
        <div className="stack">
          <div className="banner">
            {slips.length
              ? `${slips.length} PIN${slips.length === 1 ? '' : 's'} made. Hand them over now - they cannot be shown again.`
              : 'Nobody needed a PIN.'}{' '}
            {slips.length ? (
              <button type="button" onClick={printSlips}>
                Print the slips
              </button>
            ) : null}{' '}
            <button type="button" className="ghost" onClick={() => setSlips(null)}>
              Done
            </button>
          </div>
          <div className="kiosk-slips">
            {slips.map((s) => (
              <div key={s.id} className="kiosk-slip">
                <b>{s.name}</b>
                <code>{s.pin}</code>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <div className="table-wrap">
        <table className="sheet">
          <thead>
            <tr>
              <th>Name</th>
              <th>PIN</th>
              <th>Face</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {listed.map((p) => {
              const has = pins[p.id];
              return (
                <tr key={p.id}>
                  <td>
                    {p.name}
                    {p.code ? <span className="muted small"> · {p.code}</span> : null}
                  </td>
                  <td>
                    {has ? (has.locked ? <span className="warn-text">locked - wrong PINs</span> : 'set') : <span className="muted">none</span>}
                  </td>
                  <td>
                    {faces[p.id] ? (
                      <>
                        saved{' '}
                        <button
                          type="button"
                          className="ghost"
                          onClick={async () => {
                            if (!window.confirm(`Delete ${p.name}'s saved face? They punch with name and PIN until they agree again on the tablet.`)) return;
                            try {
                              await api.del(`/attendance/kiosk-faces/${p.id}`);
                              load();
                            } catch (err) {
                              onError(err);
                            }
                          }}
                        >
                          Delete
                        </button>
                      </>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td className="kiosk-actions">
                    <button
                      type="button"
                      onClick={() => {
                        if (has && !window.confirm(`Give ${p.name} a new PIN? Their old one stops working.`)) return;
                        give([p.id], false);
                      }}
                    >
                      {has ? 'New PIN' : 'Give a PIN'}
                    </button>
                    {has ? (
                      <button
                        type="button"
                        className="ghost"
                        onClick={async () => {
                          if (!window.confirm(`Take ${p.name}'s PIN away? They cannot punch on the device until given a new one.`)) return;
                          try {
                            await api.del(`/attendance/kiosk-pins/${p.id}`);
                            load();
                          } catch (err) {
                            onError(err);
                          }
                        }}
                      >
                        Remove
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
