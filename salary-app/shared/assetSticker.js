/**
 * THE ASSET STICKER - a slim horizontal strip, and an A4 sheet of them.
 *
 * Asked for as 70 x 30 mm: the company small, the code biggest, what the thing
 * is, the serial, and a QR on the right. Everything here is sized in
 * millimetres and the sheet is laid out as real A4 pages (`@page` margin 0,
 * each page its own 210 x 297 mm box), so what the printer puts on paper is the
 * size the settings say - nothing is left to the browser's own page margins,
 * which is what made the old sheet a different size on every printer.
 *
 * The QR library is handed in (`qr`), exactly as in qr.js, so this stays
 * dependency-free and the server and the single-file build print the same
 * sticker. WHAT the QR carries is the caller's business (`linkFor`): on the
 * server a signed link to /a/<code>, in the single file the bare code - there
 * is no address there for a phone to open.
 */
import { qrModules, qrSvg } from './qr.js';
import { scanCategory } from './assetScan.js';

export const A4 = Object.freeze({ width: 210, height: 297 });

export const STICKER_DEFAULTS = Object.freeze({
  width: 70,
  height: 30,
  columns: 2,
  gap_x: 6,
  gap_y: 4,
  margin: 10,
  qr: 24,
  cut_lines: true,
});

/*
 * TWO SIZES, each with its own saved settings, because an office has two
 * label papers: the 70 x 30 strip for a desktop or a chair, and a small one
 * for a mouse, a charger or a remote (Dinesh: "small size asset k liye jese
 * mouse?"). The small one is the same design - QR on the right, code biggest -
 * and simply carries fewer lines, worked out by the same fit check.
 */
export const STICKER_SIZES = Object.freeze({
  standard: Object.freeze({ ...STICKER_DEFAULTS }),
  small: Object.freeze({ width: 45, height: 18, columns: 4, gap_x: 4, gap_y: 4, margin: 8, qr: 15, cut_lines: true }),
});
export const STICKER_SIZE_LABELS = {
  standard: 'Standard 70 × 30 mm',
  small: 'Small 45 × 18 mm — mouse, charger, remote',
};
export const stickerSize = (size) => (size === 'small' ? 'small' : 'standard');
export const sizeDefaults = (size) => STICKER_SIZES[stickerSize(size)];

/* [min, max] in millimetres; columns is a count. */
const LIMITS = {
  width: [30, 200],
  height: [15, 120],
  columns: [1, 6],
  gap_x: [0, 30],
  gap_y: [0, 30],
  margin: [0, 30],
  qr: [10, 60],
};

