/**
 * THE PRIORITY ACTION CENTER (v2.51.0) — every pending thing on the
 * dashboard, sorted into the six piles the management brief names.
 *
 * It COMPUTES NOTHING NEW. Its input is the two lists the dashboard already
 * had: the alerts it works out from the month (unpaid salaries, unmarked
 * days, a missing UAN...) and the digest's queues (requests, claims, renewals,
 * warranties...). Those two used to be drawn as two cards that repeated each
 * other - ten lines appeared in both. This is the one place they are shown.
 *
 * What it adds is only what can be read off a line without guessing:
 *   - the COUNT is the number the line starts with ("3 expense claims...");
 *     a line that names no number has none, rather than an invented 1;
 *   - the DUE DATE is the earliest date the line itself names;
 *   - WHO ACTS is the role the app's own rules give that kind of thing
 *     (an attendance request goes to the manager, then HR; a write-off to an
 *     approver) - a role, never a person's name it was not told;
 *   - PRIORITY: a line the app already called bad, or that says overdue,
 *     expired or past its date, is URGENT and is listed once, under Urgent.
 */

export const ACTION_GROUPS = [
  { key: 'urgent', label: 'Urgent', icon: 'alert' },
  { key: 'attendance', label: 'Attendance issues', icon: 'clock' },
  { key: 'payroll', label: 'Payroll & payments', icon: 'rupee' },
  { key: 'employee', label: 'Employee issues', icon: 'people' },
  { key: 'assets', label: 'Assets & warranty', icon: 'box' },
  { key: 'compliance', label: 'Compliance & documents', icon: 'license' },
];

const URGENT_WORDS = /\boverdue\b|already expired|past its date|past their date|has stopped|stopped arriving|nothing is reaching|no punch can reach/i;

/** The number a line starts with, or null when it names none. */
export function countOf(text = '') {
  const m = String(text).match(/^\s*(\d[\d,]*)\b/);
  return m ? Number(m[1].replace(/,/g, '')) : null;
}

/** The earliest YYYY-MM-DD the line names, or null. */
export function dueOf(text = '') {
  const dates = String(text).match(/\b\d{4}-\d{2}-\d{2}\b/g);
  return dates ? dates.sort()[0] : null;
}

export function groupOf(item = {}) {
  const text = String(item.text || '');
  const key = String(item.key || '');
  if (item.go === 'assets' || /warrant|\basset|\bAMC\b|write-off|disposal|declared/i.test(text)) return 'assets';
  // Money first: "Sunday payments still to make" is a payment, though it opens the attendance tab.
  if (item.go === 'sheet' || /salar|sunday payment|claim|penalt|\bloan|on hold|\bbank file|payment/i.test(text)) return 'payroll';
  // A job given to somebody is office work, whatever its title says it is about.
  if (/^\s*\d+\s+jobs?\b/i.test(text)) return 'employee';
  if (/\bUAN\b|\bESIC\b|document|licen[cs]e|renew|insurance|rent agreement|\bKYC\b|PF return/i.test(text)) return 'compliance';
  if (item.focus === 'approvals' || key.startsWith('feed:') || ['attendance', 'time'].includes(item.go) ||
      /attendance|clocked|punch|uniform|\bmark\b|unmarked/i.test(text)) return 'attendance';
  return 'employee';
}

export function priorityOf(item = {}) {
  if (item.tone === 'bad' || URGENT_WORDS.test(String(item.text || ''))) return 'urgent';
  if (item.tone === 'warn' || item.kind === 'queue') return 'high';
  return 'normal';
}

/** The role that can act on a line, by the app's own rules. Never a guess at a name. */
export function whoActs(item = {}) {
  const text = String(item.text || '');
  if (item.focus === 'approvals' || /attendance request/i.test(text)) return 'Manager, then HR';
  if (/for your approval|disposal|write-off|purchase request/i.test(text)) return 'Manager or Admin';
  if (/sunday payment/i.test(text)) return 'Manager approves, HR pays';
  if (item.go === 'frontoffice') return 'Front desk';
  if (item.go === 'sheet' || /salar|on hold/i.test(text)) return 'Accounts';
  return 'HR';
}

/**
 * @param alerts  [{ key, tone, text, go, focus? }]  worked out by the dashboard
 * @param queues  [{ kind, text, go, focus?, staff? }] from the digest
 * @returns groups in ACTION_GROUPS order, empty ones included, each
 *   { key, label, icon, items, total } where total is the sum of the counts
 *   (a line with no number adds one, because it is one thing to do).
 */
export function actionCenter(alerts = [], queues = []) {
  const items = [
    ...alerts.filter(Boolean).map((a) => ({ ...a, source: 'month' })),
    ...queues.filter(Boolean).map((q, i) => ({ ...q, key: q.key || `q${i}:${q.text}`, source: 'digest' })),
  ].map((item) => {
    const priority = priorityOf(item);
    return {
      key: item.key,
      text: item.text,
      go: item.go || 'people',
      focus: item.focus || null,
      count: countOf(item.text),
      due: dueOf(item.text),
      who: whoActs(item),
      priority,
      group: priority === 'urgent' ? 'urgent' : groupOf(item),
      home: groupOf(item),
    };
  });
  const rank = { urgent: 0, high: 1, normal: 2 };
  return ACTION_GROUPS.map((g) => {
    const mine = items
      .filter((i) => i.group === g.key)
      .sort((a, b) => rank[a.priority] - rank[b.priority] || String(a.due || '9').localeCompare(String(b.due || '9')));
    return { ...g, items: mine, total: mine.reduce((s, i) => s + (i.count ?? 1), 0) };
  });
}
