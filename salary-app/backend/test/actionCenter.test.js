/**
 * The dashboard's Priority Action Center (v2.51.0). It sorts, it does not
 * count anything new: every line is one the page already had, listed once.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ACTION_GROUPS, actionCenter, countOf, dueOf, groupOf } from '../../shared/actionCenter.js';

const alerts = [
  { key: 'pending', tone: 'warn', text: '4 salaries still to pay', go: 'sheet' },
  { key: 'sunday', tone: 'warn', text: '1 Sunday payments still to make', go: 'attendance' },
  { key: 'leave', tone: 'bad', text: '1 over their leave entitlement — ALPESH SHAH', go: 'leave' },
  { key: 'uan', tone: 'bad', text: '2 on PF have no UAN — the return cannot go up', go: 'reports' },
  { key: 'blank', tone: 'warn', text: '30 days across the month have no mark', go: 'attendance' },
  { key: 'feed:none', tone: 'info', text: 'No punch feed is set up, so attendance is typed by hand', go: 'reports' },
];
const queues = [
  { kind: 'queue', text: '2 attendance requests waiting: RIYA PAL', go: 'reports', focus: 'approvals' },
  { kind: 'queue', text: '3 asset write-offs or disposals waiting for your approval: BPL-1', go: 'assets', focus: 'disposals' },
  { kind: 'dates', text: '2 warranties running out within 30 days: A (2026-12-13), B (2026-12-05)', go: 'assets' },
  { kind: 'dates', text: '2 software licences to renew: X (2026-12-23)', go: 'license' },
  { kind: 'queue', text: '1 job past its date: Send the bank file', go: 'people' },
  { kind: 'queue', text: '4 expense claims to approve, ₹3,050', go: 'people', focus: 'claims' },
];

test('the count is the number the line starts with, and only that', () => {
  assert.equal(countOf('30 days across the month'), 30);
  assert.equal(countOf('No punch feed is set up'), null, 'no number is not 1');
  assert.equal(dueOf('A (2026-12-13), B (2026-12-05)'), '2026-12-05');
  assert.equal(dueOf('nothing dated'), null);
});

test('every line lands in exactly one pile, and nothing is lost or doubled', () => {
  const groups = actionCenter(alerts, queues);
  assert.deepEqual(groups.map((g) => g.key), ACTION_GROUPS.map((g) => g.key));
  const all = groups.flatMap((g) => g.items);
  assert.equal(all.length, alerts.length + queues.length);
  assert.equal(new Set(all.map((i) => i.key)).size, all.length);
});

test('the piles are the brief’s, and urgent lines are listed once, under Urgent', () => {
  const groups = Object.fromEntries(actionCenter(alerts, queues).map((g) => [g.key, g]));
  const where = (text) => Object.values(groups).find((g) => g.items.some((i) => i.text.startsWith(text)))?.key;
  assert.equal(where('1 over their leave'), 'urgent');
  assert.equal(where('2 on PF have no UAN'), 'urgent');
  assert.equal(where('1 job past its date'), 'urgent');
  assert.equal(where('4 salaries'), 'payroll');
  assert.equal(where('1 Sunday payments'), 'payroll', 'a payment, though it opens attendance');
  assert.equal(where('4 expense claims'), 'payroll');
  assert.equal(where('30 days'), 'attendance');
  assert.equal(where('2 attendance requests'), 'attendance');
  assert.equal(where('3 asset write-offs'), 'assets');
  assert.equal(where('2 warranties'), 'assets');
  assert.equal(where('2 software licences'), 'compliance');
  assert.equal(groupOf({ text: '2 on PF have no UAN' }), 'compliance', 'its home pile, were it not urgent');
});

test('each line keeps where it opens, says who acts, and carries its due date', () => {
  const items = actionCenter(alerts, queues).flatMap((g) => g.items);
  const req = items.find((i) => i.text.startsWith('2 attendance requests'));
  assert.equal(req.go, 'reports');
  assert.equal(req.focus, 'approvals');
  assert.equal(req.who, 'Manager, then HR');
  assert.equal(items.find((i) => i.text.startsWith('3 asset')).who, 'Manager or Admin');
  assert.equal(items.find((i) => i.text.startsWith('2 warranties')).due, '2026-12-05');
  const total = actionCenter(alerts, queues).find((g) => g.key === 'payroll').total;
  assert.equal(total, 4 + 1 + 4);
});

test('nothing waiting is an empty set of piles, not an error', () => {
  const groups = actionCenter([], []);
  assert.ok(groups.every((g) => g.items.length === 0 && g.total === 0));
});
