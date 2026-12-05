/**
 * EMPLOYEE OF THE MONTH (v2.57.52). Dinesh: "employee of the month full month
 * photo ke saath sabko dikhna chahiye".
 *
 * One person per calendar month, chosen by the office - never worked out by a
 * rule: the app can count days present, but "who earned it" is a judgement.
 * It shows for the WHOLE of that month (1st to the last day) on every staff
 * login and on the office dashboard, then steps aside for the next month's.
 *
 * Everybody sees it, so it travels in the fewest fields: who, their post, the
 * reason the office wrote. Never a salary, a code or a phone number.
 */
export const STAR_FIELDS = ['month', 'employee_id', 'name', 'designation', 'department', 'company_name', 'reason', 'has_photo'];

/** "2026-12" from "2026-12-05". */
export const monthOf = (iso) => String(iso || '').slice(0, 7);

export const validMonth = (m) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(m || ''));

export function starForStaff(row) {
  if (!row) return null;
  return Object.fromEntries(STAR_FIELDS.map((k) => [k, k === 'has_photo' ? Boolean(row[k]) : row[k] ?? null]));
}
