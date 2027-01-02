import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const scripts = await Promise.all([
  'shared/observation.js', 'content/observation-session.js', 'shared/routes.js',
  'content/navigation.js', 'content/controller.js',
].map(async file => ({ file, source: await readFile(new URL(`../${file}`, import.meta.url), 'utf8') })));

const origin = 'https://www.instagram.com';
const thread = '/direct/t/123/';
const timeOrigin = 1_000_000;

function eventTarget() {
  const listeners = new Map();
  return {
    addEventListener(type, listener) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(listener);
    },
    emit(type, event = {}) {
      for (const listener of listeners.get(type) ?? []) listener(event);
    },
  };
}

function access(mode, revision, deadline = null, instance = 'background-v1') {
  return { type: 'antiscroll:access', instance, revision, documentId: 'content-doc', snapshot: { mode, deadline } };
}

function harness(initialPath = thread) {
  let address = new URL(initialPath, origin);
  let now = timeOrigin;
  let elapsed = 0;
  let root = {};
  let badge = null;
  let badgeCallback;
  let nextTimer = 0;
  const timers = new Map();
  const mutations = new Set();
  const messageListeners = [];
  const requests = [];
  const routeActions = [];
  const countdowns = [];
  const gate = { covered: true, message: '', available: false, recovery: null, reveals: 0, resets: 0 };
  const document = { ...eventTarget(), title: 'Instagram', hidden: false,
    get documentElement() { return root; }, querySelector: () => null };
  const window = { ...eventTarget(), navigation: eventTarget() };

  const context = vm.createContext({
    URL, crypto: { randomUUID: () => 'content-doc' }, queueMicrotask,
    Date: { now: () => now }, performance: { timeOrigin, now: () => elapsed },
    document, window,
    location: {
      get hostname() { return address.hostname; }, get origin() { return address.origin; },
      get pathname() { return address.pathname; }, get href() { return address.href; },
      get search() { return address.search; },
      replace(path) { routeActions.push(['replace', path]); },
      reload() { routeActions.push(['reload']); },
    },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() { mutations.add(this.callback); }
      disconnect() { mutations.delete(this.callback); }
    },
    AntiScrollCountdown: {
      mount(parent, { onFinish } = {}) {
        const display = { parent, updates: [], destroyed: false, onFinish };
        countdowns.push(display);
        return {
          update(value) { display.updates.push(value ? { ...value } : null); },
          destroy() { display.destroyed = true; },
        };
      },
    },
    AntiScrollSendActivity: { start(callbacks) { gate.sendActivity = callbacks; return { reset() {} }; } },
    setTimeout(callback, delay) {
      const id = ++nextTimer;
      timers.set(id, { callback, due: elapsed + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    browser: {
      runtime: {
        id: 'extension-id',
        onMessage: { addListener(listener) { messageListeners.push(listener); } },
        sendMessage(message) {
          return new Promise((resolve, reject) => requests.push({ message, resolve, reject }));
        },
      },
    },
    AntiScrollGate: {
      cover(message, phase) { gate.covered = true; gate.message = message; gate.phase = phase; },
      reveal() { gate.covered = false; gate.reveals += 1; },
      isCovered() { return gate.covered; },
      setRecovery(callback) { gate.recovery = callback; },
      mountChallenge(callbacks) {
        gate.challenge = callbacks;
        return {
          setAvailable(value) { gate.available = value; },
          setDurations(value) { gate.durations = [...value]; },
          setCooldown(value) { gate.cooldown = value; },
          invalidate(id) { gate.invalidated = id; },
          reset() { gate.resets += 1; },
        };
      },
    },
    AntiScrollDetection: {
      parseTitle: () => null,
      start(callback) {
        badgeCallback = callback;
        callback({ kind: 'unknown', count: null, source: 'badge', observedAt: elapsed, titleCount: null });
        if (badge !== null) callback({ kind: 'positive', count: badge, source: 'badge', observedAt: elapsed, titleCount: null });
        return () => {};
      },
    },
  });
  for (const { file, source } of scripts) vm.runInContext(source, context, { filename: file });

  function message(value, id = 'extension-id') {
    for (const listener of messageListeners) listener(value, { id });
  }

  function latestHello() {
    return requests.findLast(request => request.message.type === 'antiscroll:hello');
  }

  async function reply(request, response) {
    request.resolve(response);
    // Flush the async send wrapper and controller continuation.
    await new Promise(resolve => setImmediate(resolve));
  }

  return {
    gate, requests, routeActions, countdowns, document, window, message, latestHello, reply,
    setBadge(kind, count = null, titleCount = null) {
      badge = kind === 'positive' ? count : null;
      badgeCallback({ kind, count, source: 'badge', observedAt: elapsed, titleCount });
    },
    graph({ reliableAt = timeOrigin + elapsed, requestStartedAt = timeOrigin } = {}) {
      message({ type: 'antiscroll:graphql-observation', requestStartedAt, reliableAt,
        result: { kind: 'positive', count: 1, source: 'graphql', sampledCount: 15, coverage: 'partial' } });
    },
    setPath(value) { address = new URL(value, origin); },
    replaceRoot() {
      root = {};
      for (const callback of [...mutations]) callback();
    },
    setClock(monotonic, wall = timeOrigin + monotonic) { elapsed = monotonic; now = wall; },
    runTimers() {
      for (const [id, timer] of timers) {
        if (timer.due <= elapsed) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
    clickMedia(isTrusted = true) {
      document.emit('click', { isTrusted, button: 0, composedPath: () => [{
        matches: selector => selector === 'a[href]', hasAttribute: () => false,
        href: `${origin}/reel/shared/`, target: '',
      }] });
    },
  };
}

test('initial access stays covered until the matching handshake and ignores untrusted sender broadcasts', async () => {
  const h = harness();
  const initial = h.latestHello();
  assert.equal(initial.message.kind, 'unknown');
  assert.equal(initial.message.count, null);
  h.message(access('FULL', 3, timeOrigin + 1000), 'foreign-extension');
  h.message(access('DM_UNREAD', 2));
  assert.equal(h.gate.covered, true);
  await h.reply(initial, access('CHECKING', 1));
  assert.equal(h.gate.covered, false, 'a newer same-instance broadcast can be applied after handshake');
  h.message(access('FULL', 3, timeOrigin + 1000, 'restarted-background'));
  assert.equal(h.gate.covered, true, 'background restart requires its own handshake');
  await h.reply(h.latestHello(), access('BLOCKED', 1, null, 'restarted-background'));
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);
});

test('the gate distinguishes checking, positive evidence, inbox handoff and a completed pause', async () => {
  const h = harness('/');
  assert.equal(h.gate.phase, 'checking');
  await h.reply(h.latestHello(), access('BLOCKED', 1));
  assert.equal(h.gate.phase, 'paused');
  h.setClock(10);
  h.setBadge('positive', 1);
  assert.equal(h.gate.phase, 'found', 'reliable evidence updates the covered screen before authorization');
  assert.equal(h.gate.covered, true);
  await h.reply(h.latestHello(), access('DM_UNREAD', 2));
  assert.deepEqual(h.routeActions, [['replace', '/direct/inbox/']]);
  assert.equal(h.gate.phase, 'found');
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);

  h.setPath('/direct/inbox/');
  h.window.navigation.emit('currententrychange');
  await h.reply(h.latestHello(), access('DM_UNREAD', 3));
  assert.equal(h.gate.covered, false, 'allowed messaging reveals without waiting for extra animation');

  h.setPath('/explore/');
  h.window.navigation.emit('currententrychange');
  await h.reply(h.latestHello(), access('DM_UNREAD', 4));
  assert.equal(h.gate.phase, 'paused');
  assert.equal(h.gate.available, true);
});

test('title-only updates preserve reliable badge event time when a background restarts', async () => {
  const h = harness();
  h.setClock(10);
  h.setBadge('positive', 1);
  const positive = h.latestHello();
  assert.equal(positive.message.reliableAt, timeOrigin + 10);
  await h.reply(positive, access('DM_UNREAD', 1));

  h.setClock(20);
  h.setBadge('positive', 1, 1);
  assert.ok(h.latestHello().message.sequence > positive.message.sequence);
  assert.equal(h.latestHello().message.reliableAt, positive.message.reliableAt);
  h.message(access('DM_GRACE', 1, timeOrigin + 1000, 'restarted-background'));
  assert.equal(h.latestHello().message.reliableAt, positive.message.reliableAt);
  await h.reply(h.latestHello(), access('DM_GRACE', 1, timeOrigin + 1000, 'restarted-background'));

  h.setClock(30);
  h.setBadge('positive', 2, 1);
  assert.equal(h.latestHello().message.reliableAt, timeOrigin + 30);
  h.setClock(40);
  h.setBadge('zero', 0);
  assert.equal(h.latestHello().message.reliableAt, timeOrigin + 40);
});

test('rapid positive then zero badge updates keep the newest zero handshake authoritative', async () => {
  const h = harness();
  const initial = h.latestHello();
  await h.reply(initial, access('BLOCKED', 1));

  h.setClock(10);
  h.setBadge('positive', 1);
  const positiveHello = h.latestHello();
  assert.equal(h.gate.phase, 'found');
  assert.equal(positiveHello.message.kind, 'positive');
  assert.equal(positiveHello.message.sequence, initial.message.sequence + 1);

  // Model the live 29–41 ms positive-to-zero burst while the first handshake
  // is still pending. The controller must send the latest badge evidence and
  // ignore any response to the superseded positive handshake.
  h.setClock(51);
  h.setBadge('zero', 0);
  const zeroHello = h.latestHello();
  assert.equal(h.gate.phase, 'paused', 'a superseding zero clears the positive handoff status');
  assert.equal(zeroHello.message.kind, 'zero');
  assert.equal(zeroHello.message.count, 0);
  assert.equal(zeroHello.message.sequence, positiveHello.message.sequence + 1);
  assert.equal(zeroHello.message.reliableAt, timeOrigin + 51);

  await h.reply(zeroHello, access('BLOCKED', 2));
  await h.reply(positiveHello, access('DM_UNREAD', 3));
  assert.equal(h.gate.covered, true, 'a delayed positive handshake cannot supersede the newer zero result');
  assert.equal(h.gate.available, true);
});

test('root replacement covers immediately and an earlier handshake cannot reveal the new root', async () => {
  const h = harness();
  await h.reply(h.latestHello(), access('DM_UNREAD', 1));
  h.setBadge('positive', 1);
  const oldHello = h.latestHello();
  const reveals = h.gate.reveals;
  h.setClock(100);
  h.replaceRoot();
  const currentHello = h.latestHello();
  assert.ok(currentHello.message.sequence > oldHello.message.sequence);
  assert.equal(currentHello.message.count, 1);
  assert.equal(currentHello.message.reliableAt, timeOrigin + 100);
  assert.equal(h.gate.covered, true);
  await h.reply(oldHello, access('DM_UNREAD', 2));
  h.message(access('DM_UNREAD', 2));
  assert.equal(h.gate.reveals, reveals);
  await h.reply(currentHello, access('BLOCKED', 3));
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);
});

test('a history-only notification revalidates observations and gates the new disallowed route', async () => {
  const h = harness();
  h.setBadge('positive', 2);
  await h.reply(h.latestHello(), access('DM_UNREAD', 1));
  h.setBadge('positive', 1);
  const prior = h.latestHello();
  h.setPath('/explore/');
  h.message({ type: 'antiscroll:route-changed', documentId: 'content-doc' });
  const routeHello = h.latestHello();
  assert.notEqual(routeHello, prior);
  assert.equal(routeHello.message.sequence, prior.message.sequence, 'continuous badge evidence keeps its original time');
  assert.equal(h.gate.covered, true);
  await h.reply(prior, access('FULL', 2, timeOrigin + 1000));
  assert.equal(h.gate.covered, true, 'the old route handshake cannot reveal');
  await h.reply(routeHello, access('DM_UNREAD', 3));
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);
  assert.deepEqual(h.routeActions, []);
});

