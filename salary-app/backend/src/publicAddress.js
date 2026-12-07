/**
 * Does the address the app hands out actually exist on the internet? (v2.59.1)
 *
 * PUBLIC_URL builds every link the app gives away - punch links, the branch
 * machine's server address - and GO-LIVE.ps1 set it to hrms.booknfly.travel.
 * Until that name is set up at Cloudflare it does not exist (Chrome:
 * DNS_PROBE_FINISHED_NXDOMAIN), so every link built from it is dead, and a
 * branch machine pointed at it never arrives - while the office, on the old
 * address, sees nothing wrong at all. This asks the one question that tells
 * the two apart, and says so on the screens that hand addresses out.
 *
 * Three answers, never two: true (it resolves), false (the name does not
 * exist - ENOTFOUND), null (could not tell - no DNS here, a timeout). Only
 * false is a fault worth saying; "could not tell" must not read as broken.
 */
import dns from 'node:dns/promises';
import { config } from './config.js';

const KEEP_MS = 10 * 60 * 1000;
const WAIT_MS = 3000;
let cache = { host: '', at: 0, resolves: null };

export const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};

/** A name a phone or a machine elsewhere could reach - not localhost, not an IP. */
export const isPublicName = (host) =>
  !!host && host.includes('.') && host !== 'localhost' && !/^[\d.]+$/.test(host) && !host.includes(':');

/*
 * "Not found" is only believed when a name that certainly exists IS found from
 * the same machine. A server whose DNS is broken answers ENOTFOUND for
 * everything - google.com included - and must read as "could not tell", never
 * as "your address does not exist".
 */
const CONTROL = 'cloudflare.com';

const ask = async (lookup, host) => {
  try {
    await Promise.race([
      lookup(host),
      new Promise((_, reject) => {
        const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'ETIMEOUT' })), WAIT_MS);
        t.unref?.();
      }),
    ]);
    return 'found';
  } catch (err) {
    return err?.code === 'ENOTFOUND' ? 'missing' : 'unknown';
  }
};

export async function resolves(host, { now = Date.now(), lookup = dns.lookup } = {}) {
  if (!isPublicName(host)) return null;
  if (cache.host === host && now - cache.at < KEEP_MS) return cache.resolves;
  const first = await ask(lookup, host);
  let answer = null;
  if (first === 'found') answer = true;
  else if (first === 'missing') answer = (await ask(lookup, CONTROL)) === 'found' ? false : null;
  cache = { host, at: now, resolves: answer };
  return answer;
}

export const forgetResolves = () => { cache = { host: '', at: 0, resolves: null }; };

/**
 * The address to put in a link handed out now.
 *
 * PUBLIC_URL when it exists on the internet; when it is known NOT to exist,
 * the address this very request came in on, if that is a real name - the
 * office reached the app through it a moment ago, so it works. Never invented.
 */
export async function linkBase(req) {
  const configured = config.publicUrl || '';
  const host = hostOf(configured);
  const ok = configured ? await resolves(host) : null;
  const here = String(req?.hostname || '').toLowerCase();
  const usable = isPublicName(here) && here !== host ? here : '';
  if (configured && ok === false) {
    return {
      base: usable ? `https://${usable}` : configured,
      configured,
      resolves: false,
      here: usable,
      note: usable
        ? `${host} does not exist on the internet yet, so this uses ${usable}, the address the office is on now.`
        : `${host} does not exist on the internet yet - a link to it will not open.`,
    };
  }
  return { base: configured, configured, resolves: ok, here: usable, note: '' };
}
