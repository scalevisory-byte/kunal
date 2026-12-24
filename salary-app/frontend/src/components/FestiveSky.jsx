import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { skyFor } from '../../../shared/celebrations.js';

/*
 * THINGS THAT MOVE behind a celebration - snow, diyas, kites, balloons.
 *
 * CSS only, nothing loaded from anywhere. The pieces are placed by arithmetic,
 * not Math.random, so a re-render never makes them jump. It sits behind the
 * words (pointer-events none), and anybody who has asked their device for less
 * motion gets it standing still.
 *
 * `full` covers the whole window for a few seconds - the once-a-day burst.
 */
export default function FestiveSky({ ev, count = 16, full = false }) {
  const sky = skyFor(ev);
  const items = Array.from({ length: count }, (_, i) => {
    const emoji = i % 3 !== 2;
    return {
      i,
      emoji,
      text: emoji ? sky.pieces[i % sky.pieces.length] : '',
      colour: sky.colours[i % sky.colours.length],
      left: (i * 37 + 11) % 100,
      delay: ((i * 7) % 23) / (full ? 5 : 3),
      dur: (full ? 3 : 6) + ((i * 5) % 7) * (full ? 0.3 : 0.6),
      size: 0.9 + ((i * 3) % 5) * 0.18,
      tilt: (i * 47) % 360,
    };
  });
  const sky_ = (
    <div className={`fest-sky ${sky.motion}${full ? ' full' : ''}`} aria-hidden="true">
      {items.map((p) => (
        <i
          key={p.i}
          className={p.emoji ? 'em' : 'bit'}
          style={{
            left: `${p.left}%`,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.dur}s`,
            fontSize: p.emoji ? `${p.size}rem` : undefined,
            background: p.emoji ? undefined : p.colour,
            '--tilt': `${p.tilt}deg`,
          }}
        >
          {p.text}
        </i>
      ))}
    </div>
  );
  // A card can carry a filter, which would make "fixed" mean "inside the card".
  return full && typeof document !== 'undefined' ? createPortal(sky_, document.body) : sky_;
}

const BURST_KEY = 'salary-app-fest-burst-v1';

/**
 * The once-a-day shower across the whole window on a festival day: the event
 * for about seven seconds after the first look of the day on this device, then
 * null. A private window may see it twice, which is no hardship.
 */
export function useBurst(ev, day) {
  const key = ev && day ? `${day}|${ev.name}` : '';
  const [on, setOn] = useState(null);
  useEffect(() => {
    if (!key) return undefined;
    try {
      if (localStorage.getItem(BURST_KEY) === key) return undefined;
      localStorage.setItem(BURST_KEY, key);
    } catch {
      /* no storage: show it anyway */
    }
    setOn(ev);
    const t = setTimeout(() => setOn(null), 7000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return on;
}
