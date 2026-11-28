/**
 * READING A RENT AGREEMENT (OR AN INSURANCE POLICY) INTO THE FORM (v2.57.0).
 *
 * Dinesh: *"rent agreement ki copy upload karne se sari detail fill ho jaye
 * esa banavo"*, then, offered a choice: *"AI se bana do"* - so a scanned
 * stamp-paper copy can be read too, which nothing on the server could do.
 *
 * The AI READS; THE FORM DECIDES. Three rules, all here so the server and the
 * screen apply the same ones:
 *
 *   - **Only what the copy says.** The model is told to leave a box empty
 *     rather than guess, and anything that does not parse - a date that is not
 *     a date, a rent of "as agreed" - is dropped here and named, never stored.
 *   - **It fills empty boxes only.** Anything somebody already typed stays; a
 *     different value read off the copy is listed beside it, not written over.
 *   - **Nothing is saved by reading.** Every filled box is marked "read from
 *     the copy - check it", and the record exists only when Save is pressed.
 */

/** What can be read, per kind of record: key, what to call it, and its type. */
export const READ_FIELDS = {
  rent: [
    ['name', 'Premises', 'text', 'What is rented, in a few words: "Office, 2nd floor, Alkapuri".'],
    ['publisher', 'Landlord', 'text', 'The owner / licensor / lessor - the party the rent is paid TO. Several owners: join with commas.'],
    ['property_address', 'Property address', 'text', 'Full address of the premises rented.'],
    ['starts_on', 'Start date', 'date', 'The date the tenancy or licence begins (not the signing date, unless that is all it says).'],
    ['expires_on', 'Agreement ends', 'date', 'The last day of the term. If only a length is given, leave empty.'],
    ['renew_every_months', 'Agreement length (months)', 'integer', 'Length of the term in months (11 for an eleven-month licence).'],
    ['cost', 'Rent (a month)', 'money', 'Monthly rent / licence fee in rupees, the figure for the FIRST year.'],
    ['security_deposit', 'Security deposit', 'money', 'Refundable deposit in rupees.'],
    ['lock_in_months', 'Lock-in (months)', 'integer', 'Lock-in period in months.'],
    ['notice_days', 'Notice period (days)', 'integer', 'Notice either side must give to end it, in DAYS (one month = 30).'],
    ['escalation_pct', 'Rent escalation (%)', 'number', 'The yearly or per-renewal increase in percent.'],
    ['invoice_no', 'Agreement no. / registration', 'text', 'Registration number, document number or e-stamp certificate number.'],
    ['vendor', 'Broker', 'text', 'Broker or agent named, if any.'],
  ],
  insurance: [
    ['name', 'What is insured', 'text', 'A short name for the policy: "Fire policy, Alkapuri office".'],
    ['publisher', 'Insurer', 'text', 'The insurance company.'],
    ['policy_type', 'Policy type', 'text', 'Fire, Office package, Group health, Group term life, Vehicle, Electronic equipment, Public liability, Marine / transit or Other.'],
    ['insured_item', 'Insured property / asset', 'text', 'The property, vehicle or people covered.'],
    ['starts_on', 'Start date', 'date', 'Period of insurance - from.'],
    ['expires_on', 'Policy ends', 'date', 'Period of insurance - to.'],
    ['cost', 'Premium', 'money', 'Total premium payable in rupees, tax included if shown.'],
    ['coverage_amount', 'Coverage', 'money', 'Sum insured in rupees.'],
    ['invoice_no', 'Policy number', 'text', 'The policy number.'],
    ['vendor', 'Agent', 'text', 'The agent or broker named, if any.'],
  ],
};

export const READABLE = Object.keys(READ_FIELDS);
export const READ_TYPES = {
  'application/pdf': 'document',
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
};
export const MAX_READ_BYTES = 20 * 1024 * 1024;

/**
 * The shape the model must answer in. Every field may be null - "not in the
 * copy" has to be expressible, or the model is pushed into inventing one.
 */
export function readSchema(category) {
  const fields = READ_FIELDS[category];
  if (!fields) throw new Error(`only ${READABLE.join(' or ')} can be read`);
  const nullable = (type) => ({ anyOf: [{ type }, { type: 'null' }] });
  const props = {};
  for (const [key, , type, hint] of fields) {
    props[key] = {
      ...nullable(type === 'integer' ? 'integer' : type === 'money' || type === 'number' ? 'number' : 'string'),
      description: type === 'date' ? `${hint} Format YYYY-MM-DD.` : hint,
    };
  }
  props.tenant = { ...nullable('string'), description: 'The tenant / insured party - the company or person on OUR side.' };
  props.notes = {
    type: 'array',
    items: { type: 'string' },
    description: 'Short notes for the office: anything unclear, unreadable, contradictory, or worth checking (a later year at a different rent, two dates that disagree).',
  };
  return {
    type: 'object',
    properties: props,
    required: [...fields.map(([k]) => k), 'tenant', 'notes'],
    additionalProperties: false,
  };
}

