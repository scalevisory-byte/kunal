import { useEffect, useState } from 'react';
import { api } from '../../api.js';

/*
 * The four lists behind the pickers: categories, the types under them, brands
 * and vendors.
 *
 * One screen, because they are four lists of names and four screens would be
 * four places to fix the same typo.
 *
 * Nothing here is a gate. An asset stores its category, brand and vendor as
 * TEXT, so a name typed before this list existed keeps working and nobody is
 * stuck at six in the evening because the vendor is not on a list yet. The
 * master makes typing easy; it is not a key, and taking a name off it does
 * not touch a single asset carrying that name.
 */

const VENDOR_BOXES = [
  ['contact_person', 'Who to ask for', 'Rashmi'],
  ['phone', 'Phone', '98250 11223'],
  ['email', 'Email', 'sales@…'],
  ['gstin', 'GSTIN', '24ABCDE1234F1Z5'],
  ['address', 'Address', 'Alkapuri, Vadodara'],
];

const LISTS = [
  [
    'category',
    'Categories',
    'These ARE the register’s groups — IT equipment, Furniture, Vehicles. Add one here and it becomes a group button on the register, with the Types under it counting towards it. A group can have subgroups (IT equipment › Laptops): pick the group under “Under”, or type it in the subgroup box beside the group.',
  ],
  [
    'type',
    'Types',
    'What sits under a category: Laptop, Printer, Desk. A Type decides which group an asset of that kind falls into, so moving one re-files every asset that carries it at once.',
  ],
  ['brand', 'Brands', 'Dell, HP, Samsung'],
  ['vendor', 'Vendors', 'Who it was bought from'],
];

