/**
 * What a scanned sticker says, as an asset code (v2.55.0).
 *
 * The QR sticker carries a LINK - https://…/asset/BPL-LAP-014 - so a phone
 * camera outside the app opens the asset; the barcode sticker carries the
 * code alone. The scanner reads both, and either way the answer is the code.
 */
export function codeFromScan(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  const m = s.match(/\/asset\/([^/?#\s]+)/i);
  if (m) {
    try {
      return decodeURIComponent(m[1]).trim();
    } catch {
      return m[1].trim();
    }
  }
  return s;
}
