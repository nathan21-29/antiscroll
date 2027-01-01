import assert from 'node:assert/strict';
import test from 'node:test';
import '../shared/settings.js';
import '../shared/friction.js';

const { defaults, normalize, wordCounts } = globalThis.AntiScrollSettings;
const { dayKey, ledgerFor, policy, stricter } = globalThis.AntiScrollFriction;

test('default requirements advance and saturate', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 100].map(count => {
    const { tier, wordCount, waitSeconds } = policy(defaults, count);
    return [tier, wordCount, waitSeconds];
  }), [[1, 15, 30], [2, 25, 60], [3, 50, 120], [4, 100, 180], [4, 100, 180], [4, 100, 180]]);
});

test('base settings are floors, and disabling uses the unmodified base', () => {
  for (const wordCount of wordCounts) {
    const settings = { wordCount, waitSeconds: 240 };
    for (let count = 0; count < 5; count++) {
      const result = policy(settings, count);
      assert.ok(result.wordCount >= wordCount);
      assert.equal(result.waitSeconds, 240);
      assert.deepEqual([policy({ ...settings, frictionEnabled: false }, count).wordCount,
        policy({ ...settings, frictionEnabled: false }, count).waitSeconds], [wordCount, 240]);
    }
  }
});

test('custom tiers validate together and cannot decrease', () => {
  const frictionLevels = [10, 15, 25, 50].map((wordCount, index) => ({ wordCount, waitSeconds: 5 * (index + 1) }));
  const custom = normalize({ wordCount: 10, waitSeconds: 1, frictionLevels });
  assert.deepEqual([0, 1, 2, 3].map(count => {
    const { wordCount, waitSeconds } = policy(custom, count);
    return [wordCount, waitSeconds];
  }), [[10, 5], [15, 10], [25, 15], [50, 20]]);
  for (const invalid of [[], [null, ...frictionLevels.slice(1)], [...frictionLevels.slice(0, 3), { wordCount: 10, waitSeconds: 20 }],
    [...frictionLevels.slice(0, 3), { wordCount: 50, waitSeconds: 3601 }]]) {
    assert.deepEqual(normalize({ frictionLevels: invalid }).frictionLevels, defaults.frictionLevels);
  }
});

test('local calendar rolls forward, retains the high-water day on rollback, and handles corrupt data', () => {
  const first = new Date(2027, 0, 3, 23, 59).getTime();
  const next = new Date(2027, 0, 4, 0, 1).getTime();
  const saved = { version: 1, day: dayKey(first), count: 2 };
  assert.deepEqual(ledgerFor(saved, first), saved);
  assert.deepEqual(ledgerFor(saved, next), { version: 1, day: '2027-01-04', count: 0 });
  const future = { version: 1, day: dayKey(next), count: 3 };
  assert.deepEqual(ledgerFor(future, first), future);
  assert.equal(ledgerFor({ version: 1, day: 'invalid', count: -1 }, first).count, 3);
  assert.equal(stricter(policy(defaults, 1), policy(defaults, 0)), true);
  assert.equal(stricter(policy(defaults, 0), policy(defaults, 1)), false);
});
