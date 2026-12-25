/*
 * Installing and updating at a client (v2.63.0, selling step 5).
 *
 * Dinesh's three answers: the HRMS runs on the CLIENT's own PC (the same
 * zip as BOOKNFLY's), updates go out as ONE zip run with UPDATE.ps1, and his
 * side keeps a register of clients in the Licence Maker. And the standing
 * rule from step 1: BOOKNFLY's own install must not move.
 *
 * There is no PowerShell here, so the scripts are checked for structure and
 * for the facts that matter; the Licence Maker's register is checked by
 * running its own code.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { psProblems } from './helpers/psStructure.js';
import { readSupplierDetails, supplierDetails } from '../../shared/licence.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const ps = (f) => read(`deploy/windows-local/${f}`);
const bundle = read('deploy/make-bundle.sh');
const update = read('deploy/make-update.sh');
const maker = read('deploy/licence/Licence-Maker.html');

test('the bundle never ships backend/data, in either edition', () => {
  // backend/data is where a development database, documents and photos sit.
  assert.match(bundle, /rm -rf "\$B\/app\/backend\/data"/);
  assert.match(bundle, /test ! -e "\$B\/app\/backend\/data"/, 'and the build checks it really went');
  assert.match(bundle, /salary\.db\*.*seed\.json.*\*\.pem/s, 'no database, seed or key file anywhere in the app');
  // The removal sits before either edition branches, so it covers both.
  assert.ok(bundle.indexOf('rm -rf "$B/app/backend/data"') < bundle.indexOf('if [ "$EDITION" = "client" ]; then\n  for f in'));
});

test('--client builds a neutral setup zip; plain still builds BOOKNFLY\'s', () => {
  assert.match(bundle, /--client\) EDITION="client"/);
  assert.match(bundle, /ZIP="HRMS-setup-v\$\{VER\}\.zip"/);
  assert.match(bundle, /TOP="BNFHRMS"; ZIP="BNFHRMS\.zip"/, 'BOOKNFLY\'s zip keeps its name and folder');
  const client = bundle.slice(bundle.indexOf('if [ "$EDITION" = "client" ]; then\n  for f in'), bundle.indexOf('\nelse\n  cp "$HERE/deploy/windows-local/"*.ps1'));
  assert.match(client, /for f in INSTALL START STOP UPDATE RETIRE-KEY;/);
  for (const bnfOnly of ['GO-LIVE', 'TUNNEL', 'ESSL', 'PADHO']) assert.ok(!client.includes(bnfOnly), `${bnfOnly} is BOOKNFLY's`);
  assert.match(client, /TaskName=HRMS/);
  assert.match(client, /PublicUrl=\\r/, 'a client has no public address');
  assert.match(client, /Lan=yes/);
  assert.match(bundle, /TaskName=BNFHRMS\\r\\nPublicUrl=https:\/\/hrms\.booknfly\.travel/);
});

test('the client README names nobody', () => {
  const readme = read('deploy/client/README.txt');
  assert.ok(!/booknfly|bnf|dinesh|vadodara|scalevisory/i.test(readme));
  assert.ok(/[^\x00-\x7f]/.test(readme) === false, 'plain ASCII: Notepad on any Windows reads it');
  assert.match(readme, /Copy details for your supplier/);
});

test('the client update zip carries no BOOKNFLY jobs', () => {
  assert.match(update, /--client\) CLIENT=true/);
  assert.match(update, /HRMS-update-v\$\{VER:-unknown\}\.zip/);
  assert.match(update, /BNFHRMS-update-v\$\{VER:-unknown\}\.zip/, 'BOOKNFLY\'s update keeps its name');
  const guarded = update.slice(update.indexOf('if [ "$CLIENT" = false ]; then'), update.indexOf('\nfi\n', update.indexOf('if [ "$CLIENT" = false ]; then')));
  for (const f of ['ESSL-CHECK', 'ESSL-PULL', 'GO-LIVE', 'TUNNEL']) assert.ok(guarded.includes(`${f}.ps1`), `${f} only for BOOKNFLY`);
});

test('INSTALL reads the edition, finds a free port, and opens the office network only', () => {
  const s = ps('INSTALL.ps1');
  assert.match(s, /Join-Path \$PSScriptRoot 'EDITION\.txt'/);
  assert.match(s, /TaskName = 'BNFHRMS'; PublicUrl = 'https:\/\/hrms\.booknfly\.travel'/, 'no EDITION.txt = BOOKNFLY, as before');
  assert.match(s, /function PortBusy/);
  assert.match(s, /\$edition\.Lan -eq 'yes'/);
  assert.match(s, /-Profile Domain,Private/, 'never Public: a laptop on cafe wifi stays shut');
  assert.ok(!/-Profile[^\n]*Public/.test(s));
});

test('UPDATE finds its own install, and copies the database before touching anything', () => {
  const s = ps('UPDATE.ps1');
  assert.match(s, /@\('BNFHRMS', 'HRMS'\)/);
  assert.match(s, /more than one HRMS task[\s\S]{0,300}-TaskName/, 'two installs on one PC: it asks rather than guesses');
  assert.match(s, /PORT/);
  assert.match(s, /DATA_DIR/);
  const copy = s.indexOf('"salary-before-update-"');
  assert.ok(copy > 0, 'a dated copy of the database');
  assert.ok(copy < s.indexOf('Move-Item $to $backup'), 'taken before the new files go in');
  assert.match(s, /nothing was changed/);
});

test('START, STOP and RETIRE-KEY follow the edition', () => {
  for (const f of ['START.ps1', 'STOP.ps1']) assert.match(ps(f), /EDITION\.txt/);
  assert.match(ps('RETIRE-KEY.ps1'), /PORT\\s\*=/, 'the port comes from the install, not a fixed 3002');
});

test('every script it touches holds together and is plain ASCII', () => {
  for (const f of ['INSTALL.ps1', 'UPDATE.ps1', 'START.ps1', 'STOP.ps1', 'RETIRE-KEY.ps1']) {
    const s = ps(f);
    assert.deepEqual(psProblems(s, f), [], f);
    assert.ok(![...s].some((c) => c.charCodeAt(0) > 127), `${f} is not ASCII`);
    assert.notEqual(s.charCodeAt(0), 0xfeff, `${f} has a BOM`);
  }
});

test('the supplier details carry what a key needs and nothing private', () => {
  const now = {
    mode: 'trial', ends_on: '2027-01-07', install_code: 'ABCD-EFGH', version: '2.63.0', headcount: 42,
    client_name: 'Acme Travels', licence: null,
  };
  const text = supplierDetails(now);
  assert.equal(text, [
    'Name: Acme Travels', 'Install code: ABCD-EFGH', 'Version: 2.63.0', 'People on the payroll: 42',
    'Licence: trial until 2027-01-07 (trial)',
  ].join('\n'));
  assert.deepEqual(readSupplierDetails(text), {
    name: 'Acme Travels', install: 'ABCD-EFGH', version: '2.63.0', headcount: '42', licence: 'trial until 2027-01-07 (trial)',
  });
  const licensed = supplierDetails({ ...now, mode: 'licensed', licence: { client: 'Acme', expires_on: '2027-12-31', max_employees: 50 } });
  assert.match(licensed, /Licence: Acme until 2027-12-31, up to 50 people \(licensed\)/);
  // What WhatsApp does to a paste: bold stars, lower case, chat around it.
  const pasted = 'ok sir\n*Name:* Acme\n*install code:* abcd-efgh \nPeople on the payroll: lots\nthanks';
  assert.deepEqual(readSupplierDetails(pasted), { name: 'Acme', install: 'ABCD-EFGH', version: '', headcount: '', licence: '' });
  assert.equal(readSupplierDetails('Install code: 12').install, '', 'a code that is not a code is not guessed at');
});

/* The Licence Maker loads nothing; run its own code in a box with a fake page. */
function makerScope() {
  const js = maker.slice(maker.indexOf('<script>') + 8, maker.indexOf('</script>'));
  const store = new Map();
  const el = () => ({
    addEventListener() {}, textContent: '', value: '', hidden: false, className: '',
    insertRow() { return { insertCell: () => ({ appendChild() {}, append() {} }) }; },
  });
  const ctx = {
    document: { getElementById: el, createElement: el, execCommand() {} },
    window: { crypto: { subtle: {} } },
    crypto: { subtle: {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    TextEncoder, URL, Blob, btoa, atob, confirm: () => true, setTimeout, navigator: {},
  };
  vm.createContext(ctx);
  vm.runInContext(`${js}\n;globalThis.__x = { readSupplierDetails, upsert, statusOf, registerCsv, loadRegister, saveRegister, REGISTER_KEY };`, ctx);
  return { ...ctx.__x, store };
}

test('the Licence Maker reads the details exactly as the HRMS writes them', () => {
  const m = makerScope();
  for (const text of [
    supplierDetails({ mode: 'own', install_code: 'WXYZ-2345', version: '2.63.0', headcount: 7, client_name: 'X' }),
    'ok sir\n*Name:* Acme\n*install code:* abcd-efgh \nPeople on the payroll: lots',
    '',
  ]) {
    assert.deepEqual({ ...m.readSupplierDetails(text) }, readSupplierDetails(text));
  }
});

test('the register: one line per install, renewals update it, and it exports', () => {
  const m = makerScope();
  let rows = m.upsert([], { install: 'ABCD-EFGH', client: 'Acme', until: '2099-01-01', staff: 50, keys: 1 });
  rows = m.upsert(rows, { install: 'ABCD-EFGH', version: '2.63.0', headcount: '42' });
  rows = m.upsert(rows, { install: 'ABCD-EFGH', until: '2099-12-31', keys: 2, version: '' });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].until, '2099-12-31');
  assert.equal(rows[0].version, '2.63.0', 'a blank in a later patch never wipes what was known');
  assert.equal(rows[0].keys, 2);
  assert.equal(m.statusOf({ until: '2000-01-01' }).cls, 'bad');
  assert.equal(m.statusOf({}).text, 'no key yet');
  m.saveRegister(rows);
  assert.equal(m.loadRegister().length, 1);
  assert.equal(m.REGISTER_KEY, 'hrms-licence-register-v1');
  const csv = m.registerCsv([{ ...rows[0], client: 'Acme, "Pvt" Ltd' }]);
  assert.ok(csv.startsWith('\ufeff'), 'Excel reads the BOM as UTF-8');
  assert.match(csv, /"Acme, ""Pvt"" Ltd",ABCD-EFGH,2099-12-31,50,2\.63\.0,42/);
});

