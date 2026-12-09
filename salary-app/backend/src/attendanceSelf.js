import {
  attendanceByEmployee,
  db,
  getBranch,
  getEmployee,
  getPeriod,
  getSetting,
  leavePolicy,
  listEmployees,
  punchPhotoRule,
  punchSwitch,
  setAttendance,
  unpaidLeaveUsed,
} from './db.js';
import { RETIRED_LEAVE_CODES, leaveIsUnpaid } from '../../shared/calc.js';
import { LIMITED_LEAVE, leaveLimitProblem, usedOf } from '../../shared/leavePolicy.js';
import { config } from './config.js';
import { isoOf } from '../../shared/today.js';
import { noticeCheck, normaliseNoticeRule, requestSpan, workingDayFor } from '../../shared/leaveNotice.js';
import { log } from './logger.js';
import { judgePunch, localStamp, punchAllowed, punchesToDay } from '../../shared/punchClock.js';
import {
  MANAGER_FIRST_KINDS,
  canCancel,
  canDecide,
  daysOf,
  describeMinutes,
  entriesFor,
  isOpen,
  validateRequest,
} from '../../shared/attendanceRequests.js';

/*
 * The employee's own side of attendance: punching from a phone, and asking for
 * a day to be fixed.
 *
 * Both end up in exactly the same place as everything else - the `attendance`
 * row's mark and clock times - so a phone punch, a biometric import and a time
 * typed on the Time tab are worth the same money with nothing else touched.
 */

/* ---------------- office locations ---------------- */

export const listOffices = ({ active = true } = {}) =>
  db
    .prepare(
      `SELECT o.*, c.name AS company_name, b.name AS branch_name FROM office_locations o
       LEFT JOIN companies c ON c.id = o.company_id
       LEFT JOIN branches b ON b.id = o.branch_id
       ${active ? 'WHERE o.active = 1' : ''} ORDER BY c.name, b.name, o.name`
    )
    .all();

/*
 * A location tied to a branch is tied to that branch's company too - the two
 * cannot disagree, so the branch decides. Asking for a branch of a company
 * other than the one named is refused rather than silently corrected.
 */
function placeOfOffice(body, current = {}) {
  const branchId = 'branch_id' in (body || {}) ? Number(body.branch_id) || null : current.branch_id ?? null;
  let companyId = 'company_id' in (body || {}) ? Number(body.company_id) || null : current.company_id ?? null;
  if (branchId) {
    const branch = getBranch(branchId);
    if (!branch) throw new Error('that branch does not exist');
    if (companyId && companyId !== branch.company_id) {
      throw new Error(`${branch.name} is a branch of ${branch.company_name}`);
    }
    companyId = branch.company_id;
  }
  return { company_id: companyId, branch_id: branchId };
}

