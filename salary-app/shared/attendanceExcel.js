/**
 * The attendance grid as an Excel workbook - Dinesh, on the Attendance tab:
 * "excel export ka option nahi he".
 *
 * It is the MUSTER as a spreadsheet: the same people the grid shows (its
 * search, company and department filters included), the same mark in each
 * day as the grid and the printed muster draw, and the same month figures at
 * the end of each row. The caller hands over lines it already worked out for
 * the screen, so the three cannot disagree - this file computes nothing about
 * attendance, it only lays it out.
 *
 * Dependency-free: the caller passes ExcelJS in, like shared/workbook.js, so
 * the browser can load it only when somebody presses the button.
 *
 * Sheets:
 *   Attendance - one row a person, a mark per day, the month's figures.
 *   Hours      - the hours clocked each day as real Excel time ([h]:mm), so
 *                they add up in Excel; a day nobody clocked is BLANK, never
 *                0:00 - "not known" is not "nought hours".
 *   Marks      - what each code means.
 */

const SHADE_OFF = 'FFEFF3F8';
const SHADE_HEAD = 'FFE5E7EB';
const MARK_FILL = { A: 'FFFDE2E2', AD: 'FFFBCACA', UL: 'FFFDE2E2', HF: 'FFFEF3C7', CL: 'FFE0ECFF', SL: 'FFE0ECFF', PL: 'FFE0ECFF', PH: 'FFEDE9FE', S: 'FFF3F4F6' };

const letter = (n) => {
  let out = '';
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) out = String.fromCharCode(65 + ((i - 1) % 26)) + out;
  return out;
};

/**
 * @param ExcelJS
 * @param title    e.g. "Attendance - November 2026"
 * @param subtitle e.g. "matching “amit” · BOOKNFLY PRIVATE LIMITED"
 * @param days     [{ day, weekday, off }]
 * @param summary  [{ head, note? }] - the month columns, in order
 * @param people   [{ name, code, company, department, marks: {day: 'P'},
 *                    worked: {day: minutes|null}, figures: [n, ...] (one per summary) }]
 * @param legend   [[code, label], ...]
 */
export function buildAttendanceWorkbook(ExcelJS, { title, subtitle = '', days = [], summary = [], people = [], legend = [] }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'BNF HRMS';

  const fixed = ['#', 'Employee', 'Code', 'Company', 'Department'];
  const firstDay = fixed.length + 1;

  const heading = (ws, extra) => {
    ws.addRow([title]).font = { bold: true, size: 13 };
    ws.addRow([subtitle]).font = { italic: true, color: { argb: 'FF6B7280' } };
    const top = ws.addRow([...fixed, ...days.map((d) => d.day), ...extra]);
    const sub = ws.addRow([...fixed.map(() => ''), ...days.map((d) => d.weekday), ...extra.map(() => '')]);
    for (const row of [top, sub]) {
      row.font = { bold: row === top, size: row === top ? 10 : 8 };
      row.alignment = { horizontal: 'center', vertical: 'middle' };
      row.eachCell({ includeEmpty: true }, (cell, c) => {
        const d = days[c - firstDay];
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: d?.off ? 'FFD7DEE8' : SHADE_HEAD } };
        cell.border = { bottom: { style: 'thin', color: { argb: 'FFBFC5CE' } } };
      });
    }
    // The name block stays in place while the days scroll past, as on screen.
    ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4 }];
    ws.getColumn(1).width = 5;
    ws.getColumn(2).width = 26;
    ws.getColumn(3).width = 15;
    ws.getColumn(4).width = 22;
    ws.getColumn(5).width = 16;
    days.forEach((_, i) => {
      ws.getColumn(firstDay + i).width = 6;
    });
    extra.forEach((_, i) => {
      ws.getColumn(firstDay + days.length + i).width = 10;
    });
  };

  const who = (p, i) => [i + 1, p.name || '', p.code || '', p.company || '', p.department || ''];
  const shadeOff = (row) => {
    days.forEach((d, i) => {
      if (d.off) {
        const cell = row.getCell(firstDay + i);
        if (!cell.fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SHADE_OFF } };
      }
    });
  };

  /* ---------------- marks ---------------- */
  const marks = wb.addWorksheet('Attendance');
  heading(marks, summary.map((s) => s.head));
  summary.forEach((s, i) => {
    if (s.note) marks.getRow(3).getCell(firstDay + days.length + i).note = s.note;
  });
  people.forEach((p, i) => {
    const row = marks.addRow([
      ...who(p, i),
      ...days.map((d) => p.marks?.[d.day] || ''),
      ...(p.figures || []).map((v) => (v === '' || v === null || v === undefined ? null : v)),
    ]);
    days.forEach((d, j) => {
      const cell = row.getCell(firstDay + j);
      cell.alignment = { horizontal: 'center' };
      const fill = MARK_FILL[String(cell.value || '')];
      if (fill) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    });
    shadeOff(row);
  });
  if (people.length && summary.length) {
    const first = 5;
    const last = 4 + people.length;
    const total = marks.addRow(['', 'Total']);
    total.font = { bold: true };
    summary.forEach((_, i) => {
      const L = letter(firstDay + days.length + i);
      total.getCell(firstDay + days.length + i).value = { formula: `SUM(${L}${first}:${L}${last})` };
    });
  }

  /* ---------------- hours ---------------- */
  const hours = wb.addWorksheet('Hours');
  heading(hours, ['Total']);
  people.forEach((p, i) => {
    const row = hours.addRow([
      ...who(p, i),
      // Excel time is a fraction of a day; [h]:mm shows 9:05 and adds up past 24.
      ...days.map((d) => {
        const m = p.worked?.[d.day];
        return m === null || m === undefined ? null : m / 1440;
      }),
    ]);
    const r = row.number;
    const totalCell = row.getCell(firstDay + days.length);
    totalCell.value = { formula: `SUM(${letter(firstDay)}${r}:${letter(firstDay + days.length - 1)}${r})` };
    for (let c = firstDay; c <= firstDay + days.length; c += 1) {
      row.getCell(c).numFmt = '[h]:mm';
      row.getCell(c).alignment = { horizontal: 'center' };
    }
    totalCell.font = { bold: true };
    shadeOff(row);
  });

  /* ---------------- legend ---------------- */
  const key = wb.addWorksheet('Marks');
  key.addRow(['Mark', 'What it means']).font = { bold: true };
  for (const line of legend) key.addRow(line);
  key.addRow([]);
  key.addRow(['', 'A blank day is paid as a normal day until somebody marks it.']);
  key.addRow(['', 'Hours are what was clocked (out - in - lunch where the month takes lunch out). A blank is a day nobody clocked.']);
  key.getColumn(1).width = 8;
  key.getColumn(2).width = 90;

  return wb;
}
