import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/settings.js';
import '../shared/challenge.js';

const { createChallenge, isValidChallenge, isComplete, matchesText, modes } = globalThis.AntiScrollChallenge;
const base = { wordCount: 15, waitMs: 1000, now: 2000, monotonicNow: 50.5 };

test('typing remains the default and legacy records without a mode remain valid', () => {
  const challenge = createChallenge(base);
  assert.equal(challenge.mode, 'typing');
  assert.equal(challenge.wordCount, 15);
  const { mode, ...legacy } = challenge;
  assert.equal(isValidChallenge(legacy), true);
  assert.equal(isComplete(legacy, legacy.prompt, 3000, 1050.5), true);
  assert.equal(isComplete(legacy, '', 3000, 1050.5), false);
  assert.equal(isValidChallenge({ ...legacy, mode: null }), false);
});

test('all modes require the correct input and the monotonic wait', () => {
  assert.deepEqual([...modes], ['typing', 'wait', 'breathing', 'planning']);
  for (const mode of modes) {
    const challenge = createChallenge({ ...base, mode });
    const correct = mode === 'typing' ? challenge.prompt : mode === 'planning' ? 'planned' : '';
    assert.equal(challenge.mode, mode);
    assert.ok(Object.isFrozen(challenge));
    assert.equal(isValidChallenge(challenge), true);
    assert.equal(matchesText(challenge, correct), true);
    assert.equal(isComplete(challenge, correct, 100000, 1050.49), false);
    assert.equal(isComplete(challenge, correct, 100000), false);
    assert.equal(isComplete(challenge, correct, 2001, 1050.5), true);
    assert.equal(isComplete(challenge, correct + ' ', 3000, 1050.5), false);
    assert.equal(isComplete(challenge, null, 3000, 1050.5), false);
    if (mode !== 'typing') {
      assert.equal(challenge.wordCount, 0);
      assert.equal(challenge.prompt, '');
    }
    assert.notEqual(challenge.id, createChallenge({ ...base, mode }).id);
  }
});

test('unknown modes and malformed records cannot complete', () => {
  for (const mode of [null, '', 'unknown', 1, {}, 'WAIT']) {
    assert.throws(() => createChallenge({ ...base, mode }), RangeError);
    const malformed = { ...createChallenge(base), mode };
    assert.equal(isValidChallenge(malformed), false);
    assert.equal(isComplete(malformed, malformed.prompt, 3000, 1050.5), false);
  }
  for (const mode of ['wait', 'breathing', 'planning']) {
    const challenge = createChallenge({ ...base, mode });
    for (const change of [{ prompt: 'word' }, { wordCount: 15 }, { id: '' }, { readyAt: -1 },
      { readyMono: NaN }, { mode: 'typing' }]) {
      const malformed = { ...challenge, ...change };
      assert.equal(isValidChallenge(malformed), false);
      assert.equal(isComplete(malformed, mode === 'planning' ? 'planned' : '', 3000, 1050.5), false);
    }
  }
});

test('alternative modes retain clock validation without requiring typing words', () => {
  for (const mode of ['wait', 'breathing', 'planning']) {
    assert.equal(createChallenge({ mode, now: 10, waitMs: 100 }).wordCount, 0);
    for (const change of [{ now: -1 }, { waitMs: 0 }, { now: Number.MAX_SAFE_INTEGER },
      { monotonicNow: NaN }]) {
      assert.throws(() => createChallenge({ ...base, mode, ...change }), RangeError);
    }
  }
  assert.throws(() => createChallenge({ ...base, mode: 'typing', wordCount: 1 }), RangeError);
});
