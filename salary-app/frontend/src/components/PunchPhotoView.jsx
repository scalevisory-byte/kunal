import { useState } from 'react';
import { createPortal } from 'react-dom';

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