test('the Licence Maker still reaches nothing outside itself', () => {
  assert.ok(!/fetch\(|XMLHttpRequest|<script[^>]+src|<link[^>]+href|https?:\/\//.test(maker));
  // The register keeps install codes and dates - never the private key.
  const js = maker.slice(maker.indexOf('<script>'));
  assert.ok(!/setItem\([^)]*privateKey/.test(js));
  assert.equal((js.match(/localStorage\.setItem/g) || []).length, 1, 'one write, the register');
});

test('the vendor guide stays out of every zip', () => {
  assert.ok(!bundle.includes('VENDOR-GUIDE'));
  assert.ok(!update.includes('VENDOR-GUIDE'));
  assert.ok(fs.existsSync(path.join(root, 'deploy/client/VENDOR-GUIDE.md')));
});

/*
 * WHAT SHIPS TO A CLIENT NAMES NONE OF BOOKNFLY'S STAFF. The release notes,
 * the help and the code comments were written off BOOKNFLY's live screens and
 * named real people; every client would have read them under "What's new".
 * Held as hashes of the words, so this test does not carry the names either.
 */
import { createHash } from 'node:crypto';

const STAFF_WORDS = new Set([
  'd59264284294694c', '392bd37b39b28c50', '02727a83c3b6202b', 'ac1d33e172cc72a3', '29b2c4729c4eb6f4',
  '79624b00a73942b9', 'ec8d3a0ccf942525', '5505343ef39fdf4c', '77712646ee3e4943', 'faee89e8f5e28648',
  '4aabea51a82b2da9', '9423c402cdab00bf', 'db693867e47e82da', 'c89c64c45cb84fe1', '38c4d01002ad73b2',
  '0541075620e1f2ae', 'b3aef52f37cf7f90', 'daf1a1ead92d3238', '899f7e89df6ee5ed', '1f3cc79b403f5920',
  '27f0ae2f3fdaacc5', '8a87b903cc6405c2', '7002b05e50c64daf', '640849a4599b3a8d', '0329008071221e45',
]);
const hashOf = (w) => createHash('sha256').update(w).digest('hex').slice(0, 16);

function* shipped(dir) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') yield* shipped(rel); }
    else if (/\.(js|jsx|mjs|css|html|txt|ps1)$/.test(e.name)) yield rel;
  }
}

