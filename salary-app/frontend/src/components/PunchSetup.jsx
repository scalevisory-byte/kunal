import { useCallback, useEffect, useState } from 'react';
import { api, STANDALONE } from '../api.js';

/**
 * PUNCHING SETUP - how staff punch, and where a punch counts.
 *
 * It lived under Reports -> Attendance corrections and approvals, beside the
 * queue of requests, and Dinesh asked the obvious question: "ye configuration
 * reports me kyu, attendance ki setting me hona chahiye na". A switch that
 * decides whether eighty people can punch at all is not a report. So it is a
 * fold on the Attendance tab now, together with the punch machines; the
 * Reports screen keeps the requests and the punch log, which are records.
 *
 * Three settings, each owned by this screen alone:
 *   - phone punching on or off (settings.punch_enabled),
 *   - a photo required with a phone punch (settings.punch_photo),
 *   - the office locations a punch is measured against.
 */
export default function PunchSetup({ onError }) {
  const BLANK_OFFICE = { name: '', lat: '', lng: '', radius_m: 200, company_id: '', branch_id: '' };
  const [offices, setOffices] = useState([]);
  const [office, setOffice] = useState(BLANK_OFFICE);
  const [companies, setCompanies] = useState([]);
  const [branches, setBranches] = useState([]);
  const [photoRule, setPhotoRule] = useState(null);
  const [punchOn, setPunchOn] = useState(null);

  const load = useCallback(async () => {
    if (STANDALONE) return;
    try {
      const [o, c, b, rule, on] = await Promise.all([
        api.get('/attendance/offices?all=true'),
        api.get('/companies'),
        api.get('/companies/branches'),
        api.get('/attendance/punch-photo-rule'),
        api.get('/attendance/punch-switch'),
      ]);
      setOffices(o.offices);
      setCompanies(c.companies || []);
      setBranches(b.branches || []);
      setPhotoRule(rule);
      setPunchOn(on);
    } catch (err) {
      onError(err);
    }
  }, [onError]);

  useEffect(() => {
    load();
  }, [load]);

  if (STANDALONE) {
    return (
      <section className="card">
        <h2>Phone punching</h2>
        <p className="muted small">
          Punching from a phone needs the server - an employee has to be able to reach a link,
          which a file on your laptop cannot offer.
        </p>
      </section>
    );
  }

  return (
    <section className="card punch-setup">
      <h2>Phone punching</h2>
      {punchOn ? (
        <div className="banner punch-photo-rule">
          <label>
            <input
              type="checkbox"
              checked={punchOn.on}
              onChange={async (e) => {
                const on = e.target.checked;
                if (
                  !window.confirm(
                    on
                      ? 'Let staff punch IN and OUT from their own phone? A Punch IN card appears at the top of every staff login and on their punch links.'
                      : 'Stop punching from phones? The Punch IN card disappears from every staff login; the readers keep working.'
                  )
                )
                  return;
                try {
                  setPunchOn(await api.put('/attendance/punch-switch', { on }));
                } catch (err) {
                  onError(err);
                }
              }}
            />{' '}
            <strong>Staff can punch from their phone</strong>
          </label>
          <span className="muted small">
            {' '}
            {punchOn.on
              ? '— the Punch IN card is at the top of every staff login.'
              : '— switched off, so the Punch IN card does not appear on anybody\u2019s page.'}
          </span>
        </div>
      ) : null}
      {photoRule ? (
        <div className="banner punch-photo-rule">
          <label>
            <input
              type="checkbox"
              checked={photoRule.required}
              onChange={async (e) => {
                const required = e.target.checked;
                if (
                  !window.confirm(
                    required
                      ? 'Require a photo with every phone punch? Somebody whose camera will not open cannot punch, and the office types their time instead.'
                      : 'Let phone punches go through without a photo?'
                  )
                )
                  return;
                try {
                  setPhotoRule(await api.put('/attendance/punch-photo-rule', { required }));
                } catch (err) {
                  onError(err);
                }
              }}
            />{' '}
            <strong>A photo is needed to punch from a phone</strong>
          </label>
          <span className="muted small">
            {' '}
            — taken live with the front camera, kept {photoRule.keep_days} days, then removed (the
            punch itself stays). A phone punch is not checked against the face; the office looks (only the shared punch tablet below can recognise faces).
          </span>
        </div>
      ) : null}
      <h3>Where a punch counts</h3>
      <p className="muted small">
        Somebody in a branch is measured against <strong>their branch&apos;s</strong> locations;
        a branch with none set yet falls back to the company&apos;s. A punch is measured against
        the nearest of these. One outside the circle is
        <strong> recorded and flagged, never refused</strong> — refusing it would leave
        somebody genuinely at a client&apos;s office with no attendance at all.
      </p>
      {offices.length ? (
        <div className="lines">
          {offices.map((o) => (
            <div key={o.id}>
              <span className="what">
                <strong>{o.name}</strong>
                <span className="muted small">
                  {' '}
                  — {o.lat.toFixed(5)}, {o.lng.toFixed(5)} · within {o.radius_m} m
                  {o.company_name ? ` · ${o.company_name}` : ' · all companies'}
                  {o.branch_name ? ` · ${o.branch_name} branch only` : ''}
                </span>
              </span>
              <button
                className="tiny danger"
                onClick={async () => {
                  if (!window.confirm(`Remove ${o.name}?`)) return;
                  try {
                    await api.del(`/attendance/offices/${o.id}`);
                    await load();
                  } catch (err) {
                    onError(err);
                  }
                }}
              >
                Remove
              </button>
            </div>
          ))}
        </div>
      ) : (
        <p className="muted small">
          No office location set, so a punch can be recorded but not placed.
        </p>
      )}

      <form
        className="row"
        style={{ marginTop: '0.7rem' }}
        onSubmit={async (e) => {
          e.preventDefault();
          try {
            await api.post('/attendance/offices', {
              ...office,
              company_id: Number(office.company_id) || null,
              branch_id: Number(office.branch_id) || null,
              lat: Number(office.lat),
              lng: Number(office.lng),
              radius_m: Number(office.radius_m) || 200,
            });
            setOffice(BLANK_OFFICE);
            await load();
          } catch (err) {
            onError(err);
          }
        }}
      >
        <input
          placeholder="Office name"
          required
          value={office.name}
          onChange={(e) => setOffice({ ...office, name: e.target.value })}
        />
        <input
          placeholder="Latitude"
          required
          value={office.lat}
          onChange={(e) => setOffice({ ...office, lat: e.target.value })}
        />
        <input
          placeholder="Longitude"
          required
          value={office.lng}
          onChange={(e) => setOffice({ ...office, lng: e.target.value })}
        />
        <input
          type="number"
          style={{ width: '6rem' }}
          title="How far from this point, in metres, still counts as being there"
          value={office.radius_m}
          onChange={(e) => setOffice({ ...office, radius_m: e.target.value })}
        />
        <select
          aria-label="Company"
          value={office.company_id}
          onChange={(e) => setOffice({ ...office, company_id: e.target.value, branch_id: '' })}
        >
          <option value="">All companies</option>
          {companies.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
        <select
          aria-label="Branch"
          value={office.branch_id}
          disabled={!office.company_id}
          title={office.company_id ? '' : 'Pick the company first'}
          onChange={(e) => setOffice({ ...office, branch_id: e.target.value })}
        >
          <option value="">Whole company</option>
          {branches
            .filter((b) => String(b.company_id) === String(office.company_id))
            .map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
        </select>
        <button className="primary" type="submit">
          Add
        </button>
        <button
          type="button"
          onClick={() =>
            navigator.geolocation?.getCurrentPosition((pos) =>
              setOffice({
                ...office,
                lat: pos.coords.latitude.toFixed(6),
                lng: pos.coords.longitude.toFixed(6),
              })
            )
          }
        >
          Use where I am
        </button>
      </form>
    </section>
  );
}
