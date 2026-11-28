import { useEffect, useMemo, useState } from 'react';
import { STANDALONE, api } from '../../api.js';
import { col, printReport } from '../../printReport.js';
import { todayIso } from '../../../../shared/today.js';
import ScanAsset from './ScanAsset.jsx';
import ScrollFrame from '../ScrollFrame.jsx';

/**
 * BRANCH TRANSFERS (v2.55.0).
 *
 * Dinesh picked "Asset: branch transfer slip". Before this an asset changed
 * branch by somebody retyping a box, with no record that it moved. Now a
 * move is a numbered slip - TR-0001 - listing every asset on it, where each
 * came from and where it is going, who sent it and who carried it. The
 * register moves when it is sent; the other end signs for it on receipt.
 * Print the slip, send it with the goods, and mark it received when it lands.
 */
const STATUS_WORDS = { in_transit: 'In transit', received: 'Received', cancelled: 'Cancelled' };

const slipPrint = (t) =>
  printReport({
    title: `Asset transfer slip ${t.number}`,
    subtitle: `To ${[t.to_branch_name, t.to_location].filter(Boolean).join(' / ')}`,
    meta: [
      `Sent ${t.transfer_on}`,
      t.sent_by ? `by ${t.sent_by}` : null,
      t.carried_by ? `carried by ${t.carried_by}` : null,
      t.reason ? `Why: ${t.reason}` : null,
      `${t.count} ${t.count === 1 ? 'item' : 'items'}`,
    ].filter(Boolean),
    columns: [
      col('Code', (i) => i.code || ''),
      col('Asset', (i) => i.label || ''),
      col('From', (i) => [i.from_branch_name, i.from_location].filter(Boolean).join(' / ') || 'not said'),
      col('With', (i) => i.holder || ''),
      col('Received in good order (tick)', () => ''),
    ],
    rows: t.items,
    footer: `Sent by: ____________________    Carried by: ____________________    Received by: ____________________    Date: __________${
      t.received_on ? `   (received by ${t.received_by} on ${t.received_on})` : ''
    }`,
  });

