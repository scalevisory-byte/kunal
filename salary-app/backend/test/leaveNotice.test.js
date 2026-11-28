/**
 * Leave notice (v2.50.0), the contract's leave request timeline:
 *   1 day  -> at least 2 working days in advance
 *   2 days -> 3
 *   3+     -> 7
 * Counted in working days from the day the request was raised to the day
 * before the leave. A flag by default; refused only when the office says so,
 * and only when the employee applies themselves.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { noticeCheck, noticeNeeded, workingDaysBetween, workingDayFor, normaliseNoticeRule } from '../../shared/leaveNotice.js';

const sundaysOff = workingDayFor({});
// November 2026: the 1st is a Sunday. Mon 23, Tue 24, Wed 25, ... Sun 29.

test('the contract steps', () => {
  assert.equal(noticeNeeded(1), 2);
  assert.equal(noticeNeeded(2), 3);
  assert.equal(noticeNeeded(3), 7);
  assert.equal(noticeNeeded(10), 7);
});

test('Monday for Wednesday is two working days; Tuesday for Wednesday is short', () => {
  const ok = noticeCheck({ appliedOn: '2026-11-23', startIso: '2026-11-25', isWorking: sundaysOff });
  assert.equal(ok.given, 2);
  assert.equal(ok.short, false);
  const late = noticeCheck({ appliedOn: '2026-11-24', startIso: '2026-11-25', isWorking: sundaysOff });
  assert.equal(late.given, 1);
  assert.equal(late.short, true);
  assert.match(late.words, /short notice: gave 1 working day, needs 2/);
});

test('a weekly off is neither notice nor leave', () => {
  // Asked Saturday 28 for Monday 30: only Saturday counts, Sunday is off.
  assert.equal(noticeCheck({ appliedOn: '2026-11-28', startIso: '2026-11-30', isWorking: sundaysOff }).given, 1);
  // Friday 27 to Monday 30 is three working days (the Sunday is not leave).
  const span = noticeCheck({ appliedOn: '2026-11-02', startIso: '2026-11-27', endIso: '2026-11-30', isWorking: sundaysOff });
  assert.equal(span.days, 3);
  assert.equal(span.needed, 7);
  assert.equal(workingDaysBetween('2026-11-22', '2026-11-22', sundaysOff), 0);
});

test('asked on the day, or after it started, is no notice at all', () => {
  assert.equal(noticeCheck({ appliedOn: '2026-11-25', startIso: '2026-11-25', isWorking: sundaysOff }).given, 0);
  assert.equal(noticeCheck({ appliedOn: '2026-11-27', startIso: '2026-11-25', isWorking: sundaysOff }).given, 0);
});

test('sick leave is exempt by default; an unknown applied day is not called short', () => {
  const sl = noticeCheck({ appliedOn: '2026-11-25', startIso: '2026-11-25', code: 'SL', isWorking: sundaysOff });
  assert.equal(sl.short, false);
  assert.equal(sl.exempt, true);
  assert.equal(noticeCheck({ startIso: '2026-11-25' }).short, false);
  assert.equal(noticeCheck({ startIso: '2026-11-25', appliedOn: '2026-11-25', rule: { on: false } }), null);
  assert.equal(normaliseNoticeRule({ mode: 'nonsense' }).mode, 'warn');
});

/* ------------------------------ through the API ------------------------------ */

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'leave-notice-'));
process.env.LINK_SECRET = 'test-secret';
process.env.SERVE_FRONTEND = 'false';
process.env.ALLOW_OPEN = 'true';
process.env.PUNCH_ENABLED = 'true';
delete process.env.APP_PASSWORD;

const { createServer } = await import('../src/server.js');
const server = await new Promise((resolve) => {
  const s = createServer().listen(0, '127.0.0.1', () => resolve(s));
});
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(process.env.DATA_DIR, { recursive: true, force: true });
});
const call = async (method, url, body) => {
  const res = await fetch(`${base}${url}`, {
    method,
    headers: body ? { 'content-type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};

test('the queue says short notice; refuse mode stops the employee, never the office', async () => {
  const company = (await call('POST', '/api/companies', { name: 'BOOK N FLY' })).body;
  const emp = (await call('POST', '/api/employees', { company_id: company.id, name: 'Asha Rao', monthly_salary: 20000 })).body;
  // A month far ahead, so a 1-day leave on its 15th has plenty of notice.
  const later = (await call('POST', '/api/periods', { year: 2031, month: 6 })).body.id;
  // And one long gone, so any leave in it was asked for after the day.
  const past = (await call('POST', '/api/periods', { year: 2020, month: 6 })).body.id;

  const office = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: past, day: 10, kind: 'leave', code: 'CL', reason: 'rang in',
  });
  assert.equal(office.status, 201, JSON.stringify(office.body));
  assert.equal(office.body.notice.short, true);
  assert.equal(office.body.notice.given, 0);

  const ahead = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: later, day: 16, kind: 'leave', code: 'CL', reason: 'wedding',
  });
  assert.equal(ahead.body.notice.short, false);

  const remote = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: past, day: 11, kind: 'remote', reason: 'at home',
  });
  assert.equal(remote.body.notice, undefined, 'only leave is judged');

  const list = (await call('GET', '/api/attendance/requests')).body;
  const rows = list.requests || list;
  assert.ok(rows.some((r) => r.notice?.short), 'the office queue carries the flag');

  // Refuse mode: the employee's own punch link is turned away; the office is not.
  const set = await call('PUT', '/api/leave/notice', { mode: 'refuse' });
  assert.equal(set.body.rule.mode, 'refuse');
  const link = (await call('GET', `/api/employees/${emp.id}/punch-link`)).body;
  const token = link.token || String(link.path || link.url).split('/').pop();
  const refused = await call('POST', `/api/punch/${token}/requests`, {
    period_id: past, day: 12, kind: 'leave', code: 'CL', reason: 'tomorrow',
  });
  assert.equal(refused.status, 400, JSON.stringify(refused.body));
  assert.match(refused.body.error, /notice/i);
  const sick = await call('POST', `/api/punch/${token}/requests`, {
    period_id: past, day: 13, kind: 'leave', code: 'SL', reason: 'fever',
  });
  assert.equal(sick.status, 201, 'sick leave needs no notice');
  const stillOffice = await call('POST', '/api/attendance/requests', {
    employee_id: emp.id, period_id: past, day: 14, kind: 'leave', code: 'CL', reason: 'rang in',
  });
  assert.equal(stillOffice.status, 201, 'the office recording one is never refused');
});
