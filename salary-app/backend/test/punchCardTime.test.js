/*
 * The punch card showed a phone punch at 10:27 as "Punched in at 04:57":
 * it cut the time out of the stored ISO stamp, which is UTC. Run under
 * TZ=Asia/Kolkata on purpose - in UTC both answers are the same text and a
 * test here would prove nothing.
 */
process.env.TZ = 'Asia/Kolkata';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { localStamp } from '../../shared/punchClock.js';

const root = new URL('../../', import.meta.url).pathname;
const strip = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the zone really is India for this file', () => {
  assert.equal(new Date('2026-12-11T00:00:00.000Z').getHours(), 5);
});

test('a punch stamped 04:57 UTC reads 10:27 on the card', () => {
  assert.equal(localStamp('2026-12-11T04:57:12.000Z').slice(11, 16), '10:27');
});

test('the punch card goes through localStamp and never slices the stamp itself', () => {
  const src = strip(readFileSync(join(root, 'frontend/src/components/PunchNow.jsx'), 'utf8'));
  assert.match(src, /const clock = \(iso\) => localStamp\(iso\)\.slice\(11, 16\)/);
  assert.doesNotMatch(src, /String\(iso \|\| ''\)\.slice\(11/);
});

test('no screen cuts a time out of a raw stamp', () => {
  const walk = (dir) => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.(jsx?|mjs)$/.test(f) ? [p] : [];
  });
  const bad = walk(join(root, 'frontend/src')).filter((p) => {
    const src = strip(readFileSync(p, 'utf8'));
    return src.split('\n').some((l) => /\.slice\(11, *(16|19)\)/.test(l) && !/localStamp\(/.test(l));
  });
  assert.deepEqual(bad, []);
});

test('the rail says the date is when the app was updated, not today', () => {
  const app = readFileSync(join(root, 'frontend/src/App.jsx'), 'utf8');
  assert.match(app, /v\{VERSION\} · updated \{BUILT_ON\}/);
});
