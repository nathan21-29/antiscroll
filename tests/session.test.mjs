import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const observationSource = await readFile(new URL('../shared/observation.js', import.meta.url), 'utf8');
const sessionSource = await readFile(new URL('../content/observation-session.js', import.meta.url), 'utf8');
const backgroundSource = await readFile(new URL('../background.js', import.meta.url), 'utf8');

function createSessionHarness({ timeOrigin = 1_000_000 } = {}) {
  const messages = [];
  const events = new Map();
  let messageListener;
  let badgeCallback;
  let stopped = 0;
  let now = 10;
  let dateNow = 1_000_000;
  let path = '/';
  let root = {};
  let timerId = 0;
  const timers = new Map();
  const context = vm.createContext({
    crypto: { randomUUID: () => 'doc-v1' },
    Date: { now: () => dateNow },
    performance: { timeOrigin, now: () => now },
    setTimeout(callback, delay) {
      const id = ++timerId;
      timers.set(id, { callback, due: now + delay });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    location: { get pathname() { return path; } },
    document: {
      get documentElement() { return root; },
      get title() { return 'Instagram'; },
    },
    window: {
      addEventListener(type, callback) { events.set(type, callback); },
    },
    browser: {
      runtime: {
        id: 'extension-id',
        onMessage: { addListener(callback) { messageListener = callback; } },
      },
    },
    AntiScrollDetection: {
      parseTitle: () => null,
      start(callback) {
        badgeCallback = callback;
        callback({ kind: 'unknown', count: null, source: 'badge', observedAt: now, titleCount: null });
        return () => { stopped += 1; };
      },
    },
  });
  vm.runInContext(observationSource, context, { filename: 'shared/observation.js' });
  vm.runInContext(sessionSource, context, { filename: 'content/observation-session.js' });
  const api = context.AntiScrollUnreadSession;
  api.subscribe(value => messages.push(JSON.parse(JSON.stringify(value))));
  return {
    context, api, messages, events,
    send(message, sender = { id: 'extension-id' }) { return messageListener(message, sender); },
    badge(result) { badgeCallback(result); },
    get stopped() { return stopped; },
    setPath(value) { path = value; },
    replaceRoot() { root = {}; },
    setNow(value) { now = value; },
    setDateNow(value) { dateNow = value; },
    runTimers() {
      for (const [id, timer] of timers) {
        if (timer.due <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    },
  };
}

function graphMessage(result, overrides = {}) {
  return {
    type: 'antiscroll:graphql-observation',
    requestStartedAt: 1_000_001,
    reliableAt: 1_000_020,
    result: {
      kind: 'positive', count: 1, source: 'graphql', sampledCount: 15, coverage: 'partial',
      ...result,
    },
    ...overrides,
  };
}

test('session exposes an initial anonymous unknown observation', () => {
  const h = createSessionHarness();
  assert.equal(h.messages.length, 1);
  assert.deepEqual(h.messages[0], {
    kind: 'unknown', count: null, source: 'badge', observedAt: 10,
    titleCount: null, documentId: 'doc-v1', sequence: 1, decisionLatencyMs: 0,
  });
});

test('the first document accepts a native request from its navigation millisecond', () => {
  const h = createSessionHarness({ timeOrigin: 1_000_000.75 });
  const count = h.messages.length;
  h.send(graphMessage({}, { requestStartedAt: 999_999 }));
  assert.equal(h.messages.length, count);
  // The native document ID already ties this request to the correct new
  // document, even if its startup request precedes content-script setup.
  h.send(graphMessage({}, { requestStartedAt: 1_000_000 }));
  assert.equal(h.api.getCurrent().kind, 'positive');
});

test('only same-extension sanitized native messages with valid schemas are accepted', () => {
  const h = createSessionHarness();
  const initialCount = h.messages.length;
  h.send(graphMessage({}), { id: 'other-extension' });
  h.send(graphMessage({ source: 'badge' }));
  h.send(graphMessage({ count: 0 }));
  h.send(graphMessage({ count: 16, sampledCount: 15 }));
  h.send(graphMessage({ sampledCount: -1 }));
  h.send(graphMessage({ coverage: 'all' }));
  h.send(graphMessage({ kind: 'zero', count: 0 }));
  h.send(graphMessage({ kind: 'unknown', count: null }), { id: 'extension-id' });
  assert.equal(h.messages.length, initialCount + 1);
  assert.deepEqual(h.messages.at(-1), {
    kind: 'unknown', count: null, source: 'graphql', sampledCount: 15, coverage: 'partial',
    documentId: 'doc-v1', observedAt: 10, sequence: 2, decisionLatencyMs: 0,
  });
});

test('native positive results include only sanitized result and document timing metadata', () => {
  const h = createSessionHarness();
  h.setNow(30);
  h.send(graphMessage({ privateId: 'must-drop', rawPayload: 'secret' }, { reliableAt: 1_000_015 }));
  const latest = h.messages.at(-1);
  assert.equal(latest.kind, 'positive');
  assert.equal(latest.source, 'graphql');
  assert.equal(latest.count, 1);
  assert.equal(latest.decisionLatencyMs, 15);
  assert.equal(JSON.stringify(latest).includes('secret'), false);
  assert.equal(JSON.stringify(latest).includes('privateId'), false);
  assert.equal(latest.sequence, 2);
});

test('a reliable badge takes precedence over delayed native data', () => {
  const h = createSessionHarness();
  h.badge({ kind: 'positive', count: 2, source: 'badge', observedAt: 20 });
  const afterBadge = h.messages.length;
  h.send(graphMessage({ count: 1 }));
  assert.equal(h.messages.length, afterBadge);
  assert.equal(h.messages.at(-1).count, 2);
});

test('partial native unknown cannot erase an earlier native positive; older positive is rejected', () => {
  const h = createSessionHarness();
  h.send(graphMessage({}, { requestStartedAt: 1_000_030, reliableAt: 1_000_030 }));
  h.send(graphMessage({ kind: 'unknown', count: null }, { requestStartedAt: 1_000_031 }));
  assert.equal(h.messages.at(-1).kind, 'positive');
  const count = h.messages.length;
  h.send(graphMessage({ count: 3 }, { requestStartedAt: 1_000_029 }));
  assert.equal(h.messages.length, count);
});

test('route and root changes start a new evidence episode and reject stale native results', () => {
  const h = createSessionHarness();
  h.send(graphMessage({}, { requestStartedAt: 1_000_010 }));
  h.setPath('/direct/inbox/');
  h.setDateNow(1_000_100);
  h.setNow(100);
  h.badge({ kind: 'unknown', count: null, source: 'badge', observedAt: 100 });
  assert.equal(h.messages.at(-1).kind, 'unknown');
  const countAfterRoute = h.messages.length;
  h.send(graphMessage({}, { requestStartedAt: 1_000_020 }));
  assert.equal(h.messages.length, countAfterRoute);

  h.replaceRoot();
  h.setDateNow(1_000_200);
  h.setNow(200);
  h.badge({ kind: 'unknown', count: null, source: 'badge', observedAt: 200 });
  assert.equal(h.messages.at(-1).kind, 'unknown');
  const countAfterRoot = h.messages.length;
  h.send(graphMessage({}, { requestStartedAt: 1_000_200 }));
  assert.equal(h.messages.length, countAfterRoot);
  h.setNow(210);
  h.send(graphMessage({}, { requestStartedAt: 1_000_201, reliableAt: 1_000_209 }));
  assert.equal(h.api.getCurrent().kind, 'positive');
});

test('history-only route change synchronously resets the episode and reacquires the badge', () => {
  const h = createSessionHarness();
  h.send(graphMessage({}));
  h.setPath('/direct/inbox/');
  h.setDateNow(1_000_100);
  h.setNow(100);
  assert.equal(h.api.reconcile(), true);
  assert.equal(h.stopped, 1);
  assert.equal(h.api.getCurrent().kind, 'unknown');
  const count = h.messages.length;
  h.send(graphMessage({}));
  assert.equal(h.messages.length, count);
  assert.equal(h.api.reconcile(), false);
});

test('a route episode rejects requests in the ambiguous reset millisecond', () => {
  const h = createSessionHarness();
  h.setNow(100.75);
  h.setDateNow(1_000_100);
  h.setPath('/direct/inbox/');
  assert.equal(h.api.reconcile(), true);
  const count = h.messages.length;
  h.send(graphMessage({}, { requestStartedAt: 1_000_099 }));
  h.send(graphMessage({}, { requestStartedAt: 1_000_100 }));
  assert.equal(h.messages.length, count);
  assert.equal(h.api.getCurrent().kind, 'unknown');
  h.setNow(110);
  h.send(graphMessage({}, { requestStartedAt: 1_000_101, reliableAt: 1_000_109 }));
  assert.equal(h.api.getCurrent().kind, 'positive');
});

test('native-only positive expires to unknown; startup responses do not extend or recreate the lease', () => {
  const h = createSessionHarness();
  h.send(graphMessage({}));
  assert.equal(h.api.getCurrent().nativeLeaseUntil, 1_003_010);
  h.setNow(1000);
  h.send(graphMessage({ count: 2 }, { requestStartedAt: 1_000_500, reliableAt: 1_000_999 }));
  assert.equal(h.api.getCurrent().nativeLeaseUntil, 1_003_010);
  h.setNow(3010);
  h.runTimers();
  assert.equal(h.api.getCurrent().kind, 'unknown');
  assert.equal(h.api.getCurrent().source, 'graphql');
  h.send(graphMessage({ count: 3 }, { requestStartedAt: 1_003_009 }));
  assert.equal(h.api.getCurrent().kind, 'unknown');
  h.setNow(4000);
  h.send(graphMessage({ count: 3 }, { requestStartedAt: 1_003_500, reliableAt: 1_003_999 }));
  assert.equal(h.api.getCurrent().kind, 'positive');
  assert.equal(h.api.getCurrent().nativeLeaseUntil, 1_007_000);
});

test('a reliable DOM positive cancels the native-only lease', () => {
  const h = createSessionHarness();
  h.send(graphMessage({}));
  h.badge({ kind: 'positive', count: 1, source: 'badge', observedAt: 20 });
  assert.equal(h.api.getCurrent().source, 'badge');
  h.setNow(4000);
  h.runTimers();
  assert.equal(h.api.getCurrent().kind, 'positive');
  h.badge({ kind: 'zero', count: 0, source: 'badge', observedAt: 4001 });
  assert.equal(h.api.getCurrent().kind, 'zero');
});

test('reconciliation after a throttled lease cannot reuse a prior startup positive', () => {
  const h = createSessionHarness();
  h.send(graphMessage({}));
  h.setNow(5000);
  assert.equal(h.api.reconcile(), false);
  assert.equal(h.api.getCurrent().kind, 'unknown');
  h.send(graphMessage({}, { requestStartedAt: 1_000_050 }));
  assert.equal(h.api.getCurrent().kind, 'unknown');
});

test('pagehide stops observation and pageshow resets the episode before restarting it', () => {
  const h = createSessionHarness();
  h.events.get('pagehide')();
  assert.equal(h.stopped, 1);
  const countAfterHide = h.messages.length;
  h.send(graphMessage({}));
  assert.equal(h.messages.length, countAfterHide);
  h.setDateNow(1_000_100);
  h.setNow(100);
  h.events.get('pageshow')();
  assert.equal(h.messages.at(-1).kind, 'unknown');
  assert.ok(h.messages.at(-1).sequence > 1);
  const countAfterShow = h.messages.length;
  h.send(graphMessage({}, { requestStartedAt: 1_000_100 }));
  assert.equal(h.messages.length, countAfterShow);
  h.setNow(110);
  h.send(graphMessage({}, { requestStartedAt: 1_000_101, reliableAt: 1_000_109 }));
  assert.equal(h.api.getCurrent().kind, 'positive');
});

test('background forwards only to the originating tab and documentId', async () => {
  let callback;
  const sent = [];
  const context = vm.createContext({
    AntiScrollGraphQL: { observe(_api, _classify, onResult) { callback = onResult; } },
    AntiScrollUnread: { classifyGraphQL() {} },
    browser: {
      webRequest: {},
      tabs: {
        sendMessage(tabId, message, options) {
          sent.push({ tabId, message, options });
          return Promise.resolve();
        },
      },
    },
    performance: { timeOrigin: 2_000_000, now: () => 40 },
  });
  vm.runInContext(backgroundSource, context, { filename: 'background.js' });
  callback({
    tabId: 9,
    documentId: 'origin-doc',
    requestStartedAt: 2_000_010,
    result: { kind: 'positive', count: 1, source: 'graphql', sampledCount: 15, coverage: 'partial' },
  });
  await Promise.resolve();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].tabId, 9);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].options)), { documentId: 'origin-doc' });
  assert.equal(sent[0].message.reliableAt, 2_000_040);
  assert.equal(sent[0].message.requestStartedAt, 2_000_010);
});
