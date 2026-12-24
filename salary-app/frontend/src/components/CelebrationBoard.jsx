import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { companyOf, useBrand } from '../brand.js';
import FestiveSky, { useBurst } from './FestiveSky.jsx';
import { todayIso } from '../../../shared/today.js';
import {
  LOOK_AHEAD_DAYS,
  celebrationBoard,
  eventTitle,
  plusDays,
  whenWords,
  wishText,
} from '../../../shared/celebrations.js';

/*
 * FESTIVALS AND CELEBRATIONS on the office dashboard.
 *
 * Today's festival with its greeting, then everything in the next thirty days:
 * festivals, birthdays, work anniversaries, people joining - each with a wish
 * ready to copy or send on WhatsApp. It ASSEMBLES (shared/celebrations.js) and
 * writes nothing. A festival's date comes only from the office's own months or
 * from the handful of fixed-date ones; a lunar festival is never guessed.
 */

const MONTHS3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const shortDate = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return `${DAYS3[d.getDay()]} ${d.getDate()} ${MONTHS3[d.getMonth()]}`;
};
const SHOW = 6;

function forWhom(ev) {
  if (ev.kind === 'festival') {
    if (!ev.holiday) return 'not a holiday on the grid';
    return ev.religions?.length ? `holiday for ${ev.religions.join(', ')} staff` : 'holiday for everybody';
  }
  if (ev.kind === 'birthday') return ev.turning > 0 ? `turns ${ev.turning}` : '';
  if (ev.kind === 'joined') return ev.department || '';
  return ev.designation || ev.department || '';
}

function WishButtons({ ev, company, onSaid }) {
  const text = wishText(ev, company);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      onSaid('Wish copied - paste it in WhatsApp or anywhere.');
    } catch {
      onSaid('Could not reach the clipboard here - use the WhatsApp button instead.');
    }
  };
  return (
    <span className="fest-actions">
      <button className="ghost tiny" onClick={copy} title={text}>Copy wish</button>
      <a
        className="ghost tiny linkish"
        href={`https://wa.me/?text=${encodeURIComponent(text)}`}
        target="_blank"
        rel="noreferrer"
      >
        WhatsApp
      </a>
    </span>
  );
}

