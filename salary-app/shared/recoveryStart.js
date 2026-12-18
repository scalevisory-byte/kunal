/**
 * WHICH MONTHS A PENALTY OR A LOAN MAY BE TAKEN FROM.
 *
 * Both are recovered automatically: reading a month's salary sheet posts the
 * instalment into it. Until v2.79.9 that happened in WHICHEVER open month was
 * read first - so a fine recorded on 18 December came off OCTOBER's salary,
 * because somebody opened October before December and October had not been
 * locked. The money then never reached December at all.
 *
 * The rule: nothing is taken from a month before the one it was RECORDED in.
 * Recorded, not `happened_on` / `given_on`: a fine written up in December for
 * something in October must still not reach back into October, which has
 * almost certainly been paid already.
 *
 * A record with no readable stamp is not held back - a rule that silently
 * stopped every old penalty recovering would be worse than the bug.
 */

/** created_at as the database writes it: "2026-12-18 08:36:04", which is UTC. */
const asDate = (stamp) => {
  if (!stamp) return null;
  const text = String(stamp).trim();
  const iso = /[zZ]|[+-]\d\d:?\d\d$/.test(text) ? text : `${text.replace(' ', 'T')}Z`;
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : at;
};

/** The local month a record was made in, as year * 12 + month, or null. */
export function recordedMonth(stamp) {
  const at = asDate(stamp);
  return at ? at.getFullYear() * 12 + (at.getMonth() + 1) : null;
}

/** May an instalment of this record be posted into this period? */
export function mayRecoverIn(period, stamp) {
  const from = recordedMonth(stamp);
  if (from === null || !period) return true;
  return Number(period.year) * 12 + Number(period.month) >= from;
}
