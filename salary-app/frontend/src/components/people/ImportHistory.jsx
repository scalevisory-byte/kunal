import { useEffect, useState } from 'react';
import { api } from '../../api.js';

/**
 * IMPORT HISTORY (v2.56.0) - every real asset import, newest first.
 *
 * Who ran it, which file and sheet, how many came in, were updated, were
 * skipped and failed - and the failed rows themselves, by row number and
 * reason, so a sheet can be fixed and imported again weeks later. A look at a
 * file (the dry run) changed nothing and is not listed.
 */
/* SQLite's datetime('now') is UTC; shown in the office's own time. */
const whenOf = (at) => {
  const d = new Date(`${String(at).replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? String(at) : d.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
};

export default function ImportHistory({ onClose, onError }) {
  const [rows, setRows] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    api
      .get('/people/assets/imports')
      .then((r) => setRows(r.imports || []))
      .catch((err) => {
        setRows([]);
        onError?.(err);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="modal-backdrop wd-over" onClick={onClose}>
      <div className="modal wd-modal bulk-modal" role="dialog" aria-label="Import history" onClick={(e) => e.stopPropagation()}>
        <div className="rr-head">
          <h3>Import history</h3>
          <button className="link" onClick={onClose}>Close</button>
        </div>
        {rows === null ? (
          <p className="muted small">Reading…</p>
        ) : !rows.length ? (
          <p className="muted small">No import has been run since this list began. A look at a file (before pressing Import) is not counted — it changed nothing.</p>
        ) : (
          <div className="table-wrap">
            <table className="sheet">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>File</th>
                  <th className="num">Added</th>
                  <th className="num">Updated</th>
                  <th className="num">Skipped</th>
                  <th className="num">Failed</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{whenOf(r.at)}</td>
                    <td>{r.by || '—'}</td>
                    <td className="small">
                      {r.filename || '—'}
                      {r.sheet ? <span className="muted"> · {r.sheet}</span> : null}
                    </td>
                    <td className="num">{r.created}</td>
                    <td className="num">{r.updated}</td>
                    <td className="num">{r.skipped}</td>
                    <td className="num">
                      {r.failed ? (
                        <button className="link" onClick={() => setOpen(open === r.id ? null : r.id)}>
                          {r.failed}
                        </button>
                      ) : (
                        0
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {open && (
          <ul className="bulk-skip small">
            {(rows.find((r) => r.id === open)?.failures || []).map((f, i) => (
              <li key={i}>
                Row {f.row}
                {f.code ? ` (${f.code})` : ''}
                {f.label ? ` ${f.label}` : ''} — {f.why}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
