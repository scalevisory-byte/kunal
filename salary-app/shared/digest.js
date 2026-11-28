import { todayIso } from './today.js';
import { renewalNoun } from './licenses.js';
/**
 * The day's digest: everything waiting on somebody, as text.
 *
 * Dinesh's list says "Notifications — WhatsApp, email and app reminders". This
 * module is the honest half of that: it works out *what* there is to say. It
 * does not send anything, and deliberately so —
 *
 *   - **WhatsApp** has no legitimate API for a personal number. Dinesh's other
 *     project already holds a linked WhatsApp Web session; the right shape is
 *     for that to fetch this text, not for this app to grow a second session
 *     and put his number at risk.
 *   - **Email** needs an SMTP account and a password, which is a decision about
 *     credentials, not code.
 *   - **App reminders** need push keys and a service worker, which the task
 *     assistant has and this app does not.
 *
 * So what ships is the text and an endpoint that returns it. Pasting it into
 * WhatsApp works today, and a cron that posts it anywhere works today. Claiming
 * to send it would be claiming plumbing that is not there.
 *
 * Dependency-free, like the rest of shared/.
 */

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const names = (list, limit = 4) => {
  const shown = list.slice(0, limit).join(', ');
  const rest = list.length - limit;
  return rest > 0 ? `${shown} and ${rest} more` : shown;
};

/**
 * @param input {
 *   period            the open month
 *   rows              its calculated rows
 *   requests          pending attendance/leave requests
 *   claims            pending expense claims
 *   tickets           helpdesk tickets waiting on the office
 *   tasks             open staff tasks
 *   exits             exits with no settlement yet
 *   assets_out        assets out with people who have left
 *   today             ISO date, for the overdue reckoning
 * }
 * @returns {{ lines: string[], text: string, count: number }}
 *   count is how many things actually need doing - zero means say nothing.
 */
