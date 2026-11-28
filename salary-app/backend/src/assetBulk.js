/**
 * BULK UPDATE, BULK ASSIGN, BULK VERIFICATION, AND THE IMPORT LOG (v2.56.0).
 *
 * The rules are in shared/assetBulk.js, so the screen's confirmation and this
 * file cannot disagree about what a press will do. Here is only the writing:
 * each action in ONE transaction, through the same one-at-a-time functions the
 * rest of the app uses (updateAsset, issueAsset, verifyAsset) - so a bulk
 * assign writes the same handover a single one does, and a bulk verification
 * the same verdict. A second way of doing either is how two answers come to
 * exist.
 */
import { audit, db } from './db.js';
import { getAsset, issueAsset, updateAsset, verifyAsset } from './people.js';
import { bulkFieldLabel, bulkIds, planBulkIssue, planBulkUpdate, planBulkVerify } from '../../shared/assetBulk.js';
import { todayIso } from '../../shared/today.js';

const load = (list) => bulkIds(list).map((id) => getAsset(id) || { id, missing: true });
const missingOf = (assets) => assets.filter((a) => a.missing).map((a) => ({ id: a.id, why: 'not on the register' }));
const real = (assets) => assets.filter((a) => !a.missing);

/** Set the same values on many assets. */
export function bulkUpdate(list, rawPatch, { by = null, dryRun = false } = {}) {
  const assets = load(list);
  const plan = planBulkUpdate(real(assets), rawPatch);
  if (!plan.keys.length) throw new Error('fill in at least one box - a blank box leaves that field as it is');
  const result = { ...plan, missing: missingOf(assets), changed: 0 };
  if (dryRun) return result;
  if (!plan.change.length) throw new Error('nothing to change - every ticked asset already reads that way');
  db.transaction(() => {
    for (const row of plan.change) {
      updateAsset(row.id, { ...Object.fromEntries(row.fields.map(([k, , to]) => [k, to])), by });
      for (const [field, from, to] of row.fields) {
        audit({
          who: by,
          action: 'bulk updated',
          entity: 'assets',
          entity_id: row.id,
          label: `${row.code} ${row.label}`.trim(),
          field: bulkFieldLabel(field),
          from_value: from ?? '(blank)',
          to_value: to,
        });
      }
      result.changed += 1;
    }
  })();
  return result;
}

/** Give many available assets to one person. */
export function bulkIssue(list, { employee_id, issued_on, condition, note, by = null, dryRun = false } = {}) {
  const who = db.prepare(`SELECT id, name FROM employees WHERE id = ?`).get(Number(employee_id));
  if (!who) throw new Error('pick who they are going to');
  const on = String(issued_on || '').trim() || todayIso();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on)) throw new Error('the date is not a date');
  const assets = load(list);
  const plan = planBulkIssue(real(assets), who.id);
  const result = { ...plan, employee: who, missing: missingOf(assets), issued: 0 };
  if (dryRun) return result;
  if (!plan.issue.length) throw new Error('none of the ticked assets can go out - see the reasons');
  db.transaction(() => {
    for (const row of plan.issue) {
      issueAsset(row.id, { employee_id: who.id, issued_on: on, condition: condition || undefined, note: note || undefined, by });
      result.issued += 1;
    }
  })();
  return result;
}

/** Record many assets as seen (or not seen) in one stock-take round. */
export function bulkVerify(list, { round, found = true, note, on, by = null, dryRun = false } = {}) {
  const label = String(round || '').trim();
  if (!label) throw new Error('which round is this?');
  const assets = load(list);
  const plan = planBulkVerify(real(assets));
  const result = { ...plan, round: label, found: Boolean(found), missing: missingOf(assets), recorded: 0 };
  if (dryRun) return result;
  if (!plan.check.length) throw new Error('nothing on the register to record');
  db.transaction(() => {
    for (const row of plan.check) {
      verifyAsset(row.id, { round: label, found: Boolean(found), note: note || null, on: on || undefined, by });
      result.recorded += 1;
    }
  })();
  return result;
}

/*
 * THE IMPORT LOG.
 *
 * "Import history" was asked for, and there was none: an import wrote its
 * rows and its report went away with the screen. One line per real import -
 * when, who, which file and sheet, how many came in, were updated, were
 * skipped and failed, and the failures themselves - so "what came in last
 * Tuesday and what did not" has an answer. A look (dry run) is not logged:
 * it changed nothing.
 *
 * The filename is what the browser said the file was called. It is kept as
 * text to read, never used as a path.
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS asset_imports (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    at         TEXT NOT NULL DEFAULT (datetime('now')),
    by         TEXT,
    filename   TEXT,
    sheet      TEXT,
    created    INTEGER NOT NULL DEFAULT 0,
    updated    INTEGER NOT NULL DEFAULT 0,
    skipped    INTEGER NOT NULL DEFAULT 0,
    failed     INTEGER NOT NULL DEFAULT 0,
    failures   TEXT
  );
`);

export function logImport({ by, filename, sheet, created = 0, updated = 0, skipped = 0, failures = [] } = {}) {
  const info = db
    .prepare(
      `INSERT INTO asset_imports (by, filename, sheet, created, updated, skipped, failed, failures)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      by || null,
      String(filename || '').slice(0, 200) || null,
      sheet || null,
      Number(created) || 0,
      Number(updated) || 0,
      Number(skipped) || 0,
      failures.length,
      failures.length ? JSON.stringify(failures.slice(0, 500)) : null
    );
  return info.lastInsertRowid;
}

export const listImports = () =>
  db
    .prepare(`SELECT * FROM asset_imports ORDER BY id DESC LIMIT 200`)
    .all()
    .map((r) => ({ ...r, failures: r.failures ? JSON.parse(r.failures) : [] }));