test('nothing that ships to a client names BOOKNFLY staff', () => {
  const files = [...shipped('shared'), ...shipped('backend/src'), ...shipped('frontend/src'), 'deploy/client/README.txt', 'deploy/client/DOMAIN.ps1',
    ...['INSTALL', 'UPDATE', 'START', 'STOP', 'RETIRE-KEY'].map((f) => `deploy/windows-local/${f}.ps1`)];
  const found = [];
  for (const f of files) {
    const words = new Set(read(f).toUpperCase().match(/[A-Z]{4,}/g) || []);
    for (const w of words) if (STAFF_WORDS.has(hashOf(w))) found.push(`${f}: ${w}`);
  }
  assert.deepEqual(found, []);
});

/*
 * A client's own web address (v2.79.3). Asked for setting up Arrohan's HRMS on
 * its own PC with a domain: the client zip had no way onto the internet at all.
 */
test('DOMAIN.ps1 ships in every client zip; cloudflared only with --domain', () => {
  const client = bundle.slice(bundle.indexOf('if [ "$EDITION" = "client" ]; then\n  for f in'), bundle.indexOf('\nelse\n  cp "$HERE/deploy/windows-local/"*.ps1'));
  assert.match(client, /cp "\$HERE\/deploy\/client\/DOMAIN\.ps1" "\$B\/"/);
  assert.match(client, /if \[ "\$DOMAIN" = "yes" \]; then[\s\S]*cloudflared\.exe[\s\S]*MS Windows/);
  assert.match(bundle, /--domain is for a client copy/, 'BOOKNFLY\'s own zip keeps TUNNEL.ps1 and nothing else');
  assert.match(bundle, /ZIP="HRMS-setup-v\$\{VER\}-domain\.zip"/);
});