test('bfcache return ignores prior lifecycle replies and sends a new observation before reveal', async () => {
  const h = harness();
  await h.reply(h.latestHello(), access('DM_UNREAD', 1));
  h.setBadge('positive', 1);
  const preHide = h.latestHello();
  h.window.emit('pagehide');
  const pagehide = h.requests.at(-1).message;
  assert.equal(pagehide.type, 'antiscroll:pagehide');
  assert.equal(h.gate.covered, true);
  h.message(access('FULL', 2, timeOrigin + 1000));
  h.setClock(100);
  h.window.emit('pageshow');
  const restored = h.latestHello();
  assert.ok(restored.message.sequence > pagehide.sequence);
  assert.equal(restored.message.reliableAt, timeOrigin + 100);
  await h.reply(preHide, access('DM_UNREAD', 2));
  assert.equal(h.gate.covered, true);
  await h.reply(restored, access('DM_UNREAD', 3));
  assert.equal(h.gate.covered, false);
});

test('local deadline survives a backward wall clock and covers before a delayed background response', async () => {
  const h = harness();
  await h.reply(h.latestHello(), access('FULL', 1, timeOrigin + 1000));
  assert.equal(h.gate.covered, false);
  h.document.hidden = true;
  h.document.emit('visibilitychange');
  h.setClock(1001, timeOrigin - 500);
  h.document.hidden = false;
  h.document.emit('visibilitychange');
  assert.equal(h.gate.covered, true);
  // A repeated authorization with the same absolute deadline cannot renew it.
  await h.reply(h.latestHello(), access('FULL', 1, timeOrigin + 1000));
  assert.equal(h.gate.covered, true);
  h.message(access('BLOCKED', 2));
  assert.equal(h.gate.available, true);
});

