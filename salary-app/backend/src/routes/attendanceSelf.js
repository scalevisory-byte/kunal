import { Router } from 'express';
import { withLeaveContext } from '../leaveBalance.js';
import {
  createOffice,
  createRequest,
  cancelRequest,
  decideRequest,
  deleteOffice,
  listOffices,
  listPunches,
  listRequests,
  rollUpDay,
  updateOffice,
} from '../attendanceSelf.js';
import { REQUEST_KINDS } from '../../../shared/attendanceRequests.js';
import { PUNCH_PHOTO_KEY, PUNCH_SWITCH_KEY, db, punchPhotoRule, punchSwitch, setSetting } from '../db.js';
import { requireAbility } from '../auth.js';
import { punchPhotoFile } from '../punchPhotos.js';
import { linkBase } from '../publicAddress.js';
import {
  clearPin,
  createKiosk,
  deleteKiosk,
  faceStatus,
  forgetFace,
  givePins,
  listKiosks,
  newKioskLink,
  pinStatus,
  updateKiosk,
} from '../kiosk.js';

export const attendanceSelfRouter = Router();

/* ---------------- the shared punch device (v2.67.0) ---------------- */

const who = (req) => req.actor?.name || 'office';
/* The link is shown ONCE, the moment it is made: only a hash of its key is
   kept, so there is nothing to look it up from afterwards. */
const withLink = async (req, made) => {
  const { base, note } = await linkBase(req);
  return { ...made, url: base ? `${base}${made.link}` : null, address_note: note };
};

attendanceSelfRouter.get('/kiosks', (_req, res) => res.json({ kiosks: listKiosks(), pins: pinStatus(), faces: faceStatus() }));

