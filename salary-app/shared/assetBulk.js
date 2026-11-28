/**
 * BULK ACTIONS ON THE ASSET REGISTER (v2.56.0).
 *
 * Dinesh's "Asset Register - complete options" brief asked for Bulk Asset
 * Update, Bulk Assign and Bulk Verification under More Actions, every one
 * behind a permission and a confirmation.
 *
 * The rules live here, dependency-free, so the confirmation the screen shows
 * and the work the server does are worked out by the same lines - a preview
 * that says "12 will change" and a server that changes 14 is the thing this
 * module exists to make impossible.
 *
 * THREE RULES, the same ones the one-at-a-time actions follow:
 *
 *   - **It acts on the ids it was handed** - the ticked rows - never on a
 *     second run of a filter that could have moved.
 *   - **Anything it will not touch is NAMED with the reason**, never skipped
 *     in silence: "it did nothing to three of them" with no reason sends
 *     people hunting.
 *   - **Nothing it cannot do one at a time.** No field here that the asset's
 *     own form would refuse, and nothing that has its own proper path: a
 *     holder changes by Assign (which writes a handover), a branch or a place
 *     by Transfer (which writes a numbered slip), a write-off by its approval.
 */
import { STATE_KEYS, allocationProblem, assetStatus, onRegister } from './assetStatus.js';

/** What Bulk update may set: key, what to call it, and how it is typed. */
export const BULK_FIELDS = [
  ['department', 'Department', 'text'],
  ['floor_room', 'Floor / room', 'text'],
  ['kind', 'Asset type', 'text'],
  ['brand', 'Brand', 'text'],
  ['vendor', 'Vendor', 'text'],
  ['condition', 'Condition', 'text'],
  ['warranty_until', 'Warranty until', 'date'],
  ['amc_until', 'AMC until', 'date'],
  ['amc_vendor', 'AMC vendor', 'text'],
];

/**
 * What Bulk update will NOT set, and where to go instead. Said on the screen
 * so the missing box reads as a decision rather than an oversight.
 */
export const NOT_IN_BULK = [
  ['code / serial', 'each belongs to one asset — set it on the asset itself'],
  ['company', 'the code series follows the company'],
  ['branch / location', 'use Transfer, which writes a numbered slip'],
  ['who has it', 'use Assign, which writes a handover'],
  ['written off / disposed', 'goes through its own approval'],
];

const FIELD = new Map(BULK_FIELDS.map(([key, label, type]) => [key, { label, type }]));
export const MAX_BULK = 2000;

/**
 * Only the fields Bulk update may set, and only the ones given a value.
 *
 * A blank box means "leave it", never "blank it on 300 assets": clearing a
 * column across the register is the one bulk edit nobody means.
 */
export function cleanBulkPatch(patch = {}) {
  const out = {};
  const refused = [];
  for (const [key, raw] of Object.entries(patch || {})) {
    if (!FIELD.has(key)) {
      refused.push(key);
      continue;
    }
    const value = String(raw ?? '').trim();
    if (!value) continue;
    if (FIELD.get(key).type === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      throw new Error(`${FIELD.get(key).label} is not a date`);
    }
    out[key] = value;
  }
  return { patch: out, refused };
}

export const bulkFieldLabel = (key) => FIELD.get(key)?.label || key;

const ref = (a) => ({ id: a.id, code: a.code || '', label: a.label || a.kind || '' });
const ids = (list) => [...new Set((list || []).map(Number).filter(Boolean))];

/** The ids, checked: at least one, not an absurd number. */
export function bulkIds(list) {
  const out = ids(list);
  if (!out.length) throw new Error('tick the assets first');
  if (out.length > MAX_BULK) throw new Error(`at most ${MAX_BULK} at a time`);
  return out;
}

/**
 * What a bulk update would do.
 *
 * `change` carries each field that really moves, from and to; an asset that
 * already reads that way is `same` and is not written (or put on the trail);
 * off-register assets are `gone` - a written-off laptop does not get a new
 * department.
 */
export function planBulkUpdate(assets = [], rawPatch = {}) {
  const { patch, refused } = cleanBulkPatch(rawPatch);
  const keys = Object.keys(patch);
  const change = [];
  const same = [];
  const gone = [];
  for (const a of assets) {
    if (!onRegister(a)) {
      gone.push({ ...ref(a), why: `${assetStatus(a) === 'disposed' ? 'disposed' : 'written off'} — off the register` });
      continue;
    }
    const fields = keys
      .filter((k) => String(a[k] ?? '').trim() !== patch[k])
      .map((k) => [k, a[k] ?? null, patch[k]]);
    if (fields.length) change.push({ ...ref(a), fields });
    else same.push(ref(a));
  }
  return { patch, keys, refused, change, same, gone };
}

/**
 * What a bulk assign would do.
 *
 * Exactly the one-at-a-time rule: only an AVAILABLE asset goes out. One
 * already with this person is `already` (nothing to do); one with somebody
 * else is skipped by name - passing it on is a transfer from their ledger,
 * which closes their handover, and doing that quietly to twenty laptops is
 * how somebody's page goes empty without anybody deciding it.
 */
export function planBulkIssue(assets = [], employeeId) {
  const who = Number(employeeId) || 0;
  const issue = [];
  const already = [];
  const skip = [];
  for (const a of assets) {
    const status = assetStatus(a);
    if (status === 'assigned' && Number(a.employee_id) === who) {
      already.push(ref(a));
      continue;
    }
    if (status !== 'available' || (a.state && STATE_KEYS.includes(a.state))) {
      skip.push({ ...ref(a), why: allocationProblem(a) || `${a.code || 'It'} cannot go out` });
      continue;
    }
    issue.push(ref(a));
  }
  return { issue, already, skip };
}

/** What a bulk verification would record: everything still on the register. */
export function planBulkVerify(assets = []) {
  const check = [];
  const gone = [];
  for (const a of assets) {
    if (onRegister(a)) check.push(ref(a));
    else gone.push({ ...ref(a), why: 'off the register — nothing to look for' });
  }
  return { check, gone };
}
