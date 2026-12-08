/*
 * PROFESSIONAL TAX, STATE BY STATE (selling step 6, v2.64.0).
 *
 * Until now the app knew one rule: Gujarat's, held on each month as a
 * threshold and an amount (nothing up to 12,000 of gross, 200 above it). That
 * is right for every BOOKNFLY company and wrong for a client in Pune or
 * Bengaluru. This module holds the other states as DATA - a list of slabs per
 * state - and one function that reads them, so the server, the browser and
 * the single-file build cannot charge three different figures.
 *
 * Three rules this whole module hangs on:
 *
 *  1. GUJARAT DOES NOT MOVE. Its entry says `monthLine: true`, which means
 *     "use the month's own threshold and amount" - exactly what calc.js did
 *     before this file existed, including any figure somebody typed into a
 *     month's PT boxes in Settings.
 *
 *  2. NO MONTH ALREADY RUN MOVES. A month carries the rules it was opened on
 *     as a snapshot (`periods.pt_rules`). A month with no snapshot - every
 *     month opened before this release - is charged on its own threshold and
 *     amount for everybody, as it always was, whatever state a company is
 *     later given. A slab corrected in a later release reaches a month only
 *     when somebody presses "take the current rules" on it.
 *
 *  3. EVERY FIGURE HERE IS TO BE CHECKED against the state's current
 *     notification. These rates change by state act, a few times a decade,
 *     and secondary sources disagree on some of them. Each entry says where
 *     it came from and when it was checked; the screen says so too.
 *
 * Every rule is held in MONTHLY terms - the gross of the month the tax is
 * charged on - because that is the figure calc.js has. A state that writes
 * its slabs on annual (Madhya Pradesh) or half-yearly (Tamil Nadu) income is
 * converted, and the month that settles the year or the half-year carries the
 * odd rupees so a full year comes to the state's own total.
 *
 * A slab is `{ over, amount }` (charged when gross > over) or
 * `{ from, amount }` (charged when gross >= from), with optional `months`
 * holding a different amount in a named month - Maharashtra's and Karnataka's
 * 300 in February. The highest slab the gross reaches is the one charged.
 */

export const PT_RULES_VERSION = 1;

/** The month whose figure is checked before the rules were last revised. */
export const PT_RULES_CHECKED = 'December 2026';

const FEB = 2;
const MAR = 3;
const SEP = 9;

export const PT_STATES = [
  {
    code: 'GJ',
    name: 'Gujarat',
    monthLine: true,
    slabs: [{ over: 12000, amount: 200 }],
    basis: 'monthly',
    source: 'Gujarat State Tax on Professions, Trades, Callings and Employments Act, 1976 - nothing up to 12,000 a month from 1 April 2022.',
    note: "Charged on the month's own PT line (Settings - the month's rules), which is 12,000 / 200 unless somebody changed it.",
  },
  {
    code: 'MH',
    name: 'Maharashtra',
    basis: 'monthly',
    slabs: [
      { over: 7500, amount: 175 },
      { over: 10000, amount: 200, months: { [FEB]: 300 } },
    ],
    women: [{ over: 25000, amount: 200, months: { [FEB]: 300 } }],
    source: 'Maharashtra State Tax on Professions Act, 1975 - PT rate schedule as updated to 31.03.2025 (mahagst.gov.in). Women up to 25,000 a month pay nothing.',
    note: 'Women are charged on their own schedule, so the gender on the record decides it.',
  },
  {
    code: 'KA',
    name: 'Karnataka',
    basis: 'monthly',
    slabs: [{ from: 25000, amount: 200, months: { [FEB]: 300 } }],
    source: 'Karnataka Tax on Professions, Trades, Callings and Employments Act, 1976, as amended by Karnataka Act 33 of 2025 - from 1 April 2025, 25,000 and above.',
    note: '200 a month and 300 in February - 2,500 in a full year.',
  },
  {
    code: 'MP',
    name: 'Madhya Pradesh',
    basis: 'annual',
    slabs: [
      { over: 18750, amount: 125 },
      { over: 25000, amount: 167, months: { [MAR]: 163 } },
      { over: 33333, amount: 208, months: { [MAR]: 212 } },
    ],
    source: 'Madhya Pradesh Vritti Kar Adhiniyam, 1995, as amended in 2018 - annual slabs 2,25,000 / 3,00,000 / 4,00,000 for 1,500 / 2,000 / 2,500 a year.',
    note: 'The annual slabs read as a month: 2,25,000 a year is 18,750 a month. March settles the year (163 / 212), so twelve months come to the state total.',
  },
  {
    code: 'WB',
    name: 'West Bengal',
    basis: 'monthly',
    slabs: [
      { over: 10000, amount: 110 },
      { over: 15000, amount: 130 },
      { over: 25000, amount: 150 },
      { over: 40000, amount: 200 },
    ],
    source: 'West Bengal State Tax on Professions, Trades, Callings and Employments Act, 1979.',
  },
  {
    code: 'TG',
    name: 'Telangana',
    basis: 'monthly',
    slabs: [
      { over: 15000, amount: 150 },
      { over: 20000, amount: 200 },
    ],
    source: 'Telangana Tax on Professions, Trades, Callings and Employments Act, 1987 (inherited from united Andhra Pradesh).',
  },
  {
    code: 'AP',
    name: 'Andhra Pradesh',
    basis: 'monthly',
    slabs: [
      { over: 15000, amount: 150 },
      { over: 20000, amount: 200 },
    ],
    source: 'Andhra Pradesh Tax on Professions, Trades, Callings and Employments Act, 1987.',
  },
  {
    code: 'TN',
    name: 'Tamil Nadu (Chennai)',
    basis: 'half-yearly',
    slabs: [
      { over: 3500, amount: 30 },
      { over: 5000, amount: 70, months: { [SEP]: 75, [MAR]: 75 } },
      { over: 7500, amount: 155 },
      { over: 10000, amount: 170, months: { [SEP]: 175, [MAR]: 175 } },
      { over: 12500, amount: 208, months: { [SEP]: 210, [MAR]: 210 } },
    ],
    source: 'Greater Chennai Corporation half-yearly profession tax, as revised for 2024-25: 21,000 / 30,000 / 45,000 / 60,000 / 75,000 for 180 / 425 / 930 / 1,025 / 1,250 a half-year.',
    note: 'Set by each local body - this is Chennai. Charged a sixth each month on six times the month, with September and March settling the half-year. Check your own corporation or municipality.',
  },
  {
    code: 'NONE',
    name: 'No professional tax',
    basis: 'monthly',
    slabs: [],
    source: 'For a state that levies none - Delhi, Haryana, Uttar Pradesh, Rajasthan and others.',
  },
];

