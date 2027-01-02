import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/usage.js';
import '../usage-background.js';
import '../shared/settings.js';

const U = globalThis.AntiScrollUsage;
const Tracker = globalThis.AntiScrollUsageTracker;

function harness(start = new Date(2026, 11, 31, 12).getTime(), saved = {}) {
  let time = start;
  const timers = new Map(), writes = [];
  let id = 0;
  const storage = {
    async get() { return saved; },
    async set(value) { writes.push(structuredClone(value)); },
  };
  const tracker = Tracker.create({ storage, now: () => time,
    schedule(fn, delay) { const key = ++id; timers.set(key, { fn, at: time + delay }); return key; },
    unschedule(key) { timers.delete(key); } });
  return { tracker, timers, writes, get time() { return time; },
    advance(ms) { time += ms; },
    tick() {
      for (const [key, item] of [...timers]) if (item.at <= time) {
        timers.delete(key); item.fn();
      }
    } };
}

function expose(tracker, id, site, mode, extra = {}) {
  tracker.setTab(id, { site, mode, ...extra });
  tracker.view(id, { site, mode, visible: true, exposed: true });
}

test('local calendar splitting handles midnight and validates aggregate fields', () => {
  const start = new Date(2026, 11, 31, 23, 59, 59, 500).getTime();
  const data = U.normalize(null, start);
  U.recordInterval(data, 'instagram', 'messaging', start, start + 1000, false);
  assert.equal(data.days['2026-12-31'].instagram.foreground.messaging, 500);
  assert.equal(data.days['2027-01-01'].instagram.foreground.messaging, 500);
  assert.equal(U.validDay('2026-02-30'), false);
  const normalized = U.normalize({ version: 1, days: {
    '2026-12-31': { instagram: { foreground: { messaging: -1, secret: 42 }, url: 'private' } },
    '2026-01-01': {}, '2027-02-01': {}, 'invalid': {},
  } }, start);
  assert.deepEqual(Object.keys(normalized.days), ['2026-12-31']);
  assert.equal(normalized.days['2026-12-31'].instagram.foreground.messaging, 0);
  assert.doesNotMatch(JSON.stringify(normalized), /secret|private|url/);
});

test('one focused visible authorized tab counts across windows and playback is separate', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 11); t.activate(2, 22);
  expose(t, 11, 'instagram', 'messaging');
  expose(t, 22, 'youtube', 'intentional-video');
  h.advance(1000);
  t.focus(2);
  t.setPlayback(22, true);
  h.advance(2000);
  t.setPlayback(22, false);
  h.advance(500);
  t.focus(null);
  h.advance(5000);
  const s = await t.snapshot(), d = s.days[s.today];
  assert.equal(d.instagram.foreground.messaging, 1000);
  assert.equal(d.youtube.foreground['intentional-video'], 2500);
  assert.equal(d.youtube.playbackMs, 2000);
});

test('visibility, route changes, deadlines, private tabs and stale documents fail closed', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'instagram', 'messaging', { deadline: h.time + 1000 });
  h.advance(1500); h.tick();
  t.setTab(1, { site: 'instagram', mode: 'messaging', allowedModes: ['shared-media'] });
  t.resetView(1, 'new');
  t.view(1, { site: 'instagram', mode: 'shared-media', visible: true, exposed: true }, 'old');
  h.advance(1000);
  t.view(1, { site: 'instagram', mode: 'shared-media', visible: true, exposed: true }, 'new');
  h.advance(2000);
  t.setTab(1, { site: 'instagram', mode: 'messaging', private: true });
  t.view(1, { site: 'instagram', mode: 'messaging', visible: true, exposed: true });
  h.advance(2000);
  const s = await t.snapshot(), d = s.days[s.today];
  assert.equal(d.instagram.foreground.messaging, 1000);
  assert.equal(d.instagram.foreground['shared-media'], 2000);
});

test('sleep and clock rollback do not invent time; checkpoints bound losses', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'instagram', 'recreational');
  h.advance(15000); h.tick();
  h.advance(3600000); h.tick();
  h.advance(-10000); h.tick();
  const s = await t.snapshot();
  assert.equal(s.days[s.today].instagram.foreground.recreational, 15000);
});

