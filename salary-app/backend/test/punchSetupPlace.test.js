/*
 * Dinesh: "ye configuration reports me kyu, attendance ki setting me hona
 * chahiye na". How staff punch - phone on/off, the photo rule, the office
 * locations, the punch machines - is configuration, so it lives on the
 * Attendance tab under Punching setup. Reports keeps the records (requests,
 * punch log) and a way across. One screen owns each setting.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const read = (f) => fs.readFileSync(path.join(here, '../../frontend/src', f), 'utf8');
const code = (f) => read(f).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the Attendance tab carries Punching setup: the settings and the machines', () => {
  const app = code('App.jsx');
  const fold = app.slice(app.indexOf('<strong>Punching setup</strong>') - 400, app.indexOf('<Attendance\n'));
  assert.match(fold, /<PunchSetup /);
  assert.match(fold, /<PunchDevices /);
  assert.ok(app.indexOf('<strong>Punching setup</strong>') < app.indexOf('<Attendance\n'), 'above the grid, where it can be seen');
});

test('each punching setting is on exactly one screen', () => {
  const setup = code('components/PunchSetup.jsx');
  for (const route of ['/attendance/punch-switch', '/attendance/punch-photo-rule', '/attendance/offices']) {
    assert.ok(setup.includes(route), `${route} on Punching setup`);
    assert.ok(!code('components/AttendanceRequests.jsx').includes(route), `${route} also on the Reports queue`);
  }
  assert.ok(!code('components/Reports.jsx').includes('<PunchDevices'), 'the machines are owned by Attendance, not Reports');
});

test('Reports still offers the way across to it', () => {
  assert.match(code('components/AttendanceRequests.jsx'), /onGo\('attendance', 'punch-setup'\)/);
  assert.match(code('components/Reports.jsx'), /onGo\('attendance', 'punch-setup'\)/);
  assert.match(code('App.jsx'), /focusOn !== 'punch-setup'/);
});
