import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { BULK_FIELDS, NOT_IN_BULK, bulkFieldLabel } from '../../../../shared/assetBulk.js';
import { todayIso } from '../../../../shared/today.js';
import AssetTransfers from './AssetTransfers.jsx';

/**
 * BULK UPDATE, ASSIGN, TRANSFER AND VERIFY - on the TICKED rows (v2.56.0).
 *
 * Every one goes in two presses: Check asks the server what it WOULD do
 * (`dry_run`) and lists it - what changes, what is skipped and why - and only
 * then does the button carry the count and do it. That list IS the
 * confirmation, and it is worked out by the same rules the server then
 * follows (shared/assetBulk.js), so the two cannot disagree.
 *
 * Transfer is not done here: it opens the branch-transfer form with the
 * ticked assets already on the slip, because a move is a numbered slip and a
 * second way of moving things would be a move with no slip behind it.
 */
const TITLES = {
  update: 'Bulk update',
  assign: 'Assign to somebody',
  transfer: 'Transfer to a branch or place',
  verify: 'Record in a stock take',
};

const names = (list, n = 6) =>
  list.slice(0, n).map((a) => a.code || a.label).join(', ') + (list.length > n ? ` and ${list.length - n} more` : '');

export default function AssetBulk({ mode, assets = [], employees = [], branches = [], onClose, onDone, onError }) {
  const ids = assets.map((a) => a.id);
  const [patch, setPatch] = useState({});
  const [who, setWho] = useState({ employee_id: '', issued_on: todayIso(), note: '' });
  const [round, setRound] = useState({ round: '', found: true, note: '' });
  const [rounds, setRounds] = useState([]);
  const [plan, setPlan] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [said, setSaid] = useState('');

  useEffect(() => {
    if (mode !== 'verify') return;
    api
      .get('/people/rounds')
      .then((r) => setRounds(r.rounds || []))
      .catch(() => setRounds([]));
  }, [mode]);

  // Anything typed after a Check makes that Check stale - the button goes back to Check.
  useEffect(() => setPlan(null), [patch, who, round]);

  const path = { update: 'update', assign: 'issue', verify: 'verify' }[mode];
  const body = () =>
    mode === 'update'
      ? { ids, patch }
      : mode === 'assign'
        ? { ids, ...who, employee_id: Number(who.employee_id) || null }
        : { ids, ...round };

  const run = async (dry) => {
    setProblem('');
    setBusy(true);
    try {
      const r = await api.post(`/people/assets/bulk/${path}`, { ...body(), dry_run: dry });
      if (dry) setPlan(r);
      else {
        const done =
          mode === 'update' ? `${r.changed} updated` : mode === 'assign' ? `${r.issued} given to ${r.employee?.name}` : `${r.recorded} recorded in ${r.round}`;
        setSaid(`Done — ${done}.`);
        onDone?.(done);
      }
    } catch (err) {
      setProblem(err.message);
    } finally {
      setBusy(false);
    }
  };

  const doing = !plan ? 0 : mode === 'update' ? plan.change.length : mode === 'assign' ? plan.issue.length : plan.check.length;
  const skipped = !plan
    ? []
    : [
        ...(plan.gone || []),
        ...(plan.skip || []),
        ...(plan.missing || []),
      ];

  return (
    <div className="modal-backdrop wd-over" onClick={onClose}>
      <div className="modal wd-modal bulk-modal" role="dialog" aria-label={TITLES[mode]} onClick={(e) => e.stopPropagation()}>
        <div className="rr-head">
          <h3>
            {TITLES[mode]} <span className="muted small">— {assets.length} ticked</span>
          </h3>
          <button className="link" onClick={onClose}>Close</button>
        </div>

        {mode === 'transfer' ? (
          <AssetTransfers assets={assets} branches={branches} preset={assets} onError={onError} onDone={() => onDone?.('transfer sent')} />
        ) : said ? (
          <p className="bulk-done">{said}</p>
        ) : (
          <>
            {mode === 'update' && (
              <>
                <p className="muted small">
                  Fill in only what should change. A box left blank leaves that field as it is on every ticked asset —
                  nothing is blanked in bulk.
                </p>
                <div className="vf-grid">
                  {BULK_FIELDS.map(([key, label, type]) => (
                    <label key={key} className="vf-field">
                      <span className="vf-label">{label}</span>
                      <input
                        type={type === 'date' ? 'date' : 'text'}
                        value={patch[key] || ''}
                        onChange={(e) => setPatch((p) => ({ ...p, [key]: e.target.value }))}
                      />
                    </label>
                  ))}
                </div>
                <p className="muted small bulk-not">
                  Not here, on purpose: {NOT_IN_BULK.map(([what, why]) => `${what} (${why})`).join('; ')}.
                </p>
              </>
            )}

            {mode === 'assign' && (
              <div className="vf-grid">
                <label className="vf-field wide">
                  <span className="vf-label">Give them to <b>*</b></span>
                  <select value={who.employee_id} onChange={(e) => setWho({ ...who, employee_id: e.target.value })}>
                    <option value="">Pick somebody…</option>
                    {[...employees]
                      .filter((e) => e.active !== 0 && e.active !== false)
                      .sort((a, b) => String(a.name).localeCompare(String(b.name)))
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.name}{e.code ? ` (${e.code})` : ''}
                        </option>
                      ))}
                  </select>
                </label>
                <label className="vf-field">
                  <span className="vf-label">Issued on</span>
                  <input type="date" value={who.issued_on} onChange={(e) => setWho({ ...who, issued_on: e.target.value })} />
                </label>
                <label className="vf-field">
                  <span className="vf-label">Note</span>
                  <input value={who.note} onChange={(e) => setWho({ ...who, note: e.target.value })} placeholder="e.g. new joiner kit" />
                </label>
              </div>
            )}

            {mode === 'verify' && (
              <div className="vf-grid">
                <label className="vf-field wide">
                  <span className="vf-label">Which stock take <b>*</b></span>
                  <input list="bulk-rounds" value={round.round} onChange={(e) => setRound({ ...round, round: e.target.value })} placeholder="e.g. March 2027 audit" />
                  <datalist id="bulk-rounds">{rounds.map((r) => <option key={r.round} value={r.round} />)}</datalist>
                </label>
                <label className="vf-field">
                  <span className="vf-label">Verdict</span>
                  <select value={round.found ? 'yes' : 'no'} onChange={(e) => setRound({ ...round, found: e.target.value === 'yes' })}>
                    <option value="yes">Seen — found</option>
                    <option value="no">Looked for — not found</option>
                  </select>
                </label>
                <label className="vf-field">
                  <span className="vf-label">Note</span>
                  <input value={round.note} onChange={(e) => setRound({ ...round, note: e.target.value })} />
                </label>
              </div>
            )}

            {plan && (
              <div className="bulk-plan">
                <p>
                  <b>{doing}</b>{' '}
                  {mode === 'update'
                    ? `will change: ${plan.keys.map(bulkFieldLabel).join(', ')}`
                    : mode === 'assign'
                      ? `will be given to ${plan.employee?.name}`
                      : `will be recorded as ${plan.found ? 'found' : 'not found'} in “${plan.round}”`}
                  {doing ? ` — ${names(mode === 'update' ? plan.change : mode === 'assign' ? plan.issue : plan.check)}` : ''}.
                </p>
                {mode === 'update' && plan.same.length > 0 && (
                  <p className="muted small">{plan.same.length} already read that way and are left alone.</p>
                )}
                {mode === 'assign' && plan.already.length > 0 && (
                  <p className="muted small">{plan.already.length} are already with them.</p>
                )}
                {skipped.length > 0 && (
                  <details className="bulk-skip" open={skipped.length <= 5}>
                    <summary>{skipped.length} will be left alone, and why</summary>
                    <ul>
                      {skipped.map((s) => (
                        <li key={s.id}>
                          <b>{s.code || s.label || `#${s.id}`}</b> — {s.why}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            )}

            {problem && <p className="error">{problem}</p>}
            <div className="row">
              {!plan ? (
                <button className="primary" disabled={busy} onClick={() => run(true)}>
                  Check what it would do
                </button>
              ) : (
                <button className="primary" disabled={busy || !doing} onClick={() => run(false)}>
                  {doing ? `Yes — do it to ${doing}` : 'Nothing to do'}
                </button>
              )}
              <button className="ghost" onClick={onClose}>Cancel</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
