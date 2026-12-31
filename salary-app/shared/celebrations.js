/**
 * FESTIVALS AND CELEBRATIONS, for both dashboards.
 *
 * Dinesh: *"need all festival wishes and celebration on dashboard"*. The month
 * card already listed this month's birthdays, anniversaries and joiners; what
 * nobody could see is the next few weeks across a month end, any festival at
 * all, or a wish ready to send.
 *
 * THE RULE THIS HANGS ON, from shared/festivals.js: A FESTIVAL'S DATE IS NEVER
 * GUESSED. Most of them follow a lunar calendar and move by a fortnight or more
 * from one year to the next. A festival therefore reaches this board in only two
 * ways: the office put it on a month (Attendance → Festivals), where somebody
 * typed the real date, or it is one of the few with a genuinely fixed date
 * (Republic Day, Christmas...). When the office has entered a festival, its
 * date wins over the calendar's for that year.
 *
 * It ASSEMBLES and decides nothing. It marks no attendance and pays nobody; a
 * wish is a sentence to copy.
 *
 * Dependency-free, like the rest of shared/, so the server, the browser and the
 * single-file build read one answer.
 */

import { FESTIVALS, matchFestival } from './festivals.js';

const two = (n) => String(n).padStart(2, '0');
const isoDate = (y, m, d) => `${y}-${two(m)}-${two(d)}`;

/** Days from one ISO date to another (local calendar dates, no clock). */
export function daysBetween(fromIso, toIso) {
  const a = Date.UTC(+fromIso.slice(0, 4), +fromIso.slice(5, 7) - 1, +fromIso.slice(8, 10));
  const b = Date.UTC(+toIso.slice(0, 4), +toIso.slice(5, 7) - 1, +toIso.slice(8, 10));
  return Math.round((b - a) / 86400000);
}

