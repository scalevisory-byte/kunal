/**
 * START THE ASSET REGISTER AGAIN, EMPTY (v2.54.0).
 *
 * Dinesh: *"asset register ek bar pura zero karna he / sari entry fir se
 * karenge"*. Everywhere else an asset that was ever issued refuses deletion -
 * its handovers and services are the history. This is the one deliberate
 * exception, and it is built so it cannot be done by accident:
 *
 *   - Admin only, and the word ERASE must be typed;
 *   - a FULL BACKUP of the database is taken first, named so it can be found,
 *     and nothing is erased if the backup fails;
 *   - it is one transaction: everything goes or nothing does.
 *
 * What goes: every asset, and with them their handovers, services, stock-take
 * verdicts, disposals, documents and photographs (rows AND files), plus the
 * staff's declarations of what they hold. What stays: the category and type
 * lists and the company prefixes (the register's SETTINGS), purchase requests
 * (approvals already given), and penalties and licence seats, which only
 * pointed at an asset and lose the link. The code series keeps counting unless
 * the office asks for it to restart - a sticker already on a laptop must not
 * end up meaning a different laptop.
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { audit, db } from './db.js';
import { takeBackup } from './backup.js';
import { log } from './logger.js';

const count = (table) => {
  try {
    return db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
  } catch {
    return 0;
  }
};

const FILE_DIRS = ['asset-docs', 'asset-photos'];

/** What would go, before anybody presses anything. */
export function erasePreview() {
  return {
    assets: count('assets'),
    handovers: count('asset_handovers'),
    services: count('asset_services'),
    verifications: count('asset_verifications'),
    disposals: count('asset_disposals'),
    documents: count('asset_documents'),
    photos: count('asset_photos'),
    claims: count('asset_claims'),
    issued: db.prepare(`SELECT COUNT(*) AS n FROM assets WHERE employee_id IS NOT NULL`).get().n,
  };
}

export function eraseAssetRegister({ by = 'office', confirm, restartNumbering = false } = {}) {
  if (String(confirm || '').trim().toUpperCase() !== 'ERASE') {
    throw new Error('Type ERASE to confirm - nothing has been changed');
  }
  const before = erasePreview();
  // The backup FIRST. If it cannot be written, nothing is erased.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const backup = takeBackup({ label: `before-asset-erase-${stamp}` });

  db.transaction(() => {
    for (const table of ['asset_handovers', 'asset_services', 'asset_verifications', 'asset_disposals', 'asset_documents', 'asset_photos', 'asset_claims']) {
      try {
        db.prepare(`DELETE FROM ${table}`).run();
      } catch {
        /* a table this install does not have yet */
      }
    }
    db.prepare(`DELETE FROM assets`).run();
    if (restartNumbering) {
      try {
        db.prepare(`DELETE FROM asset_code_series`).run();
      } catch {
        /* no series table */
      }
    }
    audit({
      who: by,
      action: 'erased',
      entity: 'asset register',
      label: `${before.assets} assets`,
      note: `Whole asset register erased; backup ${backup.name}${restartNumbering ? '; numbering restarted' : ''}`,
    });
  })();

  // Files last, once the rows that named them are gone. A file left behind is
  // harmless; a row pointing at a deleted file is not.
  let files = 0;
  for (const dir of FILE_DIRS) {
    const full = path.join(config.dataDir, dir);
    if (!fs.existsSync(full)) continue;
    for (const name of fs.readdirSync(full)) {
      try {
        fs.rmSync(path.join(full, name), { force: true, recursive: true });
        files += 1;
      } catch {
        /* keep going */
      }
    }
  }
  log.info(`Asset register erased by ${by}: ${before.assets} assets, ${files} files. Backup ${backup.name}.`);
  return { erased: before, files, backup: { name: backup.name, size: backup.size }, restartNumbering: Boolean(restartNumbering) };
}
