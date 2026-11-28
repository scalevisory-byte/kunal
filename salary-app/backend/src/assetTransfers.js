/**
 * MOVING ASSETS FROM ONE BRANCH TO ANOTHER (v2.55.0).
 *
 * Dinesh picked "Asset: branch transfer slip" from the list of what the asset
 * brief still lacked. Before this an asset changed branch by somebody editing
 * the Branch or Location box - which left no record that it moved, when, why,
 * or who carried it, and nothing to sign at the other end.
 *
 * A TRANSFER IS A SLIP: one number (TR-0001), the assets on it, where each
 * came from and where they are going, who sent them and who carried them.
 *
 *   - Dispatching it MOVES the register: the branch and location change at
 *     once, so the register says where the thing is going rather than where
 *     it used to be. Each item keeps where it came FROM, so the slip and the
 *     asset's history can say both.
 *   - Receiving it is a separate act at the other end - who signed for it and
 *     when. Until then the slip reads "in transit".
 *   - Cancelling one not yet received puts each asset back where it came from,
 *     but only an asset still where this slip sent it and on no later slip:
 *     one moved again since has a newer move, and undoing this one must not
 *     undo that - not even half of it.
 *   - A number is never reused: the series reads the highest used.
 *   - Nothing written off or disposed can be sent anywhere.
 *   - The holder is untouched. A laptop that goes with the person who uses it
 *     stays theirs; the slip says so.
 */
import { audit, db } from './db.js';
import { todayIso } from '../../shared/today.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS asset_transfers (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    number         TEXT NOT NULL UNIQUE,
    to_branch_id   INTEGER REFERENCES branches(id) ON DELETE SET NULL,
    to_branch_name TEXT,
    to_location    TEXT,
    transfer_on    TEXT NOT NULL,
    reason         TEXT,
    sent_by        TEXT,
    carried_by     TEXT,
    received_by    TEXT,
    received_on    TEXT,
    cancelled_on   TEXT,
    cancelled_why  TEXT,
    created_by     TEXT,
    created_at     TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS asset_transfer_items (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    transfer_id      INTEGER NOT NULL REFERENCES asset_transfers(id) ON DELETE CASCADE,
    asset_id         INTEGER REFERENCES assets(id) ON DELETE SET NULL,
    code             TEXT,
    label            TEXT,
    holder           TEXT,
    from_branch_id   INTEGER,
    from_branch_name TEXT,
    from_location    TEXT,
    UNIQUE (transfer_id, asset_id)
  );