const BY_CODE = new Map(PT_STATES.map((s) => [s.code, s]));

/** Ready-made state codes, in the order the screens offer them. */
export const PRESET_CODES = PT_STATES.map((s) => s.code);

export const stateName = (code, rules) => {
  const rule = (rules && rules[code]) || BY_CODE.get(code);
  return rule ? rule.name : code || 'Not set';
};

const num = (v) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const round0 = (n) => Math.round(num(n));

/* ---------------- typed rules ---------------- */

/**
 * A state the office types in itself. Refuses what cannot be charged - a
 * negative amount, a slab with no line, two slabs on the same line - and
 * names the problem rather than quietly dropping a row.
 */
export function cleanCustomRule(input = {}) {
  const name = String(input.name || '').trim();
  if (!name) throw new Error('give the state a name');
  const raw = Array.isArray(input.slabs) ? input.slabs : [];
  const slabs = [];
  const seen = new Set();
  for (const [i, s] of raw.entries()) {
    if (s === null || s === undefined) continue;
    const over = s.over === '' || s.over === undefined || s.over === null ? null : Number(s.over);
    const amount = s.amount === '' || s.amount === undefined || s.amount === null ? null : Number(s.amount);
    if (over === null && amount === null) continue;
    if (over === null || !Number.isFinite(over) || over < 0) throw new Error(`line ${i + 1}: the salary it starts above must be a figure`);
    if (amount === null || !Number.isFinite(amount) || amount < 0) throw new Error(`line ${i + 1}: the tax must be a figure, nought or more`);
    if (seen.has(over)) throw new Error(`two lines both start above ${over}`);
    seen.add(over);
    const slab = { over, amount: round0(amount) };
    const feb = s.february;
    if (feb !== undefined && feb !== null && feb !== '') {
      const f = Number(feb);
      if (!Number.isFinite(f) || f < 0) throw new Error(`line ${i + 1}: the February figure must be nought or more`);
      if (round0(f) !== slab.amount) slab.months = { [FEB]: round0(f) };
    }
    slabs.push(slab);
  }
  slabs.sort((a, b) => a.over - b.over);
  return {
    code: input.code ? String(input.code) : '',
    name,
    basis: 'monthly',
    custom: true,
    slabs,
    source: String(input.source || '').trim() || 'Typed in by the office.',
  };
}

/** A code for the next typed state: C1, C2 ... never reusing one in use. */
export function nextCustomCode(custom = []) {
  let n = 0;
  for (const c of custom) {
    const m = /^C(\d+)$/.exec(c.code || '');
    if (m) n = Math.max(n, Number(m[1]));
  }
  return `C${n + 1}`;
}

/* ---------------- the month's snapshot ---------------- */

