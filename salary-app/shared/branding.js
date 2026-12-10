/*
 * WHOSE SOFTWARE THIS LOOKS LIKE (v2.60.0).
 *
 * Dinesh: "how can i sale to this multiple client" - and the first thing in
 * the way was that BOOKNFLY was written into the screens: the sign-in page,
 * the rail, the staff portal, the printed footers, the hiring pages. A second
 * client would sign in to somebody else's name.
 *
 * So the name, the logo and the footer are a SETTING, and the code carries a
 * neutral default. BOOKNFLY's install is not changed by any of this:
 * ensureBranding() in db.js stores BOOKNFLY_BRAND on a database that already
 * has months in it, so the sign-in page he sees tomorrow is the one he saw
 * today. Dinesh: "booknfly jo bana he usko wese hi rakhna".
 *
 * The logo is kept as a small data: URL inside the setting, not a file. It is
 * shown on the sign-in page to somebody not yet signed in, and a picture that
 * needs a session to fetch would be a broken image exactly there.
 */

export const DEFAULT_BRAND = Object.freeze({
  name: 'HRMS',
  company: '',
  footer: '',
  tagline: '',
  logo: null,
  builtin_logo: false,
  rail: null,
  accent: null,
});

/* BOOKNFLY's own, exactly what the screens said before this release. */
export const BOOKNFLY_BRAND = Object.freeze({
  name: 'BOOKNFLY HRMS',
  company: 'BOOKNFLY',
  footer: 'Booknfly Group',
  tagline: 'Fly Beyond',
  logo: null,
  builtin_logo: true,
  rail: null,
  accent: null,
});

/* A logo travels to every sign-in page as text, so it is kept small. */
export const MAX_BRAND_LOGO_BYTES = 300 * 1024;

const clip = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * What a data: URL really holds, read off its BYTES rather than the label it
 * claims. PNG, JPEG and WEBP only - an SVG can carry script, and this one is
 * drawn on the sign-in page.
 */
export function logoProblem(dataUrl) {
  if (dataUrl === null || dataUrl === undefined || dataUrl === '') return null;
  const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl));
  if (!m) return 'A logo must be a PNG, JPG or WEBP picture. SVG is not accepted.';
  const b64 = m[2];
  const bytes = Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
  if (bytes > MAX_BRAND_LOGO_BYTES) {
    return `That logo is ${Math.round(bytes / 1024)} KB. The limit is ${Math.round(MAX_BRAND_LOGO_BYTES / 1024)} KB, because it is sent to every sign-in page.`;
  }
  const head = decodeHead(b64);
  const kind = m[1];
  const ok =
    (kind === 'png' && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47) ||
    (kind === 'jpeg' && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) ||
    (kind === 'webp' && head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46 &&
      head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50);
  return ok ? null : 'That file is not the picture it says it is.';
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function decodeHead(b64) {
  const out = [];
  for (let i = 0; i + 3 < b64.length && out.length < 12; i += 4) {
    const n = [0, 1, 2, 3].map((k) => Math.max(0, B64.indexOf(b64[i + k])));
    out.push((n[0] << 2) | (n[1] >> 4), ((n[1] & 15) << 4) | (n[2] >> 2), ((n[2] & 3) << 6) | n[3]);
  }
  return out;
}

/** A stored brand, tidied. Nothing stored is the neutral default, not BOOKNFLY. */
export function normaliseBrand(stored) {
  if (!stored || typeof stored !== 'object') return { ...DEFAULT_BRAND };
  const logo = stored.logo && !logoProblem(stored.logo) ? String(stored.logo) : null;
  return {
    name: clip(stored.name, 60) || DEFAULT_BRAND.name,
    company: clip(stored.company, 80),
    footer: clip(stored.footer, 120),
    tagline: clip(stored.tagline, 60),
    logo,
    builtin_logo: !logo && stored.builtin_logo === true,
    rail: cleanHex(stored.rail),
    accent: cleanHex(stored.accent),
  };
}

/** The name a printed page or a public page signs off with. */
export const brandCompany = (brand) => clip(brand?.company, 80) || clip(brand?.name, 60) || DEFAULT_BRAND.name;

