import { AREAS, allowedAreas } from '../../../shared/rights.js';
import { Router } from 'express';
import {
  actorOf, clearSessionCookie, idleMinutes, makeSession, requireAbility, setIdleMinutes,
  setSessionCookie, wideOpen,
} from '../auth.js';
import { waitInWords } from '../../../shared/loginThrottle.js';
import {
  ROLES,
  countUsers,
  createFirstAdmin,
  createStaffLogin,
  createUser,
  deleteUser,
  firstPassword,
  getUser,
  listLogins,
  listUsers,
  loginGate,
  noteFirstSignIn,
  setPassword,
  signIn,
  slowedLogins,
  staffLogins,
  updateUser,
} from '../users.js';
import {
  audit,
  branding,
  finishSetup,
  newMonthPolicy,
  privacyFacts,
  privacyNotice,
  privacyStored,
  setBranding,
  setPrivacyNotice,
  setNewMonthPolicy,
  setupPending,
} from '../db.js';
import { freshInstallDefaults } from '../officeRules.js';
import { editionNow, enterKey, licenceForScreen, licenceNow } from '../licence.js';
import { log } from '../logger.js';
import { noticeProblems } from '../../../shared/privacyNotice.js';
import { backupDirectory, backupFile, listBackups, pruneBackups, takeBackup } from '../backup.js';

/*
 * Signing in, and managing who can.
 *
 * `/api/auth/state`, `/api/auth/setup` and `/api/auth/login` are the only three
 * that can be reached without being signed in, and `setup` closes itself the
 * moment the first login exists.
 */
export const authRouter = Router();

/*
 * This router is mounted WITHOUT requireAuth, because `state`, `setup` and
 * `login` have to be reachable by somebody who is not signed in. So it resolves
 * the actor itself and lets each route decide: `requireAbility` below then has
 * something to read, which it did not when this was first wired up - every
 * admin call came back 401 with a perfectly good cookie attached.
 */
authRouter.use((req, _res, next) => {
  req.actor = actorOf(req) || undefined;
  next();
});

const bad = (res, err) => res.status(400).json({ error: err.message });
const where = (req) => ({
  ip: req.ip,
  agent: req.get('user-agent') || '',
});

/** What the login screen needs to know before anybody has typed anything. */
authRouter.get('/state', (req, res) => {
  const actor = actorOf(req);
  res.json({
    // No logins at all yet: the browser should offer to make the first admin.
    needs_setup: countUsers() === 0,
    // Nothing guarding this installation. Said out loud rather than hidden.
    open: wideOpen(),
    roles: ROLES,
    /* Whose name and logo the sign-in page carries. Public, because the
       sign-in page is shown to somebody not yet signed in. */
    brand: branding(),
    /* House copy or a client's: which release notes the screens show. */
    edition: editionNow(),
    /* A new install's first-run screen. Only a SIGNED-IN admin is told - it is
       theirs to fill in, and anybody else would only see a screen they cannot
       use. Not while wide open with no logins either: there is nobody for the
       brand and finish routes to act as, so it could never be closed. */
    setup_pending: !!actor && setupPending() && (actor.abilities || []).includes('admin'),
    /* Trial days left, a licence running out, or read-only: the banner every
       signed-in screen carries. Nothing for somebody not signed in. */
    licence: actor ? licenceForScreen() : null,
    signed_in: actor
      ? {
          id: actor.id,
          name: actor.name,
          username: actor.username,
          role: actor.role,
          abilities: actor.abilities,
          /* Which tabs to draw. The server refuses the rest whatever the
           * browser does with this - hiding a tab is a courtesy, not the
           * rule. */
          areas: allowedAreas(actor),
          must_change: actor.must_change,
          via: actor.via,
        }
      : null,
  });
});

/** The first admin. Only possible while there are no users at all. */
authRouter.post('/setup', (req, res) => {
  try {
    const created = createFirstAdmin(req.body || {});
    // A new client's install starts on none of BOOKNFLY's rules.
    freshInstallDefaults(created.name || created.username);
    // Creating it signs you in, so it is a sign-in and goes on the record like
    // one - otherwise the login list reads "never" for somebody plainly here.
    const user = noteFirstSignIn(created.id, where(req));
    setSessionCookie(res, makeSession(user.id));
    log.info(`First admin created: ${user.username}`);
    res.status(201).json({ user });
  } catch (err) {
    bad(res, err);
  }
});

/* The name, logo and footer every screen carries (shared/branding.js). */
authRouter.put('/brand', requireAbility('admin'), (req, res) => {
  try {
    res.json({ brand: setBranding(req.body || {}, req.actor?.name || 'office') });
  } catch (err) {
    bad(res, err);
  }
});

/*
 * The privacy notice (v2.65.0). Reading it is PUBLIC: it is read on the
 * sign-in page, by somebody filling in a joining form before they have a
 * login, and by a candidate applying - and it names no employee, only who to
 * contact. Only an admin changes it, and an admin also gets back what they
 * typed and anything that would leave it unhelpful.
 */
