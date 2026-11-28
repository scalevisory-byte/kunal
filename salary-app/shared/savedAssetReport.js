/**
 * What a saved asset report IS, and which assets it takes (v2.55.0).
 *
 * Shared by the server (which keeps and runs them) and the screen (which
 * shows what a report will contain before it is saved), so the two cannot
 * disagree about which assets a filter lets through.
 *
 * The columns are the export's own catalogue - shared/assetExport.js - so a
 * saved report, the Export button and the spreadsheet all read one list.
 */
import { FIELD_KEYS, buildAssetExport, cleanFields } from './assetExport.js';
import { ASSET_STATUSES, assetStatus, onRegister } from './assetStatus.js';

export const SAVED_FILTER_KEYS = ['company_id', 'branch_id', 'status', 'kind', 'department', 'location', 'holder', 'include_gone'];

const text = (v) => String(v ?? '').trim();
const same = (a, b) => text(a).toLowerCase() === text(b).toLowerCase();

/** Validated and tidied, or an error saying what is wrong in words. */
export function normaliseSaved(input = {}) {
  const name = text(input.name).slice(0, 80);
  if (!name) throw new Error('give the report a name');
  const fields = (Array.isArray(input.fields) ? input.fields : []).filter((k) => FIELD_KEYS.includes(k));
  if (!fields.length) throw new Error('tick at least one column');
  const given = input.filters && typeof input.filters === 'object' ? input.filters : {};
  const filters = {};
  for (const key of SAVED_FILTER_KEYS) {
    const v = given[key];
    if (v === undefined || v === null || v === '' || v === false) continue;
    if (key === 'company_id' || key === 'branch_id') {
      if (Number(v)) filters[key] = Number(v);
    } else if (key === 'status') {
      if (ASSET_STATUSES.some(([k]) => k === v)) filters.status = v;
    } else if (key === 'holder') {
      if (v === 'anyone' || v === 'nobody' || Number(v)) filters.holder = v === 'anyone' || v === 'nobody' ? v : Number(v);
    } else if (key === 'include_gone') {
      filters.include_gone = true;
    } else {
      filters[key] = text(v).slice(0, 80);
    }
  }
  return { name, fields: cleanFields(fields), filters };
}

/** Does this asset belong in the report? */
export function passes(asset = {}, filters = {}) {
  const f = filters || {};
  const status = assetStatus(asset);
  if (f.status) {
    if (status !== f.status) return false;
  } else if (!f.include_gone && !onRegister(asset)) {
    return false; // written off and disposed stay out unless asked for
  }
  if (f.company_id && Number(asset.company_id) !== Number(f.company_id)) return false;
  if (f.branch_id && Number(asset.branch_id) !== Number(f.branch_id)) return false;
  if (f.kind && !same(asset.kind, f.kind)) return false;
  if (f.department && !same(asset.department, f.department)) return false;
  if (f.location && !same(asset.location, f.location)) return false;
  const held = Boolean(asset.employee_id) && !asset.returned_on;
  if (f.holder === 'anyone' && !held) return false;
  if (f.holder === 'nobody' && held) return false;
  if (typeof f.holder === 'number' && !(held && Number(asset.employee_id) === f.holder)) return false;
  return true;
}

/** The report's rows, as the export would build them. */
export function runSavedReport(assets = [], report = {}, { today } = {}) {
  const chosen = assets.filter((a) => passes(a, report.filters));
  return { ...buildAssetExport(chosen, { fields: report.fields, today }), name: report.name };
}

/** "Laptops · Vesu Branch · with somebody" - what a report narrows to, in words. */
export function describeFilters(filters = {}, { companies = [], branches = [], people = [] } = {}) {
  const f = filters || {};
  const out = [];
  if (f.company_id) out.push(companies.find((c) => Number(c.id) === Number(f.company_id))?.name || 'a company');
  if (f.branch_id) out.push(branches.find((b) => Number(b.id) === Number(f.branch_id))?.name || 'a branch');
  if (f.kind) out.push(f.kind);
  if (f.department) out.push(f.department);
  if (f.location) out.push(f.location);
  if (f.status) out.push(ASSET_STATUSES.find(([k]) => k === f.status)?.[1] || f.status);
  if (f.holder === 'anyone') out.push('with somebody');
  if (f.holder === 'nobody') out.push('in the office');
  if (typeof f.holder === 'number') out.push(`held by ${people.find((p) => Number(p.id) === f.holder)?.name || 'one person'}`);
  if (f.include_gone && !f.status) out.push('including written off and disposed');
  return out.length ? out.join(' · ') : 'Everything on the register';
}
