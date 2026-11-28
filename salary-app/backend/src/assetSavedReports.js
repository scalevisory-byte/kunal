/**
 * SAVED ASSET REPORTS (v2.55.0).
 *
 * Dinesh picked "Asset: saved custom reports". The Export picker already let
 * somebody tick the columns they want, and remembered them - in ONE browser.
 * The accountant's "laptops with cost and invoice" and the store keeper's
 * "who holds what at Vesu" could not both be kept, named, or opened by the
 * next person at another desk.
 *
 * A saved report is a NAME, the COLUMNS (keys from shared/assetExport.js, the
 * same catalogue the export writes from) and the FILTERS (shared/
 * savedAssetReport.js). It is kept on the server so the whole office sees the
 * same list. Running one builds the rows the export would build, so a saved
 * report on the screen and the spreadsheet cannot disagree.
 */
import { audit, db } from './db.js';
import { normaliseSaved } from '../../shared/savedAssetReport.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS asset_saved_reports (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    name       TEXT NOT NULL,
    fields     TEXT NOT NULL,
    filters    TEXT NOT NULL DEFAULT '{}',
    created_by TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`);

const read = (row) =>
  row
    ? {
        ...row,
        fields: JSON.parse(row.fields || '[]'),
        filters: JSON.parse(row.filters || '{}'),
      }
    : null;

export const getSavedReport = (id) => read(db.prepare(`SELECT * FROM asset_saved_reports WHERE id = ?`).get(Number(id)));

export const listSavedReports = () =>
  db.prepare(`SELECT * FROM asset_saved_reports ORDER BY name COLLATE NOCASE`).all().map(read);

const nameTaken = (name, exceptId = 0) =>
  db.prepare(`SELECT id FROM asset_saved_reports WHERE name = ? COLLATE NOCASE AND id <> ?`).get(name, Number(exceptId));

export function saveReport(input = {}, { by = null } = {}) {
  const r = normaliseSaved(input);
  if (nameTaken(r.name)) throw new Error(`a report called “${r.name}” is already saved - open it and change it, or pick another name`);
  const info = db
    .prepare(`INSERT INTO asset_saved_reports (name, fields, filters, created_by) VALUES (?, ?, ?, ?)`)
    .run(r.name, JSON.stringify(r.fields), JSON.stringify(r.filters), by);
  audit({ who: by, action: 'saved', entity: 'asset_saved_reports', entity_id: info.lastInsertRowid, label: r.name });
  return getSavedReport(info.lastInsertRowid);
}

export function updateSavedReport(id, input = {}, { by = null } = {}) {
  const before = getSavedReport(id);
  if (!before) throw new Error('that report is not saved');
  const r = normaliseSaved({ ...before, ...input });
  if (nameTaken(r.name, before.id)) throw new Error(`a report called “${r.name}” is already saved`);
  db.prepare(
    `UPDATE asset_saved_reports SET name = ?, fields = ?, filters = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(r.name, JSON.stringify(r.fields), JSON.stringify(r.filters), before.id);
  audit({ who: by, action: 'changed', entity: 'asset_saved_reports', entity_id: before.id, label: r.name });
  return getSavedReport(before.id);
}

export function deleteSavedReport(id, { by = null } = {}) {
  const before = getSavedReport(id);
  if (!before) return false;
  db.prepare(`DELETE FROM asset_saved_reports WHERE id = ?`).run(before.id);
  audit({ who: by, action: 'deleted', entity: 'asset_saved_reports', entity_id: before.id, label: before.name });
  return true;
}
