import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const scripts = await Promise.all([
  '../shared/settings.js',
  '../shared/state.js',
  '../shared/challenge.js',
  '../authorization.js',
].map(async path => ({ path, source: await readFile(new URL(path, import.meta.url), 'utf8') })));

function event() {
  const listeners = [];
  return {
    addListener(listener) { listeners.push(listener); },
    fire(...args) { return listeners.map(listener => listener(...args)); },
  };
}

function harness({ start = 100_000, storage = {} } = {}) {
  let now = start;
  let timerId = 0;
  const sent = [];
  const timers = new Map();
  const alarms = new Map();
  const writes = [];
  let failedWrites = 0;
  const browser = {
    runtime: { id: 'test-extension', onMessage: event() },
    alarms: {
      onAlarm: event(),
      create(name, info) { alarms.set(name, info.when); },
      async clear(name) { return alarms.delete(name); },
    },
    storage: {
      onChanged: event(),
      local: {
        async get(keys) {
          return structuredClone(Object.fromEntries(keys.filter(key => key in storage).map(key => [key, storage[key]])));
        },
        async set(values) {
          if (failedWrites > 0) {
            failedWrites--;
            throw new Error('simulated storage failure');
          }
          const copy = structuredClone(values);
          writes.push(copy);
          Object.assign(storage, copy);
        },
      },
    },
    tabs: {
      onActivated: event(), onRemoved: event(), onUpdated: event(),
      async sendMessage(tabId, message, options) {
        sent.push(structuredClone({ tabId, message, options }));
      },
    },
    webNavigation: { onCommitted: event(), onHistoryStateUpdated: event() },
  };
  const context = vm.createContext({
    browser, URL, crypto: webcrypto, console,
    Date: class extends Date { static now() { return now; } },
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, when: now + delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  for (const { path, source } of scripts) vm.runInContext(source, context, { filename: path });

  function sender(tabId = 1, documentId = `native-${tabId}`, overrides = {}) {
    return { id: browser.runtime.id, frameId: 0, tab: { id: tabId, active: true, windowId: 1 },
      documentId, url: 'https://www.instagram.com/direct/inbox/', ...overrides };
  }

  function request(type, fields = {}, { tabId = 1, documentId = `local-${tabId}`,
    nativeId = `native-${tabId}`, senderOverrides = {} } = {}) {
    const results = browser.runtime.onMessage.fire({ type: `antiscroll:${type}`, documentId, sequence: 1, ...fields },
      sender(tabId, nativeId, senderOverrides));
    return Promise.resolve(results[0]).then(value => structuredClone(value));
  }

  function hello(kind = 'unknown', sequence = 1, document = {}, source = 'badge') {
    return request('hello', { kind, sequence, source, reliableAt: now }, document);
  }

  function status(document = {}) {
    return request('sync', {}, document).then(message => message?.snapshot);
  }

  async function flush() {
    // Complete queued browser operations without real-time waiting or timers.
    await new Promise(resolve => setImmediate(resolve));
    await new Promise(resolve => setImmediate(resolve));
  }

  async function advance(to, { fireAlarm = false, fireTimer = false } = {}) {
    now = to;
    if (fireAlarm) {
      for (const [name, deadline] of alarms) {
        if (deadline <= now) {
          alarms.delete(name);
          browser.alarms.onAlarm.fire({ name });
        }
      }
    }
    if (fireTimer) {
      for (const [id, timer] of timers) {
        if (timer.when <= now) {
          timers.delete(id);
          timer.callback();
        }
      }
    }
    await flush();
  }

  return { browser, sent, writes, storage, alarms, request, hello, status, advance, flush,
    failWrites(count = 1) { failedWrites = count; } };
}

test('initial checking, bounded temporary DM access and expiry are shared across tabs', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  assert.equal((await h.hello()).snapshot.mode, 'CHECKING');
  assert.equal((await h.hello('unknown', 1, { tabId: 2 })).snapshot.mode, 'CHECKING');
  assert.equal(h.alarms.get('antiscroll:deadline'), 103_000);
  await h.advance(103_000, { fireAlarm: true });
  const temporary = await h.status();
  assert.equal(temporary.mode, 'TEMP_DM');
  assert.equal(temporary.deadline, 108_000);
  assert.deepEqual(await h.status({ tabId: 2 }), temporary);
  assert.ok(h.sent.some(({ tabId, message }) => tabId === 2 && message.snapshot?.mode === 'TEMP_DM'));

  await h.advance(105_000);
  await h.request('pagehide');
  const reload = { documentId: 'local-new', nativeId: 'native-new' };
  assert.deepEqual((await h.hello('unknown', 1, reload)).snapshot, temporary);
  await h.advance(108_000, { fireTimer: true });
  assert.equal((await h.status(reload)).mode, 'BLOCKED');
  assert.equal((await h.status({ tabId: 2 })).mode, 'BLOCKED');
  assert.equal((await h.hello('unknown', 2, reload)).snapshot.mode, 'BLOCKED');
  assert.equal((await h.hello('unknown', 1, { tabId: 3 })).snapshot.mode, 'BLOCKED');
});

test('reliable observations start grace once and unknown readings in other tabs do not erase a positive', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello();
  assert.equal((await h.hello('positive', 2)).snapshot.mode, 'DM_UNREAD');
  assert.equal((await h.hello('unknown', 1, { tabId: 2 })).snapshot.mode, 'DM_UNREAD');
  assert.equal((await h.hello('zero', 1)).snapshot.mode, 'DM_UNREAD', 'stale sequence ignored');
  await h.advance(100_001);
  const grace = (await h.hello('zero', 3)).snapshot;
  assert.equal(grace.mode, 'DM_GRACE');
  assert.equal(grace.deadline, 105_001);
  await h.advance(100_500);
  assert.deepEqual((await h.hello('zero', 4)).snapshot, grace);
  assert.equal((await h.hello('positive', 2, { tabId: 2 })).snapshot.mode, 'DM_UNREAD');
  await h.advance(101_000);
  assert.equal((await h.hello('zero', 3, { tabId: 2 })).snapshot.deadline, 106_000);
});

