import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api.js';
import { mapLink, whereLine } from '../../../shared/punchWhere.js';
import { matchWords } from '../../../shared/faceMatch.js';

/*
 * THE PHOTOGRAPH BEHIND A PHONE PUNCH, opened by the office (v2.58.0).
 *
 * Beside it, the photograph on the person's own record - the app does not try
 * to say whether the two are the same face, because a wrong guess would cost
 * somebody a day's pay. A person looks. Both are served behind the office's
 * login, by id, never by a file name.
 */
export default function PunchPhotoButton({ punchId, employeeId, name = '', when = '' }) {
  const [open, setOpen] = useState(false);
  const [noRecord, setNoRecord] = useState(false);
  const [where, setWhere] = useState(undefined);
  // Where the punch was made, asked for only when the box is opened.
  useEffect(() => {
    if (!open || !punchId) return undefined;
    let live = true;
    setWhere(undefined);
    api.get(`/attendance/punches/${punchId}/where`)
      .then((w) => { if (live) setWhere(w); })
      .catch(() => { if (live) setWhere(null); });
    return () => { live = false; };
  }, [open, punchId]);
  if (!punchId) return null;
  return (
    <>
      <button type="button" className="ghost tiny" title="The photo taken with this punch" onClick={() => setOpen(true)}>
        photo
      </button>
      {/* Portalled to the page body: the button sits in a table cell, and a
          cell's white-space: nowrap was inherited into the note, which then ran
          past the modal's edge. Found by measuring it. */}
      {open ? createPortal(
        <div className="modal-backdrop ppv-over" onClick={() => setOpen(false)}>
          <div className="modal punch-photo-view" onClick={(e) => e.stopPropagation()}>
            <div className="ppv-head">
              <h3>{name || 'Punch'}</h3>
              <span className="muted small">{when}</span>
              <button type="button" onClick={() => setOpen(false)}>Close</button>
            </div>
            <div className="ppv-pair">
              <figure>
                <img src={`/api/attendance/punches/${punchId}/photo`} alt={`Taken with the punch by ${name}`} />
                <figcaption>Taken with the punch</figcaption>
              </figure>
              <figure>
                {employeeId && !noRecord ? (
                  <img
                    src={`/api/employees/${employeeId}/photo`}
                    alt={`The photo on ${name}'s record`}
                    onError={() => setNoRecord(true)}
                  />
                ) : (
                  <div className="ppv-none">No photo on their record yet</div>
                )}
                <figcaption>On their record</figcaption>
              </figure>
            </div>
            <PunchWhere where={where} />
            <p className="muted small">
              The app does not decide whether these are the same person — you do. A punch you doubt
              can be corrected on the Time tab, and the photo stays with the punch for the office to see.
            </p>
          </div>
        </div>,
        document.body
      ) : null}
    </>
  );
}

/** Where the punch was made: the office it was judged against, how far, and a map link. */
function PunchWhere({ where }) {
  if (where === undefined) return <div className="ppv-where muted small">Finding where it was made…</div>;
  if (where === null) return <div className="ppv-where muted small">Where it was made could not be read.</div>;
  const line = whereLine(where);
  const map = mapLink(where);
  return (
    <div className={`ppv-where ${line.tone}`}>
      <span className="ppv-where-label">Where</span>
      <strong>{line.headline}</strong>
      {line.detail ? <span className="muted small">{line.detail}</span> : null}
      {where.kiosk ? (
        <span className="small">
          On <strong>{where.kiosk.name}</strong> —{' '}
          {where.kiosk.method === 'face'
            ? `recognised by face (${matchWords(where.kiosk.face_distance)}, ${where.kiosk.face_distance})${
                where.kiosk.blinked ? ', blinked' : ''
              }${where.kiosk.turned ? `, turned their head ${where.kiosk.turned} when asked` : ''} and confirmed with a tap — compare the two photos`
            : 'name and PIN'}
        </span>
      ) : null}
      {map ? (
        <a className="linkish small" href={map} target="_blank" rel="noopener noreferrer">
          Open on map ({where.lat.toFixed(5)}, {where.lng.toFixed(5)})
        </a>
      ) : null}
    </div>
  );
}
