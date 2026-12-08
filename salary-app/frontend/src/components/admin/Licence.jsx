import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { LICENCE_RULES, supplierDetails } from '../../../../shared/licence.js';

/**
 * Admin → Licence (v2.62.0). Where the install stands, the code to quote when
 * asking for a key, and the box the key goes into.
 *
 * Nothing here decides anything: the server checks the key's signature and
 * refuses one made for another install or already out of date, by name.
 */
const MODE_WORDS = {
  own: 'Own copy - no licence needed',
  licensed: 'Licensed',
  expiring: 'Licensed - ending soon',
  grace: 'Licence ended - in the grace period',
  expired: 'Licence ended - read-only',
  trial: 'Trial',
  trial_over: 'Trial ended - read-only',
};

export default function Licence({ onError, onChanged }) {
  const [now, setNow] = useState(null);
  const [key, setKey] = useState('');
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [sentCopied, setSentCopied] = useState(false);

  const load = async () => {
    try {
      setNow(await api.get('/auth/licence'));
    } catch (err) {
      onError?.(err);
    }
  };
  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const enter = async () => {
    setBusy(true);
    setSaid('');
    try {
      const fresh = await api.put('/auth/licence', { key });
      setNow(fresh);
      setKey('');
      setSaid(`Key accepted - licensed to ${fresh.licence?.client} until ${fresh.licence?.expires_on}.`);
      onChanged?.();
    } catch (err) {
      setSaid(err.message);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(now.install_code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // A browser that will not copy still shows the code to read out.
    }
  };

  // The whole block, so the supplier's Licence Maker reads it back without
  // anybody retyping an install code off a phone screen (v2.63.0).
  const copyDetails = async () => {
    try {
      await navigator.clipboard.writeText(supplierDetails(now));
      setSentCopied(true);
      setTimeout(() => setSentCopied(false), 1500);
    } catch {
      // The block is on screen to select by hand.
    }
  };

  if (!now) return <section className="card"><p className="muted">Loading…</p></section>;

  const l = now.licence;
  return (
    <section className="card licence-panel">
      <h2>Licence</h2>
      <p className={`banner${now.level === 'bad' ? ' bad' : now.level ? '' : ' good'}`}>
        <b>{MODE_WORDS[now.mode] || now.mode}.</b> {now.message}
      </p>

      {now.mode === 'own' ? (
        <p className="muted">
          This install was running before licences existed, so it is the owner's own copy and is never limited.
        </p>
      ) : (
        <>
          <dl className="licence-facts">
            <dt>Install code</dt>
            <dd>
              <code className="licence-code">{now.install_code || '—'}</code>{' '}
              {now.install_code ? (
                <button className="ghost" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
              ) : null}
              <span className="muted small"> Quote this when asking for a key; a key made for it works on this install only.</span>
            </dd>
            {l ? (
              <>
                <dt>Licensed to</dt>
                <dd>{l.client}</dd>
                <dt>Until</dt>
                <dd>
                  {l.expires_on}
                  {now.days_left >= 0 ? <span className="muted"> · {now.days_left} days left</span> : null}
                </dd>
                <dt>People on the payroll</dt>
                <dd>
                  {now.headcount}
                  {l.max_employees ? ` of ${l.max_employees} allowed` : ' (no limit)'}
                  {l.max_employees && now.headcount >= l.max_employees ? (
                    <span className="warn-text"> - at the limit: nobody more can be added until somebody leaves or the limit is raised.</span>
                  ) : null}
                </dd>
              </>
            ) : (
              <>
                <dt>Trial ends</dt>
                <dd>{now.ends_on}</dd>
                <dt>People on the payroll</dt>
                <dd>{now.headcount} (no limit during the trial)</dd>
              </>
            )}
          </dl>
          {now.key_on_file_rejected ? (
            <p className="warn-text">
              A key is on file but it no longer checks out, so it is being ignored. Enter the key again.
            </p>
          ) : null}

          <h3>Details for your supplier</h3>
          <p className="muted small">
            Send this to whoever issues your keys - for a new key, a renewal or a bigger staff limit. It carries no
            password, no key and nobody's salary.
          </p>
          <pre className="licence-details">{supplierDetails(now)}</pre>
          <div className="setup-inline">
            <button className="ghost" onClick={copyDetails}>{sentCopied ? 'Copied' : 'Copy details for your supplier'}</button>
          </div>

          <h3>Enter a {l ? 'new ' : ''}key</h3>
          <textarea
            className="licence-key"
            rows={3}
            placeholder="HRMS1.…"
            value={key}
            onChange={(e) => setKey(e.target.value)}
          />
          <div className="setup-inline">
            <button disabled={busy || !key.trim()} onClick={enter}>Use this key</button>
            {said ? <span className="muted">{said}</span> : null}
          </div>

          <details className="fold">
            <summary>What happens when it ends</summary>
            <ul className="small">
              <li>A banner from {LICENCE_RULES.warnBeforeDays} days before the end date.</li>
              <li>After it, {LICENCE_RULES.graceDays} days of grace in which everything still works.</li>
              <li>
                Then read-only: everything can still be seen, printed and exported, sign-in works and punches are still
                collected - only new entries and changes stop, until a new key is entered here. No data is ever removed.
              </li>
              <li>A new install runs a {LICENCE_RULES.trialDays}-day trial, then goes read-only the same way.</li>
              <li>A key with a staff limit only refuses adding somebody new; nobody already on the payroll is touched.</li>
            </ul>
            <p className="muted small">
              This software runs on your own computer, so the licence is a statement of terms rather than a lock.
            </p>
          </details>
        </>
      )}
    </section>
  );
}