test('DOMAIN.ps1 is the client\'s, touches only its own tunnel, and holds together', () => {
  const s = read('deploy/client/DOMAIN.ps1');
  assert.deepEqual(psProblems(s, 'DOMAIN.ps1'), []);
  assert.ok(![...s].some((c) => c.charCodeAt(0) > 127), 'plain ASCII');
  assert.ok(!/booknfly|bnf|dinesh|arrohan|scalevisory|senacanton/i.test(s), 'names nobody');
  assert.match(s, /EDITION\.txt/, 'the app task comes from the edition');
  assert.match(s, /\$TunnelTask = \$AppTask \+ '-Tunnel'/);
  assert.match(s, /PORT\\s\*=/, 'the port comes from the install');
  // Nothing belonging to another tunnel: no service commands, no config file.
  assert.ok(!/Stop-Service|Start-Service|Restart-Service|service install|config\.yml'/.test(s));
  // Only its own task is ever replaced.
  assert.match(s, /Unregister-ScheduledTask -TaskName \$TunnelTask/);
  assert.ok(!/Unregister-ScheduledTask -TaskName \$AppTask/.test(s));
  // It sets PUBLIC_URL and leaves SECURE_COOKIES alone, so the office http address keeps signing in.
  assert.match(s, /PUBLIC_URL=https:/);
  assert.ok(!/SECURE_COOKIES=true/.test(s));
});

test('the sign-in cookie is Secure over https by itself, and not over plain http', async () => {
  // auth.js opens the database, so it gets one of its own, removed after.
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'domain-cookie-'));
  process.env.DATA_DIR = dir;
  test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { setSessionCookie } = await import('../src/auth.js');
  const cookieFor = (secure) => {
    const out = [];
    setSessionCookie({ req: { secure }, append: (_k, v) => out.push(v) }, 'tok');
    return out[0];
  };
  assert.match(cookieFor(true), /; Secure$/);
  assert.ok(!/Secure/.test(cookieFor(false)), 'the office http address must keep signing in');
});

test('INSTALL holds its window open at the end, finished or failed', () => {
  // Run with PowerShell relaunches it as Administrator in a window that
  // closes when the script ends: without this the office password flashes
  // past, and an error reads as the window blinking shut.
  const s = fs.readFileSync(path.join(root, 'deploy/windows-local/INSTALL.ps1'), 'utf8');
  const fin = s.slice(s.lastIndexOf('} finally {'));
  assert.match(fin, /Read-Host 'Press Enter to close'/);
  assert.match(s, /\} catch \{[\s\S]*It did not finish/);
  assert.doesNotMatch(s, /throw "Missing:/);
});

test('an update zip names the install it is for, so two HRMS on one PC need no -TaskName', () => {
  const u = fs.readFileSync(path.join(root, 'deploy/make-update.sh'), 'utf8');
  assert.match(u, /printf 'HRMS\\r\\n' > "\$U\/FOR-TASK\.txt"/);
  assert.match(u, /printf 'BNFHRMS\\r\\n' > "\$U\/FOR-TASK\.txt"/);
  const s = ps('UPDATE.ps1');
  const read = s.indexOf("'FOR-TASK.txt'");
  const ask = s.indexOf('more than one HRMS task');
  assert.ok(read > 0 && read < ask, 'the marker is read before it gives up and asks');
  assert.match(s, /\$named -and \(Get-ScheduledTask -TaskName \$named/, 'only a task that really exists');
});