test('suspension beyond a deadline does not charge the clipped interval', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'youtube', 'recreational', { deadline: h.time + 5000 });
  h.advance(3600000); h.tick();
  const s = await t.snapshot();
  assert.equal(s.days[s.today].youtube.foreground.recreational, 0);
});

test('extending an expired deadline does not count the gap before the new grant', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'youtube', 'recreational', { deadline: h.time + 1000 });
  h.advance(2000);
  t.setTab(1, { site: 'youtube', mode: 'recreational', deadline: h.time + 3000 });
  h.advance(1000);
  const s = await t.snapshot();
  assert.equal(s.days[s.today].youtube.foreground.recreational, 2000);
});

test('explicit outcomes deduplicate, exclude private, and clearing or disabling is analytics only', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  await t.outcome('instagram', 'leave', 'document-1', false);
  await t.outcome('instagram', 'leave', 'document-1', false);
  await t.outcome('youtube', 'cancel', 'challenge-1', true);
  await t.outcome('youtube', 'override', 'challenge-2', false);
  let s = await t.snapshot();
  assert.equal(s.days[s.today].instagram.outcomes.leave, 1);
  assert.equal(s.days[s.today].youtube.outcomes.cancel, 0);
  assert.equal(s.days[s.today].youtube.outcomes.override, 1);
  await t.setEnabled(false);
  await t.outcome('instagram', 'cancel', 'challenge-3', false);
  await t.clear();
  s = await t.snapshot();
  assert.equal(s.enabled, false);
  assert.equal(s.days[s.today].instagram.outcomes.leave, 0);
  assert.equal(s.days[s.today].youtube.outcomes.override, 0);
  assert.ok(h.writes.every(write => Object.keys(write).join() === 'usageHistory'));
});

test('cross-site authority removal cannot remove a newer claim or active browser tab', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'youtube', 'recreational');
  t.removeTab(1, 'instagram');
  h.advance(1000);
  const s = await t.snapshot();
  assert.equal(s.days[s.today].youtube.foreground.recreational, 1000);
});

test('persist prunes old history without opening the dashboard', async () => {
  const start = new Date(2026, 11, 31, 12).getTime();
  const old = U.dayKey(U.shiftDay(start, -90));
  const retained = U.dayKey(U.shiftDay(start, -89));
  const h = harness(start, { usageHistory: { version: 1, days: { [old]: {}, [retained]: {} } } });
  await h.tracker.ready;
  await h.tracker.outcome('instagram', 'leave', 'one', false);
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, old), false);
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, retained), true);
});

test('disabled settings survive restart without collection or policy writes', async () => {
  const h = harness(undefined, { settings: { usageEnabled: false }, usageHistory: { version: 1, days: {} } });
  const t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'instagram', 'messaging');
  h.advance(20000); h.tick();
  await t.outcome('instagram', 'override', 'one', false);
  const s = await t.snapshot();
  assert.equal(s.enabled, false);
  assert.equal(s.days[s.today].instagram.foreground.messaging, 0);
  assert.equal(s.days[s.today].instagram.outcomes.override, 0);
  assert.equal(h.writes.length, 0);
});

test('background or stale player reports cannot inflate playback', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  t.focus(1); t.activate(1, 1); t.activate(2, 2);
  expose(t, 2, 'youtube', 'intentional-video');
  t.resetView(2, 'current');
  t.view(2, { site: 'youtube', mode: 'intentional-video', visible: true, exposed: true, playing: true }, 'current');
  t.setPlayback(2, true, 'old');
  h.advance(1000);
  t.focus(2);
  t.setPlayback(2, true, 'old');
  h.advance(1000);
  t.view(2, { site: 'youtube', mode: 'intentional-video', visible: true, exposed: true, playing: true }, 'current');
  h.advance(2000);
  t.focus(1);
  h.advance(1000);
  t.focus(2);
  h.advance(1000);
  const s = await t.snapshot();
  assert.equal(s.days[s.today].youtube.foreground['intentional-video'], 4000);
  assert.equal(s.days[s.today].youtube.playbackMs, 2000);
});

