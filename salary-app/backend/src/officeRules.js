import { MISSING_OUT_KEY } from '../../shared/missingOut.js';
import { normaliseNoticeRule } from '../../shared/leaveNotice.js';
import { NOTICE_KEY } from './attendanceSelf.js';
import { db, getSetting, setMissingOutSetting, setSetting } from './db.js';
import { log } from './logger.js';

/*
 * A NEW CLIENT'S INSTALL STARTS ON NONE OF BOOKNFLY'S RULES (v2.60.0).
 *
 * Most of them were already off on an empty database - the ensure* functions
 * in db.js switch a rule on only for a database that already has months, i.e.
 * BOOKNFLY's install being updated. Two were not: the no-out-punch half day
 * and the leave notice read as ON when nothing is stored, because they were
 * built as BOOKNFLY's defaults. So the moment the first admin is made on an
 * EMPTY database, both are written down as off.
 *
 * Only then: a database with months in it is somebody's running payroll and
 * this never touches it, and a rule somebody already set is never replaced.
 * It runs at the first admin rather than at start-up so the many test files
 * that open an empty database keep the defaults they were written against.
 */
export function freshInstallDefaults(by = 'first set-up') {
  const running = db.prepare(`SELECT 1 FROM periods LIMIT 1`).get();
  if (running) return [];
  const did = [];
  if (getSetting(MISSING_OUT_KEY, null) === null) {
    setMissingOutSetting({ on: false }, by);
    did.push('no out punch is a half day');
  }
  if (getSetting(NOTICE_KEY, null) === null) {
    setSetting(NOTICE_KEY, normaliseNoticeRule({ on: false }), by);
    did.push('leave needs notice');
  }
  if (did.length) log.info(`A new install: switched off ${did.join(', ')}.`);
  return did;
}