export default function AssetMasters({ onError, onChanged, onListGroup }) {
  const [kind, setKind] = useState('category');
  const [rows, setRows] = useState([]);
  const [name, setName] = useState('');
  const [parent, setParent] = useState('');
  /* A vendor is somebody you ring up; the other three are just names. */
  const [contact, setContact] = useState({ contact_person: '', phone: '', email: '', address: '', gstin: '' });
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    try {
      const { masters } = await api.get('/people/asset-masters');
      setRows(masters);
      /*
       * ...and tell the register, which holds its own copy for the pickers
       * and loads it once. Without this, a Type added here did not reach the
       * "What" picker until the whole page was reloaded - which reads exactly
       * like the list not working.
       */
      onChanged?.(masters);
    } catch (err) {
      onError(err);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const categories = rows.filter((r) => r.kind === 'category');
  const shown = rows.filter((r) => r.kind === kind);

  /* Fixed assets and Movable assets as the two top groups (v2.57.25). Only
     the ones missing are made, so a second press makes nothing twice. */
  const SPLIT = ['Fixed assets', 'Movable assets'];
  const topNames = categories.filter((c) => !c.parent_id).map((c) => c.name.trim().toLowerCase());
  const missingSplit = SPLIT.filter((n) => !topNames.includes(n.toLowerCase()));
  const makeSplit = async () => {
    setBusy(true);
    try {
      for (const n of missingSplit) await api.post('/people/asset-masters', { kind: 'category', name: n, parent_id: null });
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const add = async () => {
    if (!name.trim()) return;
    setBusy(true);
    try {
      await api.post('/people/asset-masters', {
        kind,
        name: name.trim(),
        parent_id: kind === 'type' || kind === 'category' ? Number(parent) || null : null,
        ...(kind === 'vendor' ? contact : {}),
      });
      setName('');
      setContact({ contact_person: '', phone: '', email: '', address: '', gstin: '' });
      await load();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  /* Saved on blur, like every other detail box in the app. */
  const patch = async (row, key, value) => {
    if ((row[key] || '') === value) return;
    try {
      await api.patch(`/people/asset-masters/${row.id}`, { [key]: value });
      await load();
    } catch (err) {
      onError(err);
    }
  };

  /*
   * RENAME, SWITCH OFF, SUBGROUPS (v2.56.0 - "Asset Register, complete
   * options": create, edit, rename, activate/deactivate, subgroups, a
   * group-wise list, and never delete a group that has history).
   *
   * A group is a Category; its subgroups are the Types under it. Renaming a
   * Type renames it on every asset that carries it (the server does that and
   * the confirmation says how many). Switching off keeps every old asset in
   * its group and only stops the name being offered for a new one - which is
   * why a group with assets is switched off rather than deleted.
   */
  const rename = async (row) => {
    const next = window.prompt(
      row.kind === 'type' && row.assets
        ? `Rename ${row.name}?\n\n${row.assets} asset${row.assets === 1 ? '' : 's'} carry this type and will be renamed with it.`
        : `Rename ${row.name} to:`,
      row.name
    );
    if (!next || next.trim() === row.name) return;
    try {
      await api.patch(`/people/asset-masters/${row.id}`, { name: next.trim() });
      await load();
    } catch (err) {
      onError(err);
    }
  };
  const toggle = async (row) => {
    const on = !Number(row.active);
    if (
      !on &&
      !window.confirm(
        `Switch ${row.name} off?\n\nThe ${row.assets || 0} asset${row.assets === 1 ? '' : 's'} already under it keep it. It just stops being offered for a new one. You can switch it back on any time.`
      )
    )
      return;
    try {
      await api.patch(`/people/asset-masters/${row.id}`, { active: on });
      await load();
    } catch (err) {
      onError(err);
    }
  };
  /*
   * Under each group: its SUBGROUPS (categories under it, one level - v2.57.1)
   * and its TYPES (Laptop, Chair). Typed in place, keyed by what is added.
   */
  const [sub, setSub] = useState({});
  const addUnder = async (category, kind) => {
    const key = `${kind}-${category.id}`;
    const name = String(sub[key] || '').trim();
    if (!name) return;
    try {
      await api.post('/people/asset-masters', { kind, name, parent_id: category.id });
      setSub((s) => ({ ...s, [key]: '' }));
      await load();
    } catch (err) {
      onError(err);
    }
  };
  const hasHistory = (row) => (row.kind === 'category' || row.kind === 'type') && row.assets > 0;

  /* A group with types or subgroups under it cannot be removed on its own,
     and those had no remove button - so a group of empty types could not be
     cleared at all. Its empty types and subgroups now go with it, after the
     confirm names them; one still carrying assets blocks it, as before. */
  const under = (row) => rows.filter((c) => c.parent_id === row.id);
  const remove = async (row) => {
    const kids = row.kind === 'category' ? under(row) : [];
    const grandkids = kids.flatMap(under);
    const busy = [...kids, ...grandkids].filter((c) => Number(c.assets) > 0);
    if (busy.length) {
      onError(new Error(`${busy.map((c) => c.name).join(', ')} still carry assets — switch ${row.name} off instead, so they keep their group.`));
      return;
    }
    const going = [...grandkids, ...kids];
    if (
      !window.confirm(
        `Take ${row.name} off the list?\n\n` +
          (going.length ? `Also removes what is under it, none of which has any assets: ${going.map((c) => c.name).join(', ')}.\n\n` : '') +
          'Assets already carrying that name keep it — this only stops it being offered.'
      )
    )
      return;
    try {
      for (const c of going) await api.del(`/people/asset-masters/${c.id}`);
      await api.del(`/people/asset-masters/${row.id}`);
      await load();
    } catch (err) {
      onError(err);
    }
  };

  const current = LISTS.find(([k]) => k === kind);

  return (
    <div className="card">
      <div className="chips">
        {LISTS.map(([key, label, hint]) => (
          <button
            key={key}
            title={hint}
            className={`chip ${kind === key ? 'active' : ''}`}
            onClick={() => setKind(key)}
          >
            {label} <span className="muted">{rows.filter((r) => r.kind === key).length}</span>
          </button>
        ))}
      </div>
      <p className="muted small" style={{ marginTop: '0.5rem' }}>{current?.[2]}</p>

      <div className="row" style={{ marginTop: '0.6rem' }}>
        {kind === 'type' && (
          <label className="field inline">
            Under
            <select value={parent} onChange={(e) => setParent(e.target.value)}>
              <option value="">Choose a category…</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.parent_name ? `${c.parent_name} › ${c.name}` : c.name}</option>
              ))}
            </select>
          </label>
        )}
        {kind === 'category' && (
          <label className="field inline">
            Under
            <select value={parent} onChange={(e) => setParent(e.target.value)}>
              <option value="">— a group of its own</option>
              {categories.filter((c) => !c.parent_id).map((c) => (
                <option key={c.id} value={c.id}>a subgroup of {c.name}</option>
              ))}
            </select>
          </label>
        )}
        <input
          value={name}
          placeholder={kind === 'vendor' ? 'Rashmi Computers' : kind === 'brand' ? 'Dell' : 'IT equipment'}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && add()}
        />
        <button className="primary" disabled={busy || !name.trim() || (kind === 'type' && !parent)} onClick={add}>
          Add
        </button>
      </div>
      {kind === 'category' && missingSplit.length ? (
        <div className="banner master-split">
          <span>
            <strong>Fixed and movable as two groups.</strong> Make <b>Fixed assets</b> and <b>Movable assets</b>, then add
            subgroups under each — Fixed assets › Furniture, Movable assets › Laptops — and types under those. Everything
            in a group then reads Fixed or Movable on the register by itself; one asset can still be set by hand.
          </span>
          <button className="primary" disabled={busy} onClick={makeSplit}>
            Make {missingSplit.join(' and ')}
          </button>
        </div>
      ) : null}
      {kind === 'type' && !categories.length ? (
        <p className="muted small">Add a category first — a type under nothing is a type of nothing.</p>
      ) : null}

      {/* A vendor's details, typed with the name rather than afterwards. */}
      {kind === 'vendor' && (
        <div className="grid" style={{ marginTop: '0.5rem' }}>
          {VENDOR_BOXES.map(([key, label, placeholder]) => (
            <label className="field" key={key}>
              {label}
              <input
                value={contact[key]}
                placeholder={placeholder}
                onChange={(e) => setContact({ ...contact, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
      )}

      <div className="lines" style={{ marginTop: '0.7rem' }}>
        {!shown.length ? (
          <p className="muted small">Nothing on this list yet.</p>
        ) : (
          shown.map((row) => (
            <div key={row.id} className={`master-row${Number(row.active) === 0 ? ' master-off' : ''}`}>
              <span className="what">
                {kind === 'vendor' ? (
                  <button className="link" onClick={() => setOpen(open === row.id ? null : row.id)}>
                    {row.name}
                  </button>
                ) : (
                  row.name
                )}
                {row.parent_name ? <span className="muted small"> · under {row.parent_name}</span> : null}
                {kind === 'vendor' ? (
                  <span className="muted small">
                    {' '}
                    {[row.contact_person, row.phone].filter(Boolean).join(' · ') || 'no contact yet'}
                  </span>
                ) : null}
              </span>
              <span className="muted small master-count">
                {row.assets || 0} asset{row.assets === 1 ? '' : 's'}
                {Number(row.active) === 0 ? <span className="pill">switched off</span> : null}
              </span>
              <span className="master-acts">
                {kind === 'category' && onListGroup && row.assets > 0 ? (
                  <button className="link" onClick={() => onListGroup(`own:${row.name.trim().toLowerCase()}`)}>list them</button>
                ) : null}
                <button className="link" onClick={() => rename(row)}>rename</button>
                {(kind === 'category' || kind === 'type') && (
                  <button className="link" onClick={() => toggle(row)}>{Number(row.active) === 0 ? 'switch on' : 'switch off'}</button>
                )}
                <button
                  className="link"
                  disabled={hasHistory(row)}
                  title={hasHistory(row) ? `${row.assets} asset${row.assets === 1 ? '' : 's'} carry it — switch it off instead, so they keep their group` : undefined}
                  onClick={() => remove(row)}
                >
                  remove
                </button>
              </span>
              {kind === 'category' ? (
                <>
                  {/* Subgroups only under a top-level group: one level, never deeper. */}
                  {!row.parent_id ? (
                    <div className="master-subs">
                      <span className="muted small">Subgroups:</span>{' '}
                      {rows
                        .filter((c) => c.kind === 'category' && c.parent_id === row.id)
                        .map((c) => (
                          <span key={c.id} className={`chip${Number(c.active) === 0 ? ' chip-off' : ''}`} title={`${c.assets || 0} assets`}>
                            {c.name} <span className="chip-n">{c.assets || 0}</span>
                            <button
                              type="button"
                              className="chip-x"
                              disabled={Number(c.assets) > 0}
                              aria-label={`Remove ${c.name}`}
                              title={Number(c.assets) > 0 ? `${c.assets} asset${Number(c.assets) === 1 ? '' : 's'} carry it — switch it off instead` : `Remove ${c.name}`}
                              onClick={() => remove(c)}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      <input
                        className="master-sub-input"
                        value={sub[`category-${row.id}`] || ''}
                        placeholder="+ subgroup, e.g. Laptops"
                        onChange={(e) => setSub((s) => ({ ...s, [`category-${row.id}`]: e.target.value }))}
                        onKeyDown={(e) => e.key === 'Enter' && addUnder(row, 'category')}
                      />
                    </div>
                  ) : null}
                  <div className="master-subs">
                    <span className="muted small">Types:</span>{' '}
                    {rows
                      .filter((t) => t.kind === 'type' && t.parent_id === row.id)
                      .map((t) => (
                        <span key={t.id} className={`chip${Number(t.active) === 0 ? ' chip-off' : ''}`} title={`${t.assets || 0} assets`}>
                          {t.name} <span className="chip-n">{t.assets || 0}</span>
                            <button
                              type="button"
                              className="chip-x"
                              disabled={Number(t.assets) > 0}
                              aria-label={`Remove ${t.name}`}
                              title={Number(t.assets) > 0 ? `${t.assets} asset${Number(t.assets) === 1 ? '' : 's'} carry it — switch it off instead` : `Remove ${t.name}`}
                              onClick={() => remove(t)}
                            >
                              ×
                            </button>
                        </span>
                      ))}
                    <input
                      className="master-sub-input"
                      value={sub[`type-${row.id}`] || ''}
                      placeholder="+ type, e.g. Laptop"
                      onChange={(e) => setSub((s) => ({ ...s, [`type-${row.id}`]: e.target.value }))}
                      onKeyDown={(e) => e.key === 'Enter' && addUnder(row, 'type')}
                    />
                  </div>
                </>
              ) : null}
              {kind === 'vendor' && open === row.id ? (
                <div className="grid master-contact">
                  {VENDOR_BOXES.map(([key, label, placeholder]) => (
                    <label className="field" key={key}>
                      {label}
                      <input
                        key={`${row.id}-${key}-${row[key] ?? ''}`}
                        defaultValue={row[key] || ''}
                        placeholder={placeholder}
                        onBlur={(e) => patch(row, key, e.target.value)}
                      />
                    </label>
                  ))}
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
