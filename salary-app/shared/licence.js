/**
 * The licence a client's installation runs on (v2.62.0, selling step 4).
 *
 * Dinesh: *"step 4 start karo"*, and his three answers: after the end date
 * comes a grace period and then READ-ONLY (never locked away - the client can
 * always see, print and export their own payroll, and punches keep being
 * collected); a new install gets a 30-day TRIAL; and a key carries a LIMIT on
 * how many people can be on the payroll.
 *
 * A key is text:  HRMS1.<payload>.<signature>
 *   payload    base64url of the JSON below
 *   signature  Ed25519 over the payload TEXT (the base64url characters), so
 *              there is no question of how the JSON was spaced
 *
 * Only Dinesh holds the private key; every install carries the public one
 * (shared/licenceKeys.js), so a key can be checked on a server with no
 * internet and cannot be made by anybody else.
 *
 * THE HONEST LIMIT, said on the screen too: the software runs on the
 * client's own computer. Somebody who can edit its database or its code can
 * get round any check in it. A licence here is a fair lever and a clear
 * statement of terms, not a lock.
 *
 * Dependency-free: the browser and the server read the same rules. The
 * signature itself is checked on the server (backend/src/licence.js).
 */

export const KEY_PREFIX = 'HRMS1';

export const LICENCE_RULES = {
  warnBeforeDays: 30, // banner from this many days before the end date
  graceDays: 15, // after the end date, still writable for this many days
  trialDays: 30, // a new install with no key
  trialWarnDays: 10, // trial banner from this many days before it ends
};

const DAY = 86400000;

const isoOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const utc = (iso) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
/** Whole days from `from` to `to`, both ISO dates. */
export const daysBetween = (from, to) => Math.round((utc(to) - utc(from)) / DAY);
export const addDays = (iso, n) => new Date(utc(iso) + n * DAY).toISOString().slice(0, 10);

