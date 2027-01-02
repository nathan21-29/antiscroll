import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/settings.js';

const { defaults, normalize, challengeModes } = globalThis.AntiScrollSettings;

test('focus settings migrate independently and retain valid boundary values', () => {
  const old = normalize({ graceSeconds: 10 });
  assert.equal(old.cooldownEnabled, false);
  assert.deepEqual(old.cooldownMinutes, [5, 10, 20]);
  assert.equal(old.cooldownResetMinutes, 60);
  assert.equal(old.challengeMode, 'typing');
  assert.equal(old.pauseSeconds, 10);
  assert.equal(old.graceSeconds, 10);
  for (const challengeMode of challengeModes) {
    const custom = normalize({ cooldownEnabled: true, cooldownMinutes: [1, 180, 180],
      cooldownResetMinutes: 1440, challengeMode, pauseSeconds: 6 });
    assert.equal(custom.cooldownEnabled, true);
    assert.deepEqual(custom.cooldownMinutes, [1, 180, 180]);
    assert.equal(custom.cooldownResetMinutes, 1440);
    assert.equal(custom.challengeMode, challengeMode);
    assert.equal(custom.pauseSeconds, 6);
    assert.ok(Object.isFrozen(custom.cooldownMinutes));
  }
  assert.equal(normalize({ pauseSeconds: 3600, cooldownResetMinutes: 1 }).pauseSeconds, 3600);
});

test('invalid focus values cannot produce decreasing, unbounded or fractional tiers', () => {
  for (const cooldownMinutes of [[], [1, 2], [1, 2, 3, 4], [5, 4, 20], [0, 2, 3],
    [1, 2, 181], [1, 2.5, 3], [1, , 3], ['1', 2, 3], null]) {
    assert.deepEqual(normalize({ cooldownMinutes }).cooldownMinutes, defaults.cooldownMinutes);
  }
  for (const pauseSeconds of [5, 3601, 6.5, '10', NaN]) {
    assert.equal(normalize({ pauseSeconds }).pauseSeconds, defaults.pauseSeconds);
  }
  for (const cooldownResetMinutes of [0, 1441, 1.5, '60']) {
    assert.equal(normalize({ cooldownResetMinutes }).cooldownResetMinutes, defaults.cooldownResetMinutes);
  }
  assert.equal(normalize({ challengeMode: 'other', cooldownEnabled: 'true' }).challengeMode, 'typing');
  assert.equal(normalize({ cooldownEnabled: 'true' }).cooldownEnabled, false);
});