test('retention reduction prunes immediately and expansion cannot restore discarded days', async () => {
  const start = new Date(2026, 11, 31, 12).getTime();
  const recent = U.dayKey(U.shiftDay(start, -6));
  const older = U.dayKey(U.shiftDay(start, -7));
  const h = harness(start, { settings: { usageRetentionDays: 90 },
    usageHistory: { version: 1, days: { [recent]: {}, [older]: {} } } });
  const t = h.tracker;
  await t.ready;
  await t.setPreferences({ usageEnabled: true, usageRetentionDays: 7 });
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, older), false);
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, recent), true);
  let s = await t.snapshot();
  assert.equal(s.retentionDays, 7);
  assert.equal(Object.keys(s.days).length, 7);
  await t.setPreferences({ usageEnabled: true, usageRetentionDays: 90 });
  s = await t.snapshot();
  assert.equal(s.retentionDays, 90);
  assert.equal(s.days[older].instagram.foreground.messaging, 0);
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, older), false);
  assert.equal(AntiScrollSettings.normalize({ usageRetentionDays: 8 }).usageRetentionDays, 90);
  for (const days of [7, 30, 90]) {
    assert.equal(AntiScrollSettings.normalize({ usageRetentionDays: days }).usageRetentionDays, days);
  }
});

test('startup removes expired durable history even with collection disabled', async () => {
  const start = new Date(2026, 11, 31, 12).getTime();
  const expired = U.dayKey(U.shiftDay(start, -7));
  const retained = U.dayKey(U.shiftDay(start, -6));
  const h = harness(start, { settings: { usageEnabled: false, usageRetentionDays: 7 },
    usageHistory: { version: 1, days: { [expired]: {}, [retained]: {} } } });
  await h.tracker.ready;
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, expired), false);
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, retained), true);
});

test('dashboard snapshot persists retention pruning after an idle period', async () => {
  const start = new Date(2026, 11, 31, 12).getTime();
  const day = U.dayKey(start);
  const h = harness(start, { settings: { usageRetentionDays: 7 }, usageHistory: { version: 1, days: { [day]: {} } } });
  await h.tracker.ready;
  h.advance(8 * 86400000);
  const s = await h.tracker.snapshot();
  assert.equal(Object.hasOwn(s.days, day), false);
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, day), false);
});

test('idle midnight maintenance removes expired durable records without opening the dashboard', async () => {
  const start = new Date(2026, 11, 31, 23, 59, 59).getTime();
  const oldest = U.dayKey(U.shiftDay(start, -6));
  const h = harness(start, { settings: { usageEnabled: false, usageRetentionDays: 7 },
    usageHistory: { version: 1, days: { [oldest]: {} } } });
  await h.tracker.ready;
  h.advance(1000); h.tick();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(Object.hasOwn(h.writes.at(-1).usageHistory.days, oldest), false);
});

test('policy limits reflect normalized settings even when analytics preferences do not change', async () => {
  const h = harness(undefined, { settings: { browseSeconds: 42, youtubeDailySeconds: 600 } });
  await h.tracker.ready;
  assert.equal((await h.tracker.snapshot()).limits.instagramBrowseSeconds, 42);
  await h.tracker.setPreferences({ browseSeconds: 90, youtubeDailySeconds: 1200, youtubeEnabled: false });
  const { limits } = await h.tracker.snapshot();
  assert.equal(limits.instagramBrowseSeconds, 90);
  assert.equal(limits.youtubeDailySeconds, 1200);
  assert.equal(limits.youtubeEnabled, false);
});

test('clear reports a failed durable write and can be retried', async () => {
  let fail = true;
  const tracker = Tracker.create({ now: () => new Date(2026, 11, 31, 12).getTime(),
    storage: { async get() { return {}; }, async set() { if (fail) throw new Error('storage'); } } });
  await tracker.ready;
  assert.equal(await tracker.clear(), false);
  fail = false;
  assert.equal(await tracker.clear(), true);
});

