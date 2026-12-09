import crypto from 'node:crypto';
import { audit, db, getEmployee, listEmployees } from './db.js';
import { listPunches, recordPunch } from './attendanceSelf.js';
import {
  KIOSK_SESSION_MINUTES,
  PIN_LOCK_MINUTES,
  afterWrongPin,
  lockedNow,
  newPin,
  offeredBy,
  pinShapeOk,
} from '../../shared/kiosk.js';
import { nextKind } from '../../shared/punchClock.js';
import { makeToken, readToken } from './tokens.js';
import { todayIso } from '../../shared/today.js';

/*
 * THE SHARED PUNCH DEVICE (v2.67.0). The rules are in shared/kiosk.js; this
 * is where they meet the database.
 *
 * A device is a row here plus a link the office opens once on the tablet:
 * /kiosk/<id>.<key>. Only a hash of the key is kept, so the link cannot be
 * read back out of the database or off a screen - "New link" makes another
 * and the old one stops working at once. It does NOT ride on LINK_SECRET,
 * which can be unset or changed; a tablet bolted to a wall must not stop
 * punching because a server setting moved.
 *
 * PINS ARE THEIR OWN TABLE, never a column on employees: the employee row is
 * read with SELECT e.* by a dozen screens, and a PIN, even scrambled, has no
 * business travelling with it.
 *
 * Every punch goes through recordPunch - the same function as the phone and
 * the personal link - so the photo, the roll-up onto the grid and the punch
 * log are one path. Two paths from a punch to an attendance row is how two
 * sets of rules come to disagree.
 */

db.exec(`
  CREATE TABLE IF NOT EXISTS punch_kiosks (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    name         TEXT NOT NULL,
    company_id   INTEGER REFERENCES companies(id) ON DELETE SET NULL,
    branch_id    INTEGER REFERENCES branches(id) ON DELETE SET NULL,
    key_hash     TEXT NOT NULL,
    active       INTEGER NOT NULL DEFAULT 1,
    created_by   TEXT,
    created_at   TEXT NOT NULL DEFAULT (datetime('now')),
    last_seen_at TEXT,
    last_ip      TEXT
  );
  CREATE TABLE IF NOT EXISTS kiosk_pins (
    employee_id  INTEGER PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
    pin_hash     TEXT NOT NULL,
    set_by       TEXT,
    set_at       TEXT NOT NULL DEFAULT (datetime('now')),
    failures     INTEGER NOT NULL DEFAULT 0,
    locked_until TEXT
  );
`);

const hashKey = (key) => crypto.createHash('sha256').update(String(key)).digest('hex');