export function readPrompt(category) {
  const what = category === 'insurance' ? 'an insurance policy schedule' : 'a rent / leave-and-licence agreement';
  return [
    `This is ${what} for an Indian company. It may be a scan or photo of stamp paper, and may be in English, Hindi or Gujarati.`,
    'Read it and fill in the fields. Rules:',
    '- Only what the document actually says. If a field is not in it, or you cannot read it, use null. Never guess or work a figure out.',
    '- Dates as YYYY-MM-DD. Indian documents write dates day first: 01/04/2026 is 1 April 2026.',
    '- Amounts as plain numbers in rupees, no commas or symbols. "Rs. 25,000/-" is 25000.',
    '- If the rent changes over the term, give the first-year rent and say so in notes.',
    '- Put anything the office should double-check in notes, briefly, in English.',
  ].join('\n');
}

const text = (v) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s && !/^(null|none|n\/?a|not (stated|mentioned|given))$/i.test(s) ? s : '';
};

const realDate = (v) => {
  const s = text(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return '';
  if (Number(m[1]) < 1990 || Number(m[1]) > 2100) return '';
  return s;
};

const amount = (v) => {
  if (v === null || v === undefined || v === '') return '';
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[₹,\s]|rs\.?|\/-/gi, ''));
  return Number.isFinite(n) && n >= 0 ? String(Math.round(n * 100) / 100) : '';
};

/**
 * The model's answer, made safe for the form: every value a string the box
 * can hold, or absent. What did not survive is named in `dropped`, so a
 * figure that vanished is said rather than silently missing.
 */
export function cleanReading(category, raw = {}) {
  const fields = READ_FIELDS[category] || [];
  const out = {};
  const dropped = [];
  for (const [key, label, type] of fields) {
    const v = raw?.[key];
    if (v === null || v === undefined || v === '') continue;
    let value = '';
    if (type === 'date') value = realDate(v);
    else if (type === 'money' || type === 'number') value = amount(v);
    else if (type === 'integer') {
      const n = Math.round(Number(String(v).replace(/[^\d.]/g, '')));
      value = Number.isFinite(n) && n > 0 && n < 1200 ? String(n) : '';
    } else value = text(v);
    if (value) out[key] = value;
    else dropped.push(`${label}: "${String(v).slice(0, 60)}" could not be used`);
  }
  // An end before a start is two dates that disagree - keep neither guess.
  if (out.starts_on && out.expires_on && out.expires_on < out.starts_on) {
    dropped.push(`The end date ${out.expires_on} is before the start ${out.starts_on} - check both`);
    delete out.expires_on;
  }
  const notes = (Array.isArray(raw?.notes) ? raw.notes : []).map(text).filter(Boolean).slice(0, 12);
  return { fields: out, tenant: text(raw?.tenant), notes, dropped };
}

/**
 * What reading does to a form: fill the empty boxes, never the typed ones.
 * `differs` lists a box that already had something else in it, with what the
 * copy says, so the person can choose - nothing is written over.
 */
export function fillFromReading(form = {}, fields = {}) {
  const next = { ...form };
  const filled = [];
  const differs = [];
  for (const [key, value] of Object.entries(fields)) {
    const now = String(form[key] ?? '').trim();
    if (!now) {
      next[key] = value;
      filled.push(key);
    } else if (now !== String(value)) differs.push({ key, now, read: value });
  }
  return { next, filled, differs };
}

/** The tenant's name, matched to one of our companies only when it plainly is one. */
export function companyFor(tenant, companies = []) {
  /* Pvt and Ltd are spelt out, NOT dropped: "BOOKNFLY" and "BOOKNFLY
     PRIVATE LIMITED" are two different companies on this office's list. */
  const norm = (s) =>
    String(s || '')
      .toLowerCase()
      .replace(/\bpvt\b\.?/g, 'private')
      .replace(/\bltd\b\.?/g, 'limited')
      .replace(/\bthe\b/g, '')
      .replace(/[^a-z0-9]/g, '');
  const t = norm(tenant);
  if (t.length < 3) return null;
  // The same name, once the Pvt / Ltd are set aside, wins outright.
  const exact = companies.filter((c) => norm(c.name) === t);
  if (exact.length === 1) return exact[0];
  const hits = companies.filter((c) => {
    const n = norm(c.name);
    return n.length >= 3 && (n === t || t.includes(n) || n.includes(t));
  });
  return hits.length === 1 ? hits[0] : null;
}
