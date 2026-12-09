import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
import { generateLayout } from '../src/game/layout.js';
import { seededRandom } from '../src/game/random.js';

// Captured from the original game. Covers rooms, vents, spawn and exit, not
// just the visible grid. Update intentionally if the generator changes.
for (const [seed, expected] of [
  [1, '38c2d504d7cbbd4c6b59540193e3bf66eb75d1feaef53f5fd965ae3f4fdd95d8'],
  [42, '98ba33516ec33c262e57db2384474c680f2c32ec394825b77b95ab97496779d8'],
  [98765, 'e23ea726dec83a120394408c57cbfea00f893272b21c265b74d86e8461828a26'],
]) {
  test(`seed ${seed} reproduces its original sewer layout`, () => {
    const layout = generateLayout(seededRandom(seed));
    assert.equal(createHash('sha256').update(JSON.stringify(layout)).digest('hex'), expected);
  });
}