authRouter.get('/privacy', (_req, res) => res.json({ notice: privacyNotice() }));
authRouter.get('/privacy/edit', requireAbility('admin'), (_req, res) => {
  const stored = privacyStored();
  res.json({ stored, problems: noticeProblems(stored), facts: privacyFacts(), notice: privacyNotice() });
});
authRouter.put('/privacy', requireAbility('admin'), (req, res) => {
  try {
    const stored = setPrivacyNotice(req.body || {}, req.actor?.name || 'office');
    res.json({ stored, problems: noticeProblems(stored), facts: privacyFacts(), notice: privacyNotice() });
  } catch (err) {
    bad(res, err);
  }
});

/* The licence: where it stands, the install code to quote, and a new key. */
authRouter.get('/licence', requireAbility('admin'), (_req, res) => res.json(licenceNow()));
authRouter.put('/licence', requireAbility('admin'), (req, res) => {
  const out = enterKey(req.body?.key, req.actor?.name || 'office');
  if (out.error) return res.status(400).json({ error: out.error });
  res.json(licenceNow());
});

/* Finishing or skipping the first-run screen. Either way it is not shown again. */
authRouter.post('/setup-done', requireAbility('admin'), (req, res) => {
  res.json({ setup: finishSetup({ skipped: !!req.body?.skipped }, req.actor?.name || 'office') });
});

/* The hours rule a NEW month opens on. A month already open keeps its own. */
authRouter.get('/new-month-policy', requireAbility('admin'), (_req, res) =>
  res.json({ policy: newMonthPolicy() })
);
authRouter.put('/new-month-policy', requireAbility('admin'), (req, res) => {
  try {
    res.json({ policy: setNewMonthPolicy(req.body?.policy, req.actor?.name || 'office') });
  } catch (err) {
    bad(res, err);
  }
});

authRouter.post('/login', (req, res) => {
  /*
   * A RUN OF WRONG PASSWORDS IS ANSWERED MORE SLOWLY, never shut out.
   *
   * Asked before the password is checked, so a guess that is being slowed
   * down costs nothing to check. The rule - and the reason it is a wait and
   * not a lockout - is in shared/loginThrottle.js.
   */
  const gate = loginGate(req.body?.username);
  if (gate.blocked) {
    log.warn(`Throttled sign-in for "${req.body?.username}" from ${req.ip}`);
    res.set('retry-after', String(gate.seconds_left));
    return res.status(429).json({
      error: `Too many wrong passwords. Try again in ${waitInWords(gate.seconds_left)}.`,
      seconds_left: gate.seconds_left,
    });
  }

  const user = signIn({ ...(req.body || {}), ...where(req) });
  if (!user) {
    // One message for both a wrong name and a wrong password, so this cannot be
    // used to find out which logins exist.
    return res.status(401).json({ error: 'that username and password do not match' });
  }
  setSessionCookie(res, makeSession(user.id));
  res.json({ user });
});

authRouter.post('/logout', (req, res) => {
  clearSessionCookie(res);
  res.json({ ok: true });
});

/** Changing your own password. Needs the current one unless you were reset. */
authRouter.post('/password', (req, res) => {
  const actor = actorOf(req);
  if (!actor?.id) {
    return res.status(401).json({ error: 'sign in first' });
  }
  try {
    res.json({ user: setPassword(actor.id, { ...(req.body || {}), byAdmin: false }) });
  } catch (err) {
    bad(res, err);
  }
});

/* ---------------- managing logins (admin only) ---------------- */

authRouter.get('/users', requireAbility('admin'), (_req, res) => {
  res.json({ users: listUsers(), roles: ROLES, areas: AREAS });
});

authRouter.post('/users', requireAbility('admin'), (req, res) => {
  try {
    res.status(201).json(createUser(req.body || {}));
  } catch (err) {
    bad(res, err);
  }
});

/* ---------------- staff logins ---------------- */

/** Every employee, and whether they can sign in yet. */
authRouter.get('/staff', requireAbility('admin'), (_req, res) => {
  res.json({ staff: staffLogins() });
});

/**
 * Make one, or several.
 *
 * The password comes back ONCE and only here - it is stored as a hash, so
 * there is nowhere else it could come from afterwards. The screen that asks
 * is the screen that has to hand it over.
 */
authRouter.post('/staff', requireAbility('admin'), (req, res) => {
  const ids = Array.isArray(req.body?.employee_ids) ? req.body.employee_ids : [];
  if (!ids.length) return res.status(400).json({ error: 'which people?' });
  const made = [];
  const refused = [];
  for (const id of ids.slice(0, 500)) {
    try {
      const { user, password } = createStaffLogin(id, {});
      made.push({ employee_id: Number(id), username: user.username, name: user.name, password });
    } catch (err) {
      // One person's refusal must not lose the other 114.
      refused.push({ employee_id: Number(id), error: err.message });
    }
  }
  res.status(made.length ? 201 : 400).json({ made, refused });
});

