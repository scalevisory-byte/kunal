/**
 * The receiving end of a branch machine's punches (v2.59.0).
 *
 * The protocol is in shared/adms.js. This file is what the server does with
 * it, and it holds to the two rules every other punch feed here holds to:
 *
 *  1. FILING A PUNCH TOUCHES NO ATTENDANCE AND NO MONEY. Received punches go
 *     into the same `device_punches` store the network collector fills, under
 *     the same unique index, so a machine resending its whole log adds
 *     nothing twice.
 *  2. TURNING THEM INTO ATTENDANCE IS THE SAME `importStored` -> `applyPunches`
 *     every other source goes through, with the same guards as the scheduled
 *     pull: it never opens a month, never writes into a locked one, never
 *     overrules a mark somebody set, and never throws.
 *
 * AND ONE RULE OF ITS OWN: A MACHINE NOBODY HAS SET UP IS REFUSED, NOT
 * IGNORED. This address is on the internet, and a machine is identified only
 * by the serial number it sends. Anything not registered is answered with
 * something other than "OK", so a real machine KEEPS its punches and retries -
 * nothing is lost while the office has not yet said which branch it is - and
 * the knock is recorded so the office can add it with one press.
 *
 * THE HONEST LIMIT, said on the screen too: the serial is printed on the
 * machine, so somebody who has read it could post punches as it. Every punch
 * carries the machine it came in on and the address it came from, and the
 * punch log shows both. That is the same limit as a forwarded punch link.
 */
import { db } from './db.js';
import { log } from './logger.js';
import { config } from './config.js';
import { savePunches, importStored } from './devices.js';
import { monthForAuto } from './bizcompass.js';
import { cleanSerial, optionsReply, parseAttlog, NOT_SET_UP } from '../../shared/adms.js';

const now = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

/* The columns on punch_devices (mode, serial, push_stamp, last_seen_*) are
   added in devices.js, which writes them; this file only reads them. */
db.exec(`
  CREATE TABLE IF NOT EXISTS adms_knocks (
    serial     TEXT PRIMARY KEY,
    ip         TEXT,
    first_at   TEXT NOT NULL,
    last_at    TEXT NOT NULL,
    hits       INTEGER NOT NULL DEFAULT 0,
    waiting    INTEGER NOT NULL DEFAULT 0
  );
`);

export const deviceBySerial = (serial) => {
  const sn = cleanSerial(serial);
  if (!sn) return null;
  return db.prepare(
    "SELECT * FROM punch_devices WHERE serial = ? AND mode = 'push'"
  ).get(sn) || null;
};

/**
 * A machine we do not know said hello. Recorded so the office can add it, with
 * how many punches it has tried to send (`waiting`) - "it is knocking and has
 * forty punches waiting" is the sentence that gets somebody to press Add.
 */
function recordKnock(serial, ip, waiting = 0) {
  const sn = cleanSerial(serial);
  if (!sn) return;
  db.prepare(`
    INSERT INTO adms_knocks (serial, ip, first_at, last_at, hits, waiting)
    VALUES (@sn, @ip, @at, @at, 1, @waiting)
    ON CONFLICT(serial) DO UPDATE SET
      ip = @ip, last_at = @at, hits = hits + 1,
      waiting = MAX(waiting, @waiting)
  `).run({ sn, ip: ip || null, at: now(), waiting });
}

/** Knocks from machines still not set up, newest first. */
export function listKnocks() {
  return db.prepare(`
    SELECT k.* FROM adms_knocks k
     WHERE NOT EXISTS (SELECT 1 FROM punch_devices d WHERE d.serial = k.serial)
     ORDER BY k.last_at DESC
     LIMIT 20
  `).all();
}

const seen = (device, ip) => {
  db.prepare(`
    UPDATE punch_devices SET last_seen_at = ?, last_seen_ip = ? WHERE id = ?
  `).run(now(), ip || null, device.id);
};

/**
 * GET /iclock/cdata - the machine introducing itself.
 * Returns { status, text }.
 */
