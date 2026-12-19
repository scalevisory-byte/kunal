import { createPortal } from 'react-dom';
import { punchTimes } from '../../../shared/punchLog.js';
import { sundayHoursFor } from '../../../shared/sundayDuty.js';
import { formatDuration, readTimes } from '../../../shared/timesheet.js';
import { MONTHS, weekday } from '../format.js';
import PunchPhotoButton from './PunchPhotoView.jsx';

/**
 * ONE SUNDAY (OR HOLIDAY), OPENED (v2.80.2).
 *
 * Dinesh, on the Sunday register: *"need to check by click on it all time"*.
 * The tick showed the hours and a hover showed in-out; this opens the day
 * whole - the four clock times, the break, what was worked against the
 * Sunday's hour line, and EVERY punch the readers and phones recorded that
 * day. Shared by the Sunday tab and Reports -> Sunday working register, so
 * the two cannot show a day differently.
 *
 * It reads and decides nothing: the times are the day's own, the hours come
 * from `readTimes` with the month's own lunch rule, and the punches come from
 * the same month-wide record the grid's camera marks are drawn from.
 */
export default function SundayDayDetail({ row, day, period, punches, onClose }) {
  if (!row || !day) return null;
  const entry = row.attendance?.[day];
  const times = entry && typeof entry === 'object' ? entry : {};
  const code = typeof entry === 'string' ? entry : entry?.code || '';
  const read = readTimes(times, { deductLunch: !period.lunch_paid });
  const needed = Math.round(sundayHoursFor(period) * 60);
  const worked = read.worked === null ? null : Math.round(read.worked);
  const list = punches === null ? null : punches?.[row.employee_id]?.[day] || [];
  const when = `${weekday(period.year, period.month, day)} ${day} ${MONTHS[period.month - 1]} ${period.year}`;
  const cell = (label, value) => (
    <div className="sdd-time">
      <span className="muted small">{label}</span>
      <b>{value || '—'}</b>
    </div>
  );

  return createPortal(
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal sunday-day" onClick={(e) => e.stopPropagation()}>
        <div className="ppv-head">
          <h3>{row.employee_name}</h3>
          <span className="muted small">
            {when}
            {code ? ` · marked ${code}` : ''}
          </span>
          <button type="button" onClick={onClose}>Close</button>
        </div>
        <div className="sdd-times">
          {cell('In', times.in_time)}
          {cell('Lunch out', times.lunch_out)}
          {cell('Lunch in', times.lunch_in)}
          {cell('Out', times.out_time)}
        </div>
        <p className="sdd-sum">
          {worked === null ? (
            <>Hours worked: <b>not known</b>{read.warning ? ` (${read.warning})` : ''}.</>
          ) : (
            <>
              Worked <b>{formatDuration(worked)}</b>
              {read.lunch > 0 ? ` (lunch ${formatDuration(read.lunch)}${read.lunchDeducted ? ' taken off' : ', inside the day'})` : ''}
              {' '}against the {formatDuration(needed)} Sunday line —{' '}
              {worked >= needed ? (
                <b className="sdd-ok">full day done</b>
              ) : (
                <b className="warn-text">{formatDuration(needed - worked)} short</b>
              )}
              .
            </>
          )}
        </p>
        <div className="sdd-punches">
          <h4>Every punch that day</h4>
          {list === null ? (
            <p className="muted small">The punch record cannot be read here (it needs the server).</p>
          ) : list.length === 0 ? (
            <p className="muted small">
              No punch on record for this day — these times were typed by hand, or came from a file import.
            </p>
          ) : (
            <>
              <p className="sdd-line">{punchTimes(list)}</p>
              <ul className="sdd-list">
                {list.map((p, i) => (
                  <li key={`${p.at}-${i}`}>
                    <span>{p.at}</span>
                    <span className="muted small">{p.phone ? 'phone' : 'reader'}</span>
                    {p.photo_id ? (
                      <PunchPhotoButton punchId={p.photo_id} employeeId={row.employee_id} name={row.employee_name} when={`${when} ${p.at}`} />
                    ) : null}
                  </li>
                ))}
              </ul>
              <p className="muted small">
                In and Out are the first and the last of these; that is what the pay is worked from.
              </p>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