`);

const clean = (v) => {
  const s = String(v ?? '').trim();
  return s || null;
};

const nextNumber = () => {
  const rows = db.prepare(`SELECT number FROM asset_transfers`).all();
  const high = rows.reduce((m, r) => Math.max(m, Number(String(r.number).replace(/\D/g, '')) || 0), 0);
  return `TR-${String(high + 1).padStart(4, '0')}`;
};

const branchName = (id) => (id ? db.prepare(`SELECT name FROM branches WHERE id = ?`).get(Number(id))?.name || null : null);

export const transferStatus = (t) => (t.cancelled_on ? 'cancelled' : t.received_on ? 'received' : 'in_transit');

const dress = (t) => {
  if (!t) return null;
  const items = db
    .prepare(
      `SELECT i.*, a.code AS current_code, a.branch_id AS now_branch_id, a.location AS now_location
         FROM asset_transfer_items i LEFT JOIN assets a ON a.id = i.asset_id
        WHERE i.transfer_id = ? ORDER BY i.id`
    )
    .all(t.id);
  return { ...t, status: transferStatus(t), items, count: items.length };
};

export const getTransfer = (id) => dress(db.prepare(`SELECT * FROM asset_transfers WHERE id = ?`).get(Number(id)));

export function listTransfers({ status, asset_id } = {}) {
  let rows = db.prepare(`SELECT * FROM asset_transfers ORDER BY transfer_on DESC, id DESC`).all().map(dress);
  if (status) rows = rows.filter((t) => t.status === status);
  if (asset_id) rows = rows.filter((t) => t.items.some((i) => Number(i.asset_id) === Number(asset_id)));
  return rows;
}

/** One asset's moves, for its history tab. */
export const transfersForAsset = (assetId) =>
  db
    .prepare(
      `SELECT t.*, i.from_branch_name, i.from_location
         FROM asset_transfer_items i JOIN asset_transfers t ON t.id = i.transfer_id
        WHERE i.asset_id = ? ORDER BY t.transfer_on, t.id`
    )
    .all(Number(assetId));

/**
 * Send assets to another branch or place.
 *
 * @param input { asset_ids | codes, to_branch_id, to_location, transfer_on, reason, sent_by, carried_by }
 */
export const createTransfer = db.transaction((input = {}, { by = null } = {}) => {
  const toBranch = Number(input.to_branch_id) || null;
  const toLocation = clean(input.to_location);
  if (!toBranch && !toLocation) throw new Error('say where it is going - a branch, a place, or both');
  if (toBranch && !branchName(toBranch)) throw new Error('that branch is not on the list');
  const on = clean(input.transfer_on) || todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new Error('the transfer date is not a date');

  const ids = new Set((Array.isArray(input.asset_ids) ? input.asset_ids : []).map(Number).filter(Boolean));
  for (const code of Array.isArray(input.codes) ? input.codes : []) {
    const found = db.prepare(`SELECT id FROM assets WHERE code = ? COLLATE NOCASE OR old_code = ? COLLATE NOCASE`).get(String(code).trim(), String(code).trim());
    if (!found) throw new Error(`no asset with the code ${code}`);
    ids.add(found.id);
  }
  if (!ids.size) throw new Error('pick at least one asset to send');

  const assets = [...ids].map((id) => {
    const a = db
      .prepare(
        `SELECT a.*, b.name AS branch_name, e.name AS employee_name
           FROM assets a LEFT JOIN branches b ON b.id = a.branch_id LEFT JOIN employees e ON e.id = a.employee_id
          WHERE a.id = ?`
      )
      .get(id);
    if (!a) throw new Error('one of those assets is not on the register');
    if (a.written_off_on || a.state === 'disposed') throw new Error(`${a.code || a.label} is off the register - it cannot be sent anywhere`);
    const sameBranch = !toBranch || Number(a.branch_id) === toBranch;
    const samePlace = !toLocation || String(a.location || '').trim().toLowerCase() === toLocation.toLowerCase();
    if (sameBranch && samePlace) throw new Error(`${a.code || a.label} is already there`);
    return a;
  });

  const number = nextNumber();
  const toName = branchName(toBranch);
  const info = db
    .prepare(
      `INSERT INTO asset_transfers (number, to_branch_id, to_branch_name, to_location, transfer_on, reason, sent_by, carried_by, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(number, toBranch, toName, toLocation, on, clean(input.reason), clean(input.sent_by), clean(input.carried_by), by);
  const id = info.lastInsertRowid;

  for (const a of assets) {
    db.prepare(
      `INSERT INTO asset_transfer_items (transfer_id, asset_id, code, label, holder, from_branch_id, from_branch_name, from_location)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, a.id, a.code, a.label || a.kind, a.employee_name || null, a.branch_id || null, a.branch_name || null, a.location || null);
    if (toBranch) db.prepare(`UPDATE assets SET branch_id = ? WHERE id = ?`).run(toBranch, a.id);
    if (toLocation) db.prepare(`UPDATE assets SET location = ? WHERE id = ?`).run(toLocation, a.id);
    audit({
      who: by,
      action: 'transfer',
      entity: 'assets',
      entity_id: a.id,
      label: a.code || a.label,
      field: 'branch / location',
      from_value: [a.branch_name, a.location].filter(Boolean).join(' / ') || 'not said',
      to_value: [toName, toLocation].filter(Boolean).join(' / '),
      note: number,
    });
  }
  return getTransfer(id);
});

/** Signed for at the other end. */
export function receiveTransfer(id, { received_by, received_on } = {}, { by = null } = {}) {
  const t = getTransfer(id);
  if (!t) throw new Error('that slip is not on record');
  if (t.cancelled_on) throw new Error('that slip was cancelled');
  if (t.received_on) throw new Error(`already received on ${t.received_on}`);
  const who = clean(received_by);
  if (!who) throw new Error('say who received it');
  const on = clean(received_on) || todayIso();
  if (on < t.transfer_on) throw new Error('it cannot arrive before it was sent');
  db.prepare(`UPDATE asset_transfers SET received_by = ?, received_on = ? WHERE id = ?`).run(who, on, t.id);
  audit({ who: by, action: 'received', entity: 'asset_transfers', entity_id: t.id, label: t.number, note: `received by ${who}` });
  return getTransfer(t.id);
}

/** Called off before it arrived: each asset goes back where it came from. */
export const cancelTransfer = db.transaction((id, { note } = {}, { by = null } = {}) => {
  const t = getTransfer(id);
  if (!t) throw new Error('that slip is not on record');
  if (t.cancelled_on) throw new Error('already cancelled');
  if (t.received_on) throw new Error('it has been received - send it back on a new slip instead');
  const why = clean(note);
  if (!why) throw new Error('say why it is being cancelled');
  let restored = 0;
  for (const i of t.items) {
    if (!i.asset_id) continue;
    // On a later slip that still stands: that move is newer, and undoing this
    // one must not undo it.
    const later = db
      .prepare(
        `SELECT 1 FROM asset_transfer_items i2 JOIN asset_transfers t2 ON t2.id = i2.transfer_id
          WHERE i2.asset_id = ? AND t2.id > ? AND t2.cancelled_on IS NULL`
      )
      .get(i.asset_id, t.id);
    if (later) continue;
    const stillHere =
      (!t.to_branch_id || Number(i.now_branch_id) === Number(t.to_branch_id)) &&
      (!t.to_location || String(i.now_location || '') === String(t.to_location));
    if (!stillHere) continue;
    if (t.to_branch_id) db.prepare(`UPDATE assets SET branch_id = ? WHERE id = ?`).run(i.from_branch_id || null, i.asset_id);
    if (t.to_location) db.prepare(`UPDATE assets SET location = ? WHERE id = ?`).run(i.from_location || null, i.asset_id);
    restored += 1;
  }
  db.prepare(`UPDATE asset_transfers SET cancelled_on = ?, cancelled_why = ? WHERE id = ?`).run(todayIso(), why, t.id);
  audit({ who: by, action: 'cancelled', entity: 'asset_transfers', entity_id: t.id, label: t.number, note: why });
  return { ...getTransfer(t.id), restored };
});
