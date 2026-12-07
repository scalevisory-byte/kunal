import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import multer from 'multer';
import { config } from './config.js';
import { db } from './db.js';
import { log } from './logger.js';
import { isoPlusDays, todayIso } from '../../shared/today.js';

/*
 * THE PHOTOGRAPH TAKEN WITH A PHONE PUNCH (v2.58.0).
 *
 * Dinesh, opening a second branch: "MOBILE SE PHOTO KHICH K PUNHC KARE TO",
 * then "BINA PHOTO PUNCH NA HO". A location says where a phone was; a face
 * says whose hand it was in. Neither is proof on its own, and the app does
 * NOT try to recognise the face - a wrong match would cost somebody a day's
 * pay. The photo is evidence the office can open, beside the photo on the
 * person's own record.
 *
 * Same shape as every other file this app keeps: on disk under DATA_DIR, a
 * generated name in the row, the uploaded file name thrown away, and never
 * the path in anything a browser receives.
 */

export const punchPhotoDir = path.join(config.dataDir, 'punch-photos');
fs.mkdirSync(punchPhotoDir, { recursive: true });

/* A selfie from the phone's own camera, shrunk in the browser, is 20-60 KB.
   Three megabytes is room for a phone that would not shrink it. */
const MAX_BYTES = 3 * 1024 * 1024;

/**
 * What the bytes actually are, read off the bytes. The browser's word for
 * the type is user input; a file that says image/jpeg and is not one must not
 * be stored and later served as one.
 */
export function imageKind(buffer) {
  if (!buffer || buffer.length < 12) return '';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return '.jpg';
  if (buffer.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (buffer.slice(0, 4).toString('ascii') === 'RIFF' && buffer.slice(8, 12).toString('ascii') === 'WEBP') return '.webp';
  return '';
}

const TYPES = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

const reader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 20 },
}).single('photo');

/**
 * Read a multipart punch if it is one; a JSON punch passes straight through,
 * so the older callers and the punch link's form keep working - whether a
 * photo is REQUIRED is decided by `recordPunch`, not by how the body arrived.
 */
export function readPunchPhoto(req, res, next) {
  reader(req, res, (err) => {
    if (!err) return next();
    res.status(400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'That photo is too large - take it again.' : 'The photo could not be read.',
    });
  });
}

/** Write the photo, or say why not. Returns { name } or { error }. */
export function savePunchPhoto(file) {
  if (!file?.buffer?.length) return { name: null };
  const ext = imageKind(file.buffer);
  if (!ext) return { error: 'That is not a photograph. Take the picture with the camera on this page.' };
  const name = `punch-${Date.now().toString(36)}-${crypto.randomBytes(5).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(punchPhotoDir, name), file.buffer);
  return { name };
}

/** A name read from the database, turned into a path - only ever inside the folder. */
export function punchPhotoFile(name) {
  if (!name || !/^punch-[a-z0-9]+-[a-f0-9]{10}\.(jpg|png|webp)$/.test(name)) return null;
  const full = path.join(punchPhotoDir, name);
  return fs.existsSync(full) ? { path: full, type: TYPES[path.extname(name)] || 'application/octet-stream' } : null;
}

export function dropPunchPhoto(name) {
  const file = punchPhotoFile(name);
  if (!file) return;
  try {
    fs.unlinkSync(file.path);
  } catch {
    /* already gone */
  }
}

/**
 * OLD PHOTOS GO; THE PUNCH STAYS.
 *
 * Eighty people punching twice a day is some fifty thousand photographs a
 * year. A face is personal data and nobody needs last year's, so after
 * `keepDays` the file is removed and the row's `photo` set back to null -
 * the punch itself, its time and its place, are attendance and are never
 * touched. Run at most once a day, from the punch route.
 */
let lastPrune = '';
export function prunePunchPhotos({ keepDays = 90, today = todayIso(), force = false } = {}) {
  if (!force && lastPrune === today) return 0;
  lastPrune = today;
  const before = isoPlusDays(-Math.max(1, Number(keepDays) || 90), new Date(`${today}T12:00:00`));
  const rows = db.prepare(`SELECT id, photo FROM punch_events WHERE photo IS NOT NULL AND day < ?`).all(before);
  const clear = db.prepare(`UPDATE punch_events SET photo = NULL WHERE id = ?`);
  for (const row of rows) {
    dropPunchPhoto(row.photo);
    clear.run(row.id);
  }
  if (rows.length) log.info(`Removed ${rows.length} punch photographs older than ${keepDays} days.`);
  return rows.length;
}
