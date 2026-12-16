import test from 'node:test';
import assert from 'node:assert/strict';
import { locate, FIX_TRIES, PROBLEMS } from '../../shared/locate.js';

// A fake phone: answers each request in turn from a list of outcomes.
const phone = (outcomes) => {
  const asked = [];
  return {
    asked,
    getCurrentPosition(ok, fail, options) {
      asked.push(options);
      const next = outcomes[asked.length - 1];
      if (next && next.coords) ok(next);
      else fail(next || { code: 2 });
    },
  };
};
const fix = (accuracy) => ({ coords: { latitude: 22.3, longitude: 73.18, accuracy } });

test('the precise fix is used when the phone has one', async () => {
  const geo = phone([fix(12)]);
  const found = await locate(geo);
  assert.equal(found.problem, '');
  assert.equal(found.point.accuracy, 12);
  assert.equal(found.rough, false);
  assert.equal(geo.asked.length, 1);
  assert.equal(geo.asked[0].enableHighAccuracy, true);
});

test('indoors: GPS runs out of time, the Wi-Fi / tower fix is taken instead', async () => {
  const geo = phone([{ code: 3 }, fix(850)]);
  const found = await locate(geo);
  assert.equal(found.problem, '');
  assert.equal(found.point.accuracy, 850, 'a rough fix still punches; the server judges it');
  assert.equal(found.rough, true);
  assert.equal(geo.asked.length, 2);
  assert.equal(geo.asked[1].enableHighAccuracy, false);
});

test('a position the phone cannot get at all is also asked for roughly', async () => {
  const geo = phone([{ code: 2 }, fix(300)]);
  assert.equal((await locate(geo)).point.accuracy, 300);
});

test('a location blocked in the browser is never asked twice', async () => {
  const geo = phone([{ code: 1 }, fix(10)]);
  const found = await locate(geo);
  assert.equal(found.point, null);
  assert.equal(found.problem, PROBLEMS.blocked);
  assert.equal(geo.asked.length, 1);
});

test('both tries failing says so, and says what to check', async () => {
  assert.equal((await locate(phone([{ code: 3 }, { code: 3 }]))).problem, PROBLEMS.slow);
  assert.equal((await locate(phone([{ code: 3 }, { code: 2 }]))).problem, PROBLEMS.failed);
});

test('plain http and no location support are answered without asking', async () => {
  const geo = phone([fix(10)]);
  assert.equal((await locate(geo, { secure: false })).problem, PROBLEMS.insecure);
  assert.equal(geo.asked.length, 0);
  assert.equal((await locate(null)).problem, PROBLEMS.none);
});

test('the first try is the precise one and the last the forgiving one', () => {
  assert.equal(FIX_TRIES[0].enableHighAccuracy, true);
  assert.equal(FIX_TRIES.at(-1).enableHighAccuracy, false);
  assert.ok(FIX_TRIES.at(-1).timeout >= FIX_TRIES[0].timeout);
});