test('same-route shared-media recovery is offered only for trusted clicks and remains deadline-bound', async () => {
  const h = harness(thread + '?source=messages');
  await h.reply(h.latestHello(), access('DM_GRACE', 1, timeOrigin + 1000));
  h.clickMedia(false);
  assert.equal(h.gate.covered, false);
  assert.equal(h.gate.recovery, null);
  h.clickMedia(true);
  assert.equal(h.gate.covered, true);
  assert.equal(typeof h.gate.recovery, 'function');
  const recover = h.gate.recovery;
  recover();
  assert.deepEqual(h.routeActions, [['replace', thread]]);
  h.setClock(1001);
  recover();
  assert.deepEqual(h.routeActions, [['replace', thread]], 'stale recovery callback cannot navigate after expiry');
  h.runTimers();
  assert.equal(h.gate.recovery, null);
});

test('a challenge on a covered page survives local DM grace expiry', async () => {
  const h = harness('/explore/');
  await h.reply(h.latestHello(), access('DM_GRACE', 1, timeOrigin + 1000));
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);
  h.setClock(1001);
  h.runTimers();
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);
  await h.reply(h.latestHello(), access('BLOCKED', 2));
  assert.equal(h.gate.covered, true);
  assert.equal(h.gate.available, true);
  assert.equal(h.gate.reveals, 0);
});

