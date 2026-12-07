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

export const attendanceSelfRouter = Router();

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
