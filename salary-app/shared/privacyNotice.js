/**
 * THE PRIVACY NOTICE (v2.65.0) - selling step 7.
 *
 * An HRMS holds the most personal file a company keeps on anybody: salary,
 * PAN, Aadhaar, bank account, family, a photograph at every punch. The
 * Digital Personal Data Protection Act, 2023 expects the company holding it
 * to TELL people what it holds, why, and who to ask. This module writes that
 * notice.
 *
 * WHAT IT IS BUILT ON: the notice describes what THIS install actually does,
 * not what an HRMS in general might. The punch-photo line appears only when a
 * photo is taken at a punch, with the number of days it is really kept; the
 * location line only when phone punching is on; the hiring section only when
 * the office has ever opened a vacancy. A notice that lists things the
 * software does not do is as wrong as one that leaves things out, and it is
 * read by exactly the people it would mislead.
 *
 * WHAT IT IS NOT: legal advice, or consent. Processing for employment is a
 * use the Act allows without asking for consent - which is why nothing here
 * asks anybody to tick a box. The office fills in who to contact and how long
 * records are kept, or replaces the whole text with their own lawyer's, and
 * the screen says to have it checked.
 *
 * Dependency-free: the server, the sign-in page and the single-file build all
 * read it.
 */

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/* What the office may store. Nothing else from the form is kept. */
export const NOTICE_FIELDS = Object.freeze([
  'contact_name',
  'contact_role',
  'contact_phone',
  'contact_email',
  'retention',
  'extra',
  'custom',
]);

const LIMITS = { contact_name: 80, contact_role: 80, contact_phone: 20, contact_email: 120, retention: 600, extra: 2000 };
export const MAX_CUSTOM_CHARS = 20000;