attendanceSelfRouter.post('/kiosks', requireAbility('approve'), async (req, res) => {
  try {
    res.status(201).json(await withLink(req, createKiosk(req.body || {}, who(req))));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

attendanceSelfRouter.patch('/kiosks/:id', requireAbility('approve'), (req, res) => {
  try {
    const kiosk = updateKiosk(Number(req.params.id), req.body || {}, who(req));
    if (!kiosk) return res.status(404).json({ error: 'not found' });
    res.json(kiosk);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

attendanceSelfRouter.post('/kiosks/:id/link', requireAbility('approve'), async (req, res) => {
  const made = newKioskLink(Number(req.params.id), who(req));
  if (!made) return res.status(404).json({ error: 'not found' });
  res.json(await withLink(req, made));
});

attendanceSelfRouter.delete('/kiosks/:id', requireAbility('approve'), (req, res) => {
  if (!deleteKiosk(Number(req.params.id), who(req))) return res.status(404).json({ error: 'not found' });
  res.json({ ok: true });
});

/* PINs are given out here, shown once, and stored only scrambled. */
attendanceSelfRouter.get('/kiosk-pins', (_req, res) => res.json({ pins: pinStatus() }));

attendanceSelfRouter.post('/kiosk-pins', requireAbility('approve'), (req, res) => {
  const body = req.body || {};
  const ids = Array.isArray(body.employee_ids) ? body.employee_ids.map(Number).filter(Boolean) : [];
  if (!ids.length) return res.status(400).json({ error: 'Pick who should get a PIN.' });
  res.status(201).json({ given: givePins(ids, { onlyMissing: !!body.only_missing, by: who(req) }) });
});

attendanceSelfRouter.delete('/kiosk-pins/:employeeId', requireAbility('approve'), (req, res) => {
  if (!clearPin(Number(req.params.employeeId), who(req))) return res.status(404).json({ error: 'No PIN to remove.' });
  res.json({ ok: true });
});

/* A saved face is deleted here, and by itself when somebody leaves. */
attendanceSelfRouter.delete('/kiosk-faces/:employeeId', requireAbility('approve'), (req, res) => {
  if (!forgetFace(Number(req.params.employeeId), who(req))) return res.status(404).json({ error: 'No saved face to delete.' });
  res.json({ ok: true });
});

/* ---------------- office locations ---------------- */

attendanceSelfRouter.get('/offices', (req, res) =>
  res.json({ offices: listOffices({ active: req.query.all !== 'true' }) })
);

attendanceSelfRouter.post('/offices', (req, res) => {
  try {
    res.status(201).json(createOffice(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

attendanceSelfRouter.patch('/offices/:id', (req, res) => {
  const office = updateOffice(Number(req.params.id), req.body || {});
  if (!office) return res.status(404).json({ error: 'not found' });
  res.json(office);
});

attendanceSelfRouter.delete('/offices/:id', (req, res) => {
  if (!deleteOffice(Number(req.params.id))) return res.status(404).json({ error: 'not found' });
  res.status(204).end();
});

/* ---------------- the punch log ---------------- */

attendanceSelfRouter.get('/punches', (req, res) =>
  res.json({
    punches: listPunches({
      employee_id: Number(req.query.employee_id) || undefined,
      day: req.query.day,
      from: req.query.from,
      to: req.query.to,
      limit: Number(req.query.limit) || 500,
    }),
  })
);

/*
 * THE PHOTOGRAPH BEHIND ONE PUNCH (v2.58.0).
 *
 * Served inline behind the office's own login - the router is mounted with
 * requireRead and the attendance area - by the punch's id, never by a file
 * name a browser could choose. nosniff, so an image is only ever an image.
 */
attendanceSelfRouter.get('/punches/:id/photo', (req, res) => {
  const row = db.prepare(`SELECT photo FROM punch_events WHERE id = ?`).get(Number(req.params.id));
  const file = punchPhotoFile(row?.photo);
  if (!file) return res.status(404).json({ error: 'no photo for this punch' });
  res.set('content-type', file.type);
  res.set('x-content-type-options', 'nosniff');
  res.set('cache-control', 'private, max-age=3600');
  res.sendFile(file.path);
});

/*
 * WHERE ONE PUNCH WAS MADE (v2.66.2), shown in the photo box beside the face.
 *
 * Only what the punch itself recorded: the phone's position and how sure it
 * was, the office it was judged against and how far away. No position is
 * null, never 0 - a zero would read as "standing in the office". Same door as
 * the photo: the office login and the attendance area.
 */
attendanceSelfRouter.get('/punches/:id/where', (req, res) => {
  const row = db.prepare(
    `SELECT p.id, p.at, p.kind, p.source, p.lat, p.lng, p.accuracy_m, p.distance_m,
            p.inside_fence, p.note, o.name AS office_name, o.radius_m AS office_radius_m,
            p.kiosk_id, p.kiosk_method, p.face_distance, p.face_turn, p.face_blink, k.name AS kiosk_name
       FROM punch_events p LEFT JOIN office_locations o ON o.id = p.office_id
       LEFT JOIN punch_kiosks k ON k.id = p.kiosk_id
      WHERE p.id = ?`
  ).get(Number(req.params.id));
  if (!row) return res.status(404).json({ error: 'no such punch' });
  const has = Number.isFinite(row.lat) && Number.isFinite(row.lng) && !(row.lat === 0 && row.lng === 0);
  res.json({
    id: row.id,
    at: row.at,
    kind: row.kind,
    source: row.source,
    located: has,
    lat: has ? row.lat : null,
    lng: has ? row.lng : null,
    accuracy_m: has && Number.isFinite(row.accuracy_m) ? Math.round(row.accuracy_m) : null,
    office: row.office_name || null,
    office_radius_m: row.office_radius_m ?? null,
    distance_m: Number.isFinite(row.distance_m) ? row.distance_m : null,
    inside_fence: row.inside_fence === null || row.inside_fence === undefined ? null : !!row.inside_fence,
    note: row.note || null,
    // On the office's shared device: which one, and how it knew who it was.
    kiosk: row.kiosk_id
      ? {
          name: row.kiosk_name || 'a punch device since removed',
          method: row.kiosk_method || 'pin',
          face_distance: Number.isFinite(row.face_distance) ? row.face_distance : null,
          turned: row.face_turn || null,
          blinked: row.face_blink === 1,
        }
      : null,
  });
});

/** Whether a phone punch needs a photo, and how long the photos are kept. */
attendanceSelfRouter.get('/punch-photo-rule', (_req, res) => res.json(punchPhotoRule()));

attendanceSelfRouter.put('/punch-photo-rule', requireAbility('approve'), (req, res) => {
  const now = punchPhotoRule();
  const body = req.body || {};
  const keep = Number(body.keep_days);
  const rule = {
    required: 'required' in body ? !!body.required : now.required,
    keep_days: Number.isFinite(keep) && keep >= 7 && keep <= 3650 ? Math.round(keep) : now.keep_days,
  };
  setSetting(PUNCH_PHOTO_KEY, rule, req.actor?.name || 'office');
  res.json(punchPhotoRule());
});

/** Whether staff may punch from a phone at all - switched on and off here. */
attendanceSelfRouter.get('/punch-switch', (_req, res) => res.json(punchSwitch()));

attendanceSelfRouter.put('/punch-switch', requireAbility('approve'), (req, res) => {
  const body = req.body || {};
  if (typeof body.on !== 'boolean') return res.status(400).json({ error: 'say on: true or on: false' });
  setSetting(PUNCH_SWITCH_KEY, { on: body.on }, req.actor?.name || 'office');
  res.json(punchSwitch());
});

/** Re-derive a day from its punches, after a correction or a late arrival. */
attendanceSelfRouter.post('/punches/rollup', (req, res) => {
  const { employee_id: employeeId, day } = req.body || {};
  if (!employeeId || !day) return res.status(400).json({ error: 'which employee, and which day?' });
  res.json({ day: rollUpDay(Number(employeeId), String(day)) });
});

/* ---------------- requests and the decision ---------------- */

attendanceSelfRouter.get('/requests', (req, res) =>
  res.json({
    kinds: REQUEST_KINDS,
    /* Each one carries what deciding it needs: the leave balance, the days
       it takes, and whether it is still the reporting manager's move. */
    requests: withLeaveContext(
      listRequests({
        status: req.query.status,
        employee_id: Number(req.query.employee_id) || undefined,
        period_id: Number(req.query.period_id) || undefined,
      })
    ),
  })
);

/**
 * How many are waiting, and on whom - for the count in the header, which is
 * on every tab. A new application used to be visible only to somebody who
 * happened to open the dashboard or Reports.
 */
attendanceSelfRouter.get('/requests/waiting', (_req, res) => {
  const open = withLeaveContext(listRequests({})).filter((r) => r.status === 'pending' || r.status === 'recommended');
  res.json({
    office: open.filter((r) => !r.needs_manager).length,
    with_manager: open.filter((r) => r.needs_manager).length,
  });
});

/** The office raising one on somebody's behalf - "he told me on the phone". */
attendanceSelfRouter.post('/requests', (req, res) => {
  try {
    res.status(201).json(createRequest(req.body || {}));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * Approve or reject. Approving is the only thing here that writes attendance,
 * and nothing is ever approved automatically.
 */
/**
 * CALL OFF A LEAVE THAT WAS ALREADY APPROVED.
 *
 * His brief: *"Never permanently delete approved leave transactions."* The
 * row stays and the days come back off the grid. It CLEARS those days rather
 * than marking them present - the app has no way to know whether they came
 * in, were absent or took something else, and guessing either way moves pay.
 */
attendanceSelfRouter.post('/requests/:id/cancel', (req, res) => {
  try {
    res.json(
      cancelRequest(Number(req.params.id), {
        by: req.body?.by || 'office',
        reason: req.body?.reason,
      })
    );
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

attendanceSelfRouter.post('/requests/:id/decide', (req, res) => {
  try {
    const decided = decideRequest(Number(req.params.id), {
      approve: req.body?.approve === true || req.body?.approve === 'true',
      by: req.body?.by || 'office',
      note: req.body?.note,
    });
    res.json(decided);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});
