import { useEffect, useMemo, useRef, useState } from 'react';
import { STANDALONE, api, pageText } from '../../api.js';
import { assetStatus, statusLabel } from '../../../../shared/assetStatus.js';
import { scanCategory } from '../../../../shared/assetScan.js';
import { STICKER_SIZE_LABELS, pagesFor, sizeDefaults, stickerLayout, stickerName } from '../../../../shared/assetSticker.js';

/*
 * ASSET LABELS (v2.66.0) - the slim 70 x 30 mm sticker, an A4 sheet of them,
 * and the settings for the label paper in the drawer.
 *
 * The sheet is built by the server (or the single file's store) and shown here
 * in an iframe, and Print prints THAT iframe - so the preview is the paper,
 * not a copy of it drawn twice. Every size on it is in millimetres.
 */
const SETTING_FIELDS = [
  ['width', 'Sticker width', 'mm'],
  ['height', 'Sticker height', 'mm'],
  ['columns', 'Columns per A4 page', ''],
  ['gap_x', 'Gap across', 'mm'],
  ['gap_y', 'Gap down', 'mm'],
  ['margin', 'Page margin', 'mm'],
  ['qr', 'QR code size', 'mm'],
];

const query = (ids, settings, size) => {
  const bits = [`ids=${ids.join(',')}`, `size=${size}`];
  for (const [key] of SETTING_FIELDS) bits.push(`${key}=${encodeURIComponent(settings[key])}`);
  bits.push(`cut_lines=${settings.cut_lines ? 'true' : 'false'}`);
  return `/people/assets/stickers.html?${bits.join('&')}`;
};

