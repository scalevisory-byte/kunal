/*
 * Finding where a phone is, for a punch (v2.79.5).
 *
 * HR, off a staff phone: "Finding your location took too long. Step outside or
 * near a window and tap again." - and the person was at their desk, where they
 * are supposed to punch from. One try, asking for GPS accuracy with twelve
 * seconds to answer, is not enough indoors: the satellites are not visible
 * through a roof, and the phone gives up.
 *
 * So it asks twice. First for the precise fix (GPS), allowing a reading the
 * phone took in the last half minute. If that runs out of time, or the phone
 * says it cannot get one, it asks again for the ordinary fix - Wi-Fi and the
 * mobile tower - which answers indoors in a second or two and allows a
 * reading up to two minutes old.
 *
 * The rough fix can be vague. That is the server's business, not this file's:
 * a fix vaguer than the fence rule allows is judged "not known" there, never
 * "outside", and it is recorded with its accuracy so the office can see it.
 * A punch with a rough location is better than no punch at all.
 *
 * A location BLOCKED in the browser is never retried - asking again only shows
 * the same refusal.
 */
export const FIX_TRIES = [
  { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 },
  { enableHighAccuracy: false, timeout: 20000, maximumAge: 120000 },
];

const BLOCKED = 1;
const TIMED_OUT = 3;

export const PROBLEMS = {
  none: 'This browser cannot give a location at all.',
  insecure:
    'This page is open over plain http, and a browser will only give a location over https. ' +
    'Open the link the office sent you — it starts with https:// — rather than an address with ' +
    'numbers in it.',
  blocked: 'Location is blocked for this page. Allow it in the browser and tap again.',
  slow:
    'Your phone could not find its location even roughly. Check that Location is switched on ' +
    'in the phone settings, then tap again.',
  failed: 'Your phone could not find a location just now. Check that Location is switched on and try again.',
};

const ask = (geo, options) =>
  new Promise((ok) => {
    try {
      geo.getCurrentPosition(
        (pos) => ok({ pos }),
        (err) => ok({ err: err || {} }),
        options
      );
    } catch (err) {
      ok({ err: err || {} });
    }
  });

/** Resolves { point, problem, rough } - never throws. */
export async function locate(geo, { secure = true, tries = FIX_TRIES } = {}) {
  if (!geo) return { point: null, problem: PROBLEMS.none, rough: false };
  if (secure === false) return { point: null, problem: PROBLEMS.insecure, rough: false };
  let last = null;
  for (let i = 0; i < tries.length; i += 1) {
    const { pos, err } = await ask(geo, tries[i]);
    if (pos) {
      return {
        point: { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy },
        problem: '',
        rough: !tries[i].enableHighAccuracy,
      };
    }
    last = err;
    if (err.code === BLOCKED) return { point: null, problem: PROBLEMS.blocked, rough: false };
  }
  return {
    point: null,
    problem: last && last.code === TIMED_OUT ? PROBLEMS.slow : PROBLEMS.failed,
    rough: false,
  };
}