/** An ISO date moved by whole days, worked in UTC so no clock can move it. */
export function plusDays(iso, n) {
  const d = new Date(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10) + n));
  return isoDate(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/**
 * One month-and-day in a given year. 29 February in a year without one is kept
 * on the 28th: somebody born on a leap day still has a birthday.
 */
function onYear(iso, year) {
  const m = +String(iso).slice(5, 7);
  let d = +String(iso).slice(8, 10);
  if (!m || !d) return null;
  if (m === 2 && d === 29 && !isLeap(year)) d = 28;
  return isoDate(year, m, d);
}

const validIso = (v) => /^\d{4}-\d{2}-\d{2}/.test(String(v || ''));

/**
 * A greeting for each festival, written once. A festival the list does not know
 * still gets a plain "Happy <name>" rather than nothing.
 */
const WISHES = {
  'New Year': ['🎉', 'Happy New Year', 'Wishing you and your family a happy, healthy and successful year ahead.'],
  'Republic Day': ['🇮🇳', 'Happy Republic Day', 'Proud of our Constitution and of everybody who makes this country work.'],
  'Independence Day': ['🇮🇳', 'Happy Independence Day', 'Celebrating the freedom we share. Jai Hind!'],
  'Gandhi Jayanti': ['🕊️', 'Remembering Bapu on Gandhi Jayanti', 'Truth, simplicity and non-violence - his lessons still lead the way.'],
  'Labour Day': ['🛠️', 'Happy Labour Day', 'Thank you to every one of us whose hard work keeps things running.'],
  'Makar Sankranti': ['🪁', 'Happy Makar Sankranti and Uttarayan', 'May your kites fly high and the year bring warmth and sweetness.'],
  Diwali: ['🪔', 'Happy Diwali', 'May the festival of lights bring joy, prosperity and good health to you and your family.'],
  Dhanteras: ['🪙', 'Happy Dhanteras', 'Wishing you wealth, health and a bright start to the festive days.'],
  'Gujarati New Year': ['✨', 'Saal Mubarak - Happy New Year', 'May the new year bring new success and happiness to you and your family.'],
  'Bhai Dooj': ['🧡', 'Happy Bhai Dooj', 'Celebrating the bond between brothers and sisters.'],
  Holi: ['🎨', 'Happy Holi', 'May your life be as bright and colourful as the festival itself.'],
  Dussehra: ['🏹', 'Happy Dussehra', 'May good always win over evil. Wishing you a joyful Vijayadashami.'],
  Navratri: ['💃', 'Happy Navratri', 'Nine nights of devotion, dance and joy - wishing you a blessed Navratri.'],
  Janmashtami: ['🦚', 'Happy Janmashtami', 'May Lord Krishna bring love and happiness into your life.'],
  'Ganesh Chaturthi': ['🐘', 'Happy Ganesh Chaturthi', 'May Bappa remove every obstacle and bless you with wisdom and success.'],
  'Raksha Bandhan': ['🧵', 'Happy Raksha Bandhan', 'Celebrating the love and protection between brothers and sisters.'],
  'Ram Navami': ['🏹', 'Happy Ram Navami', 'May Lord Rama bless you with strength and peace.'],
  'Maha Shivaratri': ['🔱', 'Happy Maha Shivaratri', 'May Lord Shiva bless you with peace and strength.'],
  'Hanuman Jayanti': ['🙏', 'Happy Hanuman Jayanti', 'Wishing you courage, devotion and strength.'],
  'Durga Puja': ['🌺', 'Happy Durga Puja', 'May Maa Durga bless you and your family.'],
  'Chhath Puja': ['🌅', 'Happy Chhath Puja', 'May the Sun God bless you with health and happiness.'],
  Onam: ['🌼', 'Happy Onam', 'Wishing you a harvest of happiness and prosperity.'],
  'Eid-ul-Fitr': ['🌙', 'Eid Mubarak', 'May this Eid bring peace, happiness and blessings to you and your family.'],
  'Eid-ul-Adha': ['🌙', 'Eid-ul-Adha Mubarak', 'Wishing you and your family a blessed Bakri Eid.'],
  Muharram: ['🌙', 'Remembering Muharram', 'Wishing peace and reflection to everybody observing it.'],
  'Milad-un-Nabi': ['🌙', 'Eid Milad-un-Nabi Mubarak', 'Wishing you peace and blessings.'],
  'Shab-e-Barat': ['🌙', 'Shab-e-Barat Mubarak', 'May this night bring forgiveness and blessings.'],
  'Jumat-ul-Vida': ['🌙', 'Jumat-ul-Vida Mubarak', 'Wishing peace and blessings to all.'],
  Christmas: ['🎄', 'Merry Christmas', 'Wishing you and your family peace, joy and a wonderful festive season.'],
  'Good Friday': ['✝️', 'Remembering Good Friday', 'A day of reflection - wishing peace to everybody observing it.'],
  Easter: ['🐣', 'Happy Easter', 'Wishing you hope, joy and new beginnings.'],
  'Guru Nanak Jayanti': ['🙏', 'Happy Gurpurab', 'May Guru Nanak Dev Ji bless you with peace and happiness.'],
  'Guru Gobind Singh Jayanti': ['🙏', 'Happy Guru Gobind Singh Jayanti', 'Wishing you courage and blessings.'],
  Baisakhi: ['🌾', 'Happy Baisakhi', 'Wishing you a season of joy and plenty.'],
  'Mahavir Jayanti': ['🙏', 'Happy Mahavir Jayanti', 'May the path of peace and non-violence guide us all.'],
  Paryushan: ['🙏', 'Michhami Dukkadam', 'Wishing peace and forgiveness this Paryushan.'],
  'Buddha Purnima': ['☸️', 'Happy Buddha Purnima', 'May the light of wisdom and compassion be with you.'],
  Navroz: ['🌷', 'Navroz Mubarak', 'Wishing you a happy and prosperous Parsi New Year.'],
  'Khordad Sal': ['🌷', 'Happy Khordad Sal', 'Wishing you joy and blessings.'],
};

/**
 * The greeting for a festival as it was typed. Matched through the same list
 * the festival panel uses, so "Deepavali" and "Bakrid" get the right wish.
 */
export function festivalWish(typed) {
  const festival = matchFestival(typed);
  const name = festival?.name || String(typed || '').trim();
  const [emoji, greeting, line] = WISHES[name] || ['🎉', `Happy ${name}`, `Wishing you and your family a happy ${name}.`];
  return { name, emoji, greeting, line, known: !!festival };
}

/**
 * Every festival between two dates (both included).
 *
 * @param holidays  the office's own: [{ date: 'YYYY-MM-DD', name, religions, code, applied }]
 */
export function festivalsBetween(holidays = [], from, to) {
  const out = [];
  const seen = new Set();
  const entered = new Set(); // "Christmas|2026": the office has its own date for it that year

  for (const h of holidays) {
    if (!validIso(h?.date) || !h.name) continue;
    const wish = festivalWish(h.name);
    entered.add(`${wish.name}|${h.date.slice(0, 4)}`);
    if (h.date < from || h.date > to) continue;
    const key = `${wish.name}|${h.date}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      kind: 'festival',
      date: h.date.slice(0, 10),
      ...wish,
      // The name as the office typed it ("Uttarayan"), the wish from the list.
      name: String(h.name).trim() || wish.name,
      religions: Array.isArray(h.religions) ? h.religions : [],
      holiday: h.code ? h.code === 'PH' || h.code === 'HP' : true,
      from_office: true,
      applied: !!h.applied,
    });
  }

  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) {
    for (const f of FESTIVALS) {
      if (!f.fixed) continue;
      const date = isoDate(y, f.fixed.month, f.fixed.day);
      if (date < from || date > to) continue;
      if (entered.has(`${f.name}|${y}`)) continue; // the office's own date wins
      const key = `${f.name}|${date}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        kind: 'festival',
        date,
        ...festivalWish(f.name),
        // New Year carries the year it starts: "New Year 2027".
        ...(f.name === 'New Year' ? { name: `New Year ${y}`, greeting: `Happy New Year ${y}` } : {}),
        religions: f.religions || [],
        holiday: false,
        from_office: false,
        applied: false,
      });
    }
  }
  return out.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

