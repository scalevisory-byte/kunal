/**
 * A sticker scanned with a phone, and the sheet of stickers.
 *
 * THE QR CARRIES A SIGNED LINK: /a/<code>?k=<ten characters>. The ten
 * characters are an HMAC of the code under a secret generated once and kept in
 * the database (not LINK_SECRET, which may be unset or changed - a sticker on
 * a laptop lid has to keep working for years). That is what lets somebody who
 * is NOT signed in see the little the public level shows, without making the
 * register something anybody can read by typing BPL-ASSETS-000001, 000002...
 * A sticker printed before this carried no key; it still opens the asset for
 * anybody signed in, and asks a stranger to sign in.
 *
 * Nothing confidential is in the link: the code is printed beside it anyway.
 */
import crypto from 'node:crypto';
import { db, getSetting, setSetting } from './db.js';
import { assetHistory, getAsset, getAssetByCode, listServices } from './people.js';
import { transfersForAsset } from './assetTransfers.js';
import { actorOf, wideOpen } from './auth.js';
import { may } from '../../shared/rights.js';
import { fullView, publicView, staffView } from '../../shared/assetScan.js';
import { normaliseStickerSettings, stickerSize } from '../../shared/assetSticker.js';

function scanSecret() {
  const row = db.prepare(`SELECT value FROM app_settings WHERE key = 'asset_qr_secret'`).get();
  if (row?.value) return row.value;
  const made = crypto.randomBytes(32).toString('hex');
  db.prepare(`INSERT OR IGNORE INTO app_settings (key, value) VALUES ('asset_qr_secret', ?)`).run(made);
  return db.prepare(`SELECT value FROM app_settings WHERE key = 'asset_qr_secret'`).get().value;
}

const norm = (code) => String(code || '').trim().toUpperCase();

/** The key printed into one asset's QR. Same code, same key, for ever. */
export const assetScanKey = (code) =>
  crypto.createHmac('sha256', scanSecret()).update(`asset-qr:${norm(code)}`).digest('base64url').slice(0, 10);

export function assetKeyValid(code, key) {
  const want = Buffer.from(assetScanKey(code));
  const got = Buffer.from(String(key || ''));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

/** The link a sticker carries. `base` is the public address, without a slash. */
export const assetScanLink = (base, code) =>
  `${String(base || '').replace(/\/$/, '')}/a/${encodeURIComponent(code)}?k=${assetScanKey(code)}`;

/**
 * An asset's timeline: handovers, services, stock takes, changes AND branch
 * moves. The office's History tab and the scan page read this one function, so
 * the two cannot tell a different story about the same laptop.
 */
export function assetTimeline(id) {
  const found = assetHistory(Number(id));
  if (!found) return null;
  const moves = transfersForAsset(Number(id)).map((t) => ({
    on: t.transfer_on,
    what: t.cancelled_on ? 'Transfer cancelled' : 'Moved branch',
    detail: `${t.number}: ${[t.from_branch_name, t.from_location].filter(Boolean).join(' / ') || 'not said'} → ${[t.to_branch_name, t.to_location].filter(Boolean).join(' / ')}${t.received_on ? `, received by ${t.received_by} on ${t.received_on}` : ', in transit'}`,
    by: t.sent_by || t.created_by || null,
  }));
  if (moves.length && Array.isArray(found.events)) {
    found.events = [...found.events, ...moves].sort((a, b) => String(a.on || '').localeCompare(String(b.on || '')));
  }
  return found;
}

/** Who is asking, as one of the three levels. */
export function scanLevel(actor) {
  if (!actor) return 'public';
  if (actor.role === 'employee') return 'staff';
  const reads = Array.isArray(actor.abilities) && actor.abilities.includes('read');
  return reads && may(actor, 'assets') ? 'full' : 'staff';
}

/**
 * GET /api/scan/asset/:code?k=
 *
 * Public by design (a stranger holding the sticker gets the public level), so
 * it sits outside the office's routers and works the level out itself.
 */
export function scanRoute(req, res) {
  let actor = actorOf(req);
  if (!actor && wideOpen()) actor = { role: 'admin', abilities: ['read'], areas: [] };
  const level = scanLevel(actor);
  const code = String(req.params.code || '').slice(0, 120);
  res.set('Cache-Control', 'no-store');

  if (level === 'public') {
    // Without the sticker's own key a stranger learns nothing - not even
    // whether the code exists, so the register cannot be read by guessing.
    if (!assetKeyValid(code, req.query.k)) {
      return res.json({ level: 'signin', code, message: 'Sign in to see this asset.' });
    }
    const asset = getAssetByCode(code);
    if (!asset) return res.status(404).json({ level, error: 'This asset is no longer on the register.' });
    return res.json({ level, asset: publicView(asset) });
  }

  const asset = getAssetByCode(code);
  if (!asset) return res.status(404).json({ level, error: `Nothing on the register has the code ${code}.` });
  const services = listServices({ asset_id: asset.id });
  if (level === 'staff') return res.json({ level, asset: staffView(asset, { services }) });

  const disposals = db
    .prepare(`SELECT * FROM asset_disposals WHERE asset_id = ? ORDER BY created_at DESC, id DESC`)
    .all(asset.id);
  const events = assetTimeline(asset.id)?.events || [];
  return res.json({ level, asset: fullView(getAsset(asset.id), { services, events, disposals }) });
}

/* ---------------- the sticker sheet's settings ---------------- */

/* Each size has its own saved settings - two label papers, two sets of numbers. */
const settingKey = (size) => (stickerSize(size) === 'small' ? 'asset_stickers_small' : 'asset_stickers');

export const stickerSettings = (size) =>
  normaliseStickerSettings(getSetting(settingKey(size), {}) || {}, stickerSize(size));

export const saveStickerSettings = (input, by, size) =>
  normaliseStickerSettings(
    setSetting(settingKey(size), normaliseStickerSettings(input, stickerSize(size)), by),
    stickerSize(size)
  );
