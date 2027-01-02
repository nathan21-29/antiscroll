import assert from 'node:assert/strict';
import test from 'node:test';
import '../shared/settings.js';
import '../shared/friction.js';
import '../shared/state.js';

const { create, restore, transition, snapshot, nextDeadline } = globalThis.AntiScrollState;
const { defaults, normalize, wordCounts, durationLimits } = globalThis.AntiScrollSettings;
const now = 10_000;
const checkingDeadline = now + 3000;

const observe = (state, kind, at, settings) => transition(state, { type: 'observation', kind }, at, settings);
const tick = (state, at, settings) => transition(state, { type: 'tick' }, at, settings);
const activity = (state, at, settings) => transition(state, { type: 'activity' }, at, settings);
const startFull = (state, at, settings) => transition(state, { type: 'start-full' }, at, settings);

test('settings validate fields independently using positive bounded integer seconds', () => {
  assert.deepEqual(normalize(), defaults);
  assert.deepEqual(wordCounts, [10, 15, 25, 50, 100]);
  assert.deepEqual(normalize({ graceSeconds: 5, waitSeconds: 2, browseSeconds: 7, wordCount: 25, diagnostics: true }), {
    ...defaults,
    graceSeconds: 5, waitSeconds: 2, browseSeconds: 7, wordCount: 25, diagnostics: true,
  });
  assert.deepEqual(normalize({ graceSeconds: NaN, waitSeconds: '20', browseSeconds: 0, wordCount: 20, diagnostics: 1 }), defaults);
  assert.deepEqual(normalize({ graceSeconds: durationLimits.max + 1, waitSeconds: 0.5, browseSeconds: Infinity }), defaults);
  for (const wordCount of wordCounts) assert.equal(normalize({ wordCount }).wordCount, wordCount);
});

test('expansion settings migrate partial values and reject malformed or sparse friction schedules', () => {
  const levels = [
    { wordCount: 10, waitSeconds: 1 }, { wordCount: 10, waitSeconds: 1 },
    { wordCount: 25, waitSeconds: 200 }, { wordCount: 50, waitSeconds: 3600 },
  ];
  const settings = normalize({ youtubeEnabled: false, youtubeDailySeconds: 86400,
    youtubeBrowseSeconds: 1, frictionEnabled: false, frictionLevels: levels,
    usageEnabled: false, usageRetentionDays: 7 });
  assert.deepEqual(settings, { ...defaults, youtubeEnabled: false, youtubeDailySeconds: 86400,
    youtubeBrowseSeconds: 1, frictionEnabled: false, frictionLevels: levels,
    usageEnabled: false, usageRetentionDays: 7 });
  assert.notEqual(settings.frictionLevels, levels);
  assert.ok(settings.frictionLevels.every(Object.isFrozen));
  for (const malformed of [Array(4), [levels[0], , levels[2], levels[3]],
    [null, ...levels.slice(1)], [...levels.slice(0, 3), levels[0]], levels.slice(1)]) {
    assert.deepEqual(normalize({ frictionLevels: malformed }).frictionLevels, defaults.frictionLevels);
  }
  assert.deepEqual(normalize({ youtubeDailySeconds: 86401, usageRetentionDays: 8 }), defaults);
});

test('checking awaits reliable observations and a confirmed initial zero blocks immediately', () => {
  const initial = create(now);
  assert.equal(snapshot(initial, now).mode, 'CHECKING');
  assert.equal(nextDeadline(initial), checkingDeadline);
  assert.equal(observe(initial, 'unknown', checkingDeadline - 1), initial);
  const zero = observe(initial, 'zero', checkingDeadline - 1);
  assert.equal(snapshot(zero, checkingDeadline - 1).mode, 'BLOCKED');
  assert.equal(nextDeadline(zero), null);
  assert.equal(snapshot(observe(zero, 'unknown', checkingDeadline + 1), checkingDeadline + 1).mode, 'BLOCKED');
});

test('positive then confirmed zero begins grace exactly once; genuine zero activity resets it', () => {
  const positive = observe(create(now), 'positive', now + 1);
  assert.equal(snapshot(positive, now + 1).mode, 'DM_UNREAD');
  assert.equal(nextDeadline(positive), null);
  assert.equal(activity(positive, now + 2), positive);
  const graceStart = now + 3;
  const grace = observe(positive, 'zero', graceStart);
  assert.equal(grace.dmDeadline, graceStart + 180_000);
  assert.equal(snapshot(grace, graceStart).mode, 'DM_GRACE');
  assert.equal(observe(grace, 'zero', graceStart + 1000), grace);
  const reset = activity(grace, graceStart + 2000);
  assert.equal(reset.dmDeadline, graceStart + 182_000);
  assert.equal(snapshot(reset, reset.dmDeadline - 1).mode, 'DM_GRACE');
  assert.equal(snapshot(reset, reset.dmDeadline).mode, 'BLOCKED');
  const expired = tick(reset, reset.dmDeadline);
  assert.equal(expired.dmDeadline, null);
  assert.equal(activity(expired, reset.dmDeadline + 1), expired);
  assert.equal(observe(expired, 'zero', reset.dmDeadline + 2), expired);
});

