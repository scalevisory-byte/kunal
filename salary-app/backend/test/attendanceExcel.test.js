/**
 * The attendance grid as an Excel file (v2.57.48) - "excel export ka option
 * nahi he". The workbook only lays out what the grid worked out; these pin the
 * layout, that hours add up as real Excel time, that a day nobody clocked is
 * blank rather than 0:00, and that the button reads the same column list as
 * the printed muster.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import ExcelJS from 'exceljs';
import { buildAttendanceWorkbook } from '../../shared/attendanceExcel.js';

const days = [1, 2, 3].map((d) => ({ day: d, weekday: ['Sun', 'Mon', 'Tue'][d - 1], off: d === 1 }));
const sample = () =>
  buildAttendanceWorkbook(ExcelJS, {
    title: 'Attendance - November 2026',
    subtitle: 'November 2026 · Accounts',
    days,
    summary: [{ head: 'P' }, { head: 'A' }, { head: 'Days lost', note: 'in days of pay' }],
    people: [
      { name: 'Amit Shah', code: 'BNF-1', company: 'BNF', department: 'Accounts', marks: { 1: 'S', 2: 'P', 3: 'A' }, worked: { 1: null, 2: 545, 3: null }, figures: [1, 1, 1] },
      { name: 'Priya Nair', code: 'BNF-2', company: 'BNF', department: 'Accounts', marks: { 1: 'S', 2: 'P', 3: 'P' }, worked: { 2: 540, 3: 480 }, figures: [2, null, null] },
    ],
    legend: [['P', 'Present'], ['A', 'Absent']],
  });

test('one row a person, a mark per day, the month figures and a Total row', async () => {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await sample().xlsx.writeBuffer());
  const ws = wb.getWorksheet('Attendance');
  assert.deepEqual(ws.getRow(3).values.slice(1), ['#', 'Employee', 'Code', 'Company', 'Department', 1, 2, 3, 'P', 'A', 'Days lost']);
  assert.deepEqual(ws.getRow(4).values.slice(6, 9), ['Sun', 'Mon', 'Tue']);
  assert.deepEqual(ws.getRow(5).values.slice(1), [1, 'Amit Shah', 'BNF-1', 'BNF', 'Accounts', 'S', 'P', 'A', 1, 1, 1]);
  // An empty figure is a blank cell, not a 0 somebody has to explain.
  assert.equal(ws.getRow(6).getCell(10).value, null);
  assert.equal(ws.getRow(7).getCell(2).value, 'Total');
  assert.equal(ws.getRow(7).getCell(9).value.formula, 'SUM(I5:I6)');
  assert.deepEqual(wb.worksheets.map((s) => s.name), ['Attendance', 'Hours', 'Marks']);
});

test('hours are real Excel time that add up, and a day nobody clocked is blank, never 0:00', async () => {
  // Read before writing: on load ExcelJS turns a time-formatted number into a Date.
  const ws = sample().getWorksheet('Hours');
  const amit = ws.getRow(5);
  assert.equal(amit.getCell(6).value, null, 'Sunday not clocked');
  assert.equal(Math.round(amit.getCell(7).value * 1440), 545);
  assert.equal(amit.getCell(7).numFmt, '[h]:mm');
  assert.equal(amit.getCell(9).value.formula, 'SUM(F5:H5)');
});

test('the Excel button and the printed muster read ONE list of month columns', () => {
  const src = fs.readFileSync(new URL('../../frontend/src/components/Attendance.jsx', import.meta.url), 'utf8');
  assert.match(src, /const MUSTER_SUMMARY = \[/);
  assert.match(src, /MUSTER_SUMMARY\.map\(\(\[head, get\]\) => num\(head/, 'the print reads the list');
  assert.match(src, /figures: MUSTER_SUMMARY\.map/, 'the Excel reads the list');
  assert.doesNotMatch(src, /num\('P',/, 'no hand-written second copy of the columns');
  assert.match(src, /Export to Excel/);
  // Loaded on the press, not carried by the page.
  assert.match(src, /import\('exceljs'\)/);
  assert.doesNotMatch(src, /^import ExcelJS/m);
});