/* base64url without Buffer, so this works in the browser and on the server. */
function toB64url(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(part) {
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4);
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}
export const bytesToB64url = (bytes) => {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
export const b64urlToBytes = (part) => {
  const b64 = part.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((part.length + 3) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
};

/** What a key says, checked for shape. Never trusted until the signature is. */
export function cleanPayload(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const client = String(p.client || '').trim();
  const expires = String(p.expires_on || '').slice(0, 10);
  const max = p.max_employees === null || p.max_employees === undefined || p.max_employees === ''
    ? null
    : Number(p.max_employees);
  const problems = [];
  if (!client) problems.push('it names no client');
  if (!isoOk(expires)) problems.push('it has no end date');
  if (max !== null && !(Number.isInteger(max) && max > 0)) problems.push('its staff limit is not a whole number');
  return {
    payload: {
      v: 1,
      id: String(p.id || '').trim() || null,
      kid: String(p.kid || '').trim() || null,
      client,
      install: String(p.install || '').trim().toUpperCase() || null,
      issued_on: isoOk(p.issued_on) ? p.issued_on : null,
      expires_on: expires,
      max_employees: max,
    },
    problems,
  };
}

/** The text to sign, and the key once signed. */
export function payloadText(payload) {
  return toB64url(JSON.stringify(payload));
}
export function joinKey(payloadPart, signaturePart) {
  return `${KEY_PREFIX}.${payloadPart}.${signaturePart}`;
}

/**
 * Pulls a key apart. Tolerates what pasting does to text - spaces, line
 * breaks, a stray quote - because a key copied out of WhatsApp arrives like
 * that, and "not a valid key" over a newline is a support call.
 */
export function splitKey(text) {
  const clean = String(text || '').replace(/[\s"'`]/g, '');
  const parts = clean.split('.');
  if (parts.length !== 3 || parts[0] !== KEY_PREFIX || !parts[1] || !parts[2]) {
    return { error: 'That is not a licence key. It should start with HRMS1. and have two dots in it.' };
  }
  let raw;
  try {
    raw = JSON.parse(fromB64url(parts[1]));
  } catch {
    return { error: 'That key is damaged - part of it is missing. Copy it again in full.' };
  }
  const { payload, problems } = cleanPayload(raw);
  if (problems.length) return { error: `That key is not usable: ${problems.join(', ')}.` };
  return { text: clean, payloadPart: parts[1], signaturePart: parts[2], payload };
}

/**
 * Where the install stands today. `licence` is a payload whose signature has
 * ALREADY been checked (or null); `own` is an install that predates licensing
 * (BOOKNFLY's) and never needs one.
 *
 * Returns { mode, read_only, days_left, ends_on, limit, message, level }:
 *   own        nothing applies
 *   licensed   a key, more than 30 days left
 *   expiring   a key, 30 days or fewer left            (warn)
 *   grace      past the end date, within the grace     (bad, still writable)
 *   expired    past the grace                          (read-only)
 *   trial      no key, inside the trial                (info, warn near the end)
 *   trial_over no key, trial ended                     (read-only)
 */
export function licenceState({ own = false, licence = null, trialStarted = null, today }) {
  const R = LICENCE_RULES;
  if (own) {
    return { mode: 'own', read_only: false, days_left: null, ends_on: null, limit: null, level: null, message: '' };
  }
  if (licence) {
    const ends = licence.expires_on;
    const left = daysBetween(today, ends);
    const limit = licence.max_employees ?? null;
    const base = { ends_on: ends, days_left: left, limit, client: licence.client };
    if (left > R.warnBeforeDays) {
      return { ...base, mode: 'licensed', read_only: false, level: null, message: '' };
    }
    if (left >= 0) {
      return {
        ...base, mode: 'expiring', read_only: false, level: 'warn',
        message: left === 0
          ? `The licence ends today (${ends}). Ask for a new key to keep working without a break.`
          : `The licence ends on ${ends} - ${left} day${left === 1 ? '' : 's'} left. Ask for a new key before then.`,
      };
    }
    const graceEnds = addDays(ends, R.graceDays);
    const graceLeft = daysBetween(today, graceEnds);
    if (graceLeft >= 0) {
      return {
        ...base, mode: 'grace', read_only: false, level: 'bad', grace_ends_on: graceEnds,
        message: `The licence ended on ${ends}. Everything still works until ${graceEnds}; after that the software becomes read-only until a new key is entered.`,
      };
    }
    return {
      ...base, mode: 'expired', read_only: true, level: 'bad', grace_ends_on: graceEnds,
      message: `The licence ended on ${ends}. The software is read-only: everything can be seen, printed and exported, and punches are still collected, but nothing new can be entered until a new key is put in (Admin → Licence).`,
    };
  }
  const start = isoOk(trialStarted) ? trialStarted : today;
  const ends = addDays(start, R.trialDays);
  const left = daysBetween(today, ends);
  if (left >= 0) {
    return {
      mode: 'trial', read_only: false, ends_on: ends, days_left: left, limit: null,
      level: left <= R.trialWarnDays ? 'warn' : 'info',
      message: `Trial - ${left} day${left === 1 ? '' : 's'} left (ends ${ends}). Enter a licence key in Admin → Licence to keep working after that.`,
    };
  }
  return {
    mode: 'trial_over', read_only: true, ends_on: ends, days_left: left, limit: null, level: 'bad',
    message: `The trial ended on ${ends}. The software is read-only: everything can be seen, printed and exported, and punches are still collected, but nothing new can be entered until a licence key is put in (Admin → Licence).`,
  };
}

/**
 * The staff limit. Only ADDING somebody is refused - nobody already on the
 * payroll is ever taken off it, and a month already run is never touched.
 */
export function limitProblem(limit, counted) {
  if (!limit || counted < limit) return null;
  return `The licence covers ${limit} people on the payroll and ${counted} already are. ` +
    'Somebody who has left can be marked as left to make room, or ask for a key with a higher limit.';
}

/** Requests a read-only install still answers. Everything else that writes is refused. */
export function allowedWhileReadOnly(method, path) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(String(method).toUpperCase())) return true;
  const p = String(path || '').split('?')[0];
  // Signing in and out, changing a password, entering the new key.
  if (p.startsWith('/api/auth/')) return true;
  // Punches keep being collected, so no attendance is lost while it is renewed.
  if (p === '/api/me/punch') return true;
  if (/^\/api\/punch\/[^/]+\/punch$/.test(p)) return true;
  // The office's shared punch device: checking a PIN and filing the punch.
  if (/^\/api\/kiosk\/[^/]+\/(check|punch|identify|enrol)$/.test(p)) return true;
  return false;
}

/** The install's own code, read out over the phone to whoever issues keys. */
export function newInstallCode(random = Math.random) {
  const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I
  let out = '';
  for (let i = 0; i < 8; i += 1) out += letters[Math.floor(random() * letters.length)];
  return `${out.slice(0, 4)}-${out.slice(4)}`;
}

/**
 * WHAT THE CLIENT SENDS THE SUPPLIER (v2.63.0). Admin -> Licence copies this
 * block; the Licence Maker's "Paste details from the client" reads it back,
 * so the install code is never retyped off a phone screen. Plain labelled
 * lines, because it travels over WhatsApp and gets read by people too.
 *
 * Deliberately NOT in it: the key itself, any login, any salary, any name of
 * an employee. A headcount is a number.
 */
export const DETAIL_LABELS = Object.freeze({
  name: 'Name',
  install: 'Install code',
  version: 'Version',
  headcount: 'People on the payroll',
  licence: 'Licence',
});

export function supplierDetails(now = {}) {
  const l = now.licence;
  const licence = now.mode === 'own'
    ? 'own copy'
    : l
      ? `${l.client} until ${l.expires_on}${l.max_employees ? `, up to ${l.max_employees} people` : ''} (${now.mode})`
      : `trial until ${now.ends_on || '?'} (${now.mode || 'trial'})`;
  return [
    `${DETAIL_LABELS.name}: ${now.client_name || '-'}`,
    `${DETAIL_LABELS.install}: ${now.install_code || '-'}`,
    `${DETAIL_LABELS.version}: ${now.version || '-'}`,
    `${DETAIL_LABELS.headcount}: ${Number.isFinite(now.headcount) ? now.headcount : '-'}`,
    `${DETAIL_LABELS.licence}: ${licence}`,
  ].join('\n');
}

/**
 * The reverse, for the Licence Maker. Tolerant of what WhatsApp does to a
 * paste: stars for bold, extra spaces, a line forwarded with other chat
 * around it. A label it cannot find comes back as '' - never a guess.
 * Licence-Maker.html carries a copy of this function (it loads nothing);
 * a test runs both on the same text.
 */
export function readSupplierDetails(text) {
  const out = { name: '', install: '', version: '', headcount: '', licence: '' };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.replace(/[*_~]/g, '').trim();
    for (const [k, label] of Object.entries(DETAIL_LABELS)) {
      const m = line.match(new RegExp(`^${label}\\s*:\\s*(.*)$`, 'i'));
      if (m && !out[k]) out[k] = m[1].trim() === '-' ? '' : m[1].trim();
    }
  }
  const code = out.install.toUpperCase().replace(/\s+/g, '');
  out.install = /^[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(code) ? code : '';
  out.headcount = /^\d+$/.test(out.headcount) ? out.headcount : '';
  return out;
}
