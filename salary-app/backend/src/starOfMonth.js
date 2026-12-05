/**
 * Employee of the month - the table and the three things done with it.
 * Rules in shared/starOfMonth.js.
 */
import { db, getEmployee } from './db.js';
import { audit } from './db.js';
import { validMonth } from '../../shared/starOfMonth.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS employee_of_month (
    month       TEXT PRIMARY KEY,
    employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    reason      TEXT,
    chosen_by   TEXT,
    chosen_at   TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const SELECT = `
  SELECT s.month, s.employee_id, s.reason, s.chosen_by, s.chosen_at,
         e.name, e.designation, e.department, c.name AS company_name,
         EXISTS (SELECT 1 FROM employee_documents d WHERE d.employee_id = e.id AND d.kind = 'photo') AS has_photo
  FROM employee_of_month s
  JOIN employees e ON e.id = s.employee_id
  LEFT JOIN companies c ON c.id = e.company_id`;

export function getStar(month) {
  return db.prepare(`${SELECT} WHERE s.month = ?`).get(String(month)) || null;
}

export function listStars(limit = 12) {
  return db.prepare(`${SELECT} ORDER BY s.month DESC LIMIT ?`).all(Number(limit) || 12);
}

export function setStar(month, { employee_id, reason } = {}, by = 'office') {
  if (!validMonth(month)) throw new Error('pick the month');
  const employee = getEmployee(Number(employee_id));
  if (!employee) throw new Error('pick who it is');
  const before = getStar(month);
  db.prepare(
    `INSERT INTO employee_of_month (month, employee_id, reason, chosen_by, chosen_at)
     VALUES (?, ?, ?, ?, datetime('now'))
     ON CONFLICT(month) DO UPDATE SET employee_id = excluded.employee_id, reason = excluded.reason,
       chosen_by = excluded.chosen_by, chosen_at = excluded.chosen_at`
  ).run(month, employee.id, String(reason || '').trim() || null, by);
  audit({
    who: by,
    action: before ? 'changed' : 'chosen',
    entity: 'employee_of_month',
    label: `employee of the month ${month}`,
    from_value: before?.name || null,
    to_value: employee.name,
  });
  return getStar(month);
}

export function clearStar(month, by = 'office') {
  const before = getStar(month);
  if (!before) return false;
  db.prepare(`DELETE FROM employee_of_month WHERE month = ?`).run(month);
  audit({ who: by, action: 'removed', entity: 'employee_of_month', label: `employee of the month ${month}`, from_value: before.name });
  return true;
}
