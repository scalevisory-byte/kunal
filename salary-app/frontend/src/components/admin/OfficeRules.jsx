import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { todayIso } from '../../../../shared/today.js';
import { FIXED_RULES, OFFICE_RULES } from '../../../../shared/officeRules.js';
import { POLICY_CHOICES } from '../../../../shared/lateEarly.js';
import { OT_RATES, otRate } from '../../../../shared/calc.js';

/**
 * Every rule this office runs on, in one place (shared/officeRules.js).
 *
 * ONE STORE: each switch calls the very route its own screen calls, so this
 * panel and that screen cannot disagree. A switch that moves pay asks first.
 */
export default function OfficeRules({ onGo, onError }) {
  const [state, setState] = useState({});
  const [policy, setPolicy] = useState('');
  const [busy, setBusy] = useState('');
  const [latest, setLatest] = useState(null);

  const load = useCallback(async () => {
    const out = {};
    await Promise.all(
      OFFICE_RULES.map(async (r) => {
        try {
          out[r.key] = await api.get(r.read);
        } catch {
          out[r.key] = null;
        }
      })
    );
    setState(out);
    try {
      setPolicy((await api.get('/auth/new-month-policy')).policy);
    } catch {
      setPolicy('');
    }
    /* Overtime's rate is held on the month, and a new month carries it from
       the one before - so it is set on the newest month still open. */
    try {
      const list = await api.get('/periods');
      const periods = (list.periods || list || []).filter((p) => !p.locked);
      periods.sort((a, b) => b.year * 12 + b.month - (a.year * 12 + a.month));
      setLatest(periods[0] || null);
    } catch {
      setLatest(null);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const flip = async (rule) => {
    const now = rule.on(state[rule.key]);
    const words = now ? 'Switch off' : 'Switch on';
    if (!window.confirm(`${words}: ${rule.label}?${rule.money ? '\n\nThis decides what people are paid.' : ''}`)) return;
    setBusy(rule.key);
    try {
      const current = state[rule.key]?.rule;
      await api.put(rule.write.path, rule.write.body(!now, todayIso(), current));
      await load();
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
    }
  };

  const choose = async (next) => {
    setBusy('policy');
    try {
      setPolicy((await api.put('/auth/new-month-policy', { policy: next })).policy);
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
    }
  };

  const chooseRate = async (rate) => {
    if (!latest) return;
    if (!window.confirm(`Pay overtime at ${rate}\u00d7 from ${latest.label}?\n\nThis decides what people are paid. Hours short are still deducted at the ordinary rate.`)) return;
    setBusy('ot_rate');
    try {
      setLatest(await api.patch(`/periods/${latest.id}`, { ot_rate: rate }));
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="card">
      <h3>Office rules</h3>
      <p className="muted small">
        What this office runs on. A new install starts with every one of these off; each switch is the
        same one its own screen has, so changing it here or there is the same change.
      </p>
      <table className="sheet wide office-rules">
        <thead>
          <tr>
            <th>Rule</th>
            <th>What it does</th>
            <th>Now</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {OFFICE_RULES.map((r) => {
            const known = state[r.key] !== undefined && state[r.key] !== null;
            const on = known && r.on(state[r.key]);
            return (
              <tr key={r.key}>
                <td>
                  <strong>{r.label}</strong>
                  {r.money ? <span className="muted small"> · moves pay</span> : null}
                </td>
                <td className="muted small">{r.what}</td>
                <td>{known ? (on ? <b>On</b> : 'Off') : <span className="muted">—</span>}</td>
                <td className="right">
                  <button className="ghost" disabled={!known || busy === r.key} onClick={() => flip(r)}>
                    {on ? 'Switch off' : 'Switch on'}
                  </button>
                  {onGo ? (
                    <>
                      {' '}
                      <button className="link" onClick={() => onGo(...r.open)}>Open →</button>
                    </>
                  ) : null}
                </td>
              </tr>
            );
          })}
          <tr>
            <td>
              <strong>Overtime is paid at</strong>
              <span className="muted small"> · moves pay</span>
            </td>
            <td className="muted small">
              {latest
                ? `Set on ${latest.label}; every later month starts from it. Only overtime paid is multiplied — hours short come off at the ordinary rate.`
                : 'Open the first month, then set it here.'}
            </td>
            <td colSpan={2}>
              <select
                value={String(otRate(latest))}
                disabled={!latest || busy === 'ot_rate'}
                onChange={(e) => chooseRate(Number(e.target.value))}
              >
                {OT_RATES.map((r) => (
                  <option key={r} value={String(r)}>
                    {r === 1 ? 'Ordinary rate (1\u00d7)' : r === 2 ? 'Double (2\u00d7)' : `${r}\u00d7`}
                  </option>
                ))}
              </select>
            </td>
          </tr>
          <tr>
            <td><strong>Hours rule a new month opens on</strong></td>
            <td className="muted small">A month already open keeps its own — change that one in Settings.</td>
            <td colSpan={2}>
              <select value={policy} disabled={!policy || busy === 'policy'} onChange={(e) => choose(e.target.value)}>
                {POLICY_CHOICES.map((c) => (
                  <option key={c.key} value={c.key}>{c.label}</option>
                ))}
              </select>
            </td>
          </tr>
        </tbody>
      </table>
      <h3>Fixed, not a switch</h3>
      <ul className="muted small">
        {FIXED_RULES.map((t) => <li key={t}>{t}</li>)}
      </ul>
    </div>
  );
}