test('new unread suspends grace with a later zero establishing a new deadline', () => {
  const first = observe(create(now), 'positive', now + 1);
  const grace = observe(first, 'zero', now + 2);
  const nextPositive = observe(grace, 'positive', now + 1000);
  assert.equal(nextPositive.dmDeadline, null);
  assert.equal(snapshot(nextPositive, now + 200_000).mode, 'DM_UNREAD');
  const secondGrace = observe(nextPositive, 'zero', now + 200_001);
  assert.equal(secondGrace.dmDeadline, now + 380_001);
});

test('unknown fallback is bounded and resolves only with reliable evidence', () => {
  const settings = { graceSeconds: 5 };
  const initial = create(now);
  const temporary = tick(initial, checkingDeadline, settings);
  assert.equal(snapshot(temporary, checkingDeadline).mode, 'TEMP_DM');
  assert.equal(nextDeadline(temporary), checkingDeadline + 5000);
  assert.equal(observe(temporary, 'unknown', checkingDeadline + 1000, settings), temporary);
  assert.equal(activity(temporary, checkingDeadline + 1999, settings), temporary);

  const zero = observe(temporary, 'zero', checkingDeadline + 1, settings);
  assert.equal(zero.dmMode, 'BLOCKED');
  const positive = observe(temporary, 'positive', checkingDeadline + 1, settings);
  assert.equal(positive.dmMode, 'DM_UNREAD');
  const grace = observe(positive, 'zero', checkingDeadline + 2, settings);
  assert.equal(grace.dmMode, 'DM_GRACE');
  assert.equal(grace.dmDeadline, checkingDeadline + 2 + 5000);

  const expiry = temporary.dmDeadline;
  assert.equal(snapshot(temporary, expiry).mode, 'BLOCKED');
  const expired = tick(temporary, expiry, settings);
  assert.equal(nextDeadline(expired), null);
  assert.equal(observe(expired, 'unknown', expiry + 1, settings), expired);
  assert.equal(observe(expired, 'unknown', expiry + 5000, settings), expired);
  const restored = restore(JSON.parse(JSON.stringify(expired)), expiry + 6000, settings);
  assert.equal(snapshot(restored, expiry + 6000).mode, 'BLOCKED');
  assert.equal(observe(restored, 'unknown', expiry + 6001, settings), restored);
  assert.equal(tick(initial, expiry + 1, settings).dmMode, 'BLOCKED');
});

test('loss of reliable unread evidence is bounded and unknown during grace preserves its deadline', () => {
  const positive = observe(create(now), 'positive', now + 1);
  const fallback = observe(positive, 'unknown', now + 2);
  assert.equal(fallback.dmMode, 'TEMP_DM');
  assert.equal(fallback.dmDeadline, now + 2 + 180_000);
  assert.equal(observe(fallback, 'unknown', now + 2000), fallback);
  const grace = observe(positive, 'zero', now + 2);
  const unknownGrace = observe(grace, 'unknown', now + 3);
  assert.equal(unknownGrace.dmMode, 'DM_GRACE');
  assert.equal(unknownGrace.dmDeadline, grace.dmDeadline);
  assert.equal(activity(unknownGrace, now + 4), unknownGrace);
  const knownGrace = observe(unknownGrace, 'zero', now + 5);
  assert.equal(knownGrace.dmDeadline, grace.dmDeadline);
  assert.equal(activity(knownGrace, now + 6).dmDeadline, now + 6 + 180_000);
});

test('a verified read after transient unknown starts grace once, within the fallback window', () => {
  const settings = { graceSeconds: 5, browseSeconds: 10 };
  const positive = observe(create(now), 'positive', now + 1, settings);
  const unknown = observe(positive, 'unknown', now + 2, settings);
  assert.equal(unknown.pendingRead, true);
  const restored = restore(JSON.parse(JSON.stringify(unknown)), now + 3, settings);
  const grace = observe(restored, 'zero', now + 4, settings);
  assert.equal(grace.dmMode, 'DM_GRACE');
  assert.equal(grace.dmDeadline, now + 5004);
  assert.equal(grace.dmDurationMs, 5000);
  assert.equal(observe(grace, 'zero', now + 5, settings), grace);
  const expired = tick(unknown, unknown.dmDeadline, settings);
  assert.equal(observe(expired, 'zero', unknown.dmDeadline + 1, settings).dmMode, 'BLOCKED');
});