test('native-only lease expires on foreground reconciliation and revalidates before further reveal', async () => {
  const h = harness();
  h.setClock(10);
  h.graph();
  const positive = h.latestHello();
  assert.equal(positive.message.kind, 'positive');
  assert.equal(positive.message.count, 1);
  assert.equal(positive.message.source, 'graphql');
  assert.equal(positive.message.nativeLeaseUntil, timeOrigin + 3010);
  await h.reply(positive, access('DM_UNREAD', 1));
  assert.equal(h.gate.covered, false);
  // Simulate a throttled background tab: advance clocks without running timers.
  h.setClock(4000);
  h.document.emit('visibilitychange');
  const unknown = h.latestHello();
  assert.equal(unknown.message.kind, 'unknown');
  assert.equal(unknown.message.count, null);
  assert.equal(unknown.message.nativeLeaseUntil, undefined);
  assert.equal(h.gate.covered, true);
  h.message(access('DM_UNREAD', 1));
  assert.equal(h.gate.covered, true);
  await h.reply(unknown, access('TEMP_DM', 2, timeOrigin + 8000));
  assert.equal(h.gate.covered, false);
  h.graph({ requestStartedAt: timeOrigin + 1000 });
  assert.equal(h.latestHello(), unknown, 'delayed startup response cannot renew the lease');
});