export function hello({ serial, ip }) {
  const device = deviceBySerial(serial);
  if (!device || !device.active) {
    recordKnock(serial, ip);
    return { status: 403, text: NOT_SET_UP };
  }
  seen(device, ip);
  return { status: 200, text: optionsReply(device.serial, { stamp: device.push_stamp }) };
}

/**
 * POST /iclock/cdata - the machine sending something.
 *
 * Only ATTLOG is filed. Anything else it sends (its user list, operation log,
 * photos) is acknowledged with OK and dropped: the options reply asked for
 * punches only, and an OK stops it sending the same thing for ever.
 */
export function receive({ serial, table, stamp, body, ip }) {
  const device = deviceBySerial(serial);
  if (!device || !device.active) {
    const waiting = String(table).toUpperCase() === 'ATTLOG'
      ? parseAttlog(body).punches.length
      : 0;
    recordKnock(serial, ip, waiting);
    return { status: 403, text: NOT_SET_UP };
  }
  seen(device, ip);
  if (String(table).toUpperCase() !== 'ATTLOG') return { status: 200, text: 'OK' };

  const parsed = parseAttlog(body);
  const saved = savePunches(device.id, parsed.punches);
  db.prepare(`
    UPDATE punch_devices
       SET last_try_at = @at, last_ok_at = @at, last_error = NULL,
           last_read = @read, last_added = @added,
           push_stamp = COALESCE(@stamp, push_stamp)
     WHERE id = @id
  `).run({
    at: now(),
    read: saved.seen,
    added: saved.added,
    stamp: /^\d+$/.test(String(stamp ?? '')) ? String(stamp) : null,
    id: device.id,
  });
  if (saved.added) {
    log.info(`branch machine ${device.name}: ${saved.added} new punch${saved.added === 1 ? '' : 'es'}`);
    scheduleApply();
  }
  /*
   * OK with the number of LINES, not of new punches. The machine counts what
   * it sent; a line we already held, or one dated 2000-01-01, is still a line
   * it can stop resending.
   */
  return { status: 200, text: `OK: ${parsed.lines}` };
}

/* ---------------- onto the grid ---------------- */

/**
 * How long to wait after the last punch before putting them on the grid.
 * Realtime machines post one punch at a time, and nine o'clock is eighty of
 * them in ten minutes; applying the month after every single one would be
 * eighty rewrites of the same days. 0 switches the automatic step off and
 * leaves it to the "Write the marks" button.
 */
export const applySeconds = () => {
  const raw = process.env.ADMS_APPLY_SECONDS;
  if (raw === undefined || raw === '') return 60;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 60;
};

let applyTimer = null;
let lastApply = null;

export const lastPushApply = () => lastApply;

/** The same guarded step the scheduled pull takes. Never throws. */
export function applyNow(at = new Date()) {
  try {
    const { period, why } = monthForAuto(at);
    if (!period) {
      lastApply = { at: at.toISOString(), written: 0, note: `punches kept; ${why}` };
      return lastApply;
    }
    const got = importStored(period.id, { dryRun: false });
    lastApply = {
      at: at.toISOString(),
      period: period.label || `${period.month}/${period.year}`,
      written: got.body?.written ?? 0,
      note: got.error || '',
    };
    return lastApply;
  } catch (err) {
    lastApply = { at: at.toISOString(), written: 0, error: err.message };
    log.warn(`branch machines: putting punches on the grid failed - ${err.message}`);
    return lastApply;
  }
}

function scheduleApply() {
  const seconds = applySeconds();
  if (!seconds) return;
  if (applyTimer) clearTimeout(applyTimer);
  applyTimer = setTimeout(() => { applyTimer = null; applyNow(); }, seconds * 1000);
  applyTimer.unref?.();
}

/** What the office types into the machine. */
export function pushAddress() {
  const url = config.publicUrl;
  if (!url) return { host: '', https: true, port: 443, note: 'PUBLIC_URL is not set on the server' };
  try {
    const u = new URL(url);
    const https = u.protocol === 'https:';
    return { host: u.hostname, https, port: Number(u.port) || (https ? 443 : 80), note: '' };
  } catch {
    return { host: '', https: true, port: 443, note: `PUBLIC_URL "${url}" is not an address` };
  }
}