test('timed grant durations survive settings changes and restart', () => {
  const settings = { graceSeconds: 5, browseSeconds: 10 };
  const positive = observe(create(now), 'positive', now + 1, settings);
  const grace = observe(positive, 'zero', now + 2, settings);
  const full = startFull(grace, now + 3, settings);
  const restored = restore(JSON.parse(JSON.stringify(full)), now + 4, { graceSeconds: 1, browseSeconds: 1 });
  const view = snapshot(restored, now + 4);
  assert.equal(view.dmDurationMs, 5000);
  assert.equal(view.fullDurationMs, 10000);
  assert.equal(snapshot(tick(restored, full.fullDeadline, settings), full.fullDeadline).fullDurationMs, null);
});

test('full browsing has precedence through its fixed deadline while independent DM state evolves', () => {
  const blocked = observe(create(now), 'zero', now + 1);
  const full = startFull(blocked, now + 2, { browseSeconds: 60, graceSeconds: 5 });
  assert.equal(snapshot(full, now + 2).mode, 'FULL');
  const deadline = now + 2 + 60_000;
  assert.equal(full.fullDeadline, deadline);
  assert.equal(startFull(full, now + 1000), full);
  const positive = observe(full, 'positive', now + 3000);
  assert.equal(snapshot(positive, now + 3000).mode, 'FULL');
  assert.equal(snapshot(positive, now + 3000).dmMode, 'DM_UNREAD');
  const grace = observe(positive, 'zero', now + 4000, { graceSeconds: 5 });
  assert.equal(nextDeadline(grace), now + 9000);
  const result = tick(grace, now + 9000);
  assert.equal(snapshot(result, now + 9000).mode, 'FULL');
  assert.equal(nextDeadline(result), deadline);
  assert.equal(snapshot(result, deadline).mode, 'BLOCKED');
  assert.equal(tick(result, deadline).fullDeadline, null);
  assert.equal(snapshot(positive, deadline).mode, 'DM_UNREAD');
});

test('restart restores original active finite deadlines and revalidates indefinite unread grants', () => {
  const temporary = tick(create(now), checkingDeadline);
  const full = startFull(temporary, checkingDeadline + 1);
  const at = checkingDeadline + 1000;
  const restored = restore(JSON.parse(JSON.stringify(full)), at);
  assert.equal(restored.fullDeadline, full.fullDeadline);
  assert.equal(restored.dmDeadline, full.dmDeadline);
  assert.equal(snapshot(restored, at).mode, 'FULL');
  const afterDm = restore(restored, full.dmDeadline);
  assert.equal(afterDm.dmDeadline, null);
  assert.equal(afterDm.fullDeadline, full.fullDeadline);
  assert.equal(restore(afterDm, full.fullDeadline).fullDeadline, null);

  const positive = observe(full, 'positive', at);
  const rechecking = restore(positive, at + 1);
  assert.equal(rechecking.dmMode, 'CHECKING');
  assert.equal(rechecking.checkingDeadline, at + 1 + 3000);
  assert.equal(rechecking.unread, 'unknown');
  assert.equal(rechecking.fullDeadline, full.fullDeadline);
  assert.equal(snapshot(observe(rechecking, 'zero', at + 2), at + 2).dmMode, 'BLOCKED');
});

test('restoring checking retains its initial deadline, and restoring grace retains the original deadline', () => {
  const initial = create(now);
  const restarted = restore(initial, now + 1000);
  assert.equal(restarted.checkingDeadline, checkingDeadline);
  const delayed = restore(restarted, checkingDeadline + 2000, { graceSeconds: 5 });
  assert.equal(delayed.dmDeadline, checkingDeadline + 5000);

  const grace = observe(observe(initial, 'positive', now + 1), 'zero', now + 2);
  const restored = restore(grace, now + 5000, { graceSeconds: 1 });
  assert.equal(restored.dmDeadline, grace.dmDeadline);
  assert.equal(snapshot(restored, now + 5000).mode, 'DM_GRACE');
  assert.equal(restore(restored, grace.dmDeadline).dmMode, 'BLOCKED');
});

test('malformed persisted state and a detected clock rollback close existing grants', () => {
  const full = startFull(observe(create(now), 'positive', now + 10), now + 20);
  const rolledBack = restore(full, now);
  assert.equal(snapshot(rolledBack, now).mode, 'BLOCKED');
  assert.equal(snapshot(full, now).mode, 'BLOCKED');
  assert.equal(snapshot(tick(full, now), now).mode, 'BLOCKED');
  assert.equal(snapshot(restore({ ...full, fullDeadline: Infinity }, now + 50), now + 50).mode, 'BLOCKED');
  assert.equal(snapshot(restore({ ...full, fullDeadline: now + 10_000_000 }, now + 50), now + 50).mode, 'BLOCKED');
  assert.equal(snapshot(restore(null, now), now).mode, 'CHECKING');
});