export default function AssetTransfers({ assets = [], branches = [], onError, onDone, preset = null }) {
  /*
   * `preset` - the ticked rows from the register's Bulk transfer (v2.56.0):
   * the form opens with them already on the slip, and the list of past slips
   * is left out, because this is a dialog for one move.
   */
  const [list, setList] = useState(null);
  const [making, setMaking] = useState(Boolean(preset));
  const [draft, setDraft] = useState({ to_branch_id: '', to_location: '', transfer_on: todayIso(), reason: '', sent_by: '', carried_by: '' });
  const [picked, setPicked] = useState(() => (preset ? preset.filter((a) => !a.written_off_on && a.state !== 'disposed') : []));
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');

  const load = () =>
    api
      .get('/people/assets/transfers')
      .then((r) => setList(r.transfers || []))
      .catch((err) => {
        setList([]);
        onError?.(err);
      });
  useEffect(() => {
    if (!STANDALONE && !preset) load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const movable = useMemo(() => assets.filter((a) => !a.written_off_on && a.state !== 'disposed'), [assets]);
  const matches = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return movable
      .filter((a) => !picked.some((p) => p.id === a.id))
      .filter((a) => [a.code, a.old_code, a.label, a.kind, a.employee_name].filter(Boolean).some((v) => String(v).toLowerCase().includes(q)))
      .slice(0, 8);
  }, [movable, search, picked]);
  const locations = useMemo(
    () => [...new Set(assets.map((a) => String(a.location || '').trim()).filter(Boolean))].sort(),
    [assets]
  );

  if (STANDALONE) {
    return (
      <div className="card">
        <h3>Branch transfers</h3>
        <p className="muted small">Transfer slips are kept on the server, so they are not in the single-file copy.</p>
      </div>
    );
  }

  const add = (a) => {
    setPicked((p) => (p.some((x) => x.id === a.id) ? p : [...p, a]));
    setSearch('');
  };
  const byCode = async (code) => {
    const found = movable.find((a) => String(a.code).toLowerCase() === code.toLowerCase() || String(a.old_code || '').toLowerCase() === code.toLowerCase());
    if (found) add(found);
    else setProblem(`Nothing movable on the register with the code ${code}.`);
  };

  const send = async () => {
    setProblem('');
    setBusy(true);
    try {
      const slip = await api.post('/people/assets/transfers', { ...draft, to_branch_id: Number(draft.to_branch_id) || null, asset_ids: picked.map((a) => a.id) });
      setMaking(false);
      setPicked([]);
      if (!preset) await load();
      onDone?.();
      if (window.confirm(`${slip.number} saved — ${slip.count} moved. Print the slip to send with them?`)) slipPrint(slip);
    } catch (err) {
      setProblem(err.message);
    } finally {
      setBusy(false);
    }
  };

  const receive = async (t) => {
    const who = window.prompt(`Who received ${t.number} at ${t.to_branch_name || t.to_location}?`);
    if (!who) return;
    try {
      await api.post(`/people/assets/transfers/${t.id}/receive`, { received_by: who });
      await load();
    } catch (err) {
      onError?.(err);
    }
  };
  const cancel = async (t) => {
    const why = window.prompt(`Cancel ${t.number}? Each asset goes back where it came from (unless it has moved again since). Why?`);
    if (!why) return;
    try {
      const r = await api.post(`/people/assets/transfers/${t.id}/cancel`, { note: why });
      await load();
      onDone?.();
      window.alert(`${t.number} cancelled — ${r.restored} put back.`);
    } catch (err) {
      onError?.(err);
    }
  };

  const inTransit = (list || []).filter((t) => t.status === 'in_transit').length;

  return (
    <div className={preset ? 'tr-preset' : 'card'}>
      {preset && !making ? <p className="bulk-done">Sent. The slip is under Assets → Assignments → Branch transfers.</p> : null}
      <div className="late-head" hidden={Boolean(preset)}>
        <div>
          <h3>Branch transfers</h3>
          <p className="muted small">
            Send assets from one branch or place to another on a numbered slip. The register moves when it is sent; the
            other end signs for it. {inTransit ? <strong>{inTransit} in transit.</strong> : null}
          </p>
        </div>
        <button className={making ? 'ghost' : 'primary'} onClick={() => { setMaking(!making); setProblem(''); }}>
          {making ? 'Cancel' : 'New transfer'}
        </button>
      </div>

      {making && (
        <div className="stack">
          <div className="form-grid">
            <label>
              To branch
              <select value={draft.to_branch_id} onChange={(e) => setDraft({ ...draft, to_branch_id: e.target.value })}>
                <option value="">Same branch — a new place only</option>
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </label>
            <label>
              To location
              <input list="tr-locations" value={draft.to_location} onChange={(e) => setDraft({ ...draft, to_location: e.target.value })} placeholder="e.g. Vesu Branch" />
              <datalist id="tr-locations">{locations.map((l) => <option key={l} value={l} />)}</datalist>
            </label>
            <label>
              Sent on
              <input type="date" value={draft.transfer_on} onChange={(e) => setDraft({ ...draft, transfer_on: e.target.value })} />
            </label>
            <label>
              Sent by
              <input value={draft.sent_by} onChange={(e) => setDraft({ ...draft, sent_by: e.target.value })} />
            </label>
            <label>
              Carried by
              <input value={draft.carried_by} onChange={(e) => setDraft({ ...draft, carried_by: e.target.value })} />
            </label>
            <label className="wide">
              Why
              <input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} placeholder="e.g. new counter at Vesu" />
            </label>
          </div>
          <div className="row">
            <input className="grow" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Add an asset — type a code, what it is, or who has it" />
            <ScanAsset continuous label="Scan stickers" onCode={byCode} />
          </div>
          {matches.length > 0 && (
            <ul className="sar-list">
              {matches.map((a) => (
                <li key={a.id}>
                  <button type="button" className="link" onClick={() => add(a)}>
                    {a.code}
                  </button>
                  <span className="muted small">
                    {a.label || a.kind} · {[a.branch_name, a.location].filter(Boolean).join(' / ') || 'place not said'}
                    {a.employee_name ? ` · with ${a.employee_name}` : ''}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="tr-picked">
            {picked.length ? (
              picked.map((a) => (
                <span key={a.id} className="chip">
                  {a.code}
                  <button type="button" aria-label={`Take ${a.code} off`} onClick={() => setPicked(picked.filter((x) => x.id !== a.id))}>×</button>
                </span>
              ))
            ) : (
              <span className="muted small">Nothing on the slip yet.</span>
            )}
          </div>
          {problem && <p className="error">{problem}</p>}
          <div className="row">
            <button className="primary" disabled={busy || !picked.length || (!draft.to_branch_id && !draft.to_location.trim())} onClick={send}>
              Send {picked.length || ''} {picked.length === 1 ? 'asset' : 'assets'}
            </button>
            <span className="muted small">The holder does not change — a laptop that goes with the person who uses it stays theirs.</span>
          </div>
        </div>
      )}

      {preset ? null : list === null ? (
        <p className="muted small">Reading…</p>
      ) : !list.length ? (
        <p className="muted small">No transfers yet.</p>
      ) : (
        <ScrollFrame>
          <table className="sheet">
            <thead>
              <tr>
                <th>Slip</th>
                <th>Sent</th>
                <th>To</th>
                <th>Items</th>
                <th>Why</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td><strong>{t.number}</strong></td>
                  <td>{t.transfer_on}{t.sent_by ? ` · ${t.sent_by}` : ''}</td>
                  <td>{[t.to_branch_name, t.to_location].filter(Boolean).join(' / ')}</td>
                  <td title={t.items.map((i) => i.code).join(', ')}>
                    {t.count}: {t.items.slice(0, 3).map((i) => i.code).join(', ')}{t.count > 3 ? '…' : ''}
                  </td>
                  <td className="muted">{t.reason || ''}</td>
                  <td>
                    <span className={`tr-status-${t.status}`}>{STATUS_WORDS[t.status]}</span>
                    {t.received_on ? <span className="muted small"> {t.received_by}, {t.received_on}</span> : null}
                  </td>
                  <td className="tr-actions">
                    <button className="ghost" onClick={() => slipPrint(t)}>Print slip</button>
                    {t.status === 'in_transit' && (
                      <>
                        <button onClick={() => receive(t)}>Received</button>
                        <button className="ghost danger" onClick={() => cancel(t)}>Cancel</button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollFrame>
      )}
    </div>
  );
}
