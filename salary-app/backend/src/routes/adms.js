import express from 'express';
import { hello, receive } from '../adms.js';

/**
 * /iclock - where a branch machine posts its punches (v2.59.0).
 *
 * No password, because a machine cannot type one: it is known by the serial
 * number it sends, and adms.js refuses any serial the office has not set up.
 * What a caller can do here is deliberately tiny - say hello, hand over
 * punches - and none of it reads anything back. There is no route that
 * returns an employee, a punch, or anything from the store.
 *
 * Mounted BEFORE the JSON and form parsers in server.js, because some
 * firmwares post their punches as application/x-www-form-urlencoded, and
 * the form parser would turn tab-separated lines into a meaningless object.
 */
export const admsRouter = express.Router();

admsRouter.use(express.text({ type: () => true, limit: '2mb' }));

/*
 * A crude per-address limit. A real machine talks a few times a minute; a
 * thousand requests a minute from one address is not a machine.
 */
const hits = new Map();
admsRouter.use((req, res, next) => {
  const key = req.ip || 'unknown';
  const minute = Math.floor(Date.now() / 60000);
  const seen = hits.get(key);
  const count = seen && seen.minute === minute ? seen.count + 1 : 1;
  hits.set(key, { minute, count });
  if (hits.size > 5000) hits.clear();
  if (count > 600) return res.status(429).type('text/plain').send('SLOW DOWN');
  next();
});

const reply = (res, out) => res.status(out.status).type('text/plain').send(out.text);
const serialOf = (req) => req.query.SN || req.query.sn || '';

// Older eSSL firmware asks for the .aspx names; both are the same thing.
admsRouter.get(['/cdata', '/cdata.aspx'], (req, res) => {
  reply(res, hello({ serial: serialOf(req), ip: req.ip }));
});

admsRouter.post(['/cdata', '/cdata.aspx'], (req, res) => {
  reply(res, receive({
    serial: serialOf(req),
    table: req.query.table || '',
    stamp: req.query.Stamp ?? req.query.stamp,
    body: typeof req.body === 'string' ? req.body : '',
    ip: req.ip,
  }));
});

/*
 * "Anything for me to do?" - always no. This app never sends a machine a
 * command: not clear the log, not delete a user, not reboot.
 */
admsRouter.get(['/getrequest', '/getrequest.aspx'], (req, res) => {
  res.type('text/plain').send('OK');
});
admsRouter.post(['/devicecmd', '/devicecmd.aspx'], (req, res) => {
  res.type('text/plain').send('OK');
});

admsRouter.use((req, res) => res.status(404).type('text/plain').send('NOT FOUND'));
