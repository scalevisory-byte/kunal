import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { NoticeBody } from '../PrivacyNotice.jsx';
import { MAX_CUSTOM_CHARS, NOTICE_FIELDS, buildNotice } from '../../../../shared/privacyNotice.js';

/**
 * Admin -> Privacy notice (v2.65.0). What staff, joiners and candidates are
 * told about the information kept on them (shared/privacyNotice.js).
 *
 * The office fills in only what the software cannot know - who to ask, and
 * how long records are kept after somebody leaves - or replaces the whole
 * text with its own. Everything else is written from what this install
 * actually does, so the preview changes as the office's own rules do.
 */
export default function Privacy({ onError }) {
  const [form, setForm] = useState(null);
  const [facts, setFacts] = useState(null);
  const [problems, setProblems] = useState([]);
  const [said, setSaid] = useState('');
  const [busy, setBusy] = useState(false);
  const [own, setOwn] = useState(false);

  const take = (got) => {
    setForm(Object.fromEntries(NOTICE_FIELDS.map((k) => [k, got.stored[k] || ''])));
    setProblems(got.problems || []);
    setOwn(!!got.stored.custom);
    // What this install does, so the preview is redrawn as the form is
    // typed in, by the same buildNotice the server uses.
    setFacts(got.facts);
  };

  useEffect(() => {
    api.get('/auth/privacy/edit').then(take).catch(onError);
  }, [onError]);

  if (!form) return <div className="card"><p className="muted">Loading…</p></div>;

  const save = async () => {
    setBusy(true);
    setSaid('');
    try {
      const got = await api.put('/auth/privacy', own ? form : { ...form, custom: '' });
      take(got);
      setSaid('Saved. Staff, joiners and candidates now read this.');
    } catch (err) {
      setSaid(err.message);
    } finally {
      setBusy(false);
    }
  };

  /* The preview is drawn by the same buildNotice the server uses, from the
     boxes as typed - so what is seen here is what staff will read. */
  const preview = buildNotice(own ? { custom: form.custom } : { ...form, custom: '' }, facts || {});

  const box = (key, label, hint, type = 'text') => (
    <label>
      {label}
      <input type={type} value={form[key]} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />
      {hint ? <span className="muted small">{hint}</span> : null}
    </label>
  );

  return (
    <div className="card">
      <h3>Privacy notice</h3>
      <p className="muted small">
        What staff, new joiners and job applicants are told about the information this HRMS keeps on them —
        what, why, who sees it, how long, and who to ask. It is linked from the sign-in page, the staff
        portal, the joining form and the job application page. The Digital Personal Data Protection Act,
        2023 expects an employer to give one. <strong>This is a starting text, not legal advice — have it
        checked.</strong>
      </p>

      <div className="pn-admin">
        <div>
          <label className="pn-own">
            <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} /> Use our own text
            instead
          </label>

          {own ? (
            <>
              <p className="muted small">
                Paste your lawyer's text. A line on its own above a paragraph becomes its heading; leave a blank
                line between paragraphs. Up to {MAX_CUSTOM_CHARS.toLocaleString('en-IN')} characters.
              </p>
              <textarea
                rows={18}
                value={form.custom}
                onChange={(e) => setForm({ ...form, custom: e.target.value })}
              />
            </>
          ) : (
            <>
              <p className="muted small">
                The rest is written from what this install does — a photo at a phone punch, for example, is
                mentioned only if one is taken, with the days it is really kept.
              </p>
              <div className="form-grid">
                {box('contact_name', 'Who to contact', 'the person who answers questions about personal data')}
                {box('contact_role', 'Their role', 'e.g. HR Manager')}
                {box('contact_phone', 'Phone')}
                {box('contact_email', 'Email', '', 'email')}
              </div>
              <label>
                How long records are kept after somebody leaves
                <textarea
                  rows={3}
                  value={form.retention}
                  placeholder="Blank says: as long as labour and tax laws require, then deleted."
                  onChange={(e) => setForm({ ...form, retention: e.target.value })}
                />
              </label>
              <label>
                Anything else to add
                <textarea rows={3} value={form.extra} onChange={(e) => setForm({ ...form, extra: e.target.value })} />
              </label>
            </>
          )}

          {problems.length && !own ? (
            <ul className="warn-text small">
              {problems.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          ) : null}

          <p>
            <button className="primary" disabled={busy} onClick={save}>Save</button>
          </p>
          {said ? <p className="muted small">{said}</p> : null}
        </div>

        <div className="pn-preview">
          <p className="muted small">
            {own ? 'How your text will read' : 'How it will read'}
          </p>
          <NoticeBody notice={preview} />
        </div>
      </div>
    </div>
  );
}