test('failed history read cannot be turned into an empty overwrite by settings changes', async () => {
  const writes = [];
  const tracker = Tracker.create({ now: () => new Date(2026, 11, 31, 12).getTime(),
    storage: { async get() { throw new Error('storage'); }, async set(value) { writes.push(value); } } });
  await tracker.ready;
  await tracker.setPreferences({ usageEnabled: true, usageRetentionDays: 7 });
  await tracker.outcome('instagram', 'leave', 'one', false);
  assert.equal((await tracker.snapshot()).enabled, false);
  assert.equal(writes.length, 0);
  assert.equal(await tracker.clear(), true);
  assert.equal((await tracker.snapshot()).enabled, true);
});

test('habit episodes distinguish abandonment, starts, early finish, expiry and repeats', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  await t.habit('instagram', 'attempt', 'private-episode', { private: true });
  await t.habit('instagram', 'attempt', 'a');
  await t.habit('instagram', 'attempt', 'a');
  await t.habit('instagram', 'abandon', 'a');
  await t.habit('instagram', 'abandon', 'a');
  await t.habit('instagram', 'attempt', 'b');
  await t.habit('instagram', 'start', 'b', { selectedMs: 300000 });
  await t.habit('instagram', 'start', 'b', { selectedMs: 300000 });
  await t.habit('instagram', 'abandon', 'b');
  await t.habit('instagram', 'early-finish', 'b');
  await t.habit('instagram', 'expire', 'b');
  h.advance(U.repeatWindowMs);
  await t.habit('instagram', 'attempt', 'c');
  await t.habit('instagram', 'start', 'c', { selectedMs: 60000 });
  await t.habit('instagram', 'expire', 'c');
  h.advance(U.repeatWindowMs + 1);
  await t.habit('instagram', 'attempt', 'd');
  await t.habit('instagram', 'start', 'd');
  await t.habit('youtube', 'attempt', 'e');
  const s = await t.snapshot();
  assert.deepEqual(s.days[s.today].instagram.habit, {
    attempts: 4, abandonments: 1, starts: 3, earlyFinishes: 1, expiries: 1, repeatStarts: 1,
    selectedMs: 360000, selectedSessions: 2, foregroundMs: 0, measuredSessions: 0,
    unresolved: 0, observed: true,
  });
  assert.equal(s.days[s.today].youtube.habit.unresolved, 1);
  assert.equal(s.habitTracking.sinceDay, s.today);
  assert.doesNotMatch(JSON.stringify(h.writes), /private-episode|"[abcde]"/);
});

test('habit foreground follows the grant across tabs and excludes unrelated modes and private tabs', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  await t.habit('youtube', 'attempt', 'grant');
  await t.habit('youtube', 'start', 'grant', { selectedMs: 5000 });
  t.focus(1); t.activate(1, 11); t.activate(2, 22);
  expose(t, 11, 'youtube', 'recreational', { sessionId: 'grant', deadline: h.time + 5000 });
  expose(t, 22, 'youtube', 'recreational', { sessionId: 'grant', deadline: h.time + 5000 });
  h.advance(1000); t.focus(2);
  h.advance(1500); t.setTab(22, { site: 'youtube', mode: 'recreational', sessionId: 'grant', private: true });
  t.view(22, { site: 'youtube', mode: 'recreational', visible: true, exposed: true });
  h.advance(1000); t.focus(1);
  h.advance(500); await t.habit('youtube', 'early-finish', 'grant');
  h.advance(1000);
  const s = await t.snapshot(), habit = s.days[s.today].youtube.habit;
  assert.equal(habit.foregroundMs, 3000);
  assert.equal(habit.measuredSessions, 1);
  assert.equal(habit.selectedMs, 5000);
  assert.equal(s.days[s.today].youtube.foreground.recreational, 4000);
});

