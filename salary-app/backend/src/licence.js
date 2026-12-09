/**
 * Checking a licence key, and holding the install to it (v2.62.0).
 * The rules are in shared/licence.js; this file is the half that needs the
 * server - the signature check, the stored setting, and the gate on writes.
 */
import { createPublicKey, verify } from 'node:crypto';
import {
  INSTALL_CODE_KEY,
  LICENCE_KEY,
  audit,
  db,
  getSetting,
  payrollHeadcount,
  setEmployeeGuard,
} from './db.js';
import { LICENCE_PUBLIC_KEYS } from '../../shared/licenceKeys.js';
import { allowedWhileReadOnly, licenceState, limitProblem, splitKey } from '../../shared/licence.js';
import { todayIso } from '../../shared/today.js';
import { VERSION } from '../../shared/version.js';
import { branding } from './db.js';

const asKeys = (list) => list.map((k) => ({
  kid: k.kid,
  key: createPublicKey({ key: Buffer.from(k.spki, 'base64'), format: 'der', type: 'spki' }),
}));
let publicKeys = asKeys(LICENCE_PUBLIC_KEYS);

/**
 * For the tests only, which sign keys with a pair of their own: the real
 * private key is never in this repository. Called in-process; nothing outside
 * the server's own code can reach it.
 */
export function useLicenceKeysForTests(list) {
  publicKeys = asKeys(list);
}

/**
 * Is this key genuine? Shape first (a sentence the office can act on), then
 * the signature against the public key it names - or every one, if it names
 * none. `keys` is for tests, which sign with a key of their own.
 */
export function verifyKey(text, { keys = publicKeys } = {}) {
  const split = splitKey(text);
  if (split.error) return { error: split.error };
  const candidates = split.payload.kid ? keys.filter((k) => k.kid === split.payload.kid) : keys;
  let signature;
  try {
    signature = Buffer.from(split.signaturePart.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  } catch {
    signature = Buffer.alloc(0);
  }
  const good = candidates.some((k) => {
    try {
      return verify(null, Buffer.from(split.payloadPart, 'utf8'), k.key, signature);
    } catch {
      return false;
    }
  });
  if (!good) {
    return { error: 'That key was not issued for this software - it does not check out. Copy it again, or ask for it to be sent again.' };
  }
  return { payload: split.payload, text: split.text };
}

export const installCode = () => getSetting(INSTALL_CODE_KEY, null);
const stored = () => getSetting(LICENCE_KEY, null) || {};

/*
 * Whose copy this is. The owner's own install (the database that already held
 * months when licensing arrived, so it was marked `own`) is the HOUSE copy;
 * everything else is a client's. The screens use it to show a client only the
 * release notes written for clients - the house copy's history names its own
 * people and its own addresses, and is nobody else's to read.
 */
export const editionNow = () => (stored().own ? 'house' : 'client');

/** The key on file, if it still checks out. A tampered one is no key at all. */
function licenceOnFile(options) {
  const s = stored();
  if (!s.key) return null;
  const checked = verifyKey(s.key, options);
  return checked.error ? null : checked.payload;
}

/** Where this install stands today, for the screens and the gate. */
/**
 * Who this install is, in words, for the details the client sends their
 * supplier: the company on the brand, else the first company on the books,
 * else the brand's name. Never an employee's name.
 */
function clientName() {
  try {
    const b = branding();
    if (b.company) return b.company;
    const first = db.prepare('SELECT name FROM companies ORDER BY id LIMIT 1').get();
    return first?.name || b.name || '';
  } catch {
    return '';
  }
}

export function licenceNow({ today = todayIso(), keys } = {}) {
  const s = stored();
  const licence = licenceOnFile(keys ? { keys } : undefined);
  const state = licenceState({ own: !!s.own, licence, trialStarted: s.trial_started, today });
  return {
    ...state,
    install_code: installCode(),
    headcount: payrollHeadcount(),
    version: VERSION,
    client_name: clientName(),
    licence: licence
      ? {
          id: licence.id, client: licence.client, issued_on: licence.issued_on,
          expires_on: licence.expires_on, max_employees: licence.max_employees,
          entered_at: s.entered_at || null, entered_by: s.entered_by || null,
        }
      : null,
    key_on_file_rejected: !!s.key && !licence,
  };
}

/**
 * Putting a new key in. Refused, by name, when it is not genuine, when it was
 * made for another install, or when its date has already passed - entering
 * it would change nothing and read as if it had.
 */
export function enterKey(text, by, { today = todayIso(), keys } = {}) {
  const checked = verifyKey(text, keys ? { keys } : undefined);
  if (checked.error) return { error: checked.error };
  const p = checked.payload;
  const here = installCode();
  if (p.install && here && p.install !== here) {
    return { error: `That key was made for install ${p.install}. This install is ${here} - ask for a key made for this code.` };
  }
  if (p.expires_on < today) {
    return { error: `That key ended on ${p.expires_on}, which has already passed. Ask for a new one.` };
  }
  const s = stored();
  if (s.own) {
    return { error: 'This install is the owner\'s own copy and needs no licence.' };
  }
  // Written directly rather than through setSetting, so the audit line says
  // what the key covers rather than carrying the whole key text.
  const value = { ...s, key: checked.text, entered_at: new Date().toISOString(), entered_by: by || null };
  db.prepare(
    `INSERT INTO settings (key, value, by_whom) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now'), by_whom = excluded.by_whom`
  ).run(LICENCE_KEY, JSON.stringify(value), by || null);
  audit({
    who: by, action: 'entered', entity: 'licence', label: p.client,
    to_value: `until ${p.expires_on}${p.max_employees ? `, up to ${p.max_employees} people` : ''}`,
  });
  return { ok: true };
}

/*
 * The staff limit: adding somebody past it is refused with a sentence that
 * says how to make room. Registered with db.js, which cannot import this file.
 */
setEmployeeGuard(() => {
  const now = licenceNow();
  const problem = limitProblem(now.limit, now.headcount);
  if (problem) throw new Error(problem);
});

/**
 * READ-ONLY, after the grace or the trial. Everything can still be seen,
 * printed and exported, signing in and entering the new key still work, and
 * phone punches are still recorded - only new entries and changes stop.
 * (Readers and the punch spool are collected by timers, not requests, so they
 * carry on too.)
 */
export function licenceGate(req, res, next) {
  if (allowedWhileReadOnly(req.method, req.originalUrl)) return next();
  let now;
  try {
    now = licenceNow();
  } catch {
    return next(); // a licence check that fails must never take the payroll down
  }
  if (!now.read_only) return next();
  return res.status(403).json({ error: now.message, licence: now.mode });
}

/** What every screen is told: enough for the banner, nothing more. */
export function licenceForScreen() {
  const now = licenceNow();
  return {
    mode: now.mode, read_only: now.read_only, level: now.level, message: now.message,
    days_left: now.days_left, ends_on: now.ends_on,
  };
}