/** On the staff on a day: not a draft, not switched off, not gone before it. */
export function onStaff(e, today) {
  if (!e || e.is_draft) return false;
  if (e.active === 0 || e.active === false || e.active === '0') return false;
  if (e.left_on && String(e.left_on).slice(0, 10) < today) return false;
  return true;
}

/**
 * Birthdays, work anniversaries and joinings between two dates.
 *
 * A first day is a joining, not an anniversary. A joining date still to come
 * is listed too - somebody starting next Monday is worth a welcome.
 */
export function peopleDatesBetween(employees = [], from, to, today = from) {
  const out = [];
  const years = [];
  for (let y = +from.slice(0, 4); y <= +to.slice(0, 4); y++) years.push(y);

  for (const e of employees) {
    if (!onStaff(e, today)) continue;
    const base = { id: e.id, name: e.name, designation: e.designation || '', department: e.department || '', company_id: e.company_id ?? null };

    if (validIso(e.dob)) {
      for (const y of years) {
        const date = onYear(e.dob, y);
        if (date && date >= from && date <= to) {
          out.push({ ...base, kind: 'birthday', date, turning: y - +String(e.dob).slice(0, 4) });
        }
      }
    }
    if (validIso(e.joined_on)) {
      const joined = String(e.joined_on).slice(0, 10);
      if (joined >= from && joined <= to) out.push({ ...base, kind: 'joined', date: joined });
      for (const y of years) {
        const years_ = y - +joined.slice(0, 4);
        if (years_ < 1) continue;
        const date = onYear(joined, y);
        if (date && date >= from && date <= to) out.push({ ...base, kind: 'anniversary', date, years: years_ });
      }
    }
  }
  return out;
}

const ORDER = { festival: 0, birthday: 1, anniversary: 2, joined: 3 };
const byDate = (a, b) => a.date.localeCompare(b.date) || ORDER[a.kind] - ORDER[b.kind] || String(a.name).localeCompare(String(b.name));

/** How many days ahead the board looks. */
export const LOOK_AHEAD_DAYS = 30;

/**
 * The whole board: what is today, and what is coming in the next `days` days.
 */
export function celebrationBoard({ employees = [], holidays = [], today, days = LOOK_AHEAD_DAYS }) {
  const to = plusDays(today, days);
  const all = [...festivalsBetween(holidays, today, to), ...peopleDatesBetween(employees, today, to, today)]
    .map((ev) => ({ ...ev, in_days: daysBetween(today, ev.date) }))
    .sort(byDate);
  return {
    from: today,
    to,
    days,
    today: all.filter((ev) => ev.in_days === 0),
    coming: all.filter((ev) => ev.in_days > 0),
    counts: {
      festivals: all.filter((ev) => ev.kind === 'festival').length,
      birthdays: all.filter((ev) => ev.kind === 'birthday').length,
      anniversaries: all.filter((ev) => ev.kind === 'anniversary').length,
      joined: all.filter((ev) => ev.kind === 'joined').length,
    },
  };
}

/** "today", "tomorrow", "in 9 days". */
export function whenWords(inDays) {
  if (inDays === 0) return 'today';
  if (inDays === 1) return 'tomorrow';
  return `in ${inDays} days`;
}

export const KIND_EMOJI = { birthday: '🎂', anniversary: '🎉', joined: '👋' };

/** The line the board prints for one event. */
export function eventTitle(ev) {
  if (ev.kind === 'festival') return `${ev.emoji} ${ev.name}`;
  if (ev.kind === 'birthday') return `${KIND_EMOJI.birthday} ${ev.name}'s birthday`;
  if (ev.kind === 'anniversary') return `${KIND_EMOJI.anniversary} ${ev.name} - ${ev.years} year${ev.years === 1 ? '' : 's'} with us`;
  return `${KIND_EMOJI.joined} ${ev.name} joins${ev.designation ? ` as ${ev.designation}` : ''}`;
}

/**
 * A wish ready to copy or send. Signed with the company's name when there is
 * one; a birthday never says how old anybody is.
 */
