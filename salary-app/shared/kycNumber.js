/**
 * THE NUMBER ON THE CARD AND THE NUMBER ON THE RECORD (v2.80.0).
 *
 * HR, through Dinesh: "adar card add kiya isne aur hmne approved bhi kiya but
 * number not matching" - the card said 8591 2140 7805, the record said
 * 6281 7859 7191, and both had been "approved". Two things allowed it:
 *
 *   - checking a document said only "it is what it says it is". Nothing asked
 *     whether the number printed on it was the number on the record, so a
 *     card could be ticked beside somebody else's Aadhaar.
 *   - a number the employee typed was HELD (not written) when the record
 *     already had a different one, and the note saying so vanished on the
 *     next reload. So "approve" was pressed and nothing changed.
 *
 * Checking a PAN or an Aadhaar card now means typing the number off the card.
 * It is compared with the record, and a difference is put to the person
 * checking - the card is the evidence, so they may put its number on the
 * record there and then.
 */

/** Document kind -> the employee field its number belongs in. */
export const NUMBER_ON_CARD = { aadhaar: 'aadhaar', pan: 'pan' };

export const NUMBER_LABEL = { aadhaar: 'Aadhaar number', pan: 'PAN' };

/** Spaces and dashes out; PAN in capitals. */
export function cleanIdNumber(field, value) {
  const raw = String(value ?? '').replace(/[\s-]+/g, '');
  return field === 'pan' ? raw.toUpperCase() : raw;
}

/* Verhoeff, the check digit UIDAI puts at the end of every Aadhaar number. */
const D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
export function verhoeffOk(digits) {
  let c = 0;
  [...String(digits)].reverse().forEach((d, i) => {
    c = D[c][P[i % 8][Number(d)]];
  });
  return c === 0;
}

/**
 * What is wrong with a number, in a sentence, or '' when nothing is.
 * A mistyped digit in an Aadhaar fails the check digit, so a typo is caught
 * here rather than months later by a return that will not file.
 */
export function idNumberProblem(field, value) {
  const v = cleanIdNumber(field, value);
  if (!v) return '';
  if (field === 'aadhaar') {
    if (!/^\d{12}$/.test(v)) return 'an Aadhaar number is 12 digits';
    if (/^[01]/.test(v)) return 'an Aadhaar number never starts with 0 or 1';
    if (!verhoeffOk(v)) return 'that is not a real Aadhaar number - a digit is wrong somewhere';
    return '';
  }
  if (field === 'pan') {
    return /^[A-Z]{5}[0-9]{4}[A-Z]$/.test(v) ? '' : 'a PAN is 5 letters, 4 digits, 1 letter (ABCDE1234F)';
  }
  return '';
}

/** Same number, however it was spaced or cased. */
export const sameIdNumber = (field, a, b) => cleanIdNumber(field, a) === cleanIdNumber(field, b);

/** 859121407805 -> "8591 2140 7805". */
export const showIdNumber = (field, value) => {
  const v = cleanIdNumber(field, value);
  return field === 'aadhaar' && /^\d{12}$/.test(v) ? v.replace(/(\d{4})(?=\d)/g, '$1 ') : v;
};

/**
 * Checking a card against the record. Returns what to do:
 *   { ok: false, problem }                 - the typed number is not a valid one
 *   { action: 'matches' }                  - same as the record; just tick it
 *   { action: 'fill' }                     - the record had none; put it on
 *   { action: 'differs', record, card }    - ask before replacing the record
 */
export function cardAgainstRecord(field, cardNumber, recordNumber) {
  const card = cleanIdNumber(field, cardNumber);
  if (!card) return { ok: false, problem: `type the ${NUMBER_LABEL[field] || 'number'} printed on the card` };
  const problem = idNumberProblem(field, card);
  if (problem) return { ok: false, problem };
  const record = cleanIdNumber(field, recordNumber);
  if (!record) return { ok: true, action: 'fill', card };
  if (record === card) return { ok: true, action: 'matches', card };
  return { ok: true, action: 'differs', card, record };
}
