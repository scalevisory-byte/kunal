/*
 * THE SHARED PUNCH DEVICE (v2.67.0) - the rules, with no database and no DOM.
 *
 * Dinesh, asked what replaces an eSSL machine where there is none: "pagar
 * book jesa ek device me photo se punch kare wesa". One tablet or old phone
 * at the office; an employee taps their own name, types a four-digit PIN the
 * office gave them, the camera takes a photo, and the punch is recorded.
 *
 * Asked whether the photo itself could say who it was, he first chose name +
 * PIN. Face recognition came in v2.68.0 (shared/faceMatch.js) as a SUGGESTION
 * the person confirms, and a liveness turn in v2.69.0 (shared/liveness.js) so
 * a printed photo cannot pass. The photo is still kept so a person can look.
 *
 * THE HONEST LIMIT, said on the screen as well: a PIN can be told to a
 * friend. The photo beside every punch is what makes that visible - it does
 * not stop it.
 */

export const PIN_LENGTH = 4;

/** Wrong PINs before that person is locked out on every device, and for how long. */
export const PIN_TRIES = 5;
export const PIN_LOCK_MINUTES = 15;

/** How long the camera step may take once the PIN is right. */
export const KIOSK_SESSION_MINUTES = 2;

/**
 * A PIN nobody should be handed: one digit four times, or a straight run up
 * or down. Somebody watching the screen guesses those first.
 */
export function weakPin(pin) {
  const s = String(pin || '');
  if (!/^\d{4}$/.test(s)) return true;
  if (/^(\d)\1{3}$/.test(s)) return true;
  const steps = [1, 2, 3].map((i) => Number(s[i]) - Number(s[i - 1]));
  if (steps.every((d) => d === 1) || steps.every((d) => d === -1)) return true;
  return false;
}

/** A fresh four-digit PIN that is not one of the obvious ones. `random` is injectable for tests. */
export function newPin(random = Math.random) {
  for (let i = 0; i < 200; i += 1) {
    const pin = String(Math.floor(random() * 10000)).padStart(PIN_LENGTH, '0');
    if (!weakPin(pin)) return pin;
  }
  return '5830';
}

/** What a PIN typed on the device must look like before it is even checked. */
export const pinShapeOk = (pin) => /^\d{4}$/.test(String(pin || ''));

/**
 * Who a device offers. A device for a whole company offers everybody on it;
 * a device at a branch offers that branch's people AND the company's people
 * with no branch set - most records have none, and a device at head office
 * that offered nobody would be the first complaint.
 */
export function offeredBy(kiosk, employee) {
  if (!employee || !employee.active || employee.is_draft) return false;
  if (kiosk.company_id && Number(employee.company_id) !== Number(kiosk.company_id)) return false;
  if (kiosk.branch_id && employee.branch_id && Number(employee.branch_id) !== Number(kiosk.branch_id)) return false;
  return true;
}

/** Locked out right now? `lockedUntil` is an ISO stamp or null. */
export const lockedNow = (lockedUntil, now = new Date()) =>
  !!lockedUntil && new Date(lockedUntil).getTime() > now.getTime();

/** What a wrong PIN does to the count: the new count and, at the limit, until when. */
export function afterWrongPin(failures, now = new Date()) {
  const n = (Number(failures) || 0) + 1;
  if (n >= PIN_TRIES) {
    return { failures: 0, locked_until: new Date(now.getTime() + PIN_LOCK_MINUTES * 60000).toISOString() };
  }
  return { failures: n, locked_until: null };
}
