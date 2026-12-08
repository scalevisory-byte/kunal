/**
 * The company name a letter falls back to when it has none of its own
 * (v2.65.0).
 *
 * Offer letters, relieving and experience letters, interview forms, visitor
 * passes and the front desk's month summary all name the company they come
 * from. When the record behind one carries no company, they used to print
 * "BOOKNFLY" - which on another client's install would put BOOKNFLY's name
 * on that client's letter. They now print the install's own brand company
 * (Admin -> Brand), which on BOOKNFLY's install IS "BOOKNFLY", so nothing
 * there changes.
 *
 * Held here rather than passed through every caller because the letters are
 * drawn in a dozen places; the server sets it when the brand is read or
 * saved, and the browser when it loads the brand.
 */
let name = '';

export function setFallbackCompany(value) {
  name = String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** The brand company, or a neutral phrase when even that is blank. */
export function fallbackCompany() {
  return name || 'the company';
}
