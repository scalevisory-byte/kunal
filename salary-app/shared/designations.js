/**
 * DESIGNATIONS: one list, picked from, spelt right (v2.57.52).
 *
 * Dinesh, on the joining form's designation list ("JR HOTEL CONSULANT",
 * "JR HOTEL CONSULTANT", "JR HOTEL CONSULTATNT", "JR HOTEL CONSUTANT", "GURD"):
 * "uske sab ke letter sahi chahiye / ye dropdown se hi select hone chahiye /
 * manually change edit ho raha he".
 *
 * The box was typed, with what was already on file offered as suggestions -
 * so every typo became a suggestion and the next person picked it. Two halves:
 *
 *   1. ONE FORMAT. `tidyDesignation` puts every designation in capitals (most
 *      of the list already is), drops the dot after JR/SR, and squeezes
 *      spaces. Two spellings of the same post must never look like two posts.
 *   2. SPELLING. `correctDesignation` mends a word that is one or two letters
 *      from a word in `WORDS` - CONSULANT, CONSUTANT and CONSULTATNT all to
 *      CONSULTANT, GURD to GUARD. It only PROPOSES: the office ticks each
 *      change before anybody's record moves, because a word list that guesses
 *      wrong on its own renames a whole department silently.
 *
 * The list itself is the office's (`settings.designations`); a form offers only
 * what is on it. A designation already on somebody's record and NOT on the
 * list stays visible as theirs and is named - never blanked.
 */

/** Words that appear in this office's designations, spelt right. */
export const WORDS = [
  'ACCOUNT', 'ACCOUNTS', 'ACCOUNTANT', 'ACCOUNTING', 'ADMIN', 'ADMINISTRATOR', 'ADVISOR', 'AIRLINE',
  'AIRLINES', 'ANALYST', 'APPRENTICE', 'ASSISTANT', 'ASSOCIATE', 'AUDIT', 'AUDITOR', 'BACK', 'BUSINESS',
  'CALLER', 'CARE', 'CHIEF', 'CLEANER', 'CLIENT', 'CONSULTANT', 'CONSULTANCY', 'CONTENT', 'CONTRACTING',
  'COORDINATOR', 'CORPORATE', 'COUNSELLOR', 'COUNSELOR', 'COURIER', 'CREATOR', 'CRUISE', 'CUSTOMER', 'DATA',
  'DEPUTY', 'DESIGNER', 'DESIGNING', 'DESK', 'DEVELOPER', 'DEVELOPMENT', 'DIGITAL', 'DIRECTOR',
  'DISPATCH', 'DOCUMENTATION', 'DOMESTIC', 'DRIVER', 'EDITOR', 'ELECTRICIAN', 'ENGINEER', 'ENTRY',
  'EXECUTIVE', 'FINANCE', 'FOREX', 'FRONT', 'GENERAL', 'GRAPHIC', 'GUARD', 'HEAD', 'HELPER', 'HOLIDAY',
  'HOLIDAYS', 'HOTEL', 'HOTELS', 'HOUSEKEEPING', 'INBOUND', 'INSURANCE', 'INTERN', 'INTERNATIONAL',
  'JUNIOR', 'KEEPER', 'LEAD', 'LEADER', 'LEGAL', 'MANAGER', 'MANAGEMENT', 'MARKETING', 'MEDIA',
  'MESSENGER', 'OFFICE', 'OFFICER', 'OPERATION', 'OPERATIONS', 'OPERATOR', 'OUTBOUND', 'PACKAGE',
  'PACKAGES', 'PERSONAL', 'PHOTOGRAPHER', 'PROFESSIONAL', 'PURCHASE', 'QUALITY', 'RECEPTION',
  'RECEPTIONIST', 'RECRUITER', 'RECRUITMENT', 'RELATIONSHIP', 'RESERVATION', 'RESERVATIONS', 'SALES',
  'SECRETARY', 'SECURITY', 'SENIOR', 'SERVICE', 'SERVICES', 'SERVICING', 'SOCIAL', 'SPECIALIST',
  'STORE', 'SUPERVISOR', 'SUPPORT', 'TEAM', 'TECHNICIAN', 'TELECALLER', 'TICKETING', 'TOUR', 'TOURS',
  'TRAINEE', 'TRAINER', 'TRAINING', 'TRAVEL', 'VIDEO', 'VISA', 'WRITER',
];
const WORD_SET = new Set(WORDS);

