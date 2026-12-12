/**
 * THE DASHBOARD'S WINDOW: the last 7, 30 or 90 days against the same number
 * of days before them.
 *
 * Everything here ASSEMBLES. What each day was comes from the roll call's own
 * classification, one day at a time, so a tile's sparkline, the chart and the
 * table under them cannot disagree. Nothing here moves pay.
 *
 * Two rules it hangs on:
 *  - A day with nothing marked is NOT KNOWN, never nought. It is a gap in a
 *    line and it is left out of an average - "0 absent" on a day nobody
 *    marked would be a claim about a day nobody saw.
 *  - A change is only stated when there is something to compare against. No
 *    marked day in the window before, or nothing at all before, and there is
 *    no chip: "+100%" against a made-up zero is worse than nothing.
 */

export const WINDOWS = [7, 30, 90];
export const DEFAULT_WINDOW = 30;

/** Whether a figure going UP is good news, bad news, or neither. */
export const UP_IS = {
  present: 'good',
  rate: 'good',
  absent: 'bad',
  late: 'bad',
  early: 'bad',
  short: 'bad',
  unmarked: 'bad',
  leave: 'neutral',
  overtime: 'neutral',
};

/** A window length the screen offers, or the default. */
export function cleanWindow(n) {
  const v = Number(n);
  return WINDOWS.includes(v) ? v : DEFAULT_WINDOW;
}

/**
 * The calendar dates of the window and the window before it, oldest first:
 * `count * 2` dates ending on `end` (a local Date). Plain local dates, so a
 * day never slips across midnight UTC.
 */
export function windowDates(end, count) {
  const n = cleanWindow(count);
  const out = [];
  for (let i = n * 2 - 1; i >= 0; i--) {
    const d = new Date(end.getFullYear(), end.getMonth(), end.getDate() - i);
    out.push({ year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate() });
  }
  return out;
}

/** The average of one figure over the days that are known; null when none are. */
export function averageOf(points, key) {
  const values = (points || []).filter((p) => p && p.known && Number.isFinite(p[key])).map((p) => p[key]);
  if (!values.length) return null;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/**
 * How far one figure moved, in percent, from the window before to this one.
 * Null when either side has no known day, or the side before is nought.
 */
export function changeOf(current, before, key) {
  const now = averageOf(current, key);
  const was = averageOf(before, key);
  if (now === null || was === null || was === 0) return null;
  return Math.round(((now - was) / was) * 100);
}

/** 'good' | 'bad' | 'flat' for a change on a given figure. */
export function chipTone(key, change) {
  if (change === null || change === undefined || change === 0) return 'flat';
  const up = UP_IS[key] || 'neutral';
  if (up === 'neutral') return 'flat';
  const goodNews = up === 'good' ? change > 0 : change < 0;
  return goodNews ? 'good' : 'bad';
}

/** The best and the lowest known day by attendance rate, or nulls. */
export function bestAndWorst(points) {
  const known = (points || []).filter((p) => p && p.known && Number.isFinite(p.rate));
  if (!known.length) return { best: null, worst: null };
  let best = known[0];
  let worst = known[0];
  for (const p of known) {
    if (p.rate > best.rate) best = p;
    if (p.rate < worst.rate) worst = p;
  }
  return { best, worst };
}

/** The total of one figure over the known days. */
export function totalOf(points, key) {
  return (points || []).filter((p) => p && p.known && Number.isFinite(p[key])).reduce((n, p) => n + p[key], 0);
}