test('sender validation rejects foreign origins, nested frames and committed stale documents', async () => {
  const h = harness();
  assert.equal(await h.hello('positive', 1, { senderOverrides: { url: 'https://example.com/' } }), undefined);
  assert.equal(await h.hello('positive', 1, { senderOverrides: { id: 'other-extension' } }), undefined);
  assert.equal(await h.hello('positive', 1, { senderOverrides: { frameId: 4 } }), undefined);
  await h.hello();
  h.browser.webNavigation.onCommitted.fire({ tabId: 1, frameId: 0, documentId: 'native-new' });
  await h.flush();
  assert.equal(await h.hello('positive', 2), null);
  const newDocument = { documentId: 'local-new', nativeId: 'native-new' };
  assert.equal((await h.hello('unknown', 1, newDocument)).snapshot.mode, 'CHECKING');
  assert.equal(await h.request('observation', { kind: 'positive', source: 'badge', sequence: 2,
    reliableAt: 100_000 }, { documentId: 'local-old', nativeId: 'native-new' }), null);
  assert.equal((await h.status(newDocument)).mode, 'CHECKING');
  assert.equal(await h.hello('zero', 2, newDocument, 'graphql'), null, 'partial GraphQL zero cannot establish zero');
  assert.equal((await h.hello('positive', 3, newDocument)).snapshot.mode, 'DM_UNREAD');
});

test('a challenge needs matching text, elapsed wait and an explicit current-document submission', async () => {
  const h = harness({ storage: { settings: { waitSeconds: 2, browseSeconds: 5, wordCount: 10 } } });
  await h.hello('zero');
  const first = await h.request('challenge-start');
  assert.equal(first.prompt.split(' ').length, 10);
  assert.equal(first.readyAt, 102_000);
  assert.deepEqual(await h.request('challenge-start'), first);
  assert.equal(await h.request('challenge-submit', { id: first.id, input: first.prompt }), false);
  assert.equal((await h.status()).mode, 'BLOCKED');
  await h.advance(102_000);
  assert.equal(await h.request('challenge-submit', { id: first.id, input: `${first.prompt}!` }), false);
  assert.equal((await h.status()).mode, 'BLOCKED');
  await h.advance(102_100);
  assert.equal(await h.request('challenge-submit', { id: first.id, input: first.prompt }), true);
  const full = await h.status();
  assert.equal(full.mode, 'FULL');
  assert.equal(full.deadline, 107_100);
  assert.equal(await h.request('challenge-submit', { id: first.id, input: first.prompt }), false);
  assert.equal(await h.request('challenge-start'), null);
  assert.deepEqual((await h.hello('unknown', 1, { tabId: 2 })).snapshot, full);
  await h.advance(107_100, { fireAlarm: true });
  assert.equal((await h.status()).mode, 'BLOCKED');
  assert.equal((await h.status({ tabId: 2 })).mode, 'BLOCKED');
});

