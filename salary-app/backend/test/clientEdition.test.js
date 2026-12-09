/*
 * A CLIENT'S COPY SHOWS NOTHING OF THE HOUSE (v2.71.0).
 *
 * The HRMS was built for one office and is now installed for others. Its
 * release notes quoted the owner by name, named his staff's codes, his
 * companies and his web addresses; the sign-in page offered his own name as
 * the example. None of that is a client's to read.
 *
 * So: a client's copy is shown the release notes from CLIENT_FROM on, every
 * note from there is written for any office, and the help and the screens
 * carry plain examples. The house copy (the owner's own database, marked
 * `own` by the licence) still sees its whole history.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'client-edition-'));
process.env.DATA_DIR = dataDir;
delete process.env.APP_PASSWORD;

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..', '..');

const db = await import('../src/db.js');
const { editionNow } = await import('../src/licence.js');
const { createServer } = await import('../src/server.js');
const { CHANGELOG, CLIENT_FROM, VERSION, releaseNotes, since, hasNews } = await import('../../shared/version.js');
const { HELP: HELP_TOPICS } = await import('../../shared/help.js');

test.after(() => fs.rmSync(dataDir, { recursive: true, force: true }));

// The house's own words: its owner, its companies, its staff codes, its addresses.
const HOUSE = /booknfly|bnfhrms|scalevisory|scale visory|\bbnf\b|bnf-emp|bnf-assets|dinesh/i;

const textOf = (entry) => [entry.title, ...(entry.items || [])].join('\n');

test('a client is shown the notes from CLIENT_FROM on, the house all of them', () => {
  const client = releaseNotes('client');
  assert.ok(client.length >= 1, 'a client saw no notes at all');
  assert.equal(client[0].version, VERSION, 'the newest note is not the version installed');
  assert.ok(client.some((e) => e.version === CLIENT_FROM), 'the first client note is missing');
  assert.ok(client.length < CHANGELOG.length, 'a client is shown the whole house history');
  assert.equal(releaseNotes('house').length, CHANGELOG.length);
  assert.equal(releaseNotes().length, CHANGELOG.length, 'no edition must mean the house copy, as before');
});

test('never having looked, a client has the client notes to read and no more', () => {
  assert.equal(since('', 'client').length, releaseNotes('client').length);
  assert.equal(since('1.0.0', 'client').length, releaseNotes('client').length);
  assert.equal(hasNews(VERSION, 'client'), false);
  assert.equal(since('', 'house').length, CHANGELOG.length);
});

test('no note a client can read names the house', () => {
  for (const entry of releaseNotes('client')) {
    const hit = textOf(entry).match(HOUSE);
    assert.equal(hit, null, `v${entry.version} says "${hit?.[0]}" - a client reads this note`);
  }
});

test('no help topic names the house', () => {
  for (const topic of HELP_TOPICS) {
    const text = JSON.stringify(topic);
    const hit = text.match(HOUSE);
    assert.equal(hit, null, `help topic "${topic.id}" says "${hit?.[0]}"`);
  }
});

/* Comments may say who asked for what; the text a screen shows may not. */
function stripComments(src) {
  return src
    .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/([^:'"`])\/\/[^\n'"`]*$/gm, '$1');
}

function filesUnder(dir, out = []) {
  for (const name of fs.readdirSync(dir)) {
    const full = path.join(dir, name);
    if (fs.statSync(full).isDirectory()) filesUnder(full, out);
    else if (/\.(jsx?|mjs)$/.test(name)) out.push(full);
  }
  return out;
}

test('no screen shows the house name, its owner or its address as an example', () => {
  /* The two places the house brand legitimately lives: its own brand
     constant, and the asset that is its logo. `why_booknfly` is a stored key
     for an interview question whose text names the company being joined. */
  const allowed = /BOOKNFLY_BRAND|booknfly\.png|why_booknfly/;
  const found = [];
  for (const file of filesUnder(path.join(root, 'frontend', 'src'))) {
    const lines = stripComments(fs.readFileSync(file, 'utf8')).split('\n');
    lines.forEach((line, i) => {
      if (allowed.test(line)) return;
      if (/booknfly\.(travel|com|in)|bnfhrms|scalevisory|dinesh|bnf-emp|bnf-assets/i.test(line)) {
        found.push(`${path.relative(root, file)}:${i + 1}: ${line.trim().slice(0, 100)}`);
      }
    });
  }
  assert.deepEqual(found, [], `house words on a screen:\n${found.join('\n')}`);
});

test('the server says which copy this is: an empty install is a client', async () => {
  assert.equal(editionNow(), 'client');
  const server = await new Promise((r) => {
    const s = createServer().listen(0, '127.0.0.1', () => r(s));
  });
  try {
    const { port } = server.address();
    const state = await (await fetch(`http://127.0.0.1:${port}/api/auth/state`)).json();
    assert.equal(state.edition, 'client');

    // The owner's own copy is the one the licence marked as its own.
    db.setSetting('licence', { ...(db.getSetting('licence', {}) || {}), own: true }, 'test');
    assert.equal(editionNow(), 'house');
    const again = await (await fetch(`http://127.0.0.1:${port}/api/auth/state`)).json();
    assert.equal(again.edition, 'house');
  } finally {
    server.close();
  }
});

test('the sign-in page: the aeroplane is the house theme, and the version is the real one', () => {
  const src = fs.readFileSync(path.join(root, 'frontend', 'src', 'components', 'Login.jsx'), 'utf8');
  assert.doesNotMatch(src, /HRMS v1\.0/, 'the footer printed a version that was never released');
  assert.match(src, /v\{VERSION\}/);
  const at = src.indexOf('M46 0 L22 -6');
  assert.ok(at > 0, 'the aircraft path is gone - update this test');
  const before = src.slice(Math.max(0, at - 900), at);
  assert.match(before, /\{house && \(/, 'the aircraft is drawn on every client\'s sign-in page');
  assert.match(src, /const house = useEdition\(\) === 'house'/);
});
