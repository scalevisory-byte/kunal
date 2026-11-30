import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setOwnGroups, clearOwnGroups } from '../../shared/assetGroups.js';
import { natureOf, natureFromGroup, natureTally } from '../../shared/assetNature.js';

const read = (p) => fs.readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('a type under Fixed assets / Movable assets (or a subgroup of one) takes its nature from the group', () => {
  setOwnGroups(
    [
      { name: 'Fixed assets' },
      { name: 'Movable assets' },
      { name: 'Furniture', parent_name: 'Fixed assets' },
      { name: 'Laptops', parent_name: 'Movable assets' },
      { name: 'IT equipment' },
    ],
    [
      { name: 'Chair', parent_name: 'Furniture' },
      { name: 'Laptop', parent_name: 'Laptops' },
      { name: 'Generator', parent_name: 'Fixed assets' },
      // A desktop is "fixed" by the built-in guess; the office filed it movable.
      { name: 'Desktop', parent_name: 'Movable assets' },
      { name: 'Router', parent_name: 'IT equipment' },
    ]
  );
  try {
    assert.deepEqual(natureOf({ kind: 'Chair' }), { nature: 'fixed', guessed: false, from: 'group' });
    assert.equal(natureOf({ kind: 'Laptop' }).nature, 'movable');
    assert.equal(natureOf({ kind: 'Generator' }).nature, 'fixed');
    assert.equal(natureOf({ kind: 'Desktop' }).nature, 'movable', 'the office group beats the built-in guess');
    // What somebody typed on the asset still wins.
    assert.deepEqual(natureOf({ kind: 'Chair', nature: 'movable' }), { nature: 'movable', guessed: false });
    // A group that says neither leaves the old guess alone.
    assert.equal(natureOf({ kind: 'Router' }).from, undefined);
    assert.equal(natureFromGroup('furniture'), '', 'built-in groups are not read by name');
    const t = natureTally([{ kind: 'Chair' }, { kind: 'Laptop' }, { kind: 'Desktop' }]);
    assert.equal(t.fixed, 1);
    assert.equal(t.movable, 2);
    assert.equal(t.guessed, 0);
  } finally {
    clearOwnGroups();
  }
});

test('the Categories list offers to make the two groups, only the missing ones, once', () => {
  const src = read('frontend/src/components/people/AssetMasters.jsx');
  assert.match(src, /const SPLIT = \['Fixed assets', 'Movable assets'\]/);
  assert.match(src, /missingSplit = SPLIT\.filter/);
  assert.match(src, /kind === 'category' && missingSplit\.length \?/);
  assert.match(read('frontend/src/styles.css'), /\.banner\.master-split \{/);
});
