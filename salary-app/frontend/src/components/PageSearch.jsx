import { useEffect, useState } from 'react';

/**
 * A search box for every tab - Dinesh: "sare tab me search ka option do".
 *
 * Many screens already had their own (Employees, Attendance, the asset
 * register, Reports…), and many did not: the People panels (reviews, claims,
 * disciplinary, helpdesk, exits, the activity log), most of Leave and Hiring,
 * Loans, Front office, Admin. Writing a box into each of those thirty-odd
 * lists one by one is thirty chances to forget one, and the next screen built
 * would not have one either.
 *
 * So ONE box, in the same place on every tab - the navy bar - that narrows
 * the rows of whatever lists are on the screen below it. It looks at what is
 * on screen: a table's body rows, plus anything marked `data-search-row`.
 *
 * EXACTLY ONE SEARCH BOX PER SCREEN. Where the screen already leads with its
 * own search, this one steps aside: two boxes that disagree about what is
 * being searched is worse than either. That also keeps it off the paginated
 * lists (the asset register, the staff directory, the roll call), which all
 * have their own search - narrowing only the page on screen would read as
 * "nobody else matches" when they are on page three.
 *
 * It hides and shows rows; it never changes, saves or totals anything. A
 * table's own footer total stays the whole list's, which is why the count of
 * what is showing is printed beside the box.
 */
const ROWS = 'tbody > tr, [data-search-row]';
// A screen's own search box. Ours is excluded by living outside the scope.
//
// A box marked data-page-search="own" is a screen's own search whatever its
// wording (the roll call's). A box marked data-page-search="partial" searches only part of its screen -
// People's narrows the staff directory, not the reviews, claims or tickets
// below it - so it does not make this one step aside.
const OWN = ['input[type="search"]', 'input[placeholder*="earch" i]', 'input[placeholder^="Find" i]']
  .map((sel) => `${sel}:not([data-page-search="partial"])`)
  .concat('[data-page-search="own"]')
  .join(', ');

const textOf = (row) => {
  let text = row.textContent || '';
  for (const el of row.querySelectorAll('input, textarea')) text += ` ${el.value || ''}`;
  for (const el of row.querySelectorAll('select')) text += ` ${el.selectedOptions?.[0]?.textContent || ''}`;
  return text.toLowerCase();
};

export default function PageSearch({ scopeRef, resetKey }) {
  const [query, setQuery] = useState('');
  const [own, setOwn] = useState(false);
  const [count, setCount] = useState(null);

  // A new tab starts unfiltered: a search typed on Loans must not hide
  // half of People.
  useEffect(() => setQuery(''), [resetKey]);

  useEffect(() => {
    const root = scopeRef.current;
    if (!root) return undefined;
    let raf = 0;
    const run = () => {
      raf = 0;
      const hasOwn = Boolean(root.querySelector(OWN));
      const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
      const active = words.length > 0 && !hasOwn;
      let shown = 0;
      let total = 0;
      for (const row of root.querySelectorAll(ROWS)) {
        if (row.closest('thead, tfoot')) continue;
        const hide = active && !words.every((w) => textOf(row).includes(w));
        if (row.hidden !== hide) row.hidden = hide;
        total += 1;
        if (!hide) shown += 1;
      }
      setOwn(hasOwn);
      setCount((was) => {
        const next = active ? { shown, total } : null;
        return was && next && was.shown === next.shown && was.total === next.total ? was : next;
      });
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(run);
    };
    run();
    // Lists load after the tab opens, and reload after every save; the
    // filter has to follow them. Only row contents are watched, never the
    // `hidden` attribute this sets, so it cannot chase its own tail.
    const watch = new MutationObserver(schedule);
    watch.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
      watch.disconnect();
      if (raf) cancelAnimationFrame(raf);
      for (const row of root.querySelectorAll(ROWS)) if (row.hidden) row.hidden = false;
    };
  }, [query, scopeRef, resetKey]);

  if (own) return null;
  return (
    <span className="page-search">
      <input
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search this page"
        aria-label="Search this page"
        onKeyDown={(e) => {
          if (e.key === 'Escape') setQuery('');
        }}
      />
      {query ? (
        <button type="button" className="ps-clear" onClick={() => setQuery('')} aria-label="Clear the search">
          ×
        </button>
      ) : null}
      {count ? (
        <span className={`ps-count${count.shown ? '' : ' none'}`}>
          {count.shown ? `${count.shown} of ${count.total}` : 'nothing matches'}
        </span>
      ) : null}
    </span>
  );
}