export function createOffice(body) {
  const lat = Number(body?.lat);
  const lng = Number(body?.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new Error('an office needs a latitude and a longitude');
  if (!String(body?.name || '').trim()) throw new Error('an office needs a name');
  const place = placeOfOffice(body);
  const id = db
    .prepare(
      `INSERT INTO office_locations (company_id, branch_id, name, lat, lng, radius_m)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(place.company_id, place.branch_id, String(body.name).trim(), lat, lng, Number(body.radius_m) || 200)
    .lastInsertRowid;
  return db.prepare(`SELECT * FROM office_locations WHERE id = ?`).get(id);
}

export function updateOffice(id, body) {
  const current = db.prepare(`SELECT * FROM office_locations WHERE id = ?`).get(id);
  if (!current) return null;
  const patch = { ...(body || {}) };
  if ('branch_id' in patch || 'company_id' in patch) Object.assign(patch, placeOfOffice(patch, current));
  const fields = [];
  const values = [];
  for (const key of ['company_id', 'branch_id', 'name', 'lat', 'lng', 'radius_m', 'active']) {
    if (!(key in patch)) continue;
    fields.push(`${key} = ?`);
    values.push(key === 'active' ? (patch[key] ? 1 : 0) : patch[key]);
  }
  if (fields.length) db.prepare(`UPDATE office_locations SET ${fields.join(', ')} WHERE id = ?`).run(...values, id);
  return db.prepare(`SELECT * FROM office_locations WHERE id = ?`).get(id);
}

/**
 * WHICH LOCATIONS A PERSON'S PUNCH IS MEASURED AGAINST (v2.58.0).
 *
 * Somebody in a branch is measured against THEIR branch, so a punch from head
 * office reads as "4 km from Branch 2" and is flagged, instead of passing as
 * "at Head office". A branch with no location set yet falls back to the
 * company's, which is what everybody got before - a new branch must not leave
 * its people with nothing to punch against. Somebody in no branch gets every
 * location of their company, nearest wins, as always.
 */
export function officesFor(employee, offices = listOffices()) {
  const company = offices.filter(
    (o) => !o.company_id || !employee?.company_id || o.company_id === employee.company_id
  );
  if (employee?.branch_id) {
    const own = company.filter((o) => o.branch_id === employee.branch_id);
    if (own.length) return own;
  }
  return company;
}

/** What the punch button tells somebody about where they are expected. */
export function placeFor(employee) {
  const offices = officesFor(employee);
  return {
    company: employee?.company_name || '',
    branch: employee?.branch_name || '',
    offices: offices.map((o) => o.name),
  };
}

export const deleteOffice = (id) =>
  db.prepare(`DELETE FROM office_locations WHERE id = ?`).run(id).changes > 0;

/* ---------------- punches ---------------- */

export const listPunches = ({ employee_id, day, from, to, limit = 500 } = {}) => {
  const where = [];
  const params = { limit };
  if (employee_id) {
    where.push('p.employee_id = @employee_id');
    params.employee_id = employee_id;
  }
  if (day) {
    where.push('p.day = @day');
    params.day = day;
  }
  if (from) {
    where.push('p.day >= @from');
    params.from = from;
  }
  if (to) {
    where.push('p.day <= @to');
    params.to = to;
  }
  return db
    .prepare(
      `SELECT p.*, e.name AS employee_name, e.code AS employee_code, e.company_id,
              c.name AS company_name, b.name AS branch_name, o.name AS office_name
       FROM punch_events p
       JOIN employees e ON e.id = p.employee_id
       LEFT JOIN companies c ON c.id = e.company_id
       LEFT JOIN branches b ON b.id = e.branch_id
       LEFT JOIN office_locations o ON o.id = p.office_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY p.at DESC LIMIT @limit`
    )
    .all(params)
    /* The file name never leaves the server: a browser is told only that
       there is a photo, and fetches it by the punch's id behind the login. */
    .map(({ photo, ...row }) => ({
      ...row,
      has_photo: !!photo,
      located: !!row.located,
      inside_fence: row.inside_fence === null ? null : !!row.inside_fence,
    }));
};

/**
 * EVERY PHONE PUNCH OF A MONTH, in the shape the readers' punches arrive in.
 *
 * Dinesh: *"punch log me bhi phone punch dikhao"*. The punch log reads
 * `device_punches` - our own readers plus the Bizcompass spool - and a punch
 * from a phone has never been in it, so somebody who punched from the portal
 * or their personal link simply was not in the record.
 *
 * TWO THINGS HAD TO BE RIGHT FOR THEM TO SHARE A LIST:
 *
 *   **The time.** These are stored as ISO, which is UTC; the readers store
 *   the local string they printed. `localStamp` converts, because slicing the
 *   stored text would print a nine o'clock arrival as 03:42 in India.
 *
 *   **Whose punch it is.** A reader knows a NUMBER and the log works out who
 *   that is; a phone punch already knows the PERSON. So it travels with
 *   `employee_id` on it and is never pushed back through a punch ID - forcing
 *   it through a code would put it on whoever happens to carry that number,
 *   or lose it entirely for the many people who have none.
 *
 * The month is the LOCAL one, so a punch either side of midnight is counted
 * on the day it felt like, not the day UTC says it was.
 */
/* Who the "Seen by" column says took a punch that names its own person. */
export const punchSourceLabel = (source) =>
  source === 'portal' ? 'Their own login' : source === 'kiosk' ? 'Office punch device' : 'Their punch link';

export function phonePunchesForMonth({ year, month }) {
  const m = String(Number(month)).padStart(2, '0');
  const want = `${Number(year)}-${m}`;

  /* `day` was the UTC date until v2.65.1 and is the local one now. A day
     either side covers every local punch of this month without having to
     trust either. */
  const from = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
  from.setUTCDate(from.getUTCDate() - 1);
  const to = new Date(Date.UTC(Number(year), Number(month), 1));

  const rows = db
    .prepare(
      `SELECT p.id, p.employee_id, p.at, p.kind, p.source, p.note, p.photo
         FROM punch_events p
        WHERE p.day >= ? AND p.day <= ?
        ORDER BY p.at`
    )
    .all(from.toISOString().slice(0, 10), to.toISOString().slice(0, 10));

  const out = [];
  for (const row of rows) {
    const at = localStamp(row.at);
    if (!at.startsWith(want)) continue;
    out.push({
      // No reader number: a phone punch names its person instead.
      code: '',
      employee_id: row.employee_id,
      at,
      kind: row.kind,
      raw_source: `phone:${row.source || ''}`,
      /* What the office reads in the "Seen by" column. The portal and the
         personal link are the same act on two surfaces, and saying which is
         the difference between "they punched" and "they punched from the
         page they were already on". */
      source: punchSourceLabel(row.source),
      // The punch's own id when it carries a photograph - never the file name.
      photo_id: row.photo ? row.id : null,
    });
  }
  return out;
}

/**
 * The mark already on that day, uppercased, or '' when there is none.
 *
 * A day nobody has marked, or one in a month that is not open yet, reads as
 * '' - which is "not known", NOT "ordinary office day". Everything that uses
 * this falls back to the behaviour it has always had when it gets ''.
 */
export function markOn(employeeId, isoDay) {
  const [year, month, dayOfMonth] = String(isoDay || '').split('-').map(Number);
  if (!year || !month || !dayOfMonth) return '';
  const row = db
    .prepare(
      `SELECT a.code FROM attendance a
         JOIN periods p ON p.id = a.period_id
        WHERE p.year = ? AND p.month = ? AND a.employee_id = ? AND a.day = ?`
    )
    .get(year, month, employeeId, dayOfMonth);
  return String(row?.code || '').trim().toUpperCase();
}

/**
 * Record one punch and roll the day up onto the attendance row.
 *
 * The roll-up only ever writes `in_time` and `out_time`; the mark is left to
 * the grid, the importer or an approved request. A punch says when somebody
 * was there, not what the day should be worth.
 */
export function recordPunch({ employee, kind, point, accuracy, source = 'phone', ip, restrictions, photo = null, at = new Date(), kiosk_id = null, kiosk_method = null, face_distance = null, face_turn = null, face_blink = false }) {
  /*
   * NO PHOTO, NO PUNCH - where the office has said so (v2.58.0, "BINA PHOTO
   * PUNCH NA HO"). Checked here, in the one function both doors call, so the
   * staff portal and the personal link cannot come to disagree about it.
   */
  if (punchPhotoRule().required && !photo) {
    return {
      ok: false,
      reason: 'A photo is needed to punch. Take one with the camera on this page.',
      judgement: { note: 'no photo' },
    };
  }

  const offices = officesFor(employee);
  const judgement = judgePunch({ point, accuracy, offices }, restrictions);

  /*
   * The day is worked out BEFORE the punch is judged, because the judgement
   * now depends on what the day already is: on an approved work-from-home day
   * being away from the office is the arrangement, so the strict setting must
   * not refuse the punch.
   */
  const stamp = at instanceof Date ? at : new Date(at);
  /* The LOCAL day (v2.65.1). The UTC date filed a punch made between
     midnight and 05:30 in India under the day before - see rekeyPunchDays
     in db.js. Every reader of this column asks for the local day. */
  const day = isoOf(stamp);

  const allowed = punchAllowed(judgement, restrictions, { code: markOn(employee.id, day) });
  if (!allowed.ok) return { ok: false, reason: allowed.reason, judgement };

  db.prepare(
    `INSERT INTO punch_events
      (employee_id, at, day, kind, lat, lng, accuracy_m, office_id, distance_m, inside_fence, located, note, source, ip, photo, kiosk_id, kiosk_method, face_distance, face_turn, face_blink)
     VALUES (@employee_id, @at, @day, @kind, @lat, @lng, @accuracy_m, @office_id, @distance_m, @inside_fence, @located, @note, @source, @ip, @photo, @kiosk_id, @kiosk_method, @face_distance, @face_turn, @face_blink)`
  ).run({
    employee_id: employee.id,
    at: stamp.toISOString(),
    day,
    kind: kind === 'out' ? 'out' : 'in',
    lat: point ? Number(point.lat) : null,
    lng: point ? Number(point.lng) : null,
    accuracy_m: Number(accuracy) || null,
    office_id: judgement.office_id,
    distance_m: judgement.distance_m,
    inside_fence: judgement.inside_fence === null ? null : judgement.inside_fence ? 1 : 0,
    located: judgement.located ? 1 : 0,
    note: judgement.note,
    source,
    ip: ip || null,
    photo: photo || null,
    kiosk_id: kiosk_id || null,
    kiosk_method: kiosk_id ? kiosk_method || 'pin' : null,
    face_distance: kiosk_method === 'face' && Number.isFinite(Number(face_distance)) ? Number(face_distance) : null,
    // Which way the head was asked to turn, and did (v2.69.0) - the liveness check passed.
    face_turn: kiosk_method === 'face' && ['left', 'right'].includes(face_turn) ? face_turn : null,
    // The eyes closed and opened when asked (v2.70.0). Null where nothing was asked.
    face_blink: kiosk_method === 'face' && face_blink ? 1 : null,
  });

  const written = rollUpDay(employee.id, day);
  return { ok: true, judgement, day: written, punches: listPunches({ employee_id: employee.id, day }) };
}

/**
 * The day's punches, turned into that day's in and out on the grid.
 *
 * Nothing happens unless the day falls inside an open month: punching on a day
 * that has no period yet is still recorded, it just has nowhere to land until
 * the month is opened.
 */
export function rollUpDay(employeeId, isoDay) {
  const punches = listPunches({ employee_id: employeeId, day: isoDay });
  const rolled = punchesToDay(punches, { code: markOn(employeeId, isoDay) });
  if (!rolled) return null;

  const [year, month, dayOfMonth] = isoDay.split('-').map(Number);
  const period = db.prepare(`SELECT * FROM periods WHERE year = ? AND month = ?`).get(year, month);
  if (!period || period.locked) return { ...rolled, written: false, reason: period ? 'month is locked' : 'month not open' };

  setAttendance(period.id, [
    {
      employee_id: employeeId,
      day: dayOfMonth,
      in_time: rolled.in_time,
      ...(rolled.out_time ? { out_time: rolled.out_time } : {}),
    },
  ]);
  return { ...rolled, written: true, period_id: period.id };
}

/* ---------------- requests ---------------- */

export const listRequests = ({ status, employee_id, period_id } = {}) => {
  const where = [];
  const params = {};
  if (status) {
    where.push('r.status = @status');
    params.status = status;
  }
  if (employee_id) {
    where.push('r.employee_id = @employee_id');
    params.employee_id = employee_id;
  }
  if (period_id) {
    where.push('r.period_id = @period_id');
    params.period_id = period_id;
  }
  return db
    .prepare(
      `SELECT r.*, e.name AS employee_name, e.code AS employee_code, c.name AS company_name,
              e.department, e.reports_to_id, e.company_id,
              e.weekly_off, c.weekly_off AS company_weekly_off,
              p.label AS period_label, p.year, p.month, p.leave_unpaid
       FROM attendance_requests r
       JOIN employees e ON e.id = r.employee_id
       JOIN companies c ON c.id = e.company_id
       JOIN periods p ON p.id = r.period_id
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY (r.status != 'pending'), r.created_at ASC`
    )
    .all(params)
    .map(withNoticeUsing(noticeRule()));
};

/* ---------------- leave notice (shared/leaveNotice.js) ---------------- */

export const NOTICE_KEY = 'leave_notice';
export const noticeRule = () => normaliseNoticeRule(getSetting(NOTICE_KEY, null) || {});

/** The local date a stored UTC stamp falls on. */
const localDayOf = (stamp) => (stamp ? isoOf(new Date(`${String(stamp).replace(' ', 'T')}Z`)) : '');

/**
 * A leave application, judged against the contract's notice timeline.
 * Worked out on every read from when it was raised - never stored, so it
 * cannot drift. Only a `leave` request is judged: a day at home, a few hours
 * off or a field day are not leave.
 */
export function noticeFor(request, { rule = noticeRule(), appliedOn } = {}) {
  if (request?.kind !== 'leave') return null;
  let row = request;
  if (!row.year || !row.month) {
    const period = getPeriod(Number(row.period_id));
    if (!period) return null;
    row = { ...row, year: period.year, month: period.month };
  }
  if (row.weekly_off === undefined && row.employee_id) {
    const e = getEmployee(Number(row.employee_id));
    const c = e ? db.prepare('SELECT weekly_off FROM companies WHERE id = ?').get(e.company_id) : null;
    row = { ...row, weekly_off: e?.weekly_off ?? null, company_weekly_off: c?.weekly_off ?? null };
  }
  const span = requestSpan(row);
  if (!span) return null;
  return noticeCheck({
    appliedOn: appliedOn || localDayOf(row.created_at),
    startIso: span.start,
    endIso: span.end,
    code: row.code,
    isWorking: workingDayFor(row),
    rule,
  });
}

const withNoticeUsing = (rule) => (row) => {
  const notice = row ? noticeFor(row, { rule }) : null;
  return notice ? { ...row, notice } : row;
};
const withNotice = (row) => withNoticeUsing(noticeRule())(row);

/**
 * The reporting manager, and whether they are able to decide anything.
 *
 * "Manager first" is only a rule where there IS a manager who can press the
 * button: somebody still on the staff, with a login of their own. Without
 * that test a leave would wait for ever on a manager who left, or on one who
 * was never given a login - and nobody would be told why.
 *
 * Prepared on first use, not at load: the logins table belongs to another
 * module and may not exist yet when this one is imported.
 */
let managerRowFor = null;
export function managerOf(employeeId) {
  managerRowFor ||= db.prepare(
    `SELECT m.id, m.name,
            EXISTS (SELECT 1 FROM users u WHERE u.employee_id = m.id AND u.active = 1) AS has_login
       FROM employees e JOIN employees m ON m.id = e.reports_to_id
      WHERE e.id = ? AND m.active = 1`
  );
  const row = managerRowFor.get(Number(employeeId));
  if (!row) return { name: '', can_act: false };
  return { id: row.id, name: row.name, can_act: Boolean(row.has_login) };
}

export const getRequest = (id) =>
  db.prepare(`SELECT * FROM attendance_requests WHERE id = ?`).get(id) || null;

/**
 * The yearly leave limit, for a leave application on a month whose casual and
 * sick leave are unpaid (see shared/leavePolicy.js). Null when it fits, or
 * when the rule does not apply to this request at all.
 *
 *   raising   - a new application: PL is refused outright on such a month,
 *               and what is already waiting counts against what is left;
 *   approving - the days already on the grid plus this one.
 */
export function leaveLimitFor(request, { raising = false, excludeId = null } = {}) {
  if (request?.kind !== 'leave') return null;
  const period = getPeriod(Number(request.period_id));
  if (!leaveIsUnpaid(period)) return null;
  const code = String(request.code || '').toUpperCase();
  if (raising && RETIRED_LEAVE_CODES.includes(code)) {
    return 'privilege leave is no longer given — apply for casual or sick leave';
  }
  if (!LIMITED_LEAVE.includes(code)) return null;
  const policy = leavePolicy();
  const year = Number(period.year);
  const line = unpaidLeaveUsed(year, request.employee_id).get(Number(request.employee_id)) || { CL: 0, SL: 0 };
  const used = usedOf(line);
  let waiting = 0;
  if (raising) {
    const open = db
      .prepare(
        `SELECT r.* FROM attendance_requests r JOIN periods p ON p.id = r.period_id
          WHERE r.employee_id = ? AND r.kind = 'leave' AND r.status IN ('pending', 'recommended')
            AND r.code IN ('CL', 'SL', 'UL') AND p.year = ? AND p.leave_unpaid = 1 AND r.id != ?`
      )
      .all(Number(request.employee_id), year, Number(excludeId) || 0);
    waiting = open.reduce((sum, r) => sum + daysOf(r).length, 0);
  }
  return leaveLimitProblem({
    limit: policy.yearly_limit,
    used,
    waiting,
    asking: daysOf(request).length,
    year,
  });
}

/**
 * @param byEmployee the employee raising it themselves (their login or their
 *   punch link). Only then can the notice rule REFUSE: the office typing in a
 *   leave somebody rang about is recording it, not asking.
 */
export function createRequest(body, { byEmployee = false } = {}) {
  // The month's own hours decide what counts as "a whole day or more", so a
  // nine-hour office and an eight-hour one draw the line in different places.
  const hoursPerDay = Number(getPeriod(Number(body.period_id))?.hours_per_day) || 9;
  const { ok, problems } = validateRequest({ ...body, hours_per_day: hoursPerDay });
  if (!ok) throw new Error(problems.join('; '));
  const limitProblem = leaveLimitFor(body, { raising: true });
  if (limitProblem) throw new Error(limitProblem);
  if (byEmployee && body.kind === 'leave') {
    const rule = noticeRule();
    const notice = rule.mode === 'refuse' ? noticeFor(body, { rule, appliedOn: isoOf(new Date()) }) : null;
    if (notice?.short) {
      throw new Error(`${notice.words.replace(/^short notice/, 'Too short notice')} — a ${notice.days}-day leave must be asked for ${notice.needed} working days ahead. Ask the office.`);
    }
  }
  const id = db
    .prepare(
      `INSERT INTO attendance_requests
        (employee_id, period_id, day, to_day, kind, code, in_time, lunch_out, lunch_in, out_time, reason, minutes)
       VALUES (@employee_id, @period_id, @day, @to_day, @kind, @code, @in_time, @lunch_out, @lunch_in, @out_time, @reason, @minutes)`
    )
    .run({
      employee_id: Number(body.employee_id),
      period_id: Number(body.period_id),
      day: Number(body.day),
      // A leave application can run across days; everything else is one day,
      // and a to_day on one of those is refused by validateRequest above.
      to_day: body.to_day === undefined || body.to_day === null || body.to_day === '' ? null : Number(body.to_day),
      kind: body.kind,
      code: body.code || null,
      in_time: body.in_time || null,
      lunch_out: body.lunch_out || null,
      lunch_in: body.lunch_in || null,
      out_time: body.out_time || null,
      reason: String(body.reason).trim(),
      // Only a few-hours-off request carries minutes.
      minutes:
        body.minutes === undefined || body.minutes === null || body.minutes === ''
          ? null
          : Math.abs(Math.round(Number(body.minutes))),
    }).lastInsertRowid;
  return withNotice(getRequest(id));
}

/**
 * The decision. Approving is the ONLY thing in this module that writes
 * attendance; rejecting writes nothing at all beyond the decision itself.
 */
export function decideRequest(id, { approve, by = 'office', note: req_note, asManager = false } = {}) {
  const request = getRequest(id);
  const period = request ? getPeriod(request.period_id) : null;
  const may = canDecide(request, { periodLocked: !!period?.locked, asManager });
  if (!may.ok) throw new Error(may.reason);

  /*
   * MANAGER FIRST, THEN THE OFFICE - for leave.
   *
   * The office used to be able to finish a pending leave outright, which was
   * right when the manager's step was optional. It is not optional any more:
   * the person who knows whether somebody can be spared says so first. What
   * the office may still do alone is REFUSE (a no costs nothing and needs no
   * second opinion), and approve where there is no manager who can act - a
   * manager who has left, or one with no login, would otherwise hold a leave
   * for ever.
   */
  if (!asManager && approve && request.status === 'pending' && MANAGER_FIRST_KINDS.has(request.kind)) {
    const manager = managerOf(request.employee_id);
    if (manager.can_act) {
      throw new Error(
        `${manager.name} has to approve this first — it reaches the office once their reporting manager has backed it`
      );
    }
  }

  /*
   * A MANAGER ONLY RECOMMENDS.
   *
   * Dinesh: "manager approve kare phir hr confirm kare". So a manager's
   * approval moves the request to `recommended` and writes NOTHING on the
   * grid - the rule is now "a request never writes attendance; the FINAL
   * approval does". This return is before any `setAttendance` on purpose:
   * there is one place attendance is written and the manager path does not
   * reach it.
   *
   * A refusal is different and ends here: it costs nothing either way, and a
   * no that needs confirming is a no the employee hears twice.
   */
  if (asManager && approve) {
    db.prepare(
      `UPDATE attendance_requests
          SET status = 'recommended', recommended_by = ?, recommended_at = datetime('now'),
              decision_note = ?
        WHERE id = ?`
    ).run(by, req_note || null, id);
    log.info(`Attendance request ${id} recommended by ${by} - waiting for the office`);
    return getRequest(id);
  }

  let note = null;
  if (approve) {
    // Checked again here: two applications raised the same week can each fit
    // inside the limit alone and not together.
    const limitProblem = leaveLimitFor(request, { raising: false, excludeId: request.id });
    if (limitProblem) throw new Error(limitProblem);
    /*
     * One entry per day the request covers - a fortnight of leave is one
     * decision, and the grid is written in one transaction so a half-approved
     * fortnight cannot exist.
     *
     * `storedOf` hands the rule in `entryFor` what the day already carries,
     * which is how a few hours off avoids charging the same afternoon twice:
     * where the clock already shows the shortfall, the approval records the
     * reason and leaves the hours alone.
     */
    const marks = attendanceByEmployee(request.period_id).get(request.employee_id) || {};
    const entries = entriesFor(request, { storedOf: (day) => marks[day] || null }).map((entry) => ({
      ...entry,
      by,
    }));
    setAttendance(request.period_id, entries);
    const days = daysOf(request);
    if (request.kind === 'short_leave') {
      // Said on the decision, because "approved" alone would leave nobody
      // able to tell whether it cost anything.
      note = entries[0]?.short_leave_charged
        ? `${describeMinutes(request.minutes)} deducted from that day`
        : `${describeMinutes(request.minutes)} off — the clock already shows the day short, so the hours were not deducted twice`;
    }
    log.info(
      `Attendance request ${id} approved by ${by}` +
        (days.length > 1 ? ` (days ${days[0]}-${days[days.length - 1]})` : '')
    );
  }

  /*
   * The manager's name rides onto the note when they backed it, so the row
   * says who recommended AND who confirmed. `decided_by` is the office.
   */
  const backed = request.recommended_by ? `recommended by ${request.recommended_by}` : null;
  db.prepare(
    `UPDATE attendance_requests SET status = ?, decided_by = ?, decided_at = datetime('now'), decision_note = ?
     WHERE id = ?`
  ).run(
    approve ? 'approved' : 'rejected',
    by,
    [backed, note, req_note].filter(Boolean).join(' · ') || null,
    id
  );
  return getRequest(id);
}

/**
 * CALLING OFF LEAVE THAT WAS ALREADY APPROVED.
 *
 * Dinesh's leave brief: *"Never permanently delete approved leave
 * transactions."* So the row stays, with its dates, who approved it and who
 * cancelled it and why - and the days it put on the grid are taken back off.
 *
 * ---------------------------------------------------------------------------
 * IT CLEARS THE DAY; IT DOES NOT DECIDE WHAT HAPPENED INSTEAD.
 *
 * A cancelled leave day is not automatically a day at work. They may have
 * come in, or been absent, or taken a different kind of leave - and the app
 * has no way to know which. Writing `P` would pay for a day nobody has said
 * was worked; writing `A` would dock one. So the mark is CLEARED, the day
 * goes back to unmarked, and whoever cancelled it marks what really
 * happened. The reason is left on the day so the grid says why it is blank.
 *
 * Only the fields the approval wrote are touched, the same per-field merge
 * rule everything else here follows - a lunch time typed by hand on a leave
 * day that was later cancelled is not collateral.
 * ---------------------------------------------------------------------------
 */
export function cancelRequest(id, { by = 'office', reason } = {}) {
  const request = getRequest(id);
  const period = request ? getPeriod(request.period_id) : null;
  const may = canCancel(request, { periodLocked: !!period?.locked });
  if (!may.ok) throw new Error(may.reason);

  const why = String(reason || '').trim();
  /* A cancellation has to say why. An approved leave disappearing off the
     grid with no reason is the one thing nobody can reconstruct later. */
  if (!why) throw new Error('say why it is being cancelled');

  const marks = attendanceByEmployee(request.period_id).get(request.employee_id) || {};
  const entries = entriesFor(request, { storedOf: (day) => marks[day] || null }).map((entry) => {
    const undo = { employee_id: entry.employee_id, day: entry.day, by };
    /* Clear exactly what the approval set, and nothing else. */
    if ('code' in entry) undo.code = '';
    if ('ot_minutes' in entry) undo.ot_minutes = null;
    if ('in_time' in entry) undo.in_time = '';
    if ('out_time' in entry) undo.out_time = '';
    undo.reason = `leave cancelled — ${why}`;
    /* The decision goes back to nobody's: the day is unmarked again, and an
       approval that has been undone is not an approval. */
    undo.approved = null;
    return undo;
  });
  setAttendance(request.period_id, entries);

  db.prepare(
    `UPDATE attendance_requests
        SET status = 'cancelled', cancelled_by = ?, cancelled_at = datetime('now'),
            cancel_reason = ?
      WHERE id = ?`
  ).run(by, why, id);
  log.info(`Attendance request ${id} cancelled by ${by} — the days were cleared off the grid`);
  return getRequest(id);
}

/**
 * The employee ASKS; the office cancels.
 *
 * The same rule as everywhere else here - a request never writes attendance,
 * a decision does. Somebody whose plans changed can say so from their own
 * login, and it shows in the office queue as waiting to be called off.
 */
export function askToCancel(id, employeeId, reason) {
  const request = getRequest(id);
  if (!request || request.employee_id !== Number(employeeId)) return null;
  const may = canCancel(request, { periodLocked: false });
  if (!may.ok) throw new Error(may.reason);
  if (request.cancel_requested_at) throw new Error('you have already asked for this one');
  db.prepare(
    `UPDATE attendance_requests
        SET cancel_requested_at = datetime('now'), cancel_reason = ?
      WHERE id = ?`
  ).run(String(reason || '').trim() || null, id);
  return getRequest(id);
}

export const withdrawRequest = (id, employeeId) => {
  const request = getRequest(id);
  if (!request || request.employee_id !== Number(employeeId)) return null;
  // Still theirs to take back while it is open - including after a manager
  // has backed it, because the office has not acted on it yet.
  if (!isOpen(request)) throw new Error(`this was already ${request.status}`);
  db.prepare(`UPDATE attendance_requests SET status = 'withdrawn' WHERE id = ?`).run(id);
  return getRequest(id);
};

/** Whoever this punch link belongs to, for the phone page. */
export const employeeForSelfService = (id) => {
  const employee = getEmployee(Number(id));
  return employee && employee.active ? employee : null;
};

export const activeEmployees = () => listEmployees({ active: true });

export const selfServiceConfig = () => ({
  enabled: punchSwitch().on,
  requireLocation: config.punchRequireLocation,
  allowOutsideFence: config.punchAllowOutside,
  fenceMetres: config.punchFenceMetres,
  photoRequired: punchPhotoRule().required,
});