test('a recipient tab enforces the shared native-only lease without a background expiry broadcast', async () => {
  const h = harness();
  const native = access('DM_UNREAD', 1);
  native.snapshot.nativeLeaseUntil = timeOrigin + 3000;
  await h.reply(h.latestHello(), native);
  assert.equal(h.gate.covered, false);
  assert.equal(h.latestHello().message.kind, 'unknown');

  h.setClock(3001, timeOrigin - 500);
  h.runTimers();
  assert.equal(h.gate.covered, true, 'lease expiry uses monotonic time even after clock rollback');
  await h.reply(h.latestHello(), native);
  assert.equal(h.gate.covered, true, 'replaying the same lease cannot restart local access');
  h.message(access('DM_UNREAD', 2));
  assert.equal(h.gate.covered, false, 'DOM corroboration replaces the bounded lease');
});

function timedAccess(mode, revision, deadline, durationMs) {
  const message = access(mode, revision, deadline);
  message.snapshot[mode === 'FULL' ? 'fullDurationMs' : 'dmDurationMs'] = durationMs;
  return message;
}

test('outgoing confirmation is enabled during reliable zero-unread grace and stops at expiry', async () => {
  const h = harness();
  const grace = timedAccess('DM_GRACE', 1, timeOrigin + 1000, 1000);
  Object.assign(grace.snapshot, { unread: 'zero', dmMode: 'DM_GRACE', dmDeadline: timeOrigin + 1000 });
  await h.reply(h.latestHello(), grace);
  assert.equal(h.gate.sendActivity.eligible(), true);
  h.gate.sendActivity.onSent();
  assert.equal(h.requests.at(-1).message.type, 'antiscroll:message-sent');

  h.message({ ...grace, revision: 2, snapshot: { ...grace.snapshot, unread: 'unknown' } });
  assert.equal(h.gate.sendActivity.eligible(), false);
  h.message({ ...grace, revision: 3 });
  h.setClock(1001, timeOrigin - 500);
  assert.equal(h.gate.sendActivity.eligible(), false, 'a throttled timer or backward wall clock cannot permit a late send');
});

test('a send session remains renewable while unread authorization has priority', async () => {
  const h = harness();
  const unread = access('DM_UNREAD', 1);
  unread.snapshot.sendDeadline = timeOrigin + 1000;
  await h.reply(h.latestHello(), unread);
  assert.equal(h.gate.covered, false);
  assert.equal(h.gate.sendActivity.eligible(), true);
  h.setClock(1001);
  assert.equal(h.gate.sendActivity.eligible(), false);
});

test('an older send-action reply cannot redirect a newer full browsing grant', async () => {
  const h = harness('/explore/');
  await h.reply(h.latestHello(), access('BLOCKED', 1));
  const action = h.gate.challenge.startSend();
  const request = h.requests.at(-1);
  assert.equal(request.message.type, 'antiscroll:start-send');
  const sendDeadline = timeOrigin + 300000;
  const full = timedAccess('FULL', 3, timeOrigin + 300000, 300000);
  full.snapshot.sendDeadline = sendDeadline;
  h.message(full);
  await h.reply(request, { ...access('DM_SEND', 2, sendDeadline),
    snapshot: { mode: 'DM_SEND', deadline: sendDeadline, sendDeadline } });
  assert.equal(await action, true);
  assert.equal(h.gate.covered, false);
  assert.deepEqual(h.routeActions, []);
});