test('cross-midnight resolution updates the original day and foreground splits by local day', async () => {
  const start = new Date(2026, 11, 31, 23, 59, 59, 500).getTime();
  const h = harness(start), t = h.tracker;
  await t.ready;
  await t.habit('instagram', 'attempt', 'cross');
  h.advance(750);
  await t.habit('instagram', 'start', 'cross', { selectedMs: 5000 });
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'instagram', 'recreational', { sessionId: 'cross' });
  h.advance(1000);
  const s = await t.snapshot();
  assert.equal(s.days['2026-12-31'].instagram.habit.unresolved, 0);
  assert.equal(s.days['2026-12-31'].instagram.habit.attempts, 1);
  assert.equal(s.days['2027-01-01'].instagram.habit.starts, 1);
  assert.equal(s.days['2027-01-01'].instagram.habit.foregroundMs, 1000);
  assert.equal(s.days['2027-01-01'].instagram.habit.measuredSessions, 1);
});

test('habit duration follows the start cohort across midnight while ordinary foreground splits', async () => {
  const start = new Date(2026, 11, 31, 23, 59, 59, 500).getTime();
  const h = harness(start), t = h.tracker;
  await t.ready;
  await t.habit('instagram', 'attempt', 'cross');
  await t.habit('instagram', 'start', 'cross', { selectedMs: 5000 });
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'instagram', 'recreational', { sessionId: 'cross' });
  h.advance(1000);
  const s = await t.snapshot();
  assert.equal(s.days['2026-12-31'].instagram.habit.foregroundMs, 1000);
  assert.equal(s.days['2026-12-31'].instagram.habit.measuredSessions, 1);
  assert.equal(s.days['2027-01-01'].instagram.habit.foregroundMs, 0);
  assert.equal(s.days['2026-12-31'].instagram.foreground.recreational, 500);
  assert.equal(s.days['2027-01-01'].instagram.foreground.recreational, 500);
});

test('clear and disabling discard transient episodes without charging old sessions again', async () => {
  const h = harness(), t = h.tracker;
  await t.ready;
  await t.habit('instagram', 'attempt', 'old');
  await t.habit('instagram', 'start', 'old', { selectedMs: 5000 });
  t.focus(1); t.activate(1, 1);
  expose(t, 1, 'instagram', 'recreational', { sessionId: 'old' });
  h.advance(1000); await t.clear();
  h.advance(1000); await t.habit('instagram', 'expire', 'old');
  let s = await t.snapshot();
  assert.equal(s.days[s.today].instagram.habit.foregroundMs, 0);
  assert.equal(s.days[s.today].instagram.habit.expiries, 0);
  assert.equal(s.habitTracking.sinceDay, null);
  await t.habit('instagram', 'attempt', 'new');
  await t.setEnabled(false);
  await t.habit('instagram', 'start', 'new');
  await t.setEnabled(true);
  await t.habit('instagram', 'expire', 'new');
  s = await t.snapshot();
  assert.equal(s.days[s.today].instagram.habit.unresolved, 1);
  assert.equal(s.days[s.today].instagram.habit.starts, 0);
});

test('legacy history has no inferred habit data and malformed counters are discarded', () => {
  const now = new Date(2026, 11, 31, 12).getTime();
  const normalized = U.normalize({ version: 1, habitSinceDay: '2099-01-01', days: {
    '2026-12-31': { instagram: { foreground: { recreational: 2000 }, outcomes: { override: 3 },
      habit: { attempts: -1, starts: 2, selectedMs: '500', observed: true, secret: 'no' } } },
    '2026-12-30': { youtube: { playbackMs: 200 } },
  } }, now);
  assert.equal(normalized.habitSinceDay, null);
  assert.equal(normalized.days['2026-12-31'].instagram.habit.attempts, 0);
  assert.equal(normalized.days['2026-12-31'].instagram.habit.starts, 2);
  assert.equal(normalized.days['2026-12-31'].instagram.habit.selectedMs, 0);
  assert.equal(normalized.days['2026-12-30'].youtube.habit.observed, false);
  assert.equal(normalized.days['2026-12-31'].instagram.outcomes.override, 3);
  assert.doesNotMatch(JSON.stringify(normalized), /secret/);
});
