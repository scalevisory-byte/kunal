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
});

/* BOOKNFLY's own, exactly what the screens said before this release. */
export const BOOKNFLY_BRAND = Object.freeze({
  name: 'BOOKNFLY HRMS',
  company: 'BOOKNFLY',
  footer: 'Booknfly Group',
  tagline: 'Fly Beyond',
  logo: null,
  builtin_logo: true,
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
  };
}

/** The name a printed page or a public page signs off with. */
export const brandCompany = (brand) => clip(brand?.company, 80) || clip(brand?.name, 60) || DEFAULT_BRAND.name;