export default function AssetLabels({ assets = [], preset = null, onPresetUsed, onError, tabs }) {
  const [saved, setSaved] = useState(null);
  /* Standard 70 x 30, or Small 45 x 18 for a mouse or a charger - each with its own saved settings. */
  const [size, setSize] = useState('standard');
  const [draft, setDraft] = useState(() => ({ ...sizeDefaults('standard') }));
  const [showSettings, setShowSettings] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [location, setLocation] = useState('');
  const [status, setStatus] = useState('');
  const [picked, setPicked] = useState(() => new Set());
  const [preview, setPreview] = useState(null); // { html, count }
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState('');
  const frame = useRef(null);
  const printWhenLoaded = useRef(false);

  useEffect(() => {
    setSaved(null);
    setDraft({ ...sizeDefaults(size) });
    api
      .get(`/people/assets/sticker-settings?size=${size}`)
      .then((r) => {
        setSaved(r.settings);
        setDraft(r.settings);
      })
      .catch((err) => onError?.(err));
    // onError is a new function on every render of the register.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size]);

  /* The register's "Print asset labels for N ticked" lands here with them ticked. */
  useEffect(() => {
    if (!preset?.length) return;
    setPicked(new Set(preset));
    onPresetUsed?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  const rows = useMemo(
    () =>
      assets.map((a) => ({
        ...a,
        _category: scanCategory(a),
        _status: statusLabel(assetStatus(a)),
        _where: [a.branch_name, a.location].filter(Boolean).join(' · '),
      })),
    [assets]
  );
  const categories = useMemo(() => [...new Set(rows.map((r) => r._category))].sort(), [rows]);
  const locations = useMemo(() => [...new Set(rows.map((r) => r._where).filter(Boolean))].sort(), [rows]);
  const statuses = useMemo(() => [...new Set(rows.map((r) => r._status))].sort(), [rows]);

  const shown = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return rows.filter((r) => {
      if (category && r._category !== category) return false;
      if (location && r._where !== location) return false;
      if (status && r._status !== status) return false;
      if (!words.length) return true;
      const hay = [r.code, r.old_code, r.label, r.kind, r.identifier, r.employee_name, r.company_name].join(' ').toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }, [rows, search, category, location, status]);

  const printable = shown.filter((r) => r.code);
  const noCode = shown.length - printable.length;
  const pickedRows = rows.filter((r) => picked.has(r.id) && r.code);
  const allShownPicked = printable.length > 0 && printable.every((r) => picked.has(r.id));
  const layout = stickerLayout(draft);
  const changed = saved && JSON.stringify(layout.settings) !== JSON.stringify(saved);

  const toggle = (id) =>
    setPicked((now) => {
      const next = new Set(now);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const toggleShown = () =>
    setPicked((now) => {
      const next = new Set(now);
      for (const r of printable) {
        if (allShownPicked) next.delete(r.id);
        else next.add(r.id);
      }
      return next;
    });

  /* Build the sheet for these assets and show it; `andPrint` prints it once loaded. */
  const open = async (list, andPrint) => {
    setSaid('');
    if (!list.length) return setSaid('Tick at least one asset with a code first.');
    if (layout.problems.length) return setSaid(`Those settings do not fit: ${layout.problems.join(' ')}`);
    setBusy(true);
    try {
      const html = await pageText(query(list.map((r) => r.id), layout.settings, size));
      printWhenLoaded.current = Boolean(andPrint);
      setPreview({ html, count: list.length, nonce: Date.now() });
    } catch (err) {
      onError?.(err);
    } finally {
      setBusy(false);
    }
  };

  const onFrameLoad = () => {
    if (!printWhenLoaded.current) return;
    printWhenLoaded.current = false;
    frame.current?.contentWindow?.print();
  };

  const saveSettings = async () => {
    setSaid('');
    try {
      const r = await api.put(`/people/assets/sticker-settings?size=${size}`, layout.settings);
      setSaved(r.settings);
      setDraft(r.settings);
      setSaid('Saved — every sheet printed from now uses these.');
    } catch (err) {
      setSaid(err.message);
    }
  };

  const set = (key, value) => setDraft((d) => ({ ...d, [key]: value }));

  return (
    <section className="stack asset-labels">
      {tabs}
      <div className="card">
        <div className="al-head">
          <div>
            <h3>Asset labels</h3>
            <p className="muted">
              A slim {layout.settings.width} × {layout.settings.height} mm sticker — company, asset code, name, category, make
              and model, serial, department, who holds it, location and purchase date, with a QR on the right. {STANDALONE
                ? 'In this single file each QR carries the asset code, which the register’s scan box reads.'
                : 'Scanning the QR with any phone opens that asset: a stranger sees only what is printed on it, a staff login a little more, and the office everything.'}
            </p>
          </div>
          <button className="ghost" onClick={() => setShowSettings((v) => !v)}>
            {showSettings ? 'Hide printing settings' : 'Printing settings'}
          </button>
        </div>

        <div className="al-sizes" role="group" aria-label="Sticker size">
          <span className="muted">Sticker size</span>
          {Object.entries(STICKER_SIZE_LABELS).map(([key, label]) => (
            <button key={key} className={size === key ? 'active' : undefined} onClick={() => setSize(key)}>
              {label}
            </button>
          ))}
        </div>
        {size === 'small' && (
          <p className="muted al-tip">
            The same sticker, smaller, for things a 70 mm strip will not fit on. It keeps the code, the name and as many
            detail lines as fit — the company and the purchase date are the first to go. Print the small ones on their own
            sheet: one sheet is one size.
          </p>
        )}

        {showSettings && (
          <div className="al-settings">
            <div className="al-fields">
              {SETTING_FIELDS.map(([key, label, unit]) => (
                <label key={key}>
                  <span>
                    {label}
                    {unit && <em> ({unit})</em>}
                  </span>
                  <input
                    type="number"
                    step={key === 'columns' ? 1 : 0.5}
                    min={0}
                    value={draft[key] ?? ''}
                    onChange={(e) => set(key, e.target.value)}
                  />
                </label>
              ))}
              <label className="al-check">
                <input type="checkbox" checked={draft.cut_lines !== false} onChange={(e) => set('cut_lines', e.target.checked)} />
                <span>Cutting guidelines</span>
              </label>
            </div>
            {layout.problems.length ? (
              <p className="warn-text">Does not fit: {layout.problems.join(' ')}</p>
            ) : (
              <p className="muted">
                {layout.columns} across × {layout.rows} down = <b>{layout.per_page} stickers on each A4 page</b> (uses{' '}
                {layout.used_width} of 210 mm across).
              </p>
            )}
            <div className="toolbar">
              <button className="primary" onClick={saveSettings} disabled={!changed || layout.problems.length > 0}>
                Save settings
              </button>
              <button className="ghost" onClick={() => setDraft({ ...sizeDefaults(size) })}>
                Back to the default {sizeDefaults(size).width} × {sizeDefaults(size).height} mm
              </button>
              {changed && <span className="muted">Not saved — the preview uses these anyway.</span>}
            </div>
            <p className="muted al-tip">
              In the print dialog choose <b>A4</b>, scale <b>100% / Actual size</b> (not “Fit to page”) and margins{' '}
              <b>None</b> or <b>Default</b> — the page sets its own margin, so the stickers come out the size above.
            </p>
          </div>
        )}

        <div className="al-filters">
          <input
            type="search"
            placeholder="Search code, name, serial…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            data-page-search="own"
          />
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">Every category</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select value={location} onChange={(e) => setLocation(e.target.value)}>
            <option value="">Every location</option>
            {locations.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Every status</option>
            {statuses.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          {(search || category || location || status) && (
            <button
              className="ghost"
              onClick={() => {
                setSearch('');
                setCategory('');
                setLocation('');
                setStatus('');
              }}
            >
              Clear
            </button>
          )}
        </div>

        <div className="al-actions">
          <span className="al-count">
            <b>{pickedRows.length}</b> selected
            {pickedRows.length > 0 && !layout.problems.length && (
              <> · {pagesFor(pickedRows.length, layout.settings)} A4 page{pagesFor(pickedRows.length, layout.settings) === 1 ? '' : 's'}</>
            )}
          </span>
          <button onClick={() => open(pickedRows, false)} disabled={busy || !pickedRows.length}>
            Preview
          </button>
          <button className="primary" onClick={() => open(pickedRows, true)} disabled={busy || !pickedRows.length}>
            Print selected ({pickedRows.length})
          </button>
          <button onClick={() => open(printable, true)} disabled={busy || !printable.length}>
            Print all shown ({printable.length})
          </button>
          {pickedRows.length > 0 && (
            <button className="ghost" onClick={() => setPicked(new Set())}>
              Untick all
            </button>
          )}
        </div>
        {said && <p className="muted">{said}</p>}
        {noCode > 0 && (
          <p className="muted">
            {noCode} shown {noCode === 1 ? 'has' : 'have'} no asset code yet, so there is nothing to put on a sticker —
            give {noCode === 1 ? 'it' : 'them'} one from the Asset Register (More actions → Generate codes).
          </p>
        )}

        <div className="table-wrap">
          <table className="sheet al-table">
            <thead>
              <tr>
                <th className="al-tick">
                  <input type="checkbox" checked={allShownPicked} onChange={toggleShown} aria-label="Select all shown" title="Select all shown" />
                </th>
                <th>Asset code</th>
                <th>Name</th>
                <th>Category</th>
                <th>Location</th>
                <th>Status</th>
                <th>Serial</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className={picked.has(r.id) ? 'al-picked' : undefined}>
                  <td className="al-tick">
                    <input type="checkbox" checked={picked.has(r.id)} disabled={!r.code} onChange={() => toggle(r.id)} aria-label={`Select ${r.code || r.label}`} />
                  </td>
                  <td className="mono">{r.code || <span className="muted">no code</span>}</td>
                  <td>{stickerName(r)}</td>
                  <td>{r._category}</td>
                  <td>{r._where || <span className="muted">—</span>}</td>
                  <td>
                    <span className={`pill as-${assetStatus(r)}`}>{r._status}</span>
                  </td>
                  <td>{r.identifier || <span className="muted">—</span>}</td>
                  <td>
                    <button className="ghost" disabled={!r.code || busy} onClick={() => open([r], true)}>
                      Print one
                    </button>
                  </td>
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={8} className="muted">
                    Nothing matches these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {preview && (
        <div className="card al-preview">
          <div className="al-head">
            <h3>
              Preview — {preview.count} sticker{preview.count === 1 ? '' : 's'}, {pagesFor(preview.count, layout.settings)} A4 page
              {pagesFor(preview.count, layout.settings) === 1 ? '' : 's'}
            </h3>
            <div className="toolbar">
              <button className="primary" onClick={() => frame.current?.contentWindow?.print()}>
                Print this
              </button>
              <button className="ghost" onClick={() => setPreview(null)}>
                Close preview
              </button>
            </div>
          </div>
          <iframe key={preview.nonce} ref={frame} title="Sticker sheet preview" srcDoc={preview.html} onLoad={onFrameLoad} className="al-frame" />
        </div>
      )}
    </section>
  );
}
