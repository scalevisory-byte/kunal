import { Router } from 'express';
import { dropPunchPhoto, prunePunchPhotos, readPunchPhoto, savePunchPhoto } from '../punchPhotos.js';
import { checkPin, enrolFace, identifyFace, kioskFromToken, kioskPeople, kioskPunch, touchKiosk } from '../kiosk.js';
import { branding, punchPhotoRule } from '../db.js';
import { log } from '../logger.js';
import { todayIso } from '../../../shared/today.js';

/*
 * THE SHARED PUNCH DEVICE'S OWN DOOR (v2.67.0).
 *
 * No login: the tablet at the gate is the office's own device, and the link
 * it was opened with IS its identity (see kiosk.js). What that link can do is
 * deliberately small - list the names it offers, check one person's PIN, and
 * file that person's punch with a photo. It cannot read a salary, a phone
 * number, a punch history beyond today's, or anybody it does not offer.
 */
export const kioskRouter = Router();

const device = (req, res) => {
  const kiosk = kioskFromToken(req.params.token);
  if (!kiosk) {
    res.status(403).json({ error: 'This punch device is not set up any more. Ask the office for a new link.' });
    return null;
  }
  touchKiosk(kiosk, req.ip);
  return kiosk;
};

/* Per device and per route, the punch link's lesson: one counter shared
   across routes lets the busiest starve the others. A morning rush is
   eighty people in ten minutes, so the limits are per minute and generous;
   guessing a PIN is stopped by the per-person lock-out, not by these. */
const hits = new Map();
const limit = (max, bucket) => (req, res, next) => {
  const key = `${req.params.token}:${bucket}:${Math.floor(Date.now() / 60000)}`;
  const n = (hits.get(key) || 0) + 1;
  hits.set(key, n);
  if (hits.size > 5000) hits.clear();
  if (n > max) return res.status(429).json({ error: 'Too many tries on this device. Wait a minute.' });
  next();
};

kioskRouter.get('/:token', (req, res) => {
  const kiosk = device(req, res);
  if (!kiosk) return;
  res.json({
    device: { id: kiosk.id, name: kiosk.name, face: !!kiosk.face, blink: kiosk.blink !== 0 },
    brand: { name: branding().name || '', company: branding().company || '' },
    today: todayIso(),
    people: kioskPeople(kiosk),
  });
});

kioskRouter.post('/:token/check', limit(120, 'check'), (req, res) => {
  const kiosk = device(req, res);
  if (!kiosk) return;
  const result = checkPin(kiosk, req.body?.employee_id, req.body?.pin);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

/* Face recognition (v2.68.0): who is this? Matched here, never on the device. */
kioskRouter.post('/:token/identify', limit(240, 'identify'), (req, res) => {
  const kiosk = device(req, res);
  if (!kiosk) return;
  const result = identifyFace(kiosk, req.body?.descriptor, req.body?.live);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

/* The person said yes to "remember my face" straight after a PIN punch. */
kioskRouter.post('/:token/enrol', limit(60, 'enrol'), (req, res) => {
  const kiosk = device(req, res);
  if (!kiosk) return;
  const result = enrolFace(kiosk, req.body?.enrol);
  if (!result.ok) return res.status(result.status).json({ error: result.error });
  res.json(result);
});

kioskRouter.post('/:token/punch', limit(120, 'punch'), readPunchPhoto, (req, res) => {
  const kiosk = device(req, res);
  if (!kiosk) return;
  const body = req.body || {};
  const saved = savePunchPhoto(req.file);
  if (saved.error) return res.status(400).json({ error: saved.error });
  const point =
    body.lat !== undefined && body.lng !== undefined && body.lat !== '' && body.lng !== ''
      ? { lat: Number(body.lat), lng: Number(body.lng) }
      : null;
  const result = kioskPunch(kiosk, { pass: body.pass, photo: saved.name, point, accuracy: body.accuracy, ip: req.ip, descriptor: body.descriptor || null });
  if (!result.ok) {
    dropPunchPhoto(saved.name);
    return res.status(result.status).json({ error: result.error });
  }
  prunePunchPhotos({ keepDays: punchPhotoRule().keep_days });
  log.info(`Punch ${result.kind} by ${result.name} on ${kiosk.name}`);
  res.status(201).json(result);
});
