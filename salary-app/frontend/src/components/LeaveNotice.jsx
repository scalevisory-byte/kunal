import { useEffect, useState } from 'react';
import { STANDALONE, api } from '../api.js';
import { DEFAULT_NOTICE_RULE, describeNoticeRule, normaliseNoticeRule } from '../../../shared/leaveNotice.js';

/**
 * LEAVE NOTICE (v2.50.0) — the contract's "Leave Request Timeline".
 *
 * 1 day off asked for 2 working days ahead, 2 days 3 ahead, 3 or more 7
 * ahead. Worked out from the day the request was raised, every time it is
 * read; the office queue, the manager's page and the employee's own form all
 * say "short notice" beside it. By default it is a flag, not a refusal.
 */
export default function LeaveNotice() {
  const [rule, setRule] = useState(null);
  const [draft, setDraft] = useState(null);
  const [said, setSaid] = useState('');

  useEffect(() => {
    if (STANDALONE) return;
    api
      .get('/leave/notice')
      .then((got) => {
        setRule(got.rule);
        setDraft(got.rule);
      })
      .catch((err) => setSaid(err.message));
  }, []);

  if (STANDALONE) {
    return (
      <div className="card narrow">
        <h3>Leave notice</h3>
        <p className="muted">Leave applications come from staff logins, which need the server, so there is nothing here to check notice against.</p>
      </div>
    );
  }
  if (!draft) return <p className="muted">Loading…</p>;

  const set = (patch) => setDraft(normaliseNoticeRule({ ...draft, ...patch }));
  const setStep = (i, patch) => set({ steps: draft.steps.map((s, k) => (k === i ? { ...s, ...patch } : s)) });
  const save = async () => {
    setSaid('');
    try {
      const got = await api.put('/leave/notice', draft);
      setRule(got.rule);
      setDraft(got.rule);
      setSaid('Saved.');
    } catch (err) {
      setSaid(err.message);
    }
  };
  const changed = JSON.stringify(rule) !== JSON.stringify(draft);

  return (
    <div className="card narrow">
      <h3>Leave notice</h3>
      <p className="muted small">
        From the employment contract&rsquo;s leave request timeline. Notice is counted in working days, from
        the day the request was raised up to the day before the leave starts &mdash; asking on Monday for
        Wednesday is 2 working days. The person&rsquo;s weekly off is not a working day.
      </p>
      <p><b>{describeNoticeRule(draft)}</b></p>
      <div className="stack-tight">
        <label className="lnt-check">
          <input type="checkbox" checked={draft.on} onChange={(e) => set({ on: e.target.checked })} /> Check notice on leave applications
        </label>
        {draft.steps.map((s, i) => (
          <div className="row" key={i}>
            <label className="inline-num">
              Leave of {i === draft.steps.length - 1 ? 'at least' : ''}
              <input type="number" min="1" value={s.days} onChange={(e) => setStep(i, { days: e.target.value })} />
              day{s.days === 1 ? '' : 's'}
            </label>
            <label className="inline-num">
              needs
              <input type="number" min="0" value={s.notice} onChange={(e) => setStep(i, { notice: e.target.value })} />
              working days ahead
            </label>
          </div>
        ))}
        <label className="inline-num">
          Short notice is
          <select value={draft.mode} onChange={(e) => set({ mode: e.target.value })}>
            <option value="warn">flagged, and still sent</option>
            <option value="refuse">refused when the employee applies</option>
          </select>
        </label>
        <label className="lnt-check">
          <input
            type="checkbox"
            checked={draft.exempt.includes('SL')}
            onChange={(e) => set({ exempt: e.target.checked ? [...new Set([...draft.exempt, 'SL'])] : draft.exempt.filter((c) => c !== 'SL') })}
          />{' '}
          Sick leave needs no notice
        </label>
        <p className="muted small">
          Refusing only stops an employee applying from their own login or punch link. The office can still
          record a leave somebody rang about, and an approval is never blocked &mdash; the flag is beside the
          button so whoever decides can see it.
        </p>
      </div>
      <div className="row">
        <button className="primary" disabled={!changed} onClick={save}>Save</button>
        <button className="ghost" onClick={() => setDraft(normaliseNoticeRule(DEFAULT_NOTICE_RULE))}>Back to the contract</button>
        {said ? <span className="small">{said}</span> : null}
      </div>
    </div>
  );
}