test('countdown follows shared grace resets and disappears when unread or locally expired', async () => {
  const h = harness();
  await h.reply(h.latestHello(), timedAccess('DM_GRACE', 1, timeOrigin + 10000, 10000));
  assert.equal(h.gate.covered, false);
  assert.equal(h.countdowns.length, 1);
  const display = h.countdowns[0];
  assert.deepEqual(display.updates.at(-1), { mode: 'DM_GRACE', deadline: timeOrigin + 10000, durationMs: 10000 });

  h.setClock(4000);
  h.message(timedAccess('DM_GRACE', 2, timeOrigin + 14000, 10000));
  assert.equal(h.countdowns.length, 1, 'a reset reuses the view');
  assert.deepEqual(display.updates.at(-1), { mode: 'DM_GRACE', deadline: timeOrigin + 14000, durationMs: 10000 });
  h.message(access('DM_UNREAD', 3));
  assert.equal(display.updates.at(-1), null);

  h.message(timedAccess('DM_GRACE', 4, timeOrigin + 16000, 10000));
  h.setClock(16001);
  h.runTimers();
  assert.equal(h.gate.covered, true);
  assert.equal(display.updates.at(-1), null, 'local expiry removes the indicator before a background reply');
});

test('countdown is removed on route cover and restored only for an authorized full grant', async () => {
  const h = harness();
  await h.reply(h.latestHello(), timedAccess('TEMP_DM', 1, timeOrigin + 10000, 10000));
  const display = h.countdowns[0];
  assert.equal(display.updates.at(-1).mode, 'TEMP_DM');
  h.setPath('/explore/');
  h.message({ type: 'antiscroll:route-changed', documentId: 'content-doc' });
  assert.equal(h.gate.covered, true);
  assert.equal(display.updates.at(-1), null);
  await h.reply(h.latestHello(), timedAccess('TEMP_DM', 2, timeOrigin + 10000, 10000));
  assert.equal(display.updates.at(-1), null, 'DM-only authorization cannot display on Explore');

  h.message(timedAccess('FULL', 3, timeOrigin + 5000, 5000));
  assert.equal(h.gate.covered, false);
  assert.deepEqual(display.updates.at(-1), { mode: 'FULL', deadline: timeOrigin + 5000, durationMs: 5000 });
  h.setClock(5001);
  h.runTimers();
  assert.equal(h.gate.covered, true);
  assert.equal(display.updates.at(-1), null);
});

test('root replacement destroys the previous countdown and waits for reauthorization', async () => {
  const h = harness();
  await h.reply(h.latestHello(), timedAccess('FULL', 1, timeOrigin + 10000, 10000));
  const old = h.countdowns[0];
  h.replaceRoot();
  assert.equal(old.destroyed, true);
  assert.equal(h.gate.covered, true);
  assert.equal(h.countdowns.length, 1);
  await h.reply(h.latestHello(), timedAccess('FULL', 2, timeOrigin + 10000, 10000));
  assert.equal(h.countdowns.length, 2);
  assert.deepEqual(h.countdowns[1].updates.at(-1), { mode: 'FULL', deadline: timeOrigin + 10000, durationMs: 10000 });
});

test('the duration choice and cooldown come from the authority, and early finish covers before revalidation', async () => {
  const h = harness('/explore/');
  const blocked = access('BLOCKED', 1);
  Object.assign(blocked.snapshot, { durationOptionsMs: [60000, 180000], cooldownUntil: timeOrigin + 300000 });
  await h.reply(h.latestHello(), blocked);
  assert.deepEqual(h.gate.durations, [60000, 180000]);
  assert.equal(h.gate.cooldown, timeOrigin + 300000);
  const full = timedAccess('FULL', 2, timeOrigin + 60000, 60000);
  h.message(full);
  const display = h.countdowns[0];
  assert.equal(h.gate.covered, false);
  const finishing = display.onFinish({ deadline: full.snapshot.deadline });
  const request = h.requests.findLast(entry => entry.message.type === 'antiscroll:finish-full');
  assert.equal(request.message.deadline, full.snapshot.deadline);
  await h.reply(request, true);
  assert.equal(await finishing, true);
  assert.equal(h.gate.covered, true);
  assert.equal(display.updates.at(-1), null);
  await h.reply(h.latestHello(), { ...blocked, revision: 3 });
  assert.equal(h.gate.covered, true);
  assert.match(h.gate.message, /browsing session has ended/i);
});
