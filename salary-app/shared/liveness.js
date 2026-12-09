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
 *
 * THE BLINK (v2.70.0) - "blink check bhi add karo". The obvious way, the
 * gap between the eyelid points of the 68-point model, DOES NOT WORK: measured
 * on a face with its eyes painted shut, that gap moved 5% (0.157 -> 0.149),
 * because the model draws an open eye shape wherever an eye is. A check built
 * on it would refuse real people every morning.
 *
 * So the blink is read off the PIXELS. The eye area is cut out (positioned by
 * the landmarks, which still find the eye when it is shut) and compared with
 * the same person's own eye a moment earlier, open. A closing lid hides the
 * iris and the white, so the eye area changes a lot (0.18 on the painted
 * test) while the nose area beside it does not (0.03). Moving the camera or
 * the photo changes both alike, so the change must be in the EYES and not in
 * the whole face. Bending a printed photo changes neither (0.035).
 * The honest limit is the same: a video of the person blinking blinks.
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
export function livenessPassed(report, options = {}) {
  return livenessProblem(report, options) === null;
}

/* ---------------- the blink (v2.70.0) ---------------- */

export const BLINK = {
  /* Each eye and the nose area are sampled onto a grid this size. */
  w: 24,
  h: 12,
  /* Compared with up to this many cells of shift, so the box wobbling with
     the landmarks is not read as an eye closing. */
  shift: 2,
  /* Shut: the eyes changed at least this much from their own open picture... */
  closed: 0.1,
  /* ...and at least this many times more than the nose area did. */
  against: 2.5,
  /* A still nose area is never treated as less than this, so a tiny figure
     there cannot make any eye change look large. */
  floor: 0.02,
  /* Open again: back to within this much of the open picture. */
  open: 0.07,
  /* How long the person has to close and open their eyes. */
  seconds: 7,
};

/**
 * How different two pictures of the same area are: the mean difference of
 * their cells, taken at the best of a few small shifts. `a` and `b` are flat
 * lists of grids (both eyes come as two grids end to end).
 */
export function patchDiff(a, b, { w = BLINK.w, h = BLINK.h, shift = BLINK.shift } = {}) {
  const size = w * h;
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length || a.length % size) return null;
  if (![...a, ...b].every(Number.isFinite)) return null;
  let total = 0;
  const grids = a.length / size;
  for (let g = 0; g < grids; g += 1) {
    const off = g * size;
    let best = Infinity;
    for (let dy = -shift; dy <= shift; dy += 1) {
      for (let dx = -shift; dx <= shift; dx += 1) {
        let sum = 0;
        let n = 0;
        for (let y = shift; y < h - shift; y += 1) {
          for (let x = shift; x < w - shift; x += 1) {
            sum += Math.abs(a[off + y * w + x] - b[off + (y + dy) * w + x + dx]);
            n += 1;
          }
        }
        best = Math.min(best, sum / n);
      }
    }
    total += best;
  }
  return total / grids;
}

/** How a frame's eyes and nose area differ from the open picture. */
export function blinkFrame(open, now) {
  if (!open || !now) return null;
  const eye = patchDiff(open.eyes, now.eyes);
  const face = patchDiff(open.face, now.face);
  if (eye === null || face === null) return null;
  return { eye: Math.round(eye * 1000) / 1000, face: Math.round(face * 1000) / 1000 };
}

/** The eyes changed - and the rest of the face did not move with them. */
export function isShut(frame) {
  if (!frame) return false;
  const eye = Number(frame.eye);
  const face = Number(frame.face);
  if (!Number.isFinite(eye) || !Number.isFinite(face)) return false;
  return eye >= BLINK.closed && eye >= BLINK.against * Math.max(face, BLINK.floor);
}

/** The eyes look as they did before - open again. */
export function isOpenAgain(frame) {
  if (!frame) return false;
  const eye = Number(frame.eye);
  return Number.isFinite(eye) && eye <= BLINK.open;
}

/** A blink is a shut frame and then an open one, both judged again here. */
export function blinkPassed(blink) {
  return !!blink && typeof blink === 'object' && isShut(blink.closed) && isOpenAgain(blink.reopened);
}

/**
 * The whole report. `blink: true` when the device asks for one (it is on by
 * default and can be switched off per device, in case a tablet's camera
 * cannot see it - nobody is ever stopped from punching, they use their PIN).
 */
export function livenessProblem(report, { blink = false } = {}) {
  if (!report || typeof report !== 'object') return 'turn';
  if (blink && !blinkPassed(report.blink)) return 'blink';
  if (!(isFront(Number(report.front_yaw)) && turnedAsAsked(report.challenge, Number(report.turn_yaw)))) return 'turn';
  return null;
}