/**
 * The rules a month is opened on. Every ready-made state plus whatever the
 * office has typed, frozen into the month so a later change cannot reach it.
 */
export function snapshotRules(custom = [], { today } = {}) {
  const states = {};
  for (const s of PT_STATES) states[s.code] = s;
  for (const c of custom || []) if (c && c.code) states[c.code] = c;
  return { v: PT_RULES_VERSION, taken_on: today || null, states };
}

/** A period's snapshot, parsed; null when the month runs on its own line. */
export function rulesOf(period) {
  const raw = period && period.pt_rules;
  if (!raw) return null;
  if (typeof raw === 'object') return raw.states ? raw : null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && parsed.states ? parsed : null;
  } catch {
    return null;
  }
}

/* ---------------- charging ---------------- */

/** Female, male, other, or '' for nothing on the record. */
export function genderOf(value) {
  const g = String(value || '').trim().toLowerCase();
  if (!g) return '';
  if (['f', 'female', 'woman', 'w'].includes(g)) return 'female';
  if (['m', 'male', 'man'].includes(g)) return 'male';
  return 'other';
}

/** The slab a gross reaches, or null below the first. */
export function slabFor(gross, slabs = []) {
  const value = round0(gross);
  let hit = null;
  for (const s of slabs) {
    const reaches = s.from !== undefined && s.from !== null ? value >= num(s.from) : value > num(s.over);
    if (reaches) hit = s;
  }
  return hit;
}

/** What one slab list charges on a month's gross. */
export function chargeOn(gross, slabs, month) {
  const slab = slabFor(gross, slabs);
  if (!slab) return 0;
  const special = slab.months && slab.months[month];
  return round0(special !== undefined ? special : slab.amount);
}

/**
 * The professional tax on one person's month.
 *
 * `row` carries `pt_state` (their branch's state, else their company's) and
 * `gender`. Returns the amount and how it was reached, so the PT screen can
 * say which rule charged whom and name anybody whose gender decides it but
 * is not recorded.
 */
export function ptForRow(gross, row = {}, period = {}) {
  const threshold = num(period.pt_threshold ?? 12000);
  const lineAmount = num(period.pt_amount ?? 200);
  const monthLine = () => (round0(gross) > threshold ? round0(lineAmount) : 0);

  const rules = rulesOf(period);
  // A month opened before state rules existed: everybody on its own line.
  if (!rules) return { pt: monthLine(), state: 'month', gender_unknown: false, missing: false };

  const code = row.pt_state || 'GJ';
  const rule = rules.states[code];
  // A state typed in after the month was opened is not in its snapshot. The
  // month's own line is charged and the screen names them, rather than a
  // rule the month was never opened on reaching back into it.
  if (!rule) return { pt: monthLine(), state: code, gender_unknown: false, missing: true };
  if (rule.monthLine) return { pt: monthLine(), state: code, gender_unknown: false, missing: false };

  const month = Number(period.month) || 0;
  const gender = genderOf(row.gender);
  const hasWomen = Array.isArray(rule.women);
  const slabs = hasWomen && gender === 'female' ? rule.women : rule.slabs || [];
  return {
    pt: chargeOn(gross, slabs, month),
    state: code,
    // Only worth saying where the state actually charges women differently.
    gender_unknown: hasWomen && gender === '',
    missing: false,
  };
}

/**
 * Twelve months of one rule at one gross - what a full year comes to. Used
 * by the screen and the tests to show a state's own annual total survives
 * the conversion to months.
 */
export function yearOf(gross, rule, { gender } = {}) {
  const slabs = Array.isArray(rule.women) && genderOf(gender) === 'female' ? rule.women : rule.slabs || [];
  let total = 0;
  for (let m = 1; m <= 12; m++) total += chargeOn(gross, slabs, m);
  return total;
}

/** Slabs as readable lines: "over 10,000 - 200 (300 in February)". */
export function describeSlabs(slabs = []) {
  const money = (n) => Math.round(num(n)).toLocaleString('en-IN');
  const monthName = ['', 'January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  if (!slabs.length) return ['Nothing charged'];
  const first = slabs[0];
  const lines = [
    first.from !== undefined && first.from !== null ? `Below ${money(first.from)} - nothing` : `Up to ${money(first.over)} - nothing`,
  ];
  for (const s of slabs) {
    const start = s.from !== undefined && s.from !== null ? `${money(s.from)} and above` : `Above ${money(s.over)}`;
    const extra = s.months
      ? ` (${Object.entries(s.months).map(([m, a]) => `${money(a)} in ${monthName[m]}`).join(', ')})`
      : '';
    lines.push(`${start} - ${money(s.amount)}${extra}`);
  }
  return lines;
}
