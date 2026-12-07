/**
 * A machine at a branch that SENDS its punches to us (v2.59.0).
 *
 * Dinesh, after opening a second branch with an eSSL machine there: "ab branch
 * ka essl machine bhi jodna he". Our own collector (zk/client.js) reads a
 * reader over the office network, which needs this server to REACH the
 * machine - fine at head office, impossible at a branch without a VPN or a
 * port opened on the branch's router, and opening a port is ruled out.
 *
 * So the other direction: the machine's own "Cloud Server" / ADMS setting
 * makes it dial OUT to an address over the internet and post every punch
 * there. That is the push protocol these readers have always spoken to
 * eSSL's and ZKTeco's own servers; this module is the parsing half of it and
 * nothing else - no database, no Express - so it can be tested on its own.
 *
 * THE CONVERSATION, as the machine holds it:
 *
 *   GET  /iclock/cdata?SN=<serial>&options=all   "who am I to you?" - the
 *        reply tells it what to send and from where it left off.
 *   POST /iclock/cdata?SN=<serial>&table=ATTLOG&Stamp=<n>
 *        one line per punch: PIN <tab> YYYY-MM-DD HH:MM:SS <tab> state <tab>
 *        verify ... - and it keeps them until it is told "OK".
 *   GET  /iclock/getrequest?SN=<serial>        "anything for me to do?"
 *
 * WE NEVER SEND A COMMAND. The getrequest reply is always a bare OK. The
 * protocol could tell the machine to clear its log, delete a user or reboot;
 * none of that exists here, for the same reason zkProtocol.js has no
 * CLEAR_ATTLOG - a reader we emptied by mistake is a morning of attendance
 * typed from memory.
 */

/**
 * The serial number as the machine sends it. Letters, digits, dash and
 * underscore only, because it ends up in a query and on screen; anything else
 * is not a serial and is refused rather than tidied into one.
 */
export function cleanSerial(value) {
  const sn = String(value ?? '').trim().toUpperCase();
  return /^[A-Z0-9_-]{4,40}$/.test(sn) ? sn : '';
}

/*
 * A date that cannot be right is not filed. Same bounds the network
 * collector uses: a machine whose clock was never set reads 2000-01-01, and
 * one punch dated then would sit in a month nobody will ever open.
 */
const FIRST_YEAR = 2015;
const LAST_YEAR = 2100;

const STAMP = /^(\d{4})-(\d{1,2})-(\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const two = (n) => String(n).padStart(2, '0');

/** 'YYYY-MM-DD HH:MM:SS', or '' when it is not a real moment. */
export function cleanStamp(text) {
  const m = STAMP.exec(String(text ?? '').trim());
  if (!m) return '';
  // A time with no seconds (9:05) is 9:05:00, not 9:05:NaN.
  const [, y, mo, d, h, mi, s] = m.map((v, i) => (i ? Number(v ?? 0) : v));
  if (y < FIRST_YEAR || y > LAST_YEAR) return '';
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59) return '';
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d < 1 || d > days) return '';
  return `${y}-${two(mo)}-${two(d)} ${two(h)}:${two(mi)}:${two(s)}`;
}

/**
 * The body of an ATTLOG post, into punches.
 *
 * Every line is accounted for: `punches` are the ones worth filing, and
 * `skipped` names the rest by line number and why, because a machine sending
 * forty lines of which we keep thirty-eight should say so rather than look
 * like it lost two.
 *
 * The times are the MACHINE'S LOCAL clock, exactly as the network collector
 * stores them. Nothing here converts a time zone.
 */
export function parseAttlog(body) {
  const punches = [];
  const skipped = [];
  const lines = String(body ?? '').split(/\r?\n/);
  lines.forEach((raw, index) => {
    // Not trimmed: a line that STARTS with a tab has an empty first field,
    // and trimming would slide the date into the punch ID's place.
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) return;
    // Tab is the protocol. Some firmwares pad with spaces instead; a run of
    // two or more spaces is read as the same separator, a single space is
    // not (it is the one between the date and the time).
    const parts = line.includes('\t') ? line.split('\t') : line.split(/\s{2,}/);
    const user = String(parts[0] ?? '').trim();
    const at = cleanStamp(parts[1]);
    if (!user || !/^[A-Za-z0-9_-]{1,24}$/.test(user)) {
      skipped.push({ line: index + 1, why: 'no punch ID on it' });
      return;
    }
    if (!at) {
      skipped.push({ line: index + 1, why: `"${String(parts[1] ?? '').trim()}" is not a date and time` });
      return;
    }
    const state = Number.parseInt(parts[2], 10);
    const verify = Number.parseInt(parts[3], 10);
    punches.push({
      user,
      at,
      state: Number.isFinite(state) ? state : null,
      verify: Number.isFinite(verify) ? verify : null,
    });
  });
  return { punches, skipped, lines: punches.length + skipped.length };
}

/**
 * What the machine is told when it says hello.
 *
 * ATTLOGStamp is where it left off: 'None' makes it send everything it still
 * holds, which is what a machine set up for the first time should do - the
 * store's unique index turns a repeat into nothing, so sending too much costs
 * a little bandwidth and never a duplicate punch.
 *
 * TransFlag asks for punches only: no user list, no fingerprints, no photos.
 * Realtime=1 sends a punch as it happens rather than in a batch, which is what
 * makes the roll call live. No TimeZone is sent - the times are the machine's
 * own and are stored as they come, the same as everywhere else in this app.
 */
export function optionsReply(serial, { stamp = '' } = {}) {
  const at = /^\d+$/.test(String(stamp)) ? String(stamp) : 'None';
  return [
    `GET OPTION FROM: ${serial}`,
    `ATTLOGStamp=${at}`,
    'OPERLOGStamp=9999',
    'ATTPHOTOStamp=9999',
    'ErrorDelay=60',
    'Delay=30',
    'TransTimes=00:00;12:00',
    'TransInterval=1',
    'TransFlag=TransData AttLog',
    'Realtime=1',
    'Encrypt=None',
  ].join('\n');
}

/**
 * The one sentence a refused machine is sent. It is not "OK", so the machine
 * KEEPS its punches and tries again later - which is the point: nothing is
 * lost while the office has not yet said which machine this is.
 */
export const NOT_SET_UP = 'UNKNOWN DEVICE';