function hashPin(pin) {
  const salt = crypto.randomBytes(8).toString('hex');
  const hash = crypto.scryptSync(String(pin), salt, 32).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

function pinMatches(pin, stored) {
  const [kind, salt, hash] = String(stored || '').split(':');
  if (kind !== 'scrypt' || !salt || !hash) return false;
  const got = crypto.scryptSync(String(pin), salt, 32);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/** The device as the office sees it - never the key, never its hash. */
const KIOSK_FIELDS = ['id', 'name', 'company_id', 'branch_id', 'active', 'created_by', 'created_at', 'last_seen_at', 'last_ip'];
const forOffice = (row) =>
  row
    ? {
        ...Object.fromEntries(KIOSK_FIELDS.map((k) => [k, row[k] ?? null])),
        active: !!row.active,
        company_name: row.company_name || '',
        branch_name: row.branch_name || '',
        punches_today: row.punches_today || 0,
      }
    : null;

const SELECT = `
  SELECT k.*, c.name AS company_name, b.name AS branch_name,
         (SELECT COUNT(*) FROM punch_events p WHERE p.kiosk_id = k.id AND p.day = @today) AS punches_today
    FROM punch_kiosks k
    LEFT JOIN companies c ON c.id = k.company_id
    LEFT JOIN branches b ON b.id = k.branch_id`;

export const listKiosks = () =>
  db.prepare(`${SELECT} ORDER BY k.active DESC, k.name`).all({ today: todayIso() }).map(forOffice);

const kioskRow = (id) => db.prepare(`${SELECT} WHERE k.id = @id`).get({ id: Number(id), today: todayIso() });

function cleanPlace({ company_id, branch_id }) {
  const company = company_id ? db.prepare(`SELECT id FROM companies WHERE id = ?`).get(Number(company_id)) : null;
  if (company_id && !company) throw new Error('That company does not exist.');
  let branch = null;
  if (branch_id) {
    branch = db.prepare(`SELECT id, company_id FROM branches WHERE id = ?`).get(Number(branch_id));
    if (!branch) throw new Error('That branch does not exist.');
    if (company && branch.company_id !== company.id) throw new Error('That branch belongs to another company.');
  }
  return { company_id: company?.id ?? branch?.company_id ?? null, branch_id: branch?.id ?? null };
}

/** A new device. The link comes back ONCE - only its hash is kept. */
export function createKiosk({ name, company_id, branch_id } = {}, by = 'office') {
  const label = String(name || '').trim();
  if (!label) throw new Error('Give the device a name, e.g. "Gate tablet".');
  const place = cleanPlace({ company_id, branch_id });
  const key = crypto.randomBytes(24).toString('base64url');
  const { lastInsertRowid } = db
    .prepare(`INSERT INTO punch_kiosks (name, company_id, branch_id, key_hash, created_by) VALUES (?, ?, ?, ?, ?)`)
    .run(label.slice(0, 60), place.company_id, place.branch_id, hashKey(key), by);
  audit({ who: by, action: 'added a punch device', entity: 'kiosk', entity_id: lastInsertRowid, label: label });
  return { kiosk: forOffice(kioskRow(lastInsertRowid)), link: `/kiosk/${lastInsertRowid}.${key}` };
}

/** A new link for an existing device; the old one stops working at once. */
export function newKioskLink(id, by = 'office') {
  const row = kioskRow(id);
  if (!row) return null;
  const key = crypto.randomBytes(24).toString('base64url');
  db.prepare(`UPDATE punch_kiosks SET key_hash = ? WHERE id = ?`).run(hashKey(key), row.id);
  audit({ who: by, action: 'gave a punch device a new link', entity: 'kiosk', entity_id: row.id, label: row.name });
  return { kiosk: forOffice(kioskRow(row.id)), link: `/kiosk/${row.id}.${key}` };
}

export function updateKiosk(id, patch = {}, by = 'office') {
  const row = kioskRow(id);
  if (!row) return null;
  const next = {
    name: 'name' in patch ? String(patch.name || '').trim().slice(0, 60) : row.name,
    active: 'active' in patch ? (patch.active ? 1 : 0) : row.active,
    ...('company_id' in patch || 'branch_id' in patch
      ? cleanPlace({
          company_id: 'company_id' in patch ? patch.company_id : row.company_id,
          branch_id: 'branch_id' in patch ? patch.branch_id : row.branch_id,
        })
      : { company_id: row.company_id, branch_id: row.branch_id }),
  };
  if (!next.name) throw new Error('Give the device a name.');
  db.prepare(
    `UPDATE punch_kiosks SET name = @name, active = @active, company_id = @company_id, branch_id = @branch_id WHERE id = @id`
  ).run({ ...next, id: row.id });
  if (next.active !== row.active) {
    audit({
      who: by,
      action: next.active ? 'switched a punch device on' : 'switched a punch device off',
      entity: 'kiosk',
      entity_id: row.id,
      label: next.name,
    });
  }
  return forOffice(kioskRow(row.id));
}

/** Removing a device keeps every punch it took - they are attendance already collected. */
export function deleteKiosk(id, by = 'office') {
  const row = kioskRow(id);
  if (!row) return false;
  db.prepare(`DELETE FROM punch_kiosks WHERE id = ?`).run(row.id);
  audit({ who: by, action: 'removed a punch device', entity: 'kiosk', entity_id: row.id, label: row.name });
  return true;
}

/** The device a link opens, or null - wrong key, unknown id or switched off. */
export function kioskFromToken(token) {
  const [idText, key] = String(token || '').split('.');
  const id = Number(idText);
  if (!id || !key) return null;
  const row = db.prepare(`SELECT * FROM punch_kiosks WHERE id = ?`).get(id);
  if (!row || !row.active) return null;
  const a = Buffer.from(hashKey(key));
  const b = Buffer.from(String(row.key_hash));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return row;
}

export const touchKiosk = (kiosk, ip) =>
  db.prepare(`UPDATE punch_kiosks SET last_seen_at = datetime('now'), last_ip = ? WHERE id = ?`).run(ip || null, kiosk.id);

/* ---------------- PINs ---------------- */

const pinRow = (employeeId) => db.prepare(`SELECT * FROM kiosk_pins WHERE employee_id = ?`).get(Number(employeeId));

/** Who has a PIN - ids and when it was set, never the PIN. */
export function pinStatus() {
  const out = {};
  for (const row of db.prepare(`SELECT employee_id, set_at, locked_until FROM kiosk_pins`).all()) {
    out[row.employee_id] = { set_at: row.set_at, locked: lockedNow(row.locked_until) };
  }
  return out;
}

/**
 * A new PIN for each of these people. The PINs come back ONCE, to be handed
 * over; afterwards there is nothing to look one up from. `onlyMissing` leaves
 * anybody who already has one alone - pressing "everybody" twice must not
 * change eighty PINs people have already learnt.
 */
export function givePins(employeeIds = [], { onlyMissing = false, by = 'office' } = {}) {
  const out = [];
  const put = db.prepare(
    `INSERT INTO kiosk_pins (employee_id, pin_hash, set_by, set_at, failures, locked_until)
     VALUES (?, ?, ?, datetime('now'), 0, NULL)
     ON CONFLICT(employee_id) DO UPDATE SET pin_hash = excluded.pin_hash, set_by = excluded.set_by,
       set_at = excluded.set_at, failures = 0, locked_until = NULL`
  );
  db.transaction(() => {
    for (const raw of employeeIds) {
      const employee = getEmployee(Number(raw));
      if (!employee || !employee.active) continue;
      if (onlyMissing && pinRow(employee.id)) continue;
      const pin = newPin();
      put.run(employee.id, hashPin(pin), by);
      out.push({ id: employee.id, name: employee.name, code: employee.code || '', pin });
    }
  })();
  if (out.length) {
    audit({
      who: by,
      action: out.length === 1 ? 'gave a punch PIN' : 'gave punch PINs',
      entity: 'kiosk_pin',
      entity_id: out.length === 1 ? out[0].id : null,
      label: out.length === 1 ? out[0].name : `${out.length} people`,
    });
  }
  return out;
}

export function clearPin(employeeId, by = 'office') {
  const employee = getEmployee(Number(employeeId));
  const gone = db.prepare(`DELETE FROM kiosk_pins WHERE employee_id = ?`).run(Number(employeeId)).changes > 0;
  if (gone) audit({ who: by, action: 'took a punch PIN away', entity: 'kiosk_pin', entity_id: Number(employeeId), label: employee?.name || '' });
  return gone;
}

/* ---------------- what the device itself may do ---------------- */

/** Only what the device needs to draw a name: no salary, no phone, nothing else. */
export function kioskPeople(kiosk) {
  const pins = pinStatus();
  return listEmployees({ active: true })
    .filter((e) => offeredBy(kiosk, e))
    .map((e) => ({
      id: e.id,
      name: e.name,
      code: e.code || '',
      designation: e.designation || '',
      has_pin: !!pins[e.id],
    }));
}

/**
 * Step one: the name and the PIN. Right -> a two-minute pass for the camera
 * and which way round the punch goes. Wrong -> counted against the PERSON, not
 * the device, so moving to another tablet does not reset it.
 */
export function checkPin(kiosk, employeeId, pin, now = new Date()) {
  const employee = getEmployee(Number(employeeId));
  if (!employee || !offeredBy(kiosk, employee)) return { ok: false, status: 404, error: 'Not found on this device.' };
  const row = pinRow(employee.id);
  if (!row) return { ok: false, status: 400, error: 'You have no punch PIN yet. Ask the office for one.' };
  if (lockedNow(row.locked_until, now)) {
    return { ok: false, status: 423, error: `Too many wrong PINs. Try again after ${PIN_LOCK_MINUTES} minutes, or ask the office.` };
  }
  if (!pinShapeOk(pin) || !pinMatches(pin, row.pin_hash)) {
    const next = afterWrongPin(row.failures, now);
    db.prepare(`UPDATE kiosk_pins SET failures = ?, locked_until = ? WHERE employee_id = ?`).run(next.failures, next.locked_until, employee.id);
    if (next.locked_until) {
      audit({ who: kiosk.name, action: 'locked a punch PIN after wrong tries', entity: 'kiosk_pin', entity_id: employee.id, label: employee.name });
      return { ok: false, status: 423, error: `That PIN is wrong. Locked for ${PIN_LOCK_MINUTES} minutes - ask the office.` };
    }
    return { ok: false, status: 401, error: 'That PIN is wrong. Try again.' };
  }
  db.prepare(`UPDATE kiosk_pins SET failures = 0, locked_until = NULL WHERE employee_id = ?`).run(employee.id);
  const today = listPunches({ employee_id: employee.id, day: todayIso() });
  return {
    ok: true,
    pass: makeToken('kiosk-punch', { k: kiosk.id, e: employee.id, n: crypto.randomBytes(6).toString('base64url') }, { minutes: KIOSK_SESSION_MINUTES }),
    employee: { id: employee.id, name: employee.name },
    next: nextKind(today),
    punches: today.map((p) => ({ at: p.at, kind: p.kind })),
  };
}

/**
 * Step two: the photo, against the pass. ALWAYS needs a photo, whatever the
 * phone-punch rule says - on a shared device the photo is the only thing that
 * says who stood in front of it. Not judged against the fence: the device is
 * the office's own and stands where the office put it.
 */
const usedPasses = new Map();
const forgetOldPasses = () => {
  const cutoff = Date.now() - (KIOSK_SESSION_MINUTES + 1) * 60000;
  for (const [k, t] of usedPasses) if (t < cutoff) usedPasses.delete(k);
};

export function kioskPunch(kiosk, { pass, photo, point = null, accuracy = null, ip = null } = {}) {
  const claim = readToken('kiosk-punch', pass);
  if (!claim || claim.k !== kiosk.id) return { ok: false, status: 403, error: 'That took too long. Tap your name again.' };
  /* One PIN, one punch. A pass that could be sent twice would let a double
     tap file an IN and then an OUT a second later. */
  forgetOldPasses();
  if (usedPasses.has(pass)) return { ok: false, status: 409, error: 'That punch is already in. Tap your name again for the next one.' };
  if (!photo) return { ok: false, status: 400, error: 'A photo is needed to punch here.' };
  const employee = getEmployee(Number(claim.e));
  if (!employee || !offeredBy(kiosk, employee)) return { ok: false, status: 404, error: 'Not found on this device.' };
  const today = listPunches({ employee_id: employee.id, day: todayIso() });
  const kind = nextKind(today);
  const result = recordPunch({
    employee,
    kind,
    point,
    accuracy,
    source: 'kiosk',
    ip,
    restrictions: { enabled: true, requireLocation: false, allowOutsideFence: true },
    photo,
    kiosk_id: kiosk.id,
  });
  if (!result.ok) return { ok: false, status: 400, error: result.reason };
  usedPasses.set(pass, Date.now());
  return {
    ok: true,
    name: employee.name,
    kind,
    at: new Date().toISOString(),
    punches: result.punches.map((p) => ({ at: p.at, kind: p.kind })),
  };
}
