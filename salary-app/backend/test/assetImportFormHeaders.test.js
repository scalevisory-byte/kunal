/**
 * A sheet laid out like the Add asset form - What / Which One / Serial/Number /
 * Branch / Department - imports as it is. Dinesh's lights sheet was exactly that,
 * and came back "no header row found".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { detectLayout, planAssetImport } from '../../shared/assetImport.js';

const HEAD = ['Company ', 'Branch', 'What', 'Which One ', 'Serial/Number', 'Department'];
const companies = [{ id: 1, name: 'BOOKNFLY PRIVATE LIMITED' }, { id: 2, name: 'SCALE' }];
const branches = [
  { id: 7, company_id: 1, name: 'HEADOFFICE' },
  { id: 8, company_id: 2, name: 'HEADOFFICE' },
];

test('the form’s own column names are read', () => {
  const { headerRow, columns } = detectLayout([HEAD]);
  assert.equal(headerRow, 0);
  assert.deepEqual(columns, { label: 3, kind: 2, department: 5, identifier: 4, company: 0, branch: 1 });
});

test('company, branch and department come through, the branch inside its own company', () => {
  const rows = [HEAD, [], ['BOOKNFLY PRIVATE LIMITED', 'HEADOFFICE', 'LIGHT', 'LIGHT', 21, 'MD cabin ']];
  const plan = planAssetImport({ rows, companies, branches });
  assert.equal(plan.create.length, 1);
  const a = plan.create[0];
  assert.equal(a.kind, 'light');
  assert.equal(a.identifier, '21');
  assert.equal(a.company_id, 1);
  assert.equal(a.branch_id, 7, 'not SCALE’s HEADOFFICE');
  assert.equal(a.department, 'MD cabin');
});

test('a branch that is not set up is named, never invented', () => {
  const rows = [HEAD, ['BOOKNFLY PRIVATE LIMITED', 'SURAT', 'LIGHT', 'LIGHT', 9, 'Reception']];
  const plan = planAssetImport({ rows, companies, branches });
  assert.equal(plan.create[0].branch_id, null);
  assert.equal(plan.branches_unknown.length, 1);
});

test('a sheet with ONLY a Branch column still means the company by it', () => {
  const { columns } = detectLayout([['Branch', 'Asset', 'Serial']]);
  assert.equal(columns.company, 0);
  assert.equal(columns.branch, undefined);
});
