import { useEffect, useState } from 'react';
import { api } from '../../api.js';
import { eventTitle, whenWords } from '../../../../shared/celebrations.js';
import FestiveSky, { useBurst } from '../FestiveSky.jsx';

/*
 * FESTIVALS AND CELEBRATIONS on a staff login's dashboard.
 *
 * Today's festival with its greeting, colleagues' birthdays, work anniversaries
 * and new joiners in the next fortnight, and - on the person's own birthday or
 * work anniversary - a party, once a year on this device. Everything comes from
 * GET /api/me/celebrations, which never carries a date of birth, an age or a
 * figure about anybody.
 */

const KEY = 'salary-app-own-day-v1';
const seen = () => {
  try {
    const got = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(got) ? got : [];
  } catch {
    return [];
  }
};
const markSeen = (key) => {
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set([...seen(), key])].slice(-10)));
  } catch {
    /* a private window: it may show again, which is harmless */
  }
};

const COLOURS = ['#f5b301', '#1d4ed8', '#16a34a', '#db2777', '#f97316', '#7c3aed'];
const PIECES = Array.from({ length: 36 }, (_, i) => ({
  left: (i * 37) % 100,
  delay: ((i * 13) % 20) / 10,
  colour: COLOURS[i % COLOURS.length],
  tilt: (i * 47) % 360,
}));

const MONTHS3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const shortDate = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS3[Number(iso.slice(5, 7)) - 1]}`;
const COLLEAGUE_DAYS = 14;
const selfTitle = (ev) =>
  ev.kind === 'birthday'
    ? '🎂 Your birthday'
    : ev.kind === 'anniversary'
      ? `🎉 Your ${ev.years} year${ev.years === 1 ? '' : 's'} with us`
      : '👋 Your first day';

export default function MyCelebrations({ name }) {
  const [board, setBoard] = useState(null);
  const [party, setParty] = useState(null);

  useEffect(() => {
    let alive = true;
    api
      .get('/me/celebrations')
      .then((got) => {
        if (!alive || !got) return;
        setBoard(got);
        const own = (got.today || []).find((ev) => ev.self && (ev.kind === 'birthday' || ev.kind === 'anniversary'));
        if (own) {
          const key = `${own.kind}-${own.date}`;
          if (!seen().includes(key)) setParty({ ...own, key });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const burst = useBurst(board?.today?.find((ev) => ev.kind === 'festival'), board?.from);
  if (!board) return null;
  const festivals = [...board.today, ...board.coming].filter((ev) => ev.kind === 'festival' && ev.in_days <= 1);
  const people = [...board.today, ...board.coming].filter((ev) => ev.kind !== 'festival' && ev.in_days <= COLLEAGUE_DAYS);
  const later = board.coming.filter((ev) => ev.kind === 'festival' && ev.in_days > 1).slice(0, 4);
  // One list in date order - a festival in a week sits where its date says.
  const list = [...people, ...later].sort((a, b) => a.date.localeCompare(b.date));
  if (!festivals.length && !people.length && !later.length && !party) return null;
  const first = String(name || '').trim().split(/\s+/)[0] || '';

  const close = () => {
    markSeen(party.key);
    setParty(null);
  };

  return (
    <>
      {burst && !party && <FestiveSky ev={burst} count={40} full />}
      {party && (
        <div className="modal-backdrop celebrate-backdrop" onClick={close}>
          <div className="confetti" aria-hidden="true">
            {PIECES.map((p, i) => (
              <i
                key={i}
                style={{ left: `${p.left}%`, animationDelay: `${p.delay}s`, background: p.colour, transform: `rotate(${p.tilt}deg)` }}
              />
            ))}
          </div>
          <div className="modal celebrate" role="dialog" aria-label="Celebration" onClick={(e) => e.stopPropagation()}>
            <div className="celebrate-burst" aria-hidden="true">{party.kind === 'birthday' ? '🎂' : '🎉'}</div>
            {party.kind === 'birthday' ? (
              <>
                <h2>Happy birthday{first ? `, ${first}` : ''}!</h2>
                <p className="celebrate-lead">Wishing you a wonderful year ahead, full of health, happiness and success.</p>
              </>
            ) : (
              <>
                <h2>Happy work anniversary{first ? `, ${first}` : ''}!</h2>
                <p className="celebrate-lead">
                  {party.years} year{party.years === 1 ? '' : 's'} with us today. Thank you for your hard work.
                </p>
              </>
            )}
            <button className="primary" onClick={close}>Thank you</button>
          </div>
        </div>
      )}

      {festivals.map((ev) => (
        <div key={`f${ev.name}${ev.date}`} className="fest-today festival my-fest">
          <FestiveSky ev={ev} count={16} />
          <span className="fest-emoji" aria-hidden="true">{ev.emoji}</span>
          <div className="fest-body">
            <strong>{ev.in_days === 0 ? `${ev.greeting}!` : `${ev.greeting} - tomorrow`}</strong>
            <span>{ev.line}</span>
            {ev.off_for_you && <span className="muted small">It is a holiday for you.</span>}
          </div>
        </div>
      ))}

      {list.length > 0 && (
        <section className="card my-fest-card">
          <div className="row">
            <h3>Celebrations</h3>
          </div>
          <ul className="fest-list">
            {list.map((ev) => (
              <li key={`${ev.kind}${ev.date}${ev.name}`} className={ev.kind}>
                <span className="fest-date">{shortDate(ev.date)}</span>
                <span className="fest-when muted small">{whenWords(ev.in_days)}</span>
                <span className="fest-what">{ev.self ? selfTitle(ev) : eventTitle(ev)}</span>
                <span className="fest-note muted small">
                  {ev.kind === 'festival' ? (ev.off_for_you ? 'holiday for you' : '') : ev.self ? 'you' : ev.kind === 'joined' ? ev.department : ev.designation || ev.department}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