const clamp = (v, [lo, hi], fallback) => {
  const n = Number(v);
  if (v === '' || v === null || v === undefined || !Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
};

/** Whatever came in, as settings that can be laid out. Never throws. */
export function normaliseStickerSettings(input = {}, size = 'standard') {
  const src = input && typeof input === 'object' ? input : {};
  const base = sizeDefaults(size);
  const out = {};
  for (const [key, range] of Object.entries(LIMITS)) {
    const v = clamp(src[key], range, base[key]);
    // Half a millimetre is as fine as anybody measures a label sheet.
    out[key] = key === 'columns' ? Math.round(v) : Math.round(v * 2) / 2;
  }
  const cut = src.cut_lines;
  out.cut_lines = !(cut === false || cut === 'false' || cut === 0 || cut === '0');
  return out;
}

/**
 * How the stickers sit on a page, and what is wrong with the settings - said
 * in words, because "does not fit" without the arithmetic sends somebody
 * measuring the sheet again.
 */
export function stickerLayout(input) {
  const s = normaliseStickerSettings(input);
  const usedWidth = s.columns * s.width + (s.columns - 1) * s.gap_x + 2 * s.margin;
  const rows = Math.max(0, Math.floor((A4.height - 2 * s.margin + s.gap_y) / (s.height + s.gap_y)));
  const fitColumns = Math.max(0, Math.floor((A4.width - 2 * s.margin + s.gap_x) / (s.width + s.gap_x)));
  const problems = [];
  if (usedWidth > A4.width + 0.01) {
    problems.push(
      `${s.columns} across take ${usedWidth} mm and A4 is ${A4.width} mm wide` +
        (fitColumns > 0 ? ` — ${fitColumns} column${fitColumns === 1 ? '' : 's'} fit, or narrow the sticker, the gap or the margin.` : ' — narrow the sticker or the margin.')
    );
  }
  if (rows < 1) problems.push(`a ${s.height} mm sticker does not fit between ${s.margin} mm margins on A4.`);
  const qrRoom = s.height - 3;
  if (s.qr > qrRoom) problems.push(`the QR (${s.qr} mm) is taller than the sticker leaves room for (${qrRoom} mm).`);
  const textRoom = s.width - s.qr - 5;
  if (textRoom < 22) problems.push(`the QR leaves only ${textRoom} mm for the writing — make the QR smaller or the sticker wider.`);
  return {
    settings: s,
    columns: s.columns,
    rows,
    per_page: problems.length ? 0 : s.columns * rows,
    used_width: usedWidth,
    fit_columns: fitColumns,
    problems,
  };
}

/** How many A4 pages a number of stickers takes. */
export function pagesFor(count, input) {
  const { per_page: perPage } = stickerLayout(input);
  return perPage ? Math.ceil(Math.max(0, count) / perPage) : 0;
}

/** What the thing is called on the sticker: the name somebody gave it, else its kind. */
export const stickerName = (asset = {}) => String(asset.label || asset.kind || '').trim();

const esc = (v) =>
  String(v ?? '').replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&#39;', '"': '&quot;' }[c]));

const PT_MM = 0.3528;

/**
 * One sticker's inner HTML.
 *
 * The code is the biggest thing on it and is sized to the room actually left
 * beside the QR, so BPL-ASSETS-000023 never runs under the code or gets cut.
 */
/** A stored date as DD-MM-YYYY; anything that is not a date is left as it was typed. */
export function stickerDate(value) {
  const v = String(value || '').trim();
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return iso ? `${iso[3]}-${iso[2]}-${iso[1]}` : v;
}

const clean = (v) => String(v ?? '').trim();

/**
 * The detail rows under the name, highest priority first, each a list of
 * [label, value] pairs. A pair with no value is left off, and a row with no
 * pairs left is left off - a sticker never prints "Dept —".
 *
 * Everything is read off the asset row as the register holds it NOW: the
 * department and location typed on the asset, the person it is issued to and
 * not yet back from, the purchase date on the bill. Nobody holding it reads
 * "Unassigned" - never the last person who had it.
 */
export function stickerLines(asset = {}, { category = '' } = {}) {
  const held = asset.employee_id && !asset.returned_on;
  const place = [asset.location, asset.floor_room].map(clean).filter(Boolean).join(', ');
  const make = [asset.brand, asset.model].map(clean).filter(Boolean).join(' ');
  const rows = [
    [['', clean(category)], ['', make]],
    [['S/N', clean(asset.identifier)], ['Dept', clean(asset.department)]],
    [['Staff', held ? clean(asset.employee_name) || 'Unassigned' : 'Unassigned']],
    [['Loc', place]],
    [['Bought', stickerDate(asset.purchase_date)]],
  ];
  return rows.map((row) => row.filter(([, value]) => value)).filter((row) => row.length);
}

/* Line heights, in mm, for the fit check: points x 0.3528 x line-height, plus the gap. */
const rowMm = (pt) => pt * PT_MM * 1.18 + 0.25;

/**
 * One sticker's inner HTML.
 *
 * The code is the biggest thing on it and is sized to the room actually left
 * beside the QR, so BPL-ASSETS-000023 never runs under the code or gets cut.
 * Every row is ONE line that ends in an ellipsis rather than wrapping, and the
 * rows are counted against the sticker's height before they are written - a
 * sticker set smaller than 30 mm drops its lowest rows, it never prints them
 * on top of each other.
 */
export function stickerCell(asset, { qr, link, settings, company = '', category = '' } = {}) {
  const s = normaliseStickerSettings(settings);
  const code = String(asset?.code || '');
  const text = link || code;
  let svg = '';
  if (text && typeof qr === 'function') {
    /*
     * The setting is the printed square INCLUDING the quiet zone - that is
     * what somebody measures with a ruler - so the code itself is the share of
     * it that is not quiet zone (four modules a side, which qr.js insists on).
     */
    const n = qrModules(text, { qr, ecc: 'M' });
    svg = qrSvg(text, { qr, sizeMm: (s.qr * n) / (n + 8), ecc: 'M' }) || '';
  }
  const scale = Math.min(1.2, Math.max(0.6, s.height / 30));
  /*
   * The writing's real width is the sticker less its padding (4 mm), the gap
   * (1.5 mm) and the QR - and a little held back, because a printer's
   * monospace is not always exactly 0.6 em a letter. Measured in a browser:
   * without the margin the code ran a hair past its box on every sticker.
   */
  const textMm = Math.max(10, s.width - s.qr - 6);
  /* Floors, because under about 4.5 pt a thermal or office laser prints a smudge:
     a smaller sticker loses its lowest rows, it does not shrink them unreadable. */
  const coPt = Math.max(4.4, 5 * scale);
  const namePt = Math.max(5.8, 6.8 * scale);
  const rowPt = Math.max(4.6, 5.3 * scale);
  const codePt = Math.max(6, Math.min(11.5 * scale, textMm / (Math.max(code.length, 8) * 0.63 * PT_MM)));
  const owner = clean(asset?.company_name || company);
  const name = stickerName(asset);

  /*
   * What fits. The code always; then, in order of what matters on a small
   * sticker, the name, the detail rows and last the company - a mouse needs to
   * say what it is and whose it is more than whose books it is in. Then they
   * are written in reading order. Nothing is ever squeezed on top of anything.
   */
  let room = s.height - 3 - rowMm(codePt);
  const take = (mm) => {
    if (room < mm) return false;
    room -= mm;
    return true;
  };
  const showName = Boolean(name) && take(rowMm(namePt));
  // A full-size sticker always names the company; a small one only if room is left.
  const full = s.height >= 25;
  let ownerShown = full && Boolean(owner) && take(rowMm(coPt));
  const rows = [];
  for (const row of stickerLines(asset || {}, { category })) {
    if (!take(rowMm(rowPt))) break;
    rows.push(row);
  }
  if (!full && owner) ownerShown = take(rowMm(coPt));

  /*
   * When a row is too long, the LONG value gives way. A short category or
   * serial cut to "Com…" or "AC…" is useless, while "Customer Service and
   * Ticke…" is still the department - so a value of up to 20 letters that
   * starts a row is kept whole and only what follows it shrinks.
   */
  const pair = ([label, value], at) =>
    `<span class="stk-v${at === 0 && value.length <= 20 ? ' keep' : ''}">${label ? `<i>${esc(label)}</i> ` : ''}${esc(value)}</span>`;
  return (
    `<div class="stk-text">` +
    (ownerShown ? `<div class="stk-co" style="font-size:${coPt.toFixed(2)}pt">${esc(owner)}</div>` : '') +
    `<div class="stk-code" style="font-size:${codePt.toFixed(2)}pt">${esc(code)}</div>` +
    (showName ? `<div class="stk-name" style="font-size:${namePt.toFixed(2)}pt">${esc(name)}</div>` : '') +
    rows
      .map((row) => `<div class="stk-row" style="font-size:${rowPt.toFixed(2)}pt">${row.map(pair).join('<b class="stk-sep">·</b>')}</div>`)
      .join('') +
    `</div>` +
    `<div class="stk-qr" style="width:${s.qr}mm;height:${s.qr}mm">${svg}</div>`
  );
}

/**
 * The sheet: real A4 pages, filled row by row, no blank page at the end.
 *
 * `linkFor(asset)` is what each QR carries. Stickers without a code are left
 * out and counted - an asset with no code has nothing to scan.
 */
export function stickerSheet(assets = [], { qr, settings, linkFor, categoryOf = scanCategory, company = '', title = 'Asset stickers' } = {}) {
  const layout = stickerLayout(settings);
  const s = layout.settings;
  // In code order, so the sheet reads 000001, 000002... and a missing one is easy to spot.
  const coded = assets
    .filter((a) => a && a.code)
    .sort((a, b) => String(a.code).localeCompare(String(b.code), 'en', { numeric: true }));
  const perPage = layout.per_page || 1;
  const pages = [];
  for (let at = 0; at < coded.length; at += perPage) pages.push(coded.slice(at, at + perPage));

  const body = pages
    .map(
      (page) =>
        `<section class="page">` +
        page
          .map((a) => `<div class="stk">${stickerCell(a, { qr, settings: s, company, category: categoryOf ? categoryOf(a) : '', link: linkFor ? linkFor(a) : a.code })}</div>`)
          .join('') +
        `</section>`
    )
    .join('');

  const cut = s.cut_lines ? `outline: 0.15mm dashed #9a9a9a; outline-offset: 0;` : '';

  return (
    `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>
      @page { size: A4 portrait; margin: 0; }
      html, body { margin: 0; padding: 0; }
      body { font-family: Arial, 'Helvetica Neue', Helvetica, sans-serif; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      .page {
        box-sizing: border-box; width: ${A4.width}mm; height: ${A4.height}mm; padding: ${s.margin}mm;
        display: grid; grid-template-columns: repeat(${s.columns}, ${s.width}mm);
        grid-auto-rows: ${s.height}mm; column-gap: ${s.gap_x}mm; row-gap: ${s.gap_y}mm;
        align-content: start; justify-content: center; overflow: hidden; break-after: page; page-break-after: always; background: #fff;
      }
      .page:last-child { break-after: auto; page-break-after: auto; }
      .stk {
        box-sizing: border-box; width: ${s.width}mm; height: ${s.height}mm; overflow: hidden;
        display: flex; align-items: center; gap: 1.5mm; padding: 1.5mm 1.5mm 1.5mm 2.5mm; ${cut}
      }
      .stk-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; justify-content: center; gap: 0.25mm; line-height: 1.18; }
      .stk-text > div { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .stk-co { text-transform: uppercase; letter-spacing: 0.04em; }
      .stk-code { font-family: 'Courier New', Courier, monospace; font-weight: 700; line-height: 1.05; text-overflow: clip; }
      .stk-name { font-weight: 700; }
      .stk-row { display: flex; align-items: baseline; gap: 0.8mm; }
      .stk-row .stk-v { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 0 1 auto; }
      .stk-row .stk-v.keep { flex-shrink: 0; }
      .stk-row i { font-style: normal; font-size: 0.86em; text-transform: uppercase; letter-spacing: 0.03em; }
      .stk-sep { font-weight: 400; flex: none; }
      .stk-qr { flex: 0 0 auto; display: flex; align-items: center; justify-content: center; }
      .stk-qr svg { width: 100%; height: 100%; display: block; }
      @media screen {
        body { background: #d9d9d6; padding: 6mm 0; }
        .page { margin: 0 auto 6mm; box-shadow: 0 1px 4px rgba(0,0,0,.25); }
      }
    </style></head><body>${body || '<p style="font:14px sans-serif;padding:20mm">Nothing to print — none of these has an asset code.</p>'}</body></html>`
  );
}
