/**
 * Whether somebody can be put back on the staff list, and why not.
 *
 * Shared so the rejoin dialog can say what is wrong while the date is being
 * typed, and the server refuses for exactly the same reasons. Two copies of
 * the rule is how a dialog comes to accept a date the server then refuses.
 */

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** True when the record is off the staff list: switched off, or a leaving date that has passed. */
export function hasLeftNow(employee = {}, today) {
  const left = String(employee.left_on || '').slice(0, 10);
  return Number(employee.active) === 0 || (ISO.test(left) && left <= String(today).slice(0, 10));
}

/** null when the rejoin can go ahead, otherwise one sentence saying why not. */
export function rejoinProblem(employee = {}, { joined_on, today } = {}) {
  if (!hasLeftNow(employee, today)) {
    return `${employee.name || 'They'} ${employee.name ? 'is' : 'are'} still on the staff list, so there is nothing to rejoin.`;
  }
  const date = String(joined_on || '').slice(0, 10);
  if (!ISO.test(date)) return 'Give the date they rejoin.';
  const left = String(employee.left_on || '').slice(0, 10);
  /* The same day they left would make the two stints overlap by a day, and
     that day would be counted in both. */
  if (ISO.test(left) && date <= left) {
    return `They rejoin after they left, so the date has to come after ${left}.`;
  }
  return null;
}
