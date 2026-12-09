/*
 * WHO IS THIS FACE - the rules, kept apart from the camera and the database
 * so the tablet, the server and the tests read one answer (v2.68.0).
 *
 * The tablet turns a face into 128 numbers (a "descriptor") with the
 * face-api models; the photo itself is never compared. Two descriptors of the
 * same person sit close together, measured as plain Euclidean distance.
 *
 * A match must be BOTH close enough AND clearly ahead of anybody else. The
 * second half is the one that matters on a payroll: two people who look alike
 * at a distance of 0.42 and 0.45 is not a recognition, it is a coin toss -
 * and a wrong guess puts one person's day on another person's payslip. When
 * either test fails the answer is "not recognised", and the person taps their
 * name and PIN as before. Nothing here ever guesses.
 */
export const DESCRIPTOR_LENGTH = 128;
/* face-api's own guide says 0.6 for "same person"; this is stricter on purpose. */
export const MATCH_DISTANCE = 0.5;
/* How far ahead of the next PERSON the best one must be. */
export const MATCH_MARGIN = 0.06;
/* Kept per person: a few looks (glasses, light, a beard grown) beat one. */
export const MAX_FACE_SAMPLES = 5;

/** 128 finite numbers, or null. Anything else is not a face from our model. */
export function cleanDescriptor(input) {
  let list = input;
  if (typeof list === 'string') {
    try {
      list = JSON.parse(list);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(list) && !(list && typeof list.length === 'number')) return null;
  const out = Array.from(list, Number);
  if (out.length !== DESCRIPTOR_LENGTH) return null;
  if (!out.every((n) => Number.isFinite(n) && Math.abs(n) <= 2)) return null;
  if (out.every((n) => n === 0)) return null;
  return out.map((n) => Math.round(n * 1e5) / 1e5);
}

export function faceDistance(a, b) {
  let sum = 0;
  for (let i = 0; i < DESCRIPTOR_LENGTH; i++) {
    const d = (a[i] || 0) - (b[i] || 0);
    sum += d * d;
  }
  return Math.sqrt(sum);
}

/**
 * samples: [{ employee_id, descriptor }]. Returns
 *   { match: { employee_id, distance }, runner_up }  - a recognition
 *   { match: null, why: 'nobody' | 'not_close' | 'too_close', best }
 */
export function bestMatch(descriptor, samples = [], { distance = MATCH_DISTANCE, margin = MATCH_MARGIN } = {}) {
  const byPerson = new Map();
  for (const s of samples) {
    const d = faceDistance(descriptor, s.descriptor);
    const prev = byPerson.get(s.employee_id);
    if (prev === undefined || d < prev) byPerson.set(s.employee_id, d);
  }
  const ranked = [...byPerson.entries()].map(([employee_id, d]) => ({ employee_id, distance: d })).sort((x, y) => x.distance - y.distance);
  if (!ranked.length) return { match: null, why: 'nobody', best: null };
  const [best, second] = ranked;
  if (best.distance > distance) return { match: null, why: 'not_close', best };
  if (second && second.distance - best.distance < margin) return { match: null, why: 'too_close', best };
  return { match: best, runner_up: second || null };
}

/** For the office: how sure, in words, from a distance. */
export function matchWords(distance) {
  if (distance === null || distance === undefined || !Number.isFinite(Number(distance))) return '';
  const d = Number(distance);
  return d <= 0.35 ? 'a strong match' : d <= 0.45 ? 'a good match' : 'a match, near the line';
}