test('session reset invalidates all grants and creates a distinct checking episode', () => {
  const full = startFull(observe(create(now), 'positive', now + 1), now + 2);
  const reset = transition(full, { type: 'reset' }, now + 5);
  assert.deepEqual(reset, create(now + 5));
});

test('manual DM access lasts five minutes, renews on send and preserves the deadline through observations and restore', () => {
  const settings = { graceSeconds: 3, browseSeconds: 10 };
  const start = (state, at) => transition(state, { type: 'start-send' }, at, settings);
  const sent = (state, at) => transition(state, { type: 'message-sent' }, at, settings);
  const initial = create(now);
  assert.equal(start(initial, now), initial);
  const blocked = observe(initial, 'zero', now + 1);
  const manual = start(blocked, now + 2);
  assert.equal(snapshot(manual, now + 2).mode, 'DM_SEND');
  assert.equal(snapshot(manual, now + 2).dmDurationMs, 300_000);
  assert.equal(nextDeadline(manual), now + 300_002);
  assert.equal(start(manual, now + 1000), manual);
  const positive = observe(manual, 'positive', now + 2000, settings);
  const zero = observe(positive, 'zero', now + 2050, settings);
  const unknown = observe(zero, 'unknown', now + 2100, settings);
  assert.equal(snapshot(unknown, now + 2100).deadline, manual.sendDeadline);
  assert.equal(activity(unknown, now + 2200, settings).sendDeadline, manual.sendDeadline);
  const restored = restore(JSON.parse(JSON.stringify(unknown)), now + 2300, settings);
  assert.equal(snapshot(restored, now + 2300).deadline, manual.sendDeadline);
  const renewed = sent(restored, now + 9000);
  assert.equal(renewed.sendDeadline, now + 309_000);
  assert.equal(renewed.fullDeadline, null);
  assert.equal(snapshot(renewed, renewed.sendDeadline).mode, 'BLOCKED');
  assert.equal(sent(renewed, renewed.sendDeadline).sendDeadline, null);
  const legacy = { ...manual }; delete legacy.sendDeadline;
  assert.equal(restore(legacy, now + 2300, settings).sendDeadline, null);
});

test('manual DM access is independent of full access, unread and longer grace', () => {
  const blocked = observe(create(now), 'zero', now + 1);
  const manual = transition(blocked, { type: 'start-send' }, now + 2);
  const full = startFull(manual, now + 3, { browseSeconds: 5 });
  assert.equal(snapshot(full, now + 4).mode, 'FULL');
  assert.equal(snapshot(full, full.fullDeadline).mode, 'DM_SEND');
  const positive = observe(manual, 'positive', now + 100);
  assert.equal(snapshot(positive, manual.sendDeadline).mode, 'DM_UNREAD');
  const longGrace = observe(positive, 'zero', now + 101, { graceSeconds: 600 });
  assert.equal(snapshot(longGrace, now + 101).mode, 'DM_GRACE');
  assert.equal(snapshot(longGrace, now + 101).deadline, longGrace.dmDeadline);
  assert.equal(restore({ ...manual, sendDeadline: Infinity }, now + 100).dmMode, 'BLOCKED');
});

test('confirmed sends renew only live, known-zero grace and preserve independent send access', () => {
  const settings = { graceSeconds: 5 };
  const sent = (state, at) => transition(state, { type: 'message-sent' }, at, settings);
  const positive = observe(create(now), 'positive', now + 1, settings);
  const grace = observe(positive, 'zero', now + 2, settings);
  const renewed = sent(grace, now + 1000);
  assert.equal(renewed.dmDeadline, now + 6000);
  assert.equal(renewed.dmDurationMs, 5000);
  assert.equal(renewed.sendDeadline, null);
  assert.equal(sent(grace, grace.dmDeadline).dmMode, 'BLOCKED', 'a late confirmation cannot resurrect grace');
  const unknown = observe(grace, 'unknown', now + 3, settings);
  assert.equal(sent(unknown, now + 4).dmDeadline, grace.dmDeadline, 'unknown cannot renew grace');
  const temporary = observe(positive, 'unknown', now + 3, settings);
  assert.equal(sent(temporary, now + 4), temporary);
  assert.equal(sent(positive, now + 4), positive);

  const manual = transition(grace, { type: 'start-send' }, now + 5, settings);
  const both = sent(manual, now + 1000);
  assert.equal(both.sendDeadline, now + 301000);
  assert.equal(both.dmDeadline, now + 6000);
  const unread = observe(both, 'positive', now + 1001, settings);
  const view = snapshot(unread, now + 1002);
  assert.equal(view.mode, 'DM_UNREAD', 'unread access has no displayed expiry');
  assert.equal(view.deadline, null);
  assert.equal(view.sendDeadline, both.sendDeadline, 'the independent send grant remains available');
});