/** Short forms kept as they are, so "MD" is not mended into anything. */
const SHORT_FORMS = new Set(['JR', 'SR', 'MD', 'CEO', 'COO', 'CFO', 'GM', 'AGM', 'DGM', 'HR', 'HOD', 'EA', 'PA', 'IT', 'MIS', 'TO', 'OF', 'AND', 'FOR', 'TL']);

/** Capitals, no dot after a short form, one space between words. */
export function tidyDesignation(text) {
  return String(text || '')
    .toUpperCase()
    .replace(/\b(JR|SR|ASST|EXE|EXEC|MGR)\s*\./g, '$1 ')
    .replace(/\s*\.\s*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/* Damerau-Levenshtein (optimal string alignment): a swapped pair is one slip. */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1) {
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

/**
 * The right spelling of one word, or the word as it is. A word already right,
 * a short form, or anything with a digit is left alone. Mended only when ONE
 * word is the nearest - two equally near is a guess, and a guess is not made.
 */
export function correctWord(word) {
  const w = String(word || '');
  if (!w || WORD_SET.has(w) || SHORT_FORMS.has(w) || /\d/.test(w) || w.length < 4) return w;
  const limit = w.length >= 7 ? 2 : 1;
  let best = null;
  let bestD = Infinity;
  let tie = false;
  for (const candidate of WORDS) {
    if (Math.abs(candidate.length - w.length) > limit) continue;
    const dist = distance(w, candidate);
    if (dist < bestD) {
      best = candidate;
      bestD = dist;
      tie = false;
    } else if (dist === bestD) {
      tie = true;
    }
  }
  if (best && bestD <= limit && !tie) return best;
  /* A word cut short - "EXECU" off a narrow box - is mended only when exactly
     ONE word starts with it: CONSUL could be CONSULTANT or CONSULTANCY. */
  if (w.length >= 4) {
    const starts = WORDS.filter((c) => c.startsWith(w));
    if (starts.length === 1) return starts[0];
  }
  return w;
}

/** The designation as it should be written: one format, every word mended. */
export function correctDesignation(text) {
  return tidyDesignation(text)
    .split(' ')
    .map(correctWord)
    .join(' ');
}

/**
 * What would change, from what is on the records: one line per spelling on
 * file that is not already right, with how many people carry it.
 * `[{ from, to, count, spelling }]` - `spelling` says a word was mended, as
 * opposed to capitals or a dot, which is worth a second look.
 */
export function designationProposals(employees = []) {
  const counts = new Map();
  for (const e of employees) {
    const v = String(e.designation || '').trim();
    if (v) counts.set(v, (counts.get(v) || 0) + 1);
  }
  const out = [];
  for (const [from, count] of counts) {
    const to = correctDesignation(from);
    if (to && to !== from) {
      out.push({ from, to, count, spelling: to !== tidyDesignation(from) });
    }
  }
  return out.sort((a, b) => a.to.localeCompare(b.to) || a.from.localeCompare(b.from));
}

/**
 * The list a form offers. The office's own list when one is kept; until then,
 * what is on the records, each in its corrected form - so the very first
 * dropdown is already spelt right.
 */
export function designationList(stored, employees = []) {
  const source = Array.isArray(stored) && stored.length
    ? stored.map(tidyDesignation)
    : employees.map((e) => correctDesignation(e.designation));
  return [...new Set(source.filter(Boolean))].sort((a, b) => a.localeCompare(b));
}

/** Options for one person's box: the list, plus their own value if it is off it. */
export function designationOptions(list = [], current = '') {
  const v = String(current || '').trim();
  return v && !list.includes(v) ? [v, ...list] : list;
}
