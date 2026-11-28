import { useState } from 'react';
import { STANDALONE, api } from '../../api.js';

/**
 * START THE REGISTER AGAIN, EMPTY (v2.54.0). Admin only, behind a typed word,
 * with a full backup taken by the server before anything goes. See
 * backend/src/assetErase.js for exactly what is erased and what is kept.
 */
export default function AssetErase({ onDone }) {
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState(null);
  const [word, setWord] = useState('');
  const [restart, setRestart] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');

  if (STANDALONE) return null;

  const look = async () => {
    setSaid('');
    try {
      setPreview(await api.get('/people/asset-register/erase'));
      setOpen(true);
    } catch (err) {
      setSaid(err.status === 403 ? 'Only an Admin login can erase the asset register.' : err.message);
    }
  };

  const erase = async () => {
    if (
      !window.confirm(
        `Erase all ${preview.assets} assets, with their handovers, services, documents and photos?\n\n` +
          'A full backup of the database is taken first. This cannot be undone from the screen.'
      )
    )
      return;
    setBusy(true);
    setSaid('');
    try {
      const done = await api.post('/people/asset-register/erase', { confirm: word, restart_numbering: restart });
      setSaid(
        `Erased ${done.erased.assets} assets and ${done.files} files. The backup is ${done.backup.name}, in the server's backups folder.`
      );
      setOpen(false);
      setWord('');
      onDone?.();
    } catch (err) {
      setSaid(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="card narrow ae-card">
      <h3>Start the asset register again, empty</h3>
      <p className="muted small">
        For entering every asset afresh. It erases every asset with its handovers, services, stock-take
        checks, write-offs, documents and photos, and what staff declared they hold. It keeps the
        categories, types and company prefixes on this page, purchase requests, penalties and licence
        seats. A full backup of the database is taken first.
      </p>
      {!open ? (
        <button className="danger" onClick={look}>Erase the asset register…</button>
      ) : (
        <div className="stack-tight">
          <p>
            This will erase <b>{preview.assets}</b> assets ({preview.issued} with somebody),{' '}
            {preview.handovers} handovers, {preview.services} service records, {preview.documents} documents and{' '}
            {preview.photos} photos.
          </p>
          <label className="ae-check">
            <input type="checkbox" checked={restart} onChange={(e) => setRestart(e.target.checked)} /> Restart the
            numbering from 001
          </label>
          <p className="muted small">
            Leave it unticked if the old stickers are still on the furniture and laptops: new entries then carry new
            numbers, and an old sticker can never end up meaning a different thing.
          </p>
          <label className="inline-num">
            Type ERASE
            <input value={word} onChange={(e) => setWord(e.target.value)} placeholder="ERASE" />
          </label>
          <div className="row">
            <button className="danger" disabled={busy || word.trim().toUpperCase() !== 'ERASE'} onClick={erase}>
              {busy ? 'Erasing…' : 'Erase everything on the register'}
            </button>
            <button className="ghost" onClick={() => setOpen(false)}>Cancel</button>
          </div>
        </div>
      )}
      {said ? <p className="small">{said}</p> : null}
    </div>
  );
}
