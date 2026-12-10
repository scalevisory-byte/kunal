/*
 * LEAVE TAKEN BEFORE THE APP - reading the sheet and proposing who is who
 * (v2.76.0).
 *
 * Dinesh sent `leave.xlsx`: two columns, "Person" and "Leave till November",
 * one figure per person, kept elsewhere before those months were on the grid
 * - *"need to add old month leave in booknfly"*.
 *
 * Two things matter, and both are decided by a person, not by this module:
 *
 *   1. WHO IS WHO. The sheet carries names only, and names on two lists do
 *      not agree (a surname a letter out, "Muffadal" in lower case). A wrong
 *      pair puts one person's leave on another's limit. So only an exact name
 *      arrives ticked; anything close arrives unticked with how close it is
 *      and the nearest name, and two lines pointing at one person tick
 *      neither - the same rule as the Punch ID import.
 *   2. WHICH MONTHS IT COVERS. "till November" is read off the heading when
 *      it names a month, and shown so it can be changed. The grid's own months
 *      in that span stop counting for those people, so a month that is on the
 *      sheet AND on the grid is never counted twice.
 *
 * Dependency-free: the caller passes the rows of the sheet as arrays.
 */
import { MAYBE, nameScore, normaliseName } from './punchIdMatch.js';

const MONTH_WORDS = [
  ['jan'], ['feb'], ['mar'], ['apr'], ['may'], ['jun'],
  ['jul'], ['aug'], ['sep'], ['oct'], ['nov'], ['dec'],
];

const text = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.result !== undefined) return text(v.result);
    if (v.text !== undefined) return text(v.text);
    if (Array.isArray(v.richText)) return v.richText.map((r) => r.text).join('');
  }
  return String(v).trim();
};

const numberOf = (v) => {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object' && v.result !== undefined) return numberOf(v.result);
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN;
  const t = String(v).replace(/,/g, '').trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};

/** The month a heading names ("Leave till November" -> 11), or null. */
export function monthInHeading(heading) {
  const words = String(heading || '').toLowerCase().match(/[a-z]+/g) || [];
  for (const w of words) {
    const i = MONTH_WORDS.findIndex(([p]) => w.startsWith(p) && w.length >= 3);
    if (i >= 0) return i + 1;
  }
  return null;
}

const NAME_HEADS = ['person', 'name', 'employee', 'staff', 'emp name', 'employee name'];

/**
 * The sheet's rows -> `{ lines: [{ row, name, days }], problems, heading,
 * up_to_month }`, or `{ error }` when no name/number pair of columns is found.
 *
 * The heading row is the first row with a name-looking heading; the figure is
 * the first column after it whose heading says "leave" (else the next column).
 */
export function readCarriedSheet(rows = []) {
  let head = -1;
  let nameCol = -1;
  for (let i = 0; i < Math.min(rows.length, 15) && head < 0; i += 1) {
    const r = rows[i] || [];
    for (let c = 0; c < r.length; c += 1) {
      if (NAME_HEADS.includes(text(r[c]).toLowerCase())) {
        head = i;
        nameCol = c;
        break;
      }
    }
  }
  if (head < 0) return { error: 'no column headed Person or Name was found in the first rows of the sheet' };
  const headings = (rows[head] || []).map(text);
  let dayCol = headings.findIndex((h, c) => c !== nameCol && /leave|days|taken/i.test(h));
  if (dayCol < 0) dayCol = nameCol + 1;
  const heading = headings[dayCol] || '';

  const lines = [];
  const problems = [];
  for (let i = head + 1; i < rows.length; i += 1) {
    const r = rows[i] || [];
    const name = text(r[nameCol]);
    const raw = r[dayCol];
    if (!name && (raw === null || raw === undefined || text(raw) === '')) continue;
    if (/^total/i.test(name)) continue;
    const days = numberOf(raw);
    if (!name) {
      problems.push({ row: i + 1, name: '', why: 'a figure with no name beside it' });
      continue;
    }
    if (days === null) {
      problems.push({ row: i + 1, name, why: 'no figure' });
      continue;
    }
    if (Number.isNaN(days) || days < 0 || days > 366) {
      problems.push({ row: i + 1, name, why: `"${text(raw)}" is not a number of days` });
      continue;
    }
    lines.push({ row: i + 1, name, days: Math.round(days * 100) / 100 });
  }
  return { lines, problems, heading, up_to_month: monthInHeading(heading) };
}

/**
 * Who each line is, proposed.
 *
 * @param lines     from readCarriedSheet
 * @param employees the staff list - { id, name, code, company_name, active }
 * @param existing  Map employee_id -> stored figure for that year
 * @param grid      Map employee_id -> the grid's own count for the same months
 * @param usedOf    how a grid line is counted towards the limit
 * @returns { pairs, unmatched, notInFile, staff }
 */
export function planCarriedIn({ lines = [], employees = [], existing = new Map(), grid = new Map(), usedOf = () => 0 } = {}) {
  const staff = employees.filter((e) => e.active !== 0 && e.active !== false && !e.is_draft);
  const pairs = [];
  const unmatched = [];
  for (const line of lines) {
    let best = null;
    let bestScore = 0;
    let second = 0;
    for (const e of staff) {
      const score = nameScore(line.name, e.name);
      if (score > bestScore) {
        second = bestScore;
        bestScore = score;
        best = e;
      } else if (score > second) {
        second = score;
      }
    }
    if (!best || bestScore < MAYBE) {
      unmatched.push({ ...line, nearest: best ? best.name : null, score: bestScore || 0 });
      continue;
    }
    const exact = normaliseName(line.name) === normaliseName(best.name);
    const old = existing.get(best.id);
    const gridLine = grid.get(best.id);
    pairs.push({
      ...line,
      employee_id: best.id,
      employee_name: best.name,
      employee_code: best.code || '',
      company_name: best.company_name || '',
      score: bestScore,
      exact,
      // Two staff names equally close is not a match anybody should trust.
      ambiguous: !exact && second >= bestScore - 0.05,
      suggest: exact,
      why: exact ? 'same name' : `${Math.round(bestScore * 100)}% alike`,
      stored: old ? { days: old.days, up_to_month: old.up_to_month } : null,
      grid_days: gridLine ? usedOf(gridLine) : 0,
    });
  }
  // Two lines on one person: neither is ticked, and both say so.
  const count = new Map();
  for (const p of pairs) count.set(p.employee_id, (count.get(p.employee_id) || 0) + 1);
  for (const p of pairs) {
    if (count.get(p.employee_id) > 1) {
      p.suggest = false;
      p.conflict = true;
      p.why = `${p.employee_name} is matched by more than one line of the sheet`;
    } else if (p.ambiguous) {
      p.suggest = false;
    }
  }
  const named = new Set(pairs.map((p) => p.employee_id));
  const notInFile = staff
    .filter((e) => !named.has(e.id))
    .map((e) => ({ employee_id: e.id, name: e.name, company_name: e.company_name || '' }));
  // For the screen's "choose who this is" on a line nobody was proposed for.
  const staffList = staff
    .map((e) => {
      const old = existing.get(e.id);
      const gridLine = grid.get(e.id);
      return {
        id: e.id,
        name: e.name,
        code: e.code || '',
        company_name: e.company_name || '',
        grid_days: gridLine ? usedOf(gridLine) : 0,
        stored: old ? { days: old.days, up_to_month: old.up_to_month } : null,
      };
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return { pairs, unmatched, notInFile, staff: staffList };
}
