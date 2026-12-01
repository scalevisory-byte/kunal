import { useEffect, useState } from 'react';
import { api, STANDALONE } from '../api.js';

/**
 * No punch by the end of the day - absent, automatically (shared/autoAbsent.js).
 *
 * On the Attendance tab because that is where somebody is standing when they
 * ask "absent kab lagega". One line while it is fine; the names behind each
 * figure one click away. It says who it WOULD mark today before it does, so
 * nobody finds out from a payslip.
 */
export default function AutoAbsent({ onChanged }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');

  const load = () =>
    api
      .get('/leave/auto-absent')
      .then(setData)
      .catch(() => setData(null)); // a login without Leave simply does not see it

  useEffect(() => {
    if (!STANDALONE) load();
  }, []);

  if (STANDALONE || !data) return null;
  const { rule, preview, last } = data;

  const change = async (patch, ask) => {
    if (ask && !window.confirm(ask)) return;
    setError('');
    try {
      await api.put('/leave/auto-absent', patch);
      await load();
      onChanged?.();
    } catch (err) {
      setError(err.message);
    }
  };

  const lastLine = (() => {
    const r = last?.results?.[last.results.length - 1];
    if (!r) return 'It has not run yet';
    if (r.marked?.length) return `Last run ${r.day}: ${r.marked.length} marked absent`;
    return `Last run ${r.day}: nobody marked${r.why ? ` - ${r.why}` : ''}`;
  })();

  const names = (list) => (list?.length ? list.join(', ') : 'nobody');

  return (
    <div className={`banner auto-absent ${rule.on ? 'good' : ''}`}>
      <div className="aa-line">
        <span>
          <strong>Automatic absent: {rule.on ? 'on' : 'off'}.</strong>{' '}
          {rule.on ? (
            <>
              Every day at{' '}
              <input
                type="time"
                className="aa-time"
                value={rule.at}
                onChange={(e) => change({ at: e.target.value })}
                aria-label="Time it runs"
              />{' '}
              anybody with no punch and no mark is marked <b>A</b>. {lastLine}.
            </>
          ) : (
            'Nobody is marked absent unless the office marks them.'
          )}
        </span>
        <span className="aa-actions">
          {preview && (
            <button className="link" onClick={() => setOpen((v) => !v)}>
              {open ? 'hide' : `today: ${preview.marked?.length || 0} would be marked`}
            </button>
          )}
          {rule.on ? (
            <button
              className="ghost tiny"
              onClick={() => change({ on: false }, 'Switch the automatic absent off? Nobody will be marked absent unless the office marks them.')}
            >
              Switch off
            </button>
          ) : (
            <button
              className="tiny"
              onClick={() =>
                change(
                  { on: true },
                  'Switch the automatic absent on?\n\nEvery day at 23:00, anybody still with no punch and no mark is marked A. ' +
                    'With the double deduction on, an absence nobody approved costs two days.\n\n' +
                    'Leave counts only once it is approved: applied and not approved is marked absent too. ' +
                    'Never marked: people with no Punch ID, a missing-punch request waiting, ' +
                    'their weekly off, and a day the machine sent almost nothing.'
                )
              }
            >
              Switch on
            </button>
          )}
        </span>
      </div>
      {open && preview && (
        <div className="aa-detail small">
          {preview.why && <p className="warn-text">{preview.why}</p>}
          <p>
            <b>Would be marked absent ({preview.marked?.length || 0}):</b> {names(preview.marked)}
          </p>
          <p>
            <b>Applied for leave, not approved yet - marked absent all the same ({preview.applied?.length || 0}):</b>{' '}
            {names(preview.applied)}. Approving the leave turns the day into leave; refused, it stays absent.
          </p>
          <p>
            <b>Not marked - a missing-punch or correction request waiting ({preview.waiting?.length || 0}):</b>{' '}
            {names(preview.waiting)}
          </p>
          <p>
            <b>Not marked - no Punch ID, so a punch cannot reach them ({preview.unreachable?.length || 0}):</b>{' '}
            {names(preview.unreachable)}
          </p>
          <p className="muted">
            Anybody who punches before it runs comes off the list. If a punch arrives later - a reader that was
            not connected - it turns the A back to P by itself. An A is still a single day if you tick{' '}
            <b>Allowed</b> on that day.
          </p>
        </div>
      )}
      {error && <p className="error small">{error}</p>}
    </div>
  );
}