/** A stored notice, tidied. Unknown keys are dropped; nothing becomes undefined. */
export function cleanNotice(input = {}) {
  const out = {};
  for (const k of NOTICE_FIELDS) {
    if (k === 'custom') {
      // Kept with its line breaks: a lawyer's text has paragraphs.
      out.custom = String(input.custom ?? '').replace(/\r\n/g, '\n').trim().slice(0, MAX_CUSTOM_CHARS);
    } else {
      out[k] = clip(input[k], LIMITS[k]);
    }
  }
  return out;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * What would make the notice useless, named. Never refuses a save - a notice
 * with a gap is still better than none - but the Admin screen shows each line.
 */
export function noticeProblems(notice = {}) {
  const n = cleanNotice(notice);
  const out = [];
  if (n.custom) return out; // their own text: theirs to get right
  if (!n.contact_name) out.push('Nobody is named to contact - staff are told to ask, and not who.');
  if (!n.contact_phone && !n.contact_email) out.push('No phone number or email for that person.');
  if (n.contact_email && !EMAIL.test(n.contact_email)) out.push(`"${n.contact_email}" does not look like an email address.`);
  if (!n.retention) out.push('How long records are kept after somebody leaves is not stated - the general wording is used.');
  return out;
}

/** "18 days", "1 day". */
const days = (n) => `${n} day${n === 1 ? '' : 's'}`;

/**
 * The notice, as sections of plain text. `facts` is what this install does:
 *   company        whose notice it is
 *   phone_punch    staff may punch from a phone (location is read)
 *   punch_photo    a photograph is taken at a phone punch
 *   photo_days     how long those photographs are kept
 *   kiosk          a shared punch device at the office takes a photo with every punch
 *   kiosk_face     that device can recognise faces of people who agreed to it
 *   hiring         the office has opened vacancies (candidates' data)
 *   devices        attendance comes off punch machines
 *
 * Each section is { title, lines: [string], list?: [string] }.
 */
export function buildNotice(stored = {}, facts = {}) {
  const n = cleanNotice(stored);
  const company = clip(facts.company, 120) || 'the company';
  if (n.custom) {
    return {
      company,
      custom: true,
      sections: n.custom
        .split(/\n{2,}/)
        .map((block) => block.trim())
        .filter(Boolean)
        .map((block) => {
          const [first, ...rest] = block.split('\n');
          // A one-line block that reads like a heading becomes one.
          return rest.length && first.length < 80
            ? { title: first.replace(/^#+\s*/, ''), lines: [rest.join(' ')] }
            : { title: '', lines: [block.replace(/\n/g, ' ')] };
        }),
    };
  }

  const attendance = ['the attendance marked for each day, and your clock-in and clock-out times'];
  if (facts.devices) attendance.push('every punch the attendance machines record against your punch ID');
  if (facts.phone_punch) attendance.push('where you were when you punched from a phone (your location at that moment only - it is not tracked at any other time)');
  if (facts.punch_photo) {
    const keep = Number(facts.photo_days) > 0 ? Number(facts.photo_days) : 90;
    attendance.push(`a photograph taken when you punch from a phone, kept for ${days(keep)} and then deleted (the punch itself is kept)`);
  }
  if (facts.kiosk) {
    const keep = Number(facts.photo_days) > 0 ? Number(facts.photo_days) : 90;
    attendance.push(`a photograph taken by the shared punch device at the office each time you punch there, kept for ${days(keep)} and then deleted; your punch PIN is stored only in scrambled form`);
  }
  if (facts.kiosk_face) {
    attendance.push(
      'if you agree to it on the shared punch device, a set of numbers worked out from your face (not the photograph itself), used only to suggest your name when you punch there; you can ask the office to delete it at any time, and it is deleted when you leave'
    );
  }

  const contactBits = [n.contact_phone, n.contact_email].filter(Boolean).join(' · ');
  const contact = n.contact_name
    ? `${n.contact_name}${n.contact_role ? `, ${n.contact_role}` : ''}${contactBits ? ` (${contactBits})` : ''}`
    : 'the HR office';

  const sections = [
    {
      title: 'Who holds your information',
      lines: [
        `${company} keeps your employment records in this HRMS and decides what is kept and why. The system runs on ${company}'s own computer; your records are not sent to the company that supplies the software, which sees them only if it is asked to help with a fault, and then only for as long as that takes.`,
      ],
    },
    {
      title: 'What is kept',
      lines: [],
      list: [
        'who you are: name, date of birth, gender, photograph, address, phone numbers and email',
        'family and emergency contacts you give us',
        'government numbers needed to pay you and file returns: PAN, Aadhaar, UAN, PF and ESIC numbers',
        'your bank account and IFSC, to pay your salary into',
        'your job: company, branch, department, designation, manager, joining and leaving dates',
        'pay: salary and its breakup, deductions, loans and advances, penalties, claims and what was paid each month',
        ...attendance,
        'leave you apply for and what was decided',
        'documents you hand over or upload, such as ID copies and certificates',
        'appraisals, appreciations and warnings issued to you',
        'company assets issued to you, and helpdesk questions you raise',
      ],
    },
    {
      title: 'Why it is kept',
      lines: [
        'To employ you and pay you: work out and pay your salary, keep attendance and leave, file the returns the law requires (PF, ESI, professional tax and income tax), and keep the registers labour laws require an employer to keep. It is not used for anything else, and it is not sold to anybody.',
      ],
    },
    {
      title: 'Who sees it',
      lines: [
        `Office staff of ${company} see what their work needs - payroll sees pay, a manager sees their own team's attendance and leave. If you have a login, you see your own record and nobody else's. Outside ${company}, it goes only where paying you or the law requires: EPFO, ESIC, the professional tax and income tax departments, and the bank that transfers your salary.`,
      ],
    },
    {
      title: 'How long it is kept',
      lines: [
        n.retention ||
          `While you work here, and afterwards for as long as labour and tax laws require an employer to keep wage, attendance and PF records. After that it is deleted.`,
      ],
    },
    {
      title: 'What you can do',
      lines: [],
      list: [
        'See what is held about you: your own login shows your record, pay, attendance and leave. If you have no login, ask and you will be given a copy.',
        'Ask for anything wrong to be corrected: from My record on your login, or by asking. A change you type waits for HR to check before it goes on your record.',
        `Raise a question or a complaint about your information with ${contact}.`,
        'If it is not sorted out, you may complain to the Data Protection Board of India under the Digital Personal Data Protection Act, 2023.',
      ],
    },
  ];

  if (facts.hiring) {
    sections.push({
      title: 'If you applied for a job',
      lines: [
        `When you apply, ${company} keeps your name, mobile number, the details you give, your CV and any test or interview results, to decide on your application. Your CV is not shown to anybody outside the people hiring. Ask ${contact} and it will be deleted if you are not taken on.`,
      ],
    });
  }

  if (n.extra) sections.push({ title: 'Also', lines: [n.extra] });

  return { company, custom: false, sections };
}

/** The notice as plain text - for copying into a letter or a WhatsApp group. */
export function noticeText(notice) {
  const parts = [`Privacy notice - ${notice.company}`];
  for (const s of notice.sections || []) {
    parts.push('');
    if (s.title) parts.push(s.title);
    for (const l of s.lines || []) parts.push(l);
    for (const l of s.list || []) parts.push(`- ${l}`);
  }
  return parts.join('\n');
}
