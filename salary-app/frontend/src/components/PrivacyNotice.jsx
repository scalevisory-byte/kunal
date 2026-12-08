import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { noticeText } from '../../../shared/privacyNotice.js';

/**
 * The privacy notice (v2.65.0, shared/privacyNotice.js): what this install
 * keeps about people, why, who sees it and who to ask.
 *
 * Read from GET /api/auth/privacy, which needs no login - it is opened from
 * the sign-in page, the joining form and the job application page, by people
 * who have no login yet - and names nobody but the contact person.
 *
 * Portalled to the body: it opens from footers and form edges whose own
 * styles (white-space, a narrow column) must not reach the text.
 */

/** The notice itself, as headed sections. Shared by the reader and the Admin preview. */
export function NoticeBody({ notice }) {
  if (!notice) return null;
  return (
    <div className="pn-body">
      {notice.sections.map((s, i) => (
        <section key={i} className="pn-section">
          {s.title ? <h3>{s.title}</h3> : null}
          {(s.lines || []).map((l, j) => (
            <p key={j}>{l}</p>
          ))}
          {s.list?.length ? (
            <ul>
              {s.list.map((l, j) => (
                <li key={j}>{l}</li>
              ))}
            </ul>
          ) : null}
        </section>
      ))}
    </div>
  );
}

export function PrivacyDialog({ onClose }) {
  const [notice, setNotice] = useState(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  // Held in a ref: callers pass an arrow, and re-fetching on every render of
  // the page behind the dialog would be a request a second.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    api
      .get('/auth/privacy')
      .then((got) => setNotice(got.notice))
      .catch((err) => setError(err.message));
    const esc = (e) => e.key === 'Escape' && close.current();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(noticeText(notice));
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return createPortal(
    <div className="modal-backdrop pn-backdrop" onClick={onClose}>
      <div className="modal pn-modal" role="dialog" aria-label="Privacy notice" onClick={(e) => e.stopPropagation()}>
        <div className="pn-head">
          <div>
            <h2>Privacy notice</h2>
            {notice ? <p className="muted small">{notice.company}</p> : null}
          </div>
          <button className="icon-x" onClick={onClose} title="Close">✕</button>
        </div>
        {error ? <p className="warn-text">{error}</p> : null}
        {!notice && !error ? <p className="muted">Loading…</p> : null}
        <NoticeBody notice={notice} />
        {notice ? (
          <div className="pn-foot no-print">
            <button className="ghost" onClick={() => window.print()}>Print</button>
            <button className="ghost" onClick={copy}>{copied ? 'Copied' : 'Copy the text'}</button>
            {notice.updated_at ? <span className="muted small">Last changed {notice.updated_at.slice(0, 10)}</span> : null}
          </div>
        ) : null}
      </div>
    </div>,
    document.body
  );
}

/** A plain link that opens the notice. Put it wherever personal data is asked for. */
export function PrivacyLink({ className = 'pn-link', children = 'Privacy notice' }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {children}
      </button>
      {open ? <PrivacyDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
