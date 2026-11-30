/*
 * Has this person left by `today`? Its own module, importing nothing, so any
 * shared file can ask without pulling the leave register (and calc.js behind
 * it) into a circle - statutory.js is reached FROM calc.js's import chain.
 * leaveRegister.js re-exports it, so every older import is unchanged.
 * `active` explicitly 0/false/'0', or a leaving date before today. A row with
 * no `active` field is NOT a leaver.
 */
export const hasLeft = (row = {}, today = '') =>
  row.active === 0 || row.active === false || row.active === '0' ||
  Boolean(row.left_on && today && String(row.left_on).slice(0, 10) < today);
