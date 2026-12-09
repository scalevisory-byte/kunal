/*
 * WHERE A PUNCH WAS MADE, IN WORDS (v2.66.2) - read by the punch photo box.
 *
 * It only says what the punch recorded. A punch with no position is "not
 * known", never "0 m from the office"; a fence nobody could judge (a vague
 * fix, no office set) is "not judged", which is not "outside".
 */

export function distanceWords(m) {
  if (!Number.isFinite(m)) return '';
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

/** { headline, tone: 'ok'|'warn'|'muted', detail } */
export function whereLine(w) {
  if (!w || !w.located) {
    return {
      headline: 'No location with this punch',
      tone: 'muted',
      detail: 'The phone did not give a position, so where it was made is not known.',
    };
  }
  const far = distanceWords(w.distance_m);
  const sure = Number.isFinite(w.accuracy_m) ? `Phone's position good to about ${distanceWords(w.accuracy_m)}.` : '';
  if (w.inside_fence === true) {
    return {
      headline: w.office ? `At ${w.office}${far ? ` (${far} away)` : ''}` : 'Inside the office fence',
      tone: 'ok',
      detail: sure,
    };
  }
  if (w.inside_fence === false) {
    return {
      headline: w.office ? `Outside the office — ${far || 'distance not known'} from ${w.office}` : 'Outside the office fence',
      tone: 'warn',
      detail: sure,
    };
  }
  return {
    headline: w.office && far ? `${far} from ${w.office} — not judged` : 'Location recorded — fence not judged',
    tone: 'muted',
    detail: [w.note, sure].filter(Boolean).join(' '),
  };
}

/** A link the person clicks - nothing is loaded from a map site until then. */
export function mapLink(w) {
  if (!w || !w.located) return null;
  return `https://www.google.com/maps?q=${w.lat},${w.lng}`;
}
