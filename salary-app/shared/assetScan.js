/**
 * WHAT A SCANNED STICKER SHOWS, AND TO WHOM.
 *
 * Three levels, decided ON THE SERVER from who is signed in - never by the page
 * hiding a box, because a page can be read without being looked at:
 *
 *   public  nobody signed in, holding a sticker that carries its signature.
 *           Only what is printed on the sticker anyway, plus whether it is in
 *           use: company, code, name, category, status.
 *   staff   a staff login (or an office login whose rights do not cover the
 *           asset register): where it is and who has it, its make and serial,
 *           and the last and next service - no money, no supplier, no invoice.
 *   full    an office login that may open the Assets tab. Everything - which
 *           is no more than that login already sees on the register itself.
 *
 * Each level is a WHITELIST. A field added to the assets table later reaches
 * nobody's phone until somebody adds it here on purpose.
 */
import { assetStatus, statusLabel } from './assetStatus.js';
import { groupLabel, groupOf } from './assetGroups.js';
import { isSpent, serviceStatusLabel } from './serviceStatus.js';

/** The four statuses the sticker brief names, plus the two that mean "gone". */
export function scanStatus(asset = {}) {
  const key = assetStatus(asset);
  if (key === 'disposed')
    return { key, label: 'Disposed', active: false, note: 'This item has been disposed of and is no longer in use.' };
  if (key === 'written_off')
    return { key, label: 'Written off', active: false, note: 'This item has been written off and is no longer on the register.' };
  if (key === 'maintenance') return { key, label: 'Under maintenance', active: true, note: '' };
  if (key === 'damaged') return { key, label: 'Damaged', active: true, note: '' };
  if (key === 'missing')
    return {
      key,
      label: 'Missing',
      active: true,
      note: 'This item is recorded as missing. If you have found it, please hand it to the office.',
    };
  return { key, label: 'Active', active: true, note: '' };
}

/** The category: the group it is filed under, or its own kind where it is in no group. */
export function scanCategory(asset = {}) {
  const group = groupOf(asset.kind, asset.label);
  const label = groupLabel(group);
  return !group || group === 'other' || label === 'Other' ? asset.kind || 'Other' : label;
}

export const PUBLIC_FIELDS = ['company', 'code', 'name', 'category', 'status'];
export const STAFF_FIELDS = [
  ...PUBLIC_FIELDS,
  'type',
  'brand',
  'model',
  'serial',
  'location',
  'department',
  'holder',
  'maintenance',
];

const pick = (row, keys) => Object.fromEntries(keys.map((k) => [k, row[k] ?? null]));

const where = (a) => [a.branch_name, a.location, a.floor_room].map((v) => String(v || '').trim()).filter(Boolean).join(' · ');

/** Every field anybody might be shown, worked out once. Not sent as it is. */
function shaped(asset) {
  return {
    company: asset.company_name || '',
    code: asset.code || '',
    name: String(asset.label || asset.kind || ''),
    category: scanCategory(asset),
    status: scanStatus(asset),
    type: asset.kind || '',
    brand: asset.brand || '',
    model: asset.model || '',
    serial: asset.identifier || '',
    location: where(asset),
    department: asset.department || '',
    holder: asset.employee_id && !asset.returned_on ? asset.employee_name || 'somebody on the staff list' : '',
  };
}

/**
 * The service record without a rupee or a supplier in it: what was last done
 * and when, what is open, and when it is next due. `next_due` is only ever
 * what the person doing the work said - never worked out.
 */
export function basicMaintenance(services = []) {
  const list = [...services].sort((a, b) => String(b.serviced_on || '').localeCompare(String(a.serviced_on || '')));
  const done = list.filter((s) => isSpent(s));
  const open = list.filter((s) => !isSpent(s) && String(s.status || '') !== 'cancelled');
  const last = done[0];
  const next = list.map((s) => s.next_service_on).filter(Boolean).sort().pop() || null;
  return {
    last: last ? { on: last.serviced_on, what: last.kind || 'Service', work: last.work || '' } : null,
    open: open.map((s) => ({ on: s.serviced_on, what: s.kind || 'Service', status: serviceStatusLabel(s) })),
    next_due: next,
    count: done.length,
  };
}

export const publicView = (asset) => pick(shaped(asset), PUBLIC_FIELDS);

export const staffView = (asset, { services = [] } = {}) =>
  pick({ ...shaped(asset), maintenance: basicMaintenance(services) }, STAFF_FIELDS);

/**
 * Everything, for an office login with the asset register. `extra` carries the
 * history, services and disposals the server read; nothing is recomputed here.
 */
export function fullView(asset, { services = [], events = [], disposals = [] } = {}) {
  return {
    ...staffView(asset, { services }),
    detailed_status: statusLabel(assetStatus(asset)),
    purchase: {
      date: asset.purchase_date || null,
      cost: Number(asset.purchase_cost) || 0,
      vendor: asset.vendor || '',
      invoice_no: asset.invoice_no || '',
      remarks: asset.purchase_remarks || '',
    },
    warranty: {
      from: asset.warranty_from || null,
      until: asset.warranty_until || null,
      provider: asset.warranty_provider || '',
      days_left: asset.warranty_left_days ?? null,
      amc_until: asset.amc_until || null,
      amc_vendor: asset.amc_vendor || '',
      amc_cost: asset.amc_cost ?? null,
    },
    issued_on: asset.employee_id && !asset.returned_on ? asset.issued_on || null : null,
    condition: asset.condition || '',
    state_note: asset.state_note || '',
    written_off: asset.written_off_on ? { on: asset.written_off_on, why: asset.written_off_why || '' } : null,
    events,
    services: services.map((s) => ({
      on: s.serviced_on,
      what: s.kind || 'Service',
      status: serviceStatusLabel(s),
      work: s.work || '',
      vendor: s.vendor || '',
      cost: isSpent(s) ? Number(s.cost) || 0 : 0,
      under_warranty: Boolean(s.under_warranty),
      next_service_on: s.next_service_on || null,
    })),
    disposals: disposals.map((d) => ({
      number: d.number,
      action: d.action,
      status: d.status,
      reason: d.reason || '',
      method: d.method || '',
      party: d.party || '',
      amount: d.amount ?? null,
      on: d.on_date || null,
      decided_by: d.decided_by || '',
      decided_at: d.decided_at || null,
    })),
    /*
     * Not worked out, on purpose: the register keeps what a thing COST, and a
     * book value depends on the method and rate the accounts use. A figure
     * here that disagreed with the books would be believed over them.
     */
    depreciation: null,
    asset_id: asset.id,
  };
}