/*
 * A NEW PASSWORD FOR ONE MEMBER OF STAFF.
 *
 * Staff logins live on Staff access, not on Logins, and until this route the
 * only way to reset one was the Logins screen - which does not list them.
 * HR asked for exactly that ("do logo ka password ka kuch krke do")
 * and there was no button anywhere.
 *
 * It makes a sayable password the way a first one is made, hands it back ONCE
 * (it is stored as a hash), and forces a change on first use. Only a STAFF
 * login is reset here; an office login keeps its own dialog on Logins.
 */
authRouter.post('/staff/:employeeId/password', requireAbility('admin'), (req, res) => {
  try {
    const row = staffLogins().find((s) => s.employee_id === Number(req.params.employeeId));
    if (!row) return res.status(404).json({ error: 'employee not found' });
    if (!row.has_login) return res.status(400).json({ error: `${row.name} has no login yet - make one first` });
    const password = firstPassword();
    setPassword(row.user_id, { password, byAdmin: true });
    res.json({ employee_id: row.employee_id, name: row.name, username: row.username, password });
  } catch (err) {
    bad(res, err);
  }
});

/*
 * NOBODY WIDENS THEIR OWN LOGIN.
 *
 * Everything else on this screen is one admin administering another; a role
 * or a module tick changed on your OWN row is the one edit with nobody
 * checking it. It is also the quiet way back out of every fence this screen
 * draws, so it is refused here rather than argued about.
 *
 * The name, the password and switching a login off are still your own to
 * change - none of them hands anybody a right they had not got.
 */
authRouter.patch('/users/:id', requireAbility('admin'), (req, res) => {
  try {
    const id = Number(req.params.id);
    const patch = req.body || {};
    if (id === req.actor?.id && ('role' in patch || 'areas' in patch)) {
      return res.status(403).json({
        error: 'You cannot change your own role or module ticks — another Admin has to do it.',
      });
    }
    res.json(updateUser(id, patch));
  } catch (err) {
    bad(res, err);
  }
});

/**
 * An admin resetting somebody's password. It does not need their old one, and
 * it forces a change at their next login so the admin does not keep knowing it.
 */
authRouter.post('/users/:id/password', requireAbility('admin'), (req, res) => {
  try {
    res.json(setPassword(Number(req.params.id), { ...(req.body || {}), byAdmin: true }));
  } catch (err) {
    bad(res, err);
  }
});

authRouter.delete('/users/:id', requireAbility('admin'), (req, res) => {
  try {
    const user = getUser(Number(req.params.id));
    if (!user) return res.status(404).json({ error: 'not found' });
    res.json({ deleted: deleteUser(user.id) });
  } catch (err) {
    bad(res, err);
  }
});

/* ---------------- backups (admin only) ---------------- */

/**
 * How long a login may sit doing nothing before it is signed out.
 *
 * An Admin's, and kept here rather than in a month's settings: it belongs to
 * the installation, not to October. Nought means never, said in words on the
 * screen so nobody turns it off by accident.
 */
authRouter.get('/session-rule', requireAbility('admin'), (_req, res) =>
  res.json({ idle_minutes: idleMinutes() })
);

authRouter.put('/session-rule', requireAbility('admin'), (req, res) => {
  const minutes = setIdleMinutes(req.body?.idle_minutes);
  audit({
    who: req.actor?.name || 'office',
    action: 'changed',
    entity: 'app_settings',
    label: 'how long a login may sit idle',
    to_value: minutes === 0 ? 'never signed out' : `${minutes} minutes`,
  });
  res.json({ idle_minutes: minutes });
});

authRouter.get('/backups', requireAbility('admin'), (_req, res) => {
  res.json({ backups: listBackups(), folder: backupDirectory() });
});

/** Take one now, without waiting for the daily run. */
authRouter.post('/backups', requireAbility('admin'), (_req, res) => {
  try {
    const made = takeBackup();
    pruneBackups();
    res.status(201).json({ backup: { name: made.name, size: made.size, at: made.at } });
  } catch (err) {
    bad(res, err);
  }
});

/** Download one, so a copy can leave the machine. */
authRouter.get('/backups/:name', requireAbility('admin'), (req, res) => {
  const file = backupFile(req.params.name);
  if (!file) return res.status(404).json({ error: 'not found' });
  res.download(file, req.params.name);
});

authRouter.get('/logins', requireAbility('admin'), (req, res) => {
  const ok = req.query.ok === 'true' ? true : req.query.ok === 'false' ? false : undefined;
  /* `slowed` is whoever is being answered slowly right now. Sent with the
     list rather than worked out in the browser, so the rule has one home. */
  res.json({ logins: listLogins({ limit: req.query.limit, ok }), slowed: slowedLogins() });
});
