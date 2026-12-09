/*
 * IS THERE A LIVE HEAD IN FRONT OF THE TABLET? (v2.69.0)
 *
 * Dinesh, after face recognition: "liveness check bhi add karo". A printed
 * photo held to the camera was the stated hole in v2.68.0.
 *
 * The check is a challenge picked at random each time: "turn your head to
 * your LEFT" or "...RIGHT". It rests on one piece of geometry. A real head
 * turning moves the nose sideways AGAINST the eyes. A flat photo tilted or
 * swung only squeezes itself sideways, and squeezing changes every distance
 * by the same factor - so the nose stays exactly where it was relative to the
 * eyes. `yawOf` measures that ratio, so a photo cannot fake it by tilting.
 *
 * The honest limit: a VIDEO of the person, played on a phone, does turn - if
 * it happens to turn the way that was asked. The random direction makes that
 * harder, not impossible. The photo kept with every punch still stands behind
 * it, and this is said on the screen.
 */

export const LIVENESS = {
  /* Looking straight at the camera: nose within this share of the eye span. */
  front: 0.12,
  /* Turned far enough to count. */
  turned: 0.2,
  /* How long the person has to turn. */
  seconds: 8,
  /* The face must stay where it was - a different face pushed into view is
     not the same head turning. Centre may move by this share of its width. */
  maxJump: 0.6,
};

/**
 * Sideways turn of a face from its 68 landmarks, in the CAMERA's own image
 * (not the mirrored preview). 0 is straight on; positive is the nose towards
 * the right of the camera image, which is the person turning to THEIR left.
 */
export function yawOf(points) {
  if (!Array.isArray(points) || points.length < 46) return null;
  const outerA = points[36];
  const outerB = points[45];
  const nose = points[30];
  if (![outerA, outerB, nose].every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))) return null;
  const span = Math.hypot(outerB.x - outerA.x, outerB.y - outerA.y);
  if (!(span > 0)) return null;
  return (nose.x - (outerA.x + outerB.x) / 2) / span;
}

/** Which way to ask, chosen fresh each time. */
export const pickChallenge = (random = Math.random) => (random() < 0.5 ? 'left' : 'right');

export const isFront = (yaw) => Number.isFinite(yaw) && Math.abs(yaw) < LIVENESS.front;

/**
 * Did the head turn the way it was asked? 'left' is the person's own left -
 * the nose moves to the right of the camera image (positive yaw), which on
 * the mirrored preview looks like turning towards the ← side of the screen.
 */
export function turnedAsAsked(challenge, yaw) {
  if (!Number.isFinite(yaw)) return false;
  if (challenge === 'left') return yaw > LIVENESS.turned;
  if (challenge === 'right') return yaw < -LIVENESS.turned;
  return false;
}

/** The same head, still in the same place. */
export function sameSpot(a, b) {
  if (!a || !b) return false;
  const ca = { x: a.x + a.width / 2, y: a.y + a.height / 2 };
  const cb = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  return Math.hypot(ca.x - cb.x, ca.y - cb.y) <= LIVENESS.maxJump * Math.max(a.width, b.width);
}

/**
 * What the tablet reports with the face, judged again on the server so a
 * report that does not add up is refused rather than recorded as live.
 */
export function livenessPassed(report) {
  if (!report || typeof report !== 'object') return false;
  const front = Number(report.front_yaw);
  const turn = Number(report.turn_yaw);
  return isFront(front) && turnedAsAsked(report.challenge, turn);
}
