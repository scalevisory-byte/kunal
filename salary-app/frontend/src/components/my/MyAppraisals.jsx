import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { rupees } from '../../format.js';
import { appraisalKindLabel } from '../../../../shared/appraisal.js';

/**
 * MY APPRAISALS (v2.57.52). Dinesh: "employee login me appraisal show nahi ho
 * raha he / appraisal ka bhi option hona chahiye".
 *
 * Only what the office has GIVEN (applied) - a draft can still change, and is
 * not theirs to read yet. Newest first. The money line appears only where the
 * appraisal changed the salary; Good work or Target achieved is shown as what
 * it is, with no figures. Laid out like My record, which sits beside it.
 */
export default function MyAppraisals({ onError }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    api
      .get('/me/appraisals')
      .then((got) => setRows(got.appraisals || []))
      .catch((err) => {
        onError?.(err);
        setRows([]);
      });
  }, []);

  if (rows === null) return <p className="muted small">Loading your appraisals…</p>;
  const latest = rows.find((r) => r.increment > 0);

  return (
    <div className="my-rec">
      <div className="my-cards">
        <article className="my-card tone-ok">
          <header><span className="my-ico">&#127942;</span><h3>Appraisals</h3></header>
          <strong className="my-big">{rows.length}</strong>
          <p className="muted small">{rows.length ? 'given to you' : 'none given yet'}</p>
        </article>
        <article className="my-card">
          <header><span className="my-ico">&#8377;</span><h3>Last increment</h3></header>
          <strong className="my-big">{latest ? `+₹${rupees(latest.increment)}` : '—'}</strong>
          <p className="muted small">
            {latest
              ? `${latest.increment_pct !== null ? `${latest.increment_pct}% · ` : ''}from ${latest.effective_from || latest.given_on}`
              : 'no increment on record'}
          </p>
        </article>
      </div>

      <section className="card">
        <h3>My appraisals</h3>
        {rows.length ? (
          <ul className="plain-list my-rec-list">
            {rows.map((r) => (
              <li key={r.id} className="my-rec-item good">
                <div className="my-rec-when">{r.given_on}</div>
                <div className="my-rec-what">
                  <strong>{appraisalKindLabel(r.kind) || 'Appraisal'}</strong>
                  {r.cycle ? <span className="pill small">{r.cycle}</span> : null}
                  {r.rating ? <span className="pill small">Rating: {r.rating}</span> : null}
                  {r.increment > 0 ? (
                    <p className="small">
                      ₹{rupees(r.from_salary)} → <b>₹{rupees(r.to_salary)}</b> a month (+₹{rupees(r.increment)}
                      {r.increment_pct !== null ? `, ${r.increment_pct}%` : ''})
                      {r.effective_from ? ` from ${r.effective_from}` : ''}
                    </p>
                  ) : null}
                  {r.summary ? <p className="small">{r.summary}</p> : null}
                  {r.reviewed_by ? <p className="muted small">Reviewed by {r.reviewed_by}</p> : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty fo-empty">
            Nothing yet. An appraisal appears here once the office gives it to you.
          </p>
        )}
      </section>
    </div>
  );
}