test('cancel, tab change and document replacement invalidate pending challenges', async () => {
  const h = harness({ storage: { settings: { waitSeconds: 1 } } });
  await h.hello('zero');
  const cancelled = await h.request('challenge-start');
  await h.request('challenge-cancel', { id: cancelled.id });
  const switched = await h.request('challenge-start');
  assert.notEqual(switched.id, cancelled.id);
  h.browser.tabs.onActivated.fire({ tabId: 2, windowId: 1 });
  await h.flush();
  assert.ok(h.sent.some(({ tabId, message }) => tabId === 1 && message.type === 'antiscroll:challenge-invalidated'));
  await h.advance(101_000);
  assert.equal(await h.request('challenge-submit', { id: switched.id, input: switched.prompt }), false);
  assert.equal(await h.request('challenge-start'), null, 'inactive tab cannot start a challenge');
  h.browser.tabs.onActivated.fire({ tabId: 1, windowId: 1 });
  await h.flush();
  const replaced = await h.request('challenge-start');
  await h.request('pagehide');
  const replacement = { documentId: 'local-replacement', nativeId: 'native-replacement' };
  await h.hello('unknown', 1, replacement);
  await h.advance(102_000);
  assert.equal(await h.request('challenge-submit', { id: replaced.id, input: replaced.prompt }, replacement), false);
});

test('background restart preserves existing full access deadline and pending challenge is local only', async () => {
  const storage = { settings: { waitSeconds: 1, browseSeconds: 5 } };
  const first = harness({ storage });
  await first.hello('zero');
  const challenge = await first.request('challenge-start');
  await first.advance(101_000);
  assert.equal(await first.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), true);
  assert.equal((await first.status()).deadline, 106_000);
  const second = harness({ storage, start: 104_000 });
  assert.equal((await second.hello()).snapshot.deadline, 106_000);
  assert.equal(await second.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), false);
  await second.advance(107_000);
  assert.equal((await second.status()).mode, 'BLOCKED');
});

test('a restored positive must persist its checking deadline so another background restart cannot renew it', async () => {
  const storage = { settings: { graceSeconds: 5 } };
  const first = harness({ storage });
  await first.hello('positive');
  assert.equal(storage.authorization.dmMode, 'DM_UNREAD');
  const second = harness({ storage, start: 101_000 });
  await second.flush();
  assert.equal(storage.authorization.dmMode, 'CHECKING');
  assert.equal(storage.authorization.checkingDeadline, 104_000);
  const third = harness({ storage, start: 103_000 });
  assert.equal((await third.hello()).snapshot.mode, 'CHECKING');
  await third.advance(104_000, { fireAlarm: true });
  assert.equal((await third.status()).deadline, 109_000);
});

test('a delayed older reliable report from another tab cannot revive unread access after a newer zero', async () => {
  const h = harness();
  await h.hello('positive');
  await h.advance(100_010);
  await h.hello('zero', 2);
  await h.advance(100_020);
  const delayed = await h.request('hello', { kind: 'positive', source: 'badge', reliableAt: 100_005 }, { tabId: 2 });
  assert.equal(delayed.snapshot.mode, 'DM_GRACE');
  assert.equal((await h.status()).mode, 'DM_GRACE');
});

test('a delayed old hello or pagehide cannot re-register or retire a newer cached document episode', async () => {
  const h = harness();
  assert.equal((await h.hello('positive', 1)).snapshot.mode, 'DM_UNREAD');
  await h.request('pagehide', { sequence: 1 });
  assert.equal(await h.hello('positive', 1), null);
  assert.equal((await h.hello('unknown', 2)).snapshot.mode, 'TEMP_DM');
  await h.request('pagehide', { sequence: 1 });
  assert.equal((await h.status()).mode, 'TEMP_DM');
  assert.equal(await h.request('challenge-start', { sequence: 1 }), null);
});

test('registered source leaving Instagram is invalidated even when off-origin URL is hidden', async () => {
  const h = harness();
  await h.hello('positive');
  await h.hello('unknown', 1, { tabId: 2 });
  h.browser.tabs.onUpdated.fire(1, { status: 'loading' });
  await h.flush();
  assert.equal((await h.status({ tabId: 2 })).mode, 'TEMP_DM');
  assert.equal(await h.hello('positive', 1), null, 'late handshake for replaced document is retired');
});

test('a failed storage write covers active tabs and retries the same absolute deadline', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello('positive');
  await h.advance(100_100);
  h.failWrites();
  const failed = await h.hello('zero', 2);
  assert.equal(failed.snapshot.mode, 'BLOCKED');
  assert.equal(h.storage.authorization.dmMode, 'DM_UNREAD');
  await h.advance(101_100, { fireTimer: true });
  const recovered = await h.status();
  assert.equal(recovered.mode, 'DM_GRACE');
  assert.equal(recovered.deadline, 105_100);
  assert.equal(h.storage.authorization.dmDeadline, recovered.deadline);
});

test('a failed explicit FULL persistence does not grant browsing later on storage retry', async () => {
  const h = harness({ storage: { settings: { waitSeconds: 1 } } });
  await h.hello('zero');
  const challenge = await h.request('challenge-start');
  await h.advance(101_000);
  h.failWrites();
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), false);
  await h.advance(102_000, { fireTimer: true });
  assert.equal((await h.status()).mode, 'BLOCKED');
  assert.equal(h.storage.authorization.fullDeadline, null);
});
