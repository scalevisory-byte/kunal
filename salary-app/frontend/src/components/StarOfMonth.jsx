import { useEffect, useState } from 'react';
import { STANDALONE, api } from '../api.js';
import { MONTHS } from '../format.js';
import { Avatar } from './EmployeePhoto.jsx';

/**
 * EMPLOYEE OF THE MONTH (v2.57.52) - Dinesh: "employee of the month full month
 * photo ke saath sabko dikhna chahiye".
 *
 * One component, both sides, so the office and the staff see the same card:
 *   - staff (`staff`): reads /me/star - who, their post, the reason, and the
 *     photograph through a route that can only serve this month's star;
 *   - office: reads /people/star and, for a login that may change things,
 *     chooses or changes this month's - right here, where it is shown.
 * It stays up for the whole calendar month. The app never picks: who earned
 * it is a judgement, not a count.
 */
const monthName = (ym) => {
  const [y, m] = String(ym || '').split('-').map(Number);
  return y && m ? `${MONTHS[m - 1]} ${y}` : '';
};

export default function StarOfMonth({ staff = false, employees = [], mayChoose = false, onError }) {
  const [data, setData] = useState(null);
  const [choosing, setChoosing] = useState(false);
  const [pick, setPick] = useState({ employee_id: '', reason: '' });
  const [busy, setBusy] = useState(false);

  const load = () =>
    api
      .get(staff ? '/me/star' : '/people/star')
      .then((got) => setData(got))
      .catch(() => setData({ star: null }));
  useEffect(() => {
    if (STANDALONE) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [staff]);

  if (STANDALONE || !data) return null;
  const star = data.star;
  const month = data.month || star?.month;
  if (!star && (staff || !mayChoose)) return null;

  const save = async () => {
    setBusy(true);
    try {
      await api.put(`/people/star/${month}`, pick);
      setChoosing(false);
      await load();
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm(`Take ${star.name} off as employee of the month?`)) return;
    await api.del(`/people/star/${month}`).catch((err) => onError?.(err));
    load();
  };

  const photo = star?.has_photo ? (staff ? '/api/me/star/photo' : `/api/employees/${star.employee_id}/photo`) : '';

  return (
    <section className="card star-card">
      <div className="star-head">
        <span className="star-badge" aria-hidden="true">&#127942;</span>
        <h3>Employee of the month{month ? ` — ${monthName(month)}` : ''}</h3>
        {!staff && mayChoose && star && !choosing && (
          <span className="star-acts">
            <button className="ghost tiny" onClick={() => { setPick({ employee_id: star.employee_id, reason: star.reason || '' }); setChoosing(true); }}>change</button>
            <button className="ghost tiny" onClick={remove}>remove</button>
          </span>
        )}
      </div>

      {star && !choosing ? (
        <div className="star-body">
          <Avatar employee={{ name: star.name }} size="xl" src={photo} />
          <div>
            <strong className="star-name">{star.name}</strong>
            <p className="muted small">{[star.designation, star.department, star.company_name].filter(Boolean).join(' · ')}</p>
            {star.reason ? <p className="star-reason">&ldquo;{star.reason}&rdquo;</p> : null}
            {!star.has_photo && !staff && (
              <p className="muted small">No photograph on their record yet — add one from their Employees record and it shows here.</p>
            )}
          </div>
        </div>
      ) : (
        <div className="star-choose">
          <p className="muted small">
            Nobody chosen for {monthName(month)} yet. Whoever you pick shows here and on every staff login, with their
            photograph, for the whole month.
          </p>
          <div className="button-row">
            <select value={pick.employee_id} onChange={(e) => setPick({ ...pick, employee_id: e.target.value })} aria-label="Employee of the month">
              <option value="">Choose who…</option>
              {employees.filter((e) => e.active !== 0 && !e.is_draft).map((e) => (
                <option key={e.id} value={e.id}>{e.name}{e.designation ? ` — ${e.designation}` : ''}</option>
              ))}
            </select>
            <input
              value={pick.reason}
              onChange={(e) => setPick({ ...pick, reason: e.target.value })}
              placeholder="Why - e.g. highest bookings, full attendance"
              aria-label="Why"
              style={{ minWidth: '16rem' }}
            />
            <button className="primary" disabled={busy || !pick.employee_id} onClick={save}>Save</button>
            {choosing && <button className="ghost" onClick={() => setChoosing(false)}>Cancel</button>}
          </div>
        </div>
      )}
    </section>
  );
}