export default function CelebrationBoard({ periods = [], employees = [], companyId, mayUse = () => true }) {
  const brand = useBrand();
  const company = companyOf(brand) || brand?.name || '';
  const today = todayIso();
  const until = plusDays(today, LOOK_AHEAD_DAYS);
  const [holidays, setHolidays] = useState([]);
  const [all, setAll] = useState(false);
  const [said, setSaid] = useState('');

  // The months the next thirty days fall in - at most two.
  const wanted = useMemo(() => {
    const key = (y, m) => y * 100 + m;
    const lo = key(+today.slice(0, 4), +today.slice(5, 7));
    const hi = key(+until.slice(0, 4), +until.slice(5, 7));
    return periods.filter((p) => key(p.year, p.month) >= lo && key(p.year, p.month) <= hi);
  }, [periods, today, until]);
  const wantedKey = wanted.map((p) => p.id).join(',');

  useEffect(() => {
    if (!mayUse('attendance') || !wanted.length) {
      setHolidays([]);
      return undefined;
    }
    let alive = true;
    Promise.all(
      wanted.map((p) =>
        api
          .get(`/periods/${p.id}/holidays`)
          .then((got) =>
            (got?.holidays || []).map((h) => ({
              date: `${p.year}-${String(p.month).padStart(2, '0')}-${String(h.day).padStart(2, '0')}`,
              name: h.name,
              religions: h.religions || [],
              code: h.code,
              applied: !!h.applied_at,
            })),
          )
          .catch(() => []),
      ),
    ).then((lists) => alive && setHolidays(lists.flat()));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey]);

  const mine = useMemo(
    () => (companyId ? (employees || []).filter((e) => Number(e.company_id) === Number(companyId)) : employees || []),
    [employees, companyId],
  );
  const board = useMemo(() => celebrationBoard({ employees: mine, holidays, today }), [mine, holidays, today]);
  const noDob = mine.filter((e) => e.active !== 0 && e.active !== false && !e.is_draft && !e.dob).length;

  useEffect(() => {
    if (!said) return undefined;
    const t = setTimeout(() => setSaid(''), 3000);
    return () => clearTimeout(t);
  }, [said]);

  const rest = board.coming.filter((ev) => !(ev.kind === 'festival' && ev.in_days <= 1));
  const coming = all ? rest : rest.slice(0, SHOW);
  // A festival tomorrow is announced today too - the wish is sent the evening before.
  const festivalToday = [...board.today, ...board.coming].filter((ev) => ev.kind === 'festival' && ev.in_days <= 1);
  const peopleToday = board.today.filter((ev) => ev.kind !== 'festival');

  const burst = useBurst(board.today.find((ev) => ev.kind === 'festival'), today);

  return (
    <section className="card fest-board">
      {burst && <FestiveSky ev={burst} count={40} full />}
      <h2>
        <span aria-hidden="true">🎊</span> Festivals &amp; celebrations
        <span className="muted small"> today and the next {LOOK_AHEAD_DAYS} days</span>
        <span className="grow" />
        {said && <span className="fest-said">{said}</span>}
      </h2>

      {festivalToday.map((ev) => (
        <div key={`f${ev.name}${ev.date}`} className="fest-today festival">
          <FestiveSky ev={ev} count={18} />
          <span className="fest-emoji" aria-hidden="true">{ev.emoji}</span>
          <div className="fest-body">
            <strong>{ev.in_days === 0 ? `${ev.greeting}!` : `${ev.greeting} - tomorrow`}</strong>
            <span>{ev.line}</span>
            <span className="muted small">{ev.in_days === 0 ? 'Today' : 'Tomorrow'} · {ev.name} · {forWhom(ev)}</span>
          </div>
          <WishButtons ev={ev} company={company} onSaid={setSaid} />
        </div>
      ))}

      {peopleToday.length > 0 && (
        <div className="fest-people-today">
          {peopleToday.map((ev) => (
            <div key={`${ev.kind}${ev.id}`} className={`fest-today ${ev.kind}`}>
              <FestiveSky ev={ev} count={10} />
              <span className="fest-emoji" aria-hidden="true">{eventTitle(ev).split(' ')[0]}</span>
              <div className="fest-body">
                <strong>{eventTitle(ev).split(' ').slice(1).join(' ')}</strong>
                <span className="muted small">Today{forWhom(ev) ? ` · ${forWhom(ev)}` : ''}</span>
              </div>
              <WishButtons ev={ev} company={company} onSaid={setSaid} />
            </div>
          ))}
        </div>
      )}

      {!board.today.length && !festivalToday.length && <p className="muted small fest-none">Nothing to celebrate today.</p>}

      {rest.length > 0 ? (
        <ul className="fest-list">
          {coming.map((ev) => (
            <li key={`${ev.kind}${ev.id ?? ev.name}${ev.date}`} className={ev.kind}>
              <span className="fest-date">{shortDate(ev.date)}</span>
              <span className="fest-when muted small">{whenWords(ev.in_days)}</span>
              <span className="fest-what">{eventTitle(ev)}</span>
              <span className="fest-note muted small">{forWhom(ev)}</span>
              <WishButtons ev={ev} company={company} onSaid={setSaid} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">Nothing else in the next {LOOK_AHEAD_DAYS} days.</p>
      )}
      {rest.length > SHOW && (
        <button className="ghost tiny" onClick={() => setAll((v) => !v)}>
          {all ? 'show fewer' : `show all ${rest.length}`}
        </button>
      )}

      <p className="muted small fest-foot">
        Festivals like Diwali, Eid and Holi move every year, so they appear here once they are added
        under <strong>Attendance → Festivals &amp; holidays</strong> with their date — nothing is guessed. Fixed-date
        days (Republic Day, Independence Day, Christmas…) appear by themselves.
        {noDob > 0 && (
          <>
            {' '}
            <strong>{noDob}</strong> {noDob === 1 ? 'person has' : 'people have'} no date of birth on
            record, so their birthday cannot show.
          </>
        )}
      </p>
    </section>
  );
}