/** A date that many days on, as YYYY-MM-DD. */
function shift(day, days) {
  const at = new Date(`${String(day).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(at.getTime())) return String(day).slice(0, 10);
  at.setUTCDate(at.getUTCDate() + Number(days || 0));
  return at.toISOString().slice(0, 10);
}

export function digest(input = {}) {
  const {
    period = null,
    rows = [],
    requests = [],
    claims = [],
    tickets = [],
    tasks = [],
    exits = [],
    assets_out: assetsOut = [],
    /*
     * Three dates the office is supposed to remember and nobody does. They
     * arrive as plain lists so this module stays dependency-free and the
     * caller decides where they came from.
     */
    employees = [],
    documents = [],
    appraisals = [],
    /*
     * Software licences, already dressed by shared/licenses.js - so this
     * module does not have to know what "expiring" means and the dashboard
     * and the licence tab cannot come to different answers about it.
     */
    licenses = [],
    /* Renewals waiting on the login asking - sent to them by name, or to
       nobody in particular when they may approve (v2.55.0). */
    license_approvals: licenseApprovals = [],
    /*
     * The asset register, already dressed by shared/assetAlerts.js - the same
     * module the register's own strip and the maintenance panel use, so the
     * dashboard cannot have a different opinion about one laptop.
     */
    asset_dates: assetDates = null,
    /*
     * Three things staff do from their own login that wait for the office:
     * a record they filled in, a paper they uploaded, an asset they say they
     * hold. Each arrives already counted, so this module names them and
     * decides nothing.
     */
    profile_changes: profileChanges = null,
    unchecked_documents: uncheckedDocuments = [],
    asset_claims: assetClaims = [],
    /*
     * Write-offs and disposals waiting for a Manager or an Admin (v2.48.0).
     * Handed in only to somebody who may decide them - the office's own
     * business, so not a staff line and not part of the hourly pop-up.
     */
    asset_disposals: assetDisposals = [],
    /** How far ahead to look. A month, because that is the notice people need. */
    ahead = 30,
    today = todayIso(),
  } = input;

  const lines = [];
  const items = [];
  let count = 0;

  /*
   * Each line carries a `kind`, so a caller can take only the part it needs.
   * The dashboard wants the queues waiting on a decision and NOT the payroll
   * lines, which its own "Needs attention" list already says - two cards
   * repeating each other is how a dashboard stops being read.
   */
  /*
   * `go` is the tab that can actually DO something about the line, and
   * `focus` the panel inside it. Without them every line on the dashboard
   * sent people to People - which is right for a claim, a ticket or a job,
   * and wrong for an attendance request, because the approvals queue is in
   * Reports. One line telling the office somebody applied for leave, and it
   * opened the wrong tab.
   */
  /*
   * `staff` marks a line that is somebody on the staff WAITING on the office:
   * a request, a filled-in record, an upload, a declared asset, a claim, a
   * question. Those are what the office's hourly reminder is about (Dinesh:
   * "koi employee kuch request kare... action na lo tab tak every hour
   * popup"); a job past its date or a licence running out is the office's own
   * business and does not pop up over somebody's work.
   */
  const add = (line, n = 1, kind = 'queue', go = 'people', focus = null, staff = false) => {
    lines.push(line);
    items.push({
      kind,
      text: line.replace(/^•\s*/, ''),
      go,
      ...(focus ? { focus } : {}),
      ...(staff === true ? { staff: true } : {}),
      // A decision sent to this person by name: it pops up like a staff
      // request does, because it is waiting on them and nobody else.
      ...(staff === 'mine' ? { mine: true } : {}),
    });
    count += n;
  };

  /*
   * A RENEWAL SENT TO YOU.
   *
   * Dinesh: "licence approval naamit approver ko notification". There is no
   * channel to send through (see the top of this file), so "reaching them"
   * is this line on their dashboard and their hourly reminder - and only
   * theirs, because the route hands in only what is waiting on this login.
   */
  if (licenseApprovals.length) {
    const named = licenseApprovals.filter((l) => l.approver_user_id);
    add(
      `• ${licenseApprovals.length} ${licenseApprovals.length === 1 ? 'renewal' : 'renewals'} waiting for ${named.length ? 'your' : 'an'} approval: ${names(licenseApprovals.map((l) => l.name))}`,
      licenseApprovals.length,
      'queue',
      'license',
      'approvals',
      'mine'
    );
  }

  /* --- waiting on a decision --- */

  // Pending AND recommended: a manager backing one hands it to the office,
  // it does not settle it.
  const pendingRequests = requests.filter((r) => r.status === 'pending' || r.status === 'recommended');
  if (pendingRequests.length) {
    add(
      `• ${plural(pendingRequests.length, 'attendance request')} waiting: ${names(
        pendingRequests.map((r) => r.employee_name)
      )}`,
      1,
      'queue',
      // Leave applications, corrections and work-from-home all land here, and
      // the only screen that can approve one is in Reports.
      'reports',
      'approvals',
      true
    );
  }

  if (profileChanges?.changes) {
    add(
      `• ${plural(profileChanges.people, 'person', 'people')} filled in their own record — ${plural(
        profileChanges.changes,
        'change'
      )} waiting for HR: ${names(profileChanges.names || [])}`,
      1,
      'queue',
      'employees',
      null,
      true
    );
  }

  if (uncheckedDocuments.length) {
    add(
      `• ${plural(uncheckedDocuments.length, 'document')} uploaded and not checked yet: ${names(
        [...new Set(uncheckedDocuments.map((d) => d.employee_name))]
      )}`,
      1,
      'queue',
      'reports',
      'documents',
      true
    );
  }

  if (assetClaims.length) {
    add(
      `• ${plural(assetClaims.length, 'asset')} staff say they are holding, waiting to be checked: ${names(
        [...new Set(assetClaims.map((c) => c.employee_name))]
      )}`,
      1,
      'queue',
      'assets',
      null,
      true
    );
  }

  if (assetDisposals.length) {
    add(
      `• ${plural(assetDisposals.length, 'asset write-off or disposal', 'asset write-offs or disposals')} waiting for your approval: ${names(
        assetDisposals.map((d) => `${d.asset_code || d.asset_label} (${d.number})`)
      )}`,
      1,
      'queue',
      'assets',
      'disposals'
    );
  }

  const pendingClaims = claims.filter((c) => c.status === 'pending');
  if (pendingClaims.length) {
    const total = pendingClaims.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
    add(
      `• ${plural(pendingClaims.length, 'expense claim')} to approve, ₹${Math.round(
        total
      ).toLocaleString('en-IN')}: ${names(pendingClaims.map((c) => c.employee_name))}`,
      1,
      'queue',
      'people',
      'claims',
      true
    );
  }

  const approved = claims.filter((c) => c.status === 'approved');
  if (approved.length) {
    const total = approved.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
    add(
      `• ${plural(approved.length, 'claim')} approved but not paid, ₹${Math.round(total).toLocaleString(
        'en-IN'
      )}`
    );
  }

  const waiting = tickets.filter((t) => t.waiting);
  if (waiting.length) {
    add(
      `• ${plural(waiting.length, 'question')} from staff unanswered: ${names(waiting.map((t) => t.employee_name))}`,
      1,
      'queue',
      'people',
      'helpdesk',
      true
    );
  }

  /* --- work --- */

  const overdue = tasks.filter((t) => t.status === 'open' && t.due_on && t.due_on < today);
  if (overdue.length) {
    add(`• ${plural(overdue.length, 'job')} past its date: ${names(overdue.map((t) => t.title))}`, 1, 'queue', 'desk');
  }
  const dueToday = tasks.filter((t) => t.status === 'open' && t.due_on === today);
  if (dueToday.length) {
    add(`• ${plural(dueToday.length, 'job')} wanted today: ${names(dueToday.map((t) => t.title))}`, 1, 'queue', 'desk');
  }

  /* --- dates nobody remembers --- */

  /*
   * A window, not a day: told the morning probation ends, there is nothing
   * left to decide. `soon` is today plus the notice period.
   */
  const soon = shift(today, ahead);

  const probation = employees.filter(
    (e) => e.active !== 0 && e.probation_until && e.probation_until >= today && e.probation_until <= soon
  );
  if (probation.length) {
    add(
      `• ${plural(probation.length, 'probation')} ending by ${soon}: ${names(probation.map((e) => e.name))}`,
      1,
      'dates'
    );
  }
  // Already past, and still nobody has confirmed them.
  const probationPast = employees.filter(
    (e) => e.active !== 0 && e.probation_until && e.probation_until < today
  );
  if (probationPast.length) {
    add(
      `• ${plural(probationPast.length, 'probation')} finished and not confirmed: ${names(
        probationPast.map((e) => e.name)
      )}`,
      1,
      'dates'
    );
  }

  const expiring = documents.filter((d) => d.expires_on && d.expires_on >= today && d.expires_on <= soon);
  if (expiring.length) {
    add(
      `• ${plural(expiring.length, 'document')} expiring by ${soon}: ${names(
        expiring.map((d) => `${d.employee_name || 'somebody'}'s ${d.kind || 'document'}`)
      )}`,
      1,
      'dates'
    );
  }
  const expired = documents.filter((d) => d.expires_on && d.expires_on < today);
  if (expired.length) {
    add(
      `• ${plural(expired.length, 'document')} already expired: ${names(
        expired.map((d) => `${d.employee_name || 'somebody'}'s ${d.kind || 'document'}`)
      )}`,
      1,
      'dates'
    );
  }

  /*
   * A licence that has lapsed, or is about to.
   *
   * It belongs in the dates half rather than the queues: nobody is waiting on
   * a decision, somebody has to go and pay for it. The status is taken as
   * given, NOT worked out here - a second opinion on what counts as expiring
   * is how two screens come to disagree.
   */
  /*
   * v2.35.0: a rent agreement and an insurance policy live on the same
   * register, so each kind gets its own line in its own words - "1 insurance
   * policy to renew" says what to do; "1 software licence" for a car
   * insurance would send somebody to the wrong desk.
   */
  const byNoun = (list) => {
    const out = new Map();
    for (const l of list) {
      const noun = renewalNoun(l.kind);
      if (!out.has(noun)) out.set(noun, []);
      out.get(noun).push(l);
    }
    return [...out.entries()];
  };
  const lapsed = licenses.filter((l) => !l.cancelled_on && l.status === 'expired');
  for (const [noun, list] of byNoun(lapsed)) {
    add(`• ${plural(list.length, noun, noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`)} expired: ${names(list.map((l) => l.name))}`, 1, 'dates', 'license');
  }
  const renewing = licenses.filter((l) => !l.cancelled_on && l.status === 'expiring');
  for (const [noun, list] of byNoun(renewing)) {
    add(
      `• ${plural(list.length, noun, noun.endsWith('y') ? `${noun.slice(0, -1)}ies` : `${noun}s`)} to renew: ${names(list.map((l) => `${l.name} (${l.expires_on})`))}`,
      1,
      'dates',
      'license'
    );
  }

  /*
   * Warranties and AMCs.
   *
   * Only what can still be acted on: one that has JUST lapsed, or is about
   * to. A laptop out of warranty since 2024 is counted on the register and
   * says nothing here - a line that fires every morning for ever is a line
   * nobody reads.
   */
  if (assetDates) {
    const gone = assetDates.warranty_just_gone || [];
    if (gone.length) {
      add(
        `• ${plural(gone.length, 'warranty', 'warranties')} just run out: ${names(
          gone.map((a) => a.code || a.label)
        )}`,
        1,
        'dates',
        'assets'
      );
    }
    const soon2 = assetDates.warranty_soon || [];
    if (soon2.length) {
      add(
        `• ${plural(soon2.length, 'warranty', 'warranties')} running out within ${assetDates.soon || 30} days: ${names(
          soon2.map((a) => `${a.code || a.label} (${a.warranty_until})`)
        )}`,
        1,
        'dates',
        'assets'
      );
    }
    const amc = [...(assetDates.amc_just_gone || []), ...(assetDates.amc_soon || [])];
    if (amc.length) {
      add(
        `• ${plural(amc.length, 'AMC')} to renew: ${names(amc.map((a) => `${a.code || a.label} (${a.amc_until})`))}`,
        1,
        'dates',
        'assets'
      );
    }
  }

  // Due by the date the LAST review set. An appraisal nobody set a next date
  // on is not overdue - it is simply not scheduled, which is not a failing.
  const reviewsDue = appraisals.filter((a) => a.next_review_on && a.next_review_on <= soon);
  if (reviewsDue.length) {
    add(
      `• ${plural(reviewsDue.length, 'appraisal')} due by ${soon}: ${names(
        reviewsDue.map((a) => a.employee_name)
      )}`,
      1,
      'dates'
    );
  }

  /* --- the month --- */

  if (period && rows.length) {
    const unmarked = rows.filter((row) => !Object.keys(row.attendance || {}).length);
    if (unmarked.length === rows.length) {
      add(`• ${period.label}: nothing marked yet for anybody`, 1, 'payroll');
    } else if (unmarked.length) {
      add(`• ${period.label}: ${plural(unmarked.length, 'person', 'people')} with no attendance at all`, 1, 'payroll');
    }

    const unpaid = rows.filter((row) => String(row.status || '').toLowerCase() !== 'paid');
    if (unpaid.length) {
      const total = unpaid.reduce((sum, row) => sum + (Number(row.net_salary) || 0), 0);
      add(
        `• ${period.label}: ${plural(unpaid.length, 'salary', 'salaries')} unpaid, ₹${Math.round(
          total
        ).toLocaleString('en-IN')}`,
        1,
        'payroll'
      );
    }

    const missing = rows.filter((row) => !row.uan || !row.esic_no);
    if (missing.length) {
      add(`• ${plural(missing.length, 'person', 'people')} still without a UAN or ESIC number`, 0, 'payroll');
    }
  }

  /* --- people leaving --- */

  const unsettled = exits.filter((e) => !e.settled_on);
  if (unsettled.length) {
    add(
      `• ${plural(unsettled.length, 'full and final', 'full and finals')} not settled: ${names(
        unsettled.map((e) => e.employee_name)
      )}`
    );
  }
  if (assetsOut.length) {
    add(
      `• ${plural(assetsOut.length, 'asset')} still out with somebody who has left: ${names(
        assetsOut.map((a) => `${a.label} (${a.employee_name})`)
      )}`
    );
  }

  const heading = count
    ? `${plural(count, 'thing')} need${count === 1 ? 's' : ''} doing`
    : 'Nothing waiting';

  return {
    lines,
    items,
    count,
    // How many of them are queues waiting on a decision, which is what the
    // dashboard tile counts.
    waiting: items.filter((i) => i.kind === 'queue').length,
    heading,
    // Lines only, so a caller can put its own subject on it.
    text: lines.length ? lines.join('\n') : 'Nothing waiting.',
  };
}