/*
 * THE RAIL'S COLOURS (v2.74.0) - "side bar k colour change karne ka option /
 * jisse logo k sath match ho sake kisi bhi company ka".
 *
 * Two colours: the rail (and the top bar, which is the same navy) and the
 * highlight on the tab you are on (the gold). Null is the built-in navy and
 * gold, so an install that never touches this - BOOKNFLY's - looks exactly as
 * it did.
 *
 * Every word on the rail is white. So a rail colour too light for white text
 * is DARKENED until it reads (4.5:1, the usual line for small text) rather
 * than refused: somebody matching a pale logo still gets their hue, and the
 * menu stays readable. The highlight carries its own text colour, dark or
 * white, whichever reads on it.
 */
export const RAIL_PRESETS = Object.freeze([
  { name: 'Navy (built in)', rail: null, accent: null },
  { name: 'Charcoal', rail: '#1f2933', accent: '#f5a524' },
  { name: 'Maroon', rail: '#5b1a24', accent: '#f2c14e' },
  { name: 'Forest', rail: '#173d2c', accent: '#8fd14f' },
  { name: 'Teal', rail: '#0f4c5c', accent: '#ffb347' },
  { name: 'Royal blue', rail: '#1d3a8a', accent: '#ffd23f' },
  { name: 'Purple', rail: '#3b1f5e', accent: '#f7b733' },
  { name: 'Brown', rail: '#4a2c17', accent: '#f0a04b' },
]);

export const BUILT_IN_RAIL = '#16264a';
export const BUILT_IN_ACCENT = '#f5a524';

/** '#abc' or '#aabbcc' (any case) as '#aabbcc'; anything else null. */
export function cleanHex(v) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(v ?? '').trim());
  if (!m) return null;
  const h = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return `#${h.toLowerCase()}`;
}

const toRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (rgb) => `#${rgb.map((n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0')).join('')}`;
const lin = (c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const luminance = (hex) => { const [r, g, b] = toRgb(hex); return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b); };
export const contrast = (a, b) => { const x = luminance(a); const y = luminance(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
/** Mix toward another colour by t (0..1). */
export const mix = (a, b, t) => { const x = toRgb(a); const y = toRgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };

/** The rail colour as it will be drawn: darkened, if need be, until white reads on it. */
export function readableRail(hex) {
  let c = cleanHex(hex);
  if (!c) return null;
  for (let i = 0; i < 40 && contrast(c, '#ffffff') < 4.5; i += 1) c = mix(c, '#000000', 0.06);
  return c;
}

/** Text on the highlight: dark on a light one, white on a dark one. */
export const inkOn = (hex) => (contrast(hex, '#1a1a1a') >= contrast(hex, '#ffffff') ? '#2a1c00' : '#ffffff');

/**
 * The CSS variables the screens are drawn with, or null for the built-in look.
 * --navy-2 (hover, the open tab's row) and --navy-line (hairlines) are worked
 * out from the rail so a single colour is all anybody chooses.
 */
export function railTheme(brand) {
  const rail = readableRail(brand?.rail);
  const accent = cleanHex(brand?.accent);
  if (!rail && !accent) return null;
  const r = rail || BUILT_IN_RAIL;
  const a = accent || BUILT_IN_ACCENT;
  return {
    '--navy': r,
    '--navy-2': mix(r, '#ffffff', 0.1),
    '--navy-line': mix(r, '#ffffff', 0.18),
    '--gold': a,
    '--gold-ink': inkOn(a),
  };
}

/**
 * The colour a logo is mostly made of, for "take it from the logo". Given the
 * picture's pixels (RGBA, as a canvas hands them over), it skips what is
 * nearly white, nearly black, grey or see-through - the background and the
 * lettering - and returns the commonest of what is left, or null when the logo
 * has no colour to speak of.
 */
export function logoColour(rgba) {
  const counts = new Map();
  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const [r, g, b, a] = [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
    if (a < 200) continue;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    if (max > 235 && min > 235) continue;
    if (max < 25) continue;
    if (max - min < 30) continue;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const c = counts.get(key) || { n: 0, r: 0, g: 0, b: 0 };
    c.n += 1; c.r += r; c.g += g; c.b += b;
    counts.set(key, c);
  }
  let best = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  if (!best || best.n < 20) return null;
  return toHex([best.r / best.n, best.g / best.n, best.b / best.n]);
}
