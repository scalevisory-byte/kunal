import { useSyncExternalStore } from 'react';
import { BOOKNFLY_BRAND, DEFAULT_BRAND, brandCompany, normaliseBrand, railTheme } from '../../shared/branding.js';
import { setFallbackCompany } from '../../shared/fallbackCompany.js';
import { STANDALONE } from './api.js';
import builtinLogo from './assets/booknfly.png';

/*
 * Whose name and logo the screens carry (shared/branding.js).
 *
 * One store, filled from /api/auth/state - which every screen asks before it
 * draws anything, and which answers before anybody has signed in, so the
 * sign-in page shows the right name. The single-file build is BOOKNFLY's own
 * copy and keeps its name; it has no server to ask.
 */
let current = STANDALONE ? { ...BOOKNFLY_BRAND } : { ...DEFAULT_BRAND };
const listeners = new Set();
// A letter drawn in the browser with no company of its own falls back to this.
setFallbackCompany(current.company);

/*
 * The rail's colours (v2.74.0) go onto the page as CSS variables, so the side
 * bar, the top bar and every highlight that already reads --navy / --gold
 * follow them. Nothing chosen = the variables are taken off again and the
 * stylesheet's own navy and gold stand.
 */
export function paintRail(brand) {
  try {
    const root = document.documentElement;
    let tag = document.getElementById('brand-colours');
    const theme = railTheme(brand);
    root.classList.toggle('rail-light', Boolean(theme?.railLight));
    root.classList.toggle('topbar-light', Boolean(theme?.topbarLight));
    if (!theme) {
      tag?.remove();
      return;
    }
    if (!tag) {
      tag = document.createElement('style');
      tag.id = 'brand-colours';
    }
    // Last in <head>, so it outranks the stylesheet's own :root at the same strength.
    document.head.appendChild(tag);
    const list = (vars) => Object.entries(vars).map(([k, v]) => `${k}: ${v};`).join(' ');
    const dark = Object.keys(theme.dark).length
      ? `@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { ${list(theme.dark)} } }
:root[data-theme='dark'] { ${list(theme.dark)} }`
      : '';
    tag.textContent = `:root { ${list(theme.vars)} }\n${dark}`;
  } catch {
    /* no document while testing */
  }
}

export function setBrand(stored) {
  if (STANDALONE || !stored) return;
  current = normaliseBrand(stored);
  setFallbackCompany(current.company);
  paintRail(current);
  try {
    document.title = current.name;
  } catch {
    /* no document while testing */
  }
  listeners.forEach((fn) => fn());
}

export const getBrand = () => current;

/*
 * The owner's own copy ('house') or a client's ('client'), from
 * /api/auth/state. A client is shown only the release notes written for
 * clients (shared/version.js, CLIENT_FROM). Until the server answers, assume a
 * client: showing the house history to a client is the mistake worth avoiding,
 * and the single file is only ever the house copy.
 */
let edition = STANDALONE ? 'house' : 'client';
export function setEdition(value) {
  if (STANDALONE) return;
  const next = value === 'house' ? 'house' : 'client';
  if (next === edition) return;
  edition = next;
  listeners.forEach((fn) => fn());
}
export const getEdition = () => edition;
export const useEdition = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => edition
  );

export const useBrand = () =>
  useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => current
  );

/** The picture to draw, or null - and then the screen shows the name alone. */
export const logoOf = (brand) => brand?.logo || (brand?.builtin_logo ? builtinLogo : null);

export const companyOf = (brand) => brandCompany(brand);

/** The line every printed report ends on. */
export const printFooter = () =>
  `${current.name} — the same records the salary sheet is paid from.`;

/** The company's name as text, for a heading: <h1><BrandName /></h1>. */
export function BrandName() {
  return companyOf(useBrand());
}

/*
 * Asked once at start-up. /api/auth/state answers before anybody has signed
 * in, so a candidate on a public test page sees the right company too.
 */
let loading = null;
export function loadBrand() {
  if (STANDALONE || loading) return loading;
  loading = fetch('/api/auth/state', { credentials: 'same-origin' })
    .then((r) => (r.ok ? r.json() : null))
    .then((body) => {
      if (body?.brand) setBrand(body.brand);
      if (body) setEdition(body.edition);
    })
    .catch(() => {});
  return loading;
}
