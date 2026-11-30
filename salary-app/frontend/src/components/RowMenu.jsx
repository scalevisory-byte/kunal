import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * A three-dot menu for one row of a table.
 *
 * Positioned against the WINDOW, not the row: a dropdown inside a scrolling
 * table frame is cut off on the bottom rows. Esc, a click away, a scroll or a
 * resize closes it. Shared by Admin -> Logins and the Asset Register, so the
 * two do not grow two ideas of what a row menu is.
 *
 * items: [text, act, tone?, disabled?, title?] - a falsy entry is skipped.
 */
export default function RowMenu({ label, items }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btn = useRef(null);
  const list = useRef(null);

  useLayoutEffect(() => {
    if (!open || !btn.current) return;
    const r = btn.current.getBoundingClientRect();
    const h = list.current?.offsetHeight || 170;
    const below = r.bottom + 4 + h <= window.innerHeight;
    setPos({ top: below ? r.bottom + 4 : Math.max(8, r.top - 4 - h), right: Math.max(8, window.innerWidth - r.right) });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => {
      if (!btn.current?.contains(e.target) && !list.current?.contains(e.target)) setOpen(false);
    };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    const close = () => setOpen(false);
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={btn}
        type="button"
        className="ad-kebab"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        ⋯
      </button>
      {open && (
        <div
          ref={list}
          role="menu"
          className="ad-menu"
          style={pos ? { top: pos.top, right: pos.right } : { visibility: 'hidden' }}
        >
          {items.filter(Boolean).map(([text, act, tone, disabled, title]) => (
            <button
              key={text}
              role="menuitem"
              type="button"
              className={tone || undefined}
              disabled={Boolean(disabled)}
              title={title || undefined}
              onClick={() => {
                setOpen(false);
                act();
              }}
            >
              {text}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
