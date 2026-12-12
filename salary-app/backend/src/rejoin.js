import { audit, db, getEmployee, recordHistory, todayLocal, updateEmployee } from './db.js';
/* people.js builds employee_exits when it loads; the rejoin reads and moves
   that row, so the table has to exist before anything here runs. */
import './people.js';
import { rejoinProblem } from '../../shared/rejoin.js';

/**
 * SOMEBODY WHO LEFT, COMING BACK.
 *
 * Asked how to bring back somebody who had left: *"allready left tha
 * usko rejoin kese karna he"*. Until now the only way was the Add employee
 * form, which warned "already on the list, left" and then made a SECOND
 * record: a second code and a second payslip, with no PAN, UAN, bank account
 * or documents, even though the first record already held all of them.
 *
 * So a rejoin puts THE SAME RECORD back on the staff list. The employee code,
 * the statutory numbers, the bank details, the documents and every month
 * already paid stay where they were. Three things have to change, and each
 * is kept rather than overwritten:
 *
 *   - THE JOINING DATE becomes the rejoining date. Service, leave pro-rata,
 *     the yearly bonus and gratuity all count from the day this stint began.
 *     The first stint's dates go into `employee_stints` (and onto the history
 *     through updateEmployee), so the old joining date can still be found.
 *   - THE LEAVING DATE is cleared. Left in place, it would take them straight
 *     off the payroll again at the next sweep.
 *   - THE EXIT RECORD (one per employee, by a UNIQUE index) moves into the
 *     stint. Left where it is, it would read as notice being served for the
 *     new stint, and a second exit years later would overwrite the account of
 *     the first. Its settlement goes with it, so nothing about the first
 *     leaving is lost.
 *
 * AN UNSETTLED FULL AND FINAL IS NAMED, AND IT ASKS. Somebody who walked out
 * and is back a month later often never had one. Refusing would block a real
 * rejoin. Going ahead without saying anything would hide money that may still
 * be owed. So the office decides: a 409 that names it, then `confirm`.
 */

db.exec(`
  CREATE TABLE IF NOT EXISTS employee_stints (
    id              INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id     INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    joined_on       TEXT,
    left_on         TEXT,
    company_id      INTEGER,
    designation     TEXT,
    monthly_salary  REAL,
    exit            TEXT,
    rejoined_on     TEXT NOT NULL,
    note            TEXT,
    by              TEXT,
    created_at      TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS employee_stints_person ON employee_stints (employee_id);
`);

function exitOf(employeeId) {
  return db.prepare(`SELECT * FROM employee_exits WHERE employee_id = ?`).get(Number(employeeId)) || null;
}

/** The stints that came before this one, newest first. */
export function listStints(employeeId) {
  return db
    .prepare(
      `SELECT s.*, c.name AS company_name
         FROM employee_stints s
         LEFT JOIN companies c ON c.id = s.company_id
        WHERE s.employee_id = ?
        ORDER BY s.rejoined_on DESC, s.id DESC`
    )
    .all(Number(employeeId))
    .map((row) => ({ ...row, exit: row.exit ? JSON.parse(row.exit) : null }));
}

/** What a rejoin would find, for the dialog to show before anything is pressed. */
export function rejoinCheck(employeeId) {
  const employee = getEmployee(Number(employeeId));
  if (!employee) return null;
  const exit = exitOf(employee.id);
  return {
    employee: {
      id: employee.id,
      name: employee.name,
      code: employee.code,
      company_id: employee.company_id,
      designation: employee.designation,
      monthly_salary: employee.monthly_salary,
      joined_on: employee.joined_on,
      left_on: employee.left_on,
      active: employee.active,
    },
    exit: exit
      ? { type: exit.type, last_working_day: exit.last_working_day, settled_on: exit.settled_on, settled_amount: exit.settled_amount }
      : null,
    stints: listStints(employee.id),
  };
}

export class RejoinQuestion extends Error {
  constructor(message, detail) {
    super(message);
    this.ask = detail;
  }
}

/**
 * Put somebody who left back on the staff list, on the same record.
 * `input`: { joined_on, monthly_salary?, company_id?, designation?, note?, confirm? }
 */
export function rejoinEmployee(employeeId, input = {}, by = 'office') {
  const employee = getEmployee(Number(employeeId));
  if (!employee) return null;
  const exit = exitOf(employee.id);
  const joinedOn = String(input.joined_on || '').slice(0, 10);

  const problem = rejoinProblem(employee, { joined_on: joinedOn, today: todayLocal() });
  if (problem) throw new Error(problem);

  if (exit && !exit.settled_on && !input.confirm) {
    throw new RejoinQuestion(
      `${employee.name}'s full and final from the last time was never settled. It stays with that stint ` +
        'on their record and can no longer be settled from Exits. Settle it first if money is still owed.',
      { unsettled_exit: { type: exit.type, last_working_day: exit.last_working_day } }
    );
  }

  const patch = { active: 1, left_on: null, joined_on: joinedOn };
  const salary = Number(input.monthly_salary);
  if (input.monthly_salary !== undefined && input.monthly_salary !== '' && Number.isFinite(salary) && salary >= 0) {
    patch.monthly_salary = salary;
  }
  if (Number(input.company_id)) patch.company_id = Number(input.company_id);
  if (input.designation !== undefined && String(input.designation).trim()) patch.designation = String(input.designation).trim();

  const note = String(input.note || '').trim();
  const stint = `${employee.joined_on || 'joining date not recorded'} to ${employee.left_on || 'leaving date not recorded'}`;
  const fullNote = `Rejoined on ${joinedOn} - previous stint ${stint}${note ? ` - ${note}` : ''}`;
  /* Each field that moves gets its own history line; they carry the short
     reason, and the whole sentence is written once, below. */
  patch.history_note = `Rejoined on ${joinedOn}`;

  const run = db.transaction(() => {
    db.prepare(
      `INSERT INTO employee_stints
         (employee_id, joined_on, left_on, company_id, designation, monthly_salary, exit, rejoined_on, note, by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      employee.id,
      employee.joined_on || null,
      employee.left_on || null,
      employee.company_id || null,
      employee.designation || null,
      Number(employee.monthly_salary) || 0,
      exit ? JSON.stringify(exit) : null,
      joinedOn,
      note || null,
      by
    );
    if (exit) db.prepare(`DELETE FROM employee_exits WHERE employee_id = ?`).run(employee.id);
    const after = updateEmployee(employee.id, patch);
    /* updateEmployee writes a line per field that moved. The whole story -
       the dates of the stint that ended - goes on one line of its own: it is
       the one event on the history somebody will look for. */
    recordHistory(employee.id, 'note', null, null, fullNote);
    audit({
      who: by,
      action: 'rejoined',
      entity: 'employees',
      entity_id: employee.id,
      label: employee.name,
      note: fullNote,
    });
    return after;
  });
  return run();
}
