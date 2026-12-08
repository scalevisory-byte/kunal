#!/usr/bin/env node
/**
 * Makes a licence key for one client's install (v2.62.0) - the command-line
 * twin of Licence-Maker.html, for whoever prefers a terminal.
 *
 *   node make-licence.mjs --private HRMS-licence-PRIVATE-key.pem \
 *        --client "Acme Pvt Ltd" --install ABCD-EFGH --until 2027-12-31 --staff 50
 *
 * --staff is optional (no limit when left out). --id names the key in your own
 * records (default: the client and today's date).
 *
 * THE PRIVATE KEY NEVER GOES ON A CLIENT'S SERVER and never into git. Anybody
 * holding it can make keys for this software.
 */
import { createPrivateKey, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';

const args = {};
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  if (argv[i].startsWith('--')) args[argv[i].slice(2)] = argv[i + 1]?.startsWith('--') ? true : argv[(i += 1)];
}
const die = (m) => {
  console.error(m);
  process.exit(1);
};
if (!args.private) die('--private <pem file> is required');
if (!args.client) die('--client "<name>" is required');
if (!/^[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(args.install || '')) die('--install ABCD-EFGH is required (Admin -> Licence on their install shows it)');
if (!/^\d{4}-\d{2}-\d{2}$/.test(args.until || '')) die('--until YYYY-MM-DD is required');
const staff = args.staff === undefined ? null : Number(args.staff);
if (staff !== null && !(Number.isInteger(staff) && staff > 0)) die('--staff must be a whole number');

const today = new Date().toISOString().slice(0, 10);
const payload = {
  v: 1,
  id: args.id || `${args.client.replace(/\s+/g, '-').slice(0, 30)}-${today}`,
  kid: args.kid || 'k1',
  client: String(args.client).trim(),
  install: String(args.install).toUpperCase(),
  issued_on: today,
  expires_on: args.until,
  max_employees: staff,
};
const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = b64url(Buffer.from(JSON.stringify(payload), 'utf8'));
const key = createPrivateKey(readFileSync(args.private, 'utf8'));
const signature = b64url(sign(null, Buffer.from(part, 'utf8'), key));
console.log(`HRMS1.${part}.${signature}`);