export function wishText(ev, company = '') {
  const sign = company ? `\n\n- Team ${company}` : '';
  if (ev.kind === 'festival') {
    const everyone = company ? `everybody at ${company}` : 'everybody';
    return `${ev.emoji} ${ev.greeting}!\n\n${ev.line}\n\nWarm wishes to ${everyone} and your families.${sign}`;
  }
  if (ev.kind === 'birthday') {
    return `🎂 Happy birthday, ${ev.name}!\n\nWishing you a wonderful year ahead, full of health, happiness and success.${sign}`;
  }
  if (ev.kind === 'anniversary') {
    const n = `${ev.years} year${ev.years === 1 ? '' : 's'}`;
    return `🎉 Congratulations, ${ev.name}, on completing ${n} with us!\n\nThank you for your hard work and commitment. Here's to many more.${sign}`;
  }
  return `👋 A warm welcome to ${ev.name}${ev.designation ? `, who joins us as ${ev.designation}` : ''}!\n\nWe are glad to have you on the team.${sign}`;
}

/**
 * WHAT MOVES ON THE CARD - "halta chalta kuch banavo".
 *
 * Each festival gets its own pieces and its own motion: snow and stars fall at
 * Christmas, diyas and sparkles float up at Diwali, kites drift at Uttarayan,
 * colour rains at Holi. A birthday sends balloons up. Unknown festivals get
 * plain confetti. `motion` is one of fall | rise | drift; `colours` is for the
 * plain confetti strips drawn beside the emoji.
 */
const SKIES = {
  'New Year': { pieces: ['🎆', '🎉', '✨', '🎇', '🥳'], motion: 'rise', colours: ['#f59e0b', '#2563eb', '#db2777', '#16a34a'] },
  Christmas: { pieces: ['❄️', '⭐', '🎁', '❄️', '🔔'], motion: 'fall', colours: ['#ffffff', '#dc2626', '#16a34a'] },
  Diwali: { pieces: ['🪔', '✨', '🎆', '🪔', '💫'], motion: 'rise', colours: ['#f59e0b', '#f97316', '#facc15'] },
  Dhanteras: { pieces: ['🪙', '✨', '🪔'], motion: 'rise', colours: ['#f59e0b', '#facc15'] },
  'Gujarati New Year': { pieces: ['✨', '🎆', '🪔', '🎇'], motion: 'rise', colours: ['#f59e0b', '#db2777'] },
  Holi: { pieces: ['🎨', '💦', '🌈'], motion: 'fall', colours: ['#db2777', '#16a34a', '#2563eb', '#f59e0b', '#7c3aed'] },
  'Makar Sankranti': { pieces: ['🪁', '🪁', '☀️', '🪁'], motion: 'drift', colours: ['#f97316', '#2563eb', '#db2777'] },
  Navratri: { pieces: ['💃', '🪔', '✨', '🌺'], motion: 'rise', colours: ['#db2777', '#f59e0b'] },
  'Eid-ul-Fitr': { pieces: ['🌙', '⭐', '✨'], motion: 'fall', colours: ['#16a34a', '#facc15'] },
  'Eid-ul-Adha': { pieces: ['🌙', '⭐', '✨'], motion: 'fall', colours: ['#16a34a', '#facc15'] },
  'Republic Day': { pieces: ['🇮🇳', '🎈', '✨'], motion: 'rise', colours: ['#f97316', '#ffffff', '#16a34a'] },
  'Independence Day': { pieces: ['🇮🇳', '🪁', '🎈'], motion: 'rise', colours: ['#f97316', '#ffffff', '#16a34a'] },
  'Raksha Bandhan': { pieces: ['🧵', '💛', '✨'], motion: 'fall', colours: ['#f59e0b', '#db2777'] },
  'Ganesh Chaturthi': { pieces: ['🌺', '🪔', '✨'], motion: 'fall', colours: ['#f97316', '#db2777'] },
  Janmashtami: { pieces: ['🦚', '🪈', '✨'], motion: 'drift', colours: ['#2563eb', '#facc15'] },
};
const PEOPLE_SKIES = {
  birthday: { pieces: ['🎈', '🎈', '🎁', '🎈', '🎉'], motion: 'rise', colours: ['#db2777', '#2563eb', '#f59e0b'] },
  anniversary: { pieces: ['🎉', '⭐', '🏆', '✨'], motion: 'fall', colours: ['#f59e0b', '#7c3aed', '#16a34a'] },
  joined: { pieces: ['🌟', '👋', '✨'], motion: 'drift', colours: ['#2563eb', '#16a34a'] },
};
const PLAIN_SKY = { pieces: ['🎉', '✨', '🎊'], motion: 'fall', colours: ['#f5b301', '#1d4ed8', '#16a34a', '#db2777'] };

export function skyFor(ev) {
  if (!ev) return PLAIN_SKY;
  if (ev.kind !== 'festival') return PEOPLE_SKIES[ev.kind] || PLAIN_SKY;
  const name = matchFestival(ev.name)?.name || ev.name;
  return SKIES[name] || PLAIN_SKY;
}
