import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const scripts = await Promise.all([
  '../shared/settings.js',
  '../shared/friction.js',
  '../shared/cooldown.js',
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

function harness({ start = 100_000, storage = {}, failedReads = 0 } = {}) {
  let now = start;
  let monotonic = 0;
  let timerId = 0;
  const sent = [];
  const timers = new Map();
  const alarms = new Map();
  const writes = [];
  const diagnostics = [];
  let failedWrites = 0;
  const browser = {
    runtime: { id: 'test-extension', getURL: path => `moz-extension://test/${path}`, onMessage: event() },
    alarms: {
      onAlarm: event(),
      create(name, info) { alarms.set(name, info.when); },
      async clear(name) { return alarms.delete(name); },
    },
    storage: {
      onChanged: event(),
      local: {
        async get(keys) {
          if (failedReads > 0) {
            failedReads--;
            throw new Error('simulated storage read failure');
          }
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
    browser, URL, crypto: webcrypto, console: { info: (...args) => diagnostics.push(structuredClone(args)) },
    Date: class extends Date { static now() { return now; } },
    performance: { timeOrigin: start, now: () => monotonic + 0.25 },
    setTimeout(callback, delay) {
      timers.set(++timerId, { callback, when: now + delay });
      return timerId;
    },
    clearTimeout(id) { timers.delete(id); },
  });
  for (const { path, source } of scripts) vm.runInContext(source, context, { filename: path });

  function sender(tabId = 1, documentId = `native-${tabId}`, overrides = {}) {
    return { ...overrides, id: overrides.id ?? browser.runtime.id, frameId: overrides.frameId ?? 0,
      tab: { id: tabId, active: true, windowId: 1, cookieStoreId: 'firefox-default', incognito: false, ...(overrides.tab ?? {}) },
      documentId, url: overrides.url ?? 'https://www.instagram.com/direct/inbox/' };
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

  async function advance(to, { fireAlarm = false, fireTimer = false, elapsed = Math.max(0, to - now) } = {}) {
    monotonic += elapsed;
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

  return { browser, sent, writes, storage, alarms, request, hello, status, advance, flush, diagnostics,
    recreation: context.AntiScrollRecreation,
    failWrites(count = 1) { failedWrites = count; } };
}

test('shared friction serializes grants across sites and rejects stale challenges', async () => {
  const h = harness();
  await h.recreation.ready;
  const policy = h.recreation.policy({ now: 100_000 });
  const first = await h.recreation.run(() => h.recreation.commit({ now: 100_000, site: 'youtube',
    challenge: { id: 'yt-1', policy }, writes: { youtubeAuthorization: { deadline: 200_000 } } }));
  assert.equal(first.ok, true);
  assert.equal(h.storage.recreationLedger.count, 1);
  assert.ok(h.writes.some(write => write.recreationLedger?.count === 1 && write.youtubeAuthorization?.deadline === 200_000));
  await h.hello('zero');
  const challenge = await h.request('challenge-start');
  assert.equal(challenge.policy.tier, 2);
  const other = await h.recreation.run(() => h.recreation.commit({ now: 100_000, site: 'youtube',
    challenge: { id: 'yt-2', policy: challenge.policy }, writes: { youtubeAuthorization: { deadline: 300_000 } } }));
  assert.equal(other.ok, true);
  await h.advance(challenge.readyAt);
  const response = await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt });
  assert.equal(response.replacement.policy.tier, 3);
  assert.equal(response.replacement.wordCount, 50);
  assert.equal(h.storage.recreationLedger.count, 2);
  await h.advance(response.replacement.readyAt);
  assert.equal(await h.request('challenge-submit', { id: response.replacement.id, input: response.replacement.prompt }), true);
  assert.equal(h.storage.recreationLedger.count, 3);
  assert.ok(h.writes.some(write => write.recreationLedger?.count === 3 && write.authorizationContexts?.['regular:firefox-default']?.fullDeadline));
  assert.equal(await h.request('challenge-submit', { id: response.replacement.id, input: response.replacement.prompt }), false);
  assert.equal(h.storage.recreationLedger.count, 3);
});

test('cancel, invalid text, failed grant writes and private sessions do not inflate durable count', async () => {
  const h = harness();
  await h.hello('zero');
  const cancelled = await h.request('challenge-start');
  await h.request('challenge-cancel', { id: cancelled.id, explicit: true });
  const challenge = await h.request('challenge-start');
  await h.advance(challenge.readyAt);
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: 'wrong' }), false);
  h.failWrites();
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), false);
  assert.equal(h.storage.recreationLedger, undefined);
  const privatePolicy = h.recreation.policy({ private: true, now: 100_000 });
  const privateGrant = await h.recreation.run(() => h.recreation.commit({ private: true, now: 100_000,
    site: 'youtube', challenge: { id: 'private-1', policy: privatePolicy }, writes: { youtubeAuthorization: {} } }));
  assert.equal(privateGrant.ok, true);
  assert.equal(h.recreation.policy({ private: true, now: 100_000 }).count, 1);
  assert.equal(h.recreation.policy({ now: 100_000 }).count, 0);
  assert.equal(h.storage.recreationLedger, undefined);
  h.recreation.clearPrivate();
  assert.equal(h.recreation.policy({ private: true, now: 100_000 }).count, 0);
});

test('Instagram challenge requires actual elapsed time even if the wall clock jumps forward', async () => {
  const h = harness();
  await h.hello('zero');
  const challenge = await h.request('challenge-start');
  await h.advance(challenge.readyAt + 1000, { elapsed: 0 });
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), false);
  assert.equal(h.storage.recreationLedger, undefined);
  await h.advance(challenge.readyAt + 1000, { elapsed: challenge.policy.waitSeconds * 1000 });
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), true);
});

test('selected durations are validated, shared and ended only with the matching deadline', async () => {
  const h = harness({ storage: { settings: { browseSeconds: 300, waitSeconds: 1, frictionEnabled: false,
    cooldownEnabled: true, cooldownMinutes: [5, 10, 20] } } });
  await h.hello('zero');
  assert.equal(await h.request('challenge-start', { durationMs: 60001 }), null);
  const c = await h.request('challenge-start', { durationMs: 60000 });
  assert.deepEqual(c.durationOptionsMs, [60000, 180000, 300000]);
  await h.advance(c.readyAt);
  assert.equal(await h.request('challenge-submit', { id: c.id, input: c.prompt }), true);
  const s = await h.status();
  assert.equal(s.fullDurationMs, 60000);
  assert.equal(await h.request('finish-full', { deadline: s.fullDeadline + 1 }), false);
  assert.equal(await h.request('finish-full', { deadline: s.fullDeadline }), true);
  assert.equal(await h.request('finish-full', { deadline: s.fullDeadline }), false);
  assert.ok((await h.status()).cooldownUntil > s.fullDeadline);
  assert.equal(await h.request('challenge-start', { durationMs: 60000 }), null);
});

test('alternative challenges require their own completion and preserve the chosen mode', async () => {
  const h = harness({ storage: { settings: { challengeMode: 'wait', pauseSeconds: 6, frictionEnabled: false } } });
  await h.hello('zero');
  const c = await h.request('challenge-start', { durationMs: 60000 });
  assert.equal(c.mode, 'wait');
  assert.equal(c.prompt, '');
  assert.equal(await h.request('challenge-submit', { id: c.id, input: '' }), false);
  await h.advance(c.readyAt);
  assert.equal(await h.request('challenge-submit', { id: c.id, input: '' }), true);
});

test('cooldown is shared across regular sites and containers while private policy stays separate', async () => {
  const h = harness({ storage: { settings: { cooldownEnabled: true, frictionEnabled: false, waitSeconds: 1 } } });
  await h.hello('zero');
  const policy = h.recreation.policy({ now: 100000 });
  const result = await h.recreation.run(() => h.recreation.commit({ now: 100000, site: 'youtube',
    scope: 'regular:other', deadline: 110000, challenge: { id: 'yt', policy }, writes: {} }));
  assert.equal(result.ok, true);
  await h.recreation.run(() => h.recreation.adjustCooldown({ site: 'youtube',
    changes: [{ scope: 'regular:other', previous: 110000, deadline: null }], writes: {} }));
  assert.ok(h.recreation.cooldown().cooldownUntil);
  assert.equal(h.recreation.cooldown({ private: true }).cooldownUntil, null);
  assert.equal(await h.request('challenge-start', { durationMs: 60000 }), null);
  assert.equal(h.storage.cooldownLedger.streak, 1);
});

test('a new explicit start replaces a lost cancellation without reusing the old wait', async () => {
  const h = harness();
  await h.hello('zero');
  const first = await h.request('challenge-start');
  await h.advance(first.readyAt);
  const second = await h.request('challenge-start');
  assert.notEqual(second.id, first.id);
  assert.equal(second.readyAt, first.readyAt + second.policy.waitSeconds * 1000);
  await h.request('challenge-cancel', { id: first.id, explicit: true });
  assert.equal(await h.request('challenge-submit', { id: first.id, input: first.prompt }), false);
  assert.equal(await h.request('challenge-submit', { id: second.id, input: second.prompt }), false);
  await h.advance(second.readyAt);
  assert.equal(await h.request('challenge-submit', { id: second.id, input: second.prompt }), true);
});

test('a same-store grant invalidates other windows even when friction cannot increase', async () => {
  const date = new Date(100_000);
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  for (const frictionEnabled of [false, true]) {
    const h = harness({ storage: { settings: { frictionEnabled, waitSeconds: 1, browseSeconds: 5 },
      recreationLedger: { version: 1, day, count: 100 } } });
    const secondWindow = { tabId: 2, senderOverrides: { tab: { windowId: 2 } } };
    const otherStore = { tabId: 3, senderOverrides: { tab: { windowId: 3, cookieStoreId: 'container-1' } } };
    await h.hello('zero');
    await h.hello('zero', 1, secondWindow);
    await h.hello('zero', 1, otherStore);
    const first = await h.request('challenge-start');
    const stale = await h.request('challenge-start', {}, secondWindow);
    const independent = await h.request('challenge-start', {}, otherStore);
    await h.advance(first.readyAt);
    assert.equal(await h.request('challenge-submit', { id: first.id, input: first.prompt }), true);
    assert.ok(h.sent.some(({ tabId, message }) => tabId === 2 &&
      message.type === 'antiscroll:challenge-invalidated' && message.id === stale.id));
    await h.advance((await h.status()).deadline + 1);
    assert.equal(await h.request('challenge-submit', { id: stale.id, input: stale.prompt }, secondWindow), false);
    assert.equal(await h.request('challenge-submit', { id: independent.id, input: independent.prompt }, otherStore), true);
  }
});

test('a failed grant does not invalidate another window challenge', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1 } } });
  const secondWindow = { tabId: 2, senderOverrides: { tab: { windowId: 2 } } };
  await h.hello('zero');
  await h.hello('zero', 1, secondWindow);
  const first = await h.request('challenge-start');
  const second = await h.request('challenge-start', {}, secondWindow);
  await h.advance(first.readyAt);
  h.failWrites();
  assert.equal(await h.request('challenge-submit', { id: first.id, input: first.prompt }), false);
  assert.equal(h.storage.recreationLedger, undefined);
  assert.equal(await h.request('challenge-submit', { id: second.id, input: second.prompt }, secondWindow), true);
});

test('settings preview is extension-only and keeps private and regular cross-site counts separate', async () => {
  const h = harness();
  await h.recreation.ready;
  const preview = (url, incognito = false, id = h.browser.runtime.id) => Promise.resolve(
    h.browser.runtime.onMessage.fire({ type: 'antiscroll:friction-preview' },
      { id, url, tab: { incognito } })[0]).then(value => structuredClone(value));
  const options = h.browser.runtime.getURL('options/index.html');
  assert.equal(await preview('https://www.instagram.com/'), undefined);
  assert.equal(await preview(options, false, 'another-extension'), undefined);
  const regular = await preview(options);
  const privatePolicy = await preview(options, true);
  assert.equal(regular.count, 0);
  assert.equal(privatePolicy.count, 0);
  await h.recreation.run(() => h.recreation.commit({ private: true, now: 100_000, site: 'youtube',
    challenge: { id: 'private-yt', policy: privatePolicy }, writes: { youtubeAuthorization: { secret: true } } }));
  await h.recreation.run(() => h.recreation.commit({ now: 100_000, site: 'instagram',
    challenge: { id: 'regular-ig', policy: regular }, writes: { authorizationContexts: {} } }));
  assert.equal((await preview(options)).count, 1);
  assert.equal((await preview(options, true)).count, 1);
  assert.equal(h.storage.recreationLedger.count, 1);
  assert.equal(h.storage.youtubeAuthorization, undefined);
  const restarted = harness({ storage: h.storage });
  await restarted.recreation.ready;
  assert.equal(restarted.recreation.policy({ now: 100_000 }).count, 1);
  assert.equal(restarted.recreation.policy({ private: true, now: 100_000 }).count, 0);
});

test('opt-in decision diagnostics use the reliable observation time and a high-resolution clock', async () => {
  const disabled = harness();
  await disabled.hello('positive');
  assert.deepEqual(disabled.diagnostics, []);

  const enabled = harness({ storage: { settings: { diagnostics: true } } });
  await enabled.request('hello', { kind: 'positive', count: 1, source: 'badge', reliableAt: 99_997 });
  assert.deepEqual(enabled.diagnostics, [[
    'AntiScroll unread', 'positive', 'badge', { mode: 'DM_UNREAD', decisionMs: 3.25 },
  ]]);
});

test('initial checking, bounded temporary DM access and expiry are shared across tabs', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  assert.equal((await h.hello()).snapshot.mode, 'CHECKING');
  assert.equal((await h.hello('unknown', 1, { tabId: 2 })).snapshot.mode, 'CHECKING');
  assert.equal(h.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), 103_000);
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

test('manual message grant renews only through a registered conversation and expires across tabs', async () => {
  const h = harness();
  const home = { senderOverrides: { url: 'https://www.instagram.com/' } };
  const thread = { tabId: 2, senderOverrides: { url: 'https://www.instagram.com/direct/t/test-thread/' } };
  const isolated = { tabId: 3, senderOverrides: { tab: { cookieStoreId: 'firefox-container-2' } } };
  await h.hello('zero', 1, home);
  await h.hello('unknown', 1, thread);
  await h.hello('zero', 1, isolated);
  const grant = (await h.request('start-send', {}, home)).snapshot;
  assert.equal(grant.mode, 'DM_SEND');
  assert.equal(grant.deadline, 400_000);
  assert.equal(grant.fullDeadline, null);
  assert.equal((await h.status(thread)).deadline, grant.deadline);
  assert.equal((await h.status(isolated)).mode, 'BLOCKED');
  await h.advance(130_000);
  assert.equal((await h.request('start-send', {}, home)).snapshot.deadline, grant.deadline);
  assert.equal(await h.request('message-sent', {}, home), null);
  assert.equal((await h.status()).deadline, grant.deadline);
  const renewed = (await h.request('message-sent', {}, thread)).snapshot;
  assert.equal(renewed.deadline, 430_000);
  assert.equal((await h.status(home)).deadline, renewed.deadline);
  assert.equal(h.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), renewed.deadline);
  const restarted = harness({ start: 140_000, storage: h.storage });
  assert.equal((await restarted.hello('unknown', 1, thread)).snapshot.deadline, renewed.deadline);
  await restarted.advance(renewed.deadline, { fireTimer: true });
  assert.equal((await restarted.status(thread)).mode, 'BLOCKED');
  assert.equal((await restarted.request('message-sent', {}, thread)).snapshot.mode, 'BLOCKED');
  assert.equal((await restarted.hello('unknown', 1, home)).snapshot.mode, 'BLOCKED');
});

test('confirmed conversation sends renew shared known-zero grace without resurrecting expiry', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  const thread = { tabId: 2, senderOverrides: { url: 'https://www.instagram.com/direct/t/test-thread/' } };
  await h.hello('positive');
  await h.hello('unknown', 1, thread);
  await h.advance(100_100);
  assert.equal((await h.hello('zero', 2)).snapshot.deadline, 105_100);
  await h.advance(101_000);
  assert.equal(await h.request('message-sent'), null, 'only a conversation may report a send');
  const renewed = (await h.request('message-sent', {}, thread)).snapshot;
  assert.equal(renewed.mode, 'DM_GRACE');
  assert.equal(renewed.deadline, 106_000);
  assert.equal((await h.status()).deadline, 106_000);
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmDeadline, 106_000);
  await h.advance(106_000);
  assert.equal((await h.request('message-sent', {}, thread)).snapshot.mode, 'BLOCKED');
  assert.equal((await h.status()).mode, 'BLOCKED');
});

test('cookie stores isolate unread, grace, full access and deadlines while same-store tabs share state', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, graceSeconds: 5, waitSeconds: 1, browseSeconds: 5 } } });
  assert.equal((await h.hello('positive')).snapshot.mode, 'DM_UNREAD');
  const other = { tabId: 2, senderOverrides: { tab: { cookieStoreId: 'firefox-container-2' } } };
  assert.equal((await h.hello('zero', 1, other)).snapshot.mode, 'BLOCKED');
  assert.equal((await h.status()).mode, 'DM_UNREAD');
  assert.equal((await h.status(other)).mode, 'BLOCKED');
  const challenge = await h.request('challenge-start', {}, other);
  assert.ok(challenge?.id);
  await h.advance(101_000);
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }, other), true);
  assert.equal((await h.status(other)).mode, 'FULL');
  assert.equal((await h.status()).mode, 'DM_UNREAD');
  assert.equal((await h.hello('unknown', 1, { tabId: 3 })).snapshot.mode, 'DM_UNREAD');
});

test('opening further cookie stores preserves both expired fallback and active full access across restart', async () => {
  const storage = { settings: { frictionEnabled: false, graceSeconds: 1, waitSeconds: 1, browseSeconds: 10 } };
  const first = harness({ storage });
  await first.hello('unknown');
  await first.advance(104_000, { fireAlarm: true });
  assert.equal((await first.status()).mode, 'BLOCKED');

  const fullTab = { tabId: 2, senderOverrides: { tab: { cookieStoreId: 'firefox-container-2' } } };
  await first.hello('zero', 1, fullTab);
  const challenge = await first.request('challenge-start', {}, fullTab);
  await first.advance(105_000);
  assert.equal(await first.request('challenge-submit', { id: challenge.id, input: challenge.prompt }, fullTab), true);
  const full = await first.status(fullTab);

  await first.advance(106_000);
  for (let tabId = 3; tabId <= 34; tabId++) {
    const other = { tabId, senderOverrides: { tab: { cookieStoreId: `firefox-container-${tabId}` } } };
    await first.hello('unknown', 1, other);
  }

  const restarted = harness({ start: 107_000, storage });
  assert.equal((await restarted.hello('unknown')).snapshot.mode, 'BLOCKED');
  const restored = (await restarted.hello('unknown', 1, fullTab)).snapshot;
  assert.equal(restored.mode, 'FULL');
  assert.equal(restored.deadline, full.deadline);
  assert.equal(await restarted.request('challenge-submit', { id: challenge.id, input: challenge.prompt }, fullTab), false);
  await restarted.advance(full.deadline);
  assert.equal((await restarted.status(fullTab)).mode, 'BLOCKED');
});

test('private and missing-metadata contexts are isolated and never persisted', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello('unknown');
  const privateTab = { tabId: 2, senderOverrides: { tab: { cookieStoreId: 'firefox-private', incognito: true } } };
  assert.equal((await h.hello('positive', 1, privateTab)).snapshot.mode, 'DM_UNREAD');
  assert.equal((await h.status()).mode, 'CHECKING');
  const unknownStore = { tabId: 3, senderOverrides: { tab: { cookieStoreId: undefined } } };
  assert.equal((await h.hello('zero', 1, unknownStore)).snapshot.mode, 'BLOCKED');
  assert.equal((await h.status(unknownStore)).mode, 'BLOCKED');
  assert.equal((await h.hello('unknown', 1, { tabId: 4, senderOverrides: { tab: { cookieStoreId: undefined } } })).snapshot.mode, 'CHECKING');
  assert.equal(Object.keys(h.storage.authorizationContexts ?? {}).some(key => key.startsWith('private:') || key.startsWith('unknown-tab:')), false);
});

test('closing the last private tab after pagehide releases its ephemeral FULL session', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1, browseSeconds: 5 } } });
  const privateDocument = { tabId: 2, senderOverrides: { tab: { cookieStoreId: 'firefox-private', incognito: true } } };
  assert.equal((await h.hello('zero', 1, privateDocument)).snapshot.mode, 'BLOCKED');
  const challenge = await h.request('challenge-start', {}, privateDocument);
  await h.advance(101_000);
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }, privateDocument), true);
  assert.equal((await h.status(privateDocument)).mode, 'FULL');
  await h.request('pagehide', { sequence: 1 }, privateDocument);
  h.browser.tabs.onRemoved.fire(2);
  await h.flush();
  const nextPrivateTab = { tabId: 3, senderOverrides: { tab: { cookieStoreId: 'firefox-private', incognito: true } } };
  assert.equal((await h.hello('unknown', 1, nextPrivateTab)).snapshot.mode, 'CHECKING');
});

test('a tab switching from missing to available cookie-store metadata releases its former ephemeral grant', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1, browseSeconds: 5 } } });
  const missingMetadata = { senderOverrides: { tab: { cookieStoreId: undefined } } };
  await h.hello('zero', 1, missingMetadata);
  const challenge = await h.request('challenge-start', {}, missingMetadata);
  await h.advance(101_000);
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }, missingMetadata), true);

  assert.equal((await h.hello('unknown', 2)).snapshot.mode, 'CHECKING');
  assert.equal((await h.hello('unknown', 3, missingMetadata)).snapshot.mode, 'CHECKING');
});

test('legacy unscoped authorization is revoked instead of assigned to the default container', async () => {
  const h = harness({ storage: { authorization: {
    version: 1, unread: 'positive', dmMode: 'DM_UNREAD', checkingDeadline: null, dmDeadline: null,
    fullDeadline: 200_000, updatedAt: 99_000,
  } } });
  assert.equal((await h.hello('unknown')).snapshot.mode, 'BLOCKED');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmMode, 'BLOCKED');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].fullDeadline, null);
});

test('a failed full grant in one store cannot be revived by a successful write in another', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1, browseSeconds: 5 } } });
  const other = { tabId: 2, senderOverrides: { tab: { cookieStoreId: 'firefox-container-2' } } };
  await h.hello('zero', 1, other);
  const challenge = await h.request('challenge-start', {}, other);
  await h.advance(101_000);
  h.failWrites();
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }, other), false);
  assert.equal((await h.status(other)).mode, 'BLOCKED');
  assert.equal((await h.hello('positive')).snapshot.mode, 'DM_UNREAD');
  assert.notEqual(h.storage.authorizationContexts['regular:firefox-container-2']?.fullDeadline, 106_000);
  assert.equal((await h.status(other)).mode, 'BLOCKED');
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
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 2, browseSeconds: 5, wordCount: 10 } } });
  await h.hello('zero');
  const first = await h.request('challenge-start');
  assert.equal(first.prompt.split(' ').length, 10);
  assert.equal(first.readyAt, 102_000);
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
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1 } } });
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

test('a restored positive must persist its checking deadline so another background restart cannot renew it', async () => {
  const storage = { settings: { graceSeconds: 5 } };
  const first = harness({ storage });
  await first.hello('positive');
  assert.equal(storage.authorizationContexts['regular:firefox-default'].dmMode, 'DM_UNREAD');
  const second = harness({ storage, start: 101_000 });
  await second.flush();
  assert.equal(storage.authorizationContexts['regular:firefox-default'].dmMode, 'CHECKING');
  assert.equal(storage.authorizationContexts['regular:firefox-default'].checkingDeadline, 104_000);
  const third = harness({ storage, start: 103_000 });
  assert.equal((await third.hello()).snapshot.mode, 'CHECKING');
  await third.advance(104_000, { fireAlarm: true });
  assert.equal((await third.status()).deadline, 109_000);
});

test('last read after source evidence disappears starts one shared grace window', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello('positive');
  await h.hello('unknown', 1, { tabId: 2 });
  await h.advance(100_010);
  assert.equal((await h.hello('unknown', 2)).snapshot.mode, 'TEMP_DM');
  await h.advance(100_020);
  const grace = (await h.hello('zero', 2, { tabId: 2 })).snapshot;
  assert.equal(grace.mode, 'DM_GRACE');
  assert.equal(grace.deadline, 105_020);
  assert.equal(grace.dmDurationMs, 5000);
  await h.advance(100_030);
  assert.deepEqual((await h.hello('zero', 3)).snapshot, grace);
  await h.advance(105_020, { fireTimer: true });
  assert.equal((await h.status({ tabId: 2 })).mode, 'BLOCKED');
  assert.equal((await h.hello('zero', 4)).snapshot.mode, 'BLOCKED');
});

test('native-only positive evidence has one short lease and delayed expiry anchors shared fallback', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello();
  const native = await h.request('hello', {
    kind: 'positive', source: 'graphql', count: 1, sequence: 2,
    reliableAt: 100_000, nativeLeaseUntil: 102_900,
  });
  assert.equal(native.snapshot.mode, 'DM_UNREAD');
  assert.equal(native.snapshot.nativeLeaseUntil, 102_900);
  assert.equal(h.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), 102_900);
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmMode, 'CHECKING');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].checkingDeadline, 102_900);

  await h.advance(101_000);
  assert.equal((await h.hello('positive', 3, {}, 'graphql')).snapshot.mode, 'DM_UNREAD');
  const other = await h.hello('positive', 1, { tabId: 2 }, 'graphql');
  assert.equal(other.snapshot.mode, 'DM_UNREAD');
  assert.equal(other.snapshot.nativeLeaseUntil, 102_900);
  assert.equal(h.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), 102_900, 'additional startup responses cannot extend the lease');
  await h.advance(104_000, { fireAlarm: true });
  const fallback = await h.status();
  assert.equal(fallback.mode, 'TEMP_DM');
  assert.equal(fallback.nativeLeaseUntil, undefined);
  assert.equal(fallback.deadline, 107_900);
  assert.deepEqual(await h.status({ tabId: 2 }), fallback);
  assert.ok(h.sent.some(({ tabId, message }) => tabId === 2 && message.snapshot?.mode === 'TEMP_DM'));
  await h.advance(107_900, { fireTimer: true });
  assert.equal((await h.status()).mode, 'BLOCKED');
  assert.equal((await h.hello('positive', 4, {}, 'graphql')).snapshot.mode, 'BLOCKED', 'same observation is not fresh evidence');
});

test('native evidence deadline does not shorten or replace an explicit FULL grant', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1, browseSeconds: 5, graceSeconds: 5 } } });
  const native = await h.hello('positive', 1, {}, 'graphql');
  assert.equal(native.snapshot.nativeLeaseUntil, 103_000);
  const challenge = await h.request('challenge-start');
  await h.advance(101_000);
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), true);
  const full = await h.status();
  assert.equal(full.mode, 'FULL');
  assert.equal(full.deadline, 106_000);
  assert.equal(full.nativeLeaseUntil, undefined);
  await h.advance(103_000, { fireAlarm: true });
  const afterLease = await h.status();
  assert.equal(afterLease.mode, 'FULL');
  assert.equal(afterLease.deadline, 106_000);
  assert.equal(afterLease.dmMode, 'TEMP_DM');
});

test('native-only lease does not restart its boundary after a background restart', async () => {
  const storage = { settings: { graceSeconds: 5 } };
  const first = harness({ storage });
  assert.equal((await first.hello('positive', 1, {}, 'graphql')).snapshot.mode, 'DM_UNREAD');
  const second = harness({ storage, start: 101_000 });
  assert.equal((await second.hello()).snapshot.mode, 'CHECKING');
  assert.equal(second.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), 103_000);
  await second.advance(104_000, { fireAlarm: true });
  const fallback = await second.status();
  assert.equal(fallback.mode, 'TEMP_DM');
  assert.equal(fallback.deadline, 108_000);
  const third = harness({ storage, start: 109_000 });
  assert.equal((await third.hello()).snapshot.mode, 'BLOCKED');
});

test('a later per-document startup lease cannot extend an earlier shared boundary after restart', async () => {
  const storage = { settings: { graceSeconds: 5 } };
  const first = harness({ storage });
  await first.hello('positive', 1, {}, 'graphql');
  await first.advance(101_000);
  await first.hello('positive', 1, { tabId: 2 }, 'graphql');
  const second = harness({ storage, start: 102_000 });
  const replayed = await second.request('hello', {
    kind: 'positive', source: 'graphql', count: 1, reliableAt: 101_000, nativeLeaseUntil: 104_000,
  }, { tabId: 2 });
  assert.equal(replayed.snapshot.mode, 'DM_UNREAD');
  assert.equal(second.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), 103_000);
  assert.equal(storage.authorizationContexts['regular:firefox-default'].checkingDeadline, 103_000);
  await second.advance(103_100, { fireAlarm: true });
  const delayed = await second.request('hello', {
    kind: 'positive', source: 'graphql', count: 1, reliableAt: 102_000, nativeLeaseUntil: 105_000,
  }, { tabId: 3 });
  assert.equal(delayed.snapshot.mode, 'TEMP_DM');
  assert.equal(delayed.snapshot.deadline, 108_000);

  // Fresh reliable native evidence after the old boundary can establish a
  // distinct short lease even if the earlier observation was uncorroborated.
  await second.advance(103_200);
  assert.equal((await second.hello('positive', 1, { tabId: 4 }, 'graphql')).snapshot.mode, 'DM_UNREAD');
  assert.equal(second.alarms.get('antiscroll:deadline:regular%3Afirefox-default'), 106_200);
});

test('reliable ordering rejects older reports before and after restart, with rollback recovery', async () => {
  const storage = { settings: { graceSeconds: 5 } };
  const first = harness({ storage });
  await first.hello('positive');
  await first.advance(100_010);
  await first.hello('zero', 2);
  assert.equal(storage.authorizationContexts['regular:firefox-default'].reliableObservationAt, 100_010);
  await first.advance(100_020);
  const delayedReport = {
    kind: 'positive', source: 'badge', count: 1, reliableAt: 100_005,
  };
  const secondTab = { tabId: 2 };
  assert.equal((await first.request('hello', delayedReport, secondTab)).snapshot.mode, 'DM_GRACE');
  assert.equal((await first.status()).mode, 'DM_GRACE');

  const second = harness({ storage, start: 100_030 });
  const delayed = await second.request('hello', delayedReport, secondTab);
  assert.equal(delayed.snapshot.mode, 'DM_GRACE');
  assert.equal(delayed.snapshot.deadline, 105_010);

  const rolledBack = harness({ storage, start: 99_000 });
  assert.equal((await rolledBack.hello()).snapshot.mode, 'BLOCKED');
  await rolledBack.advance(99_010);
  assert.equal((await rolledBack.hello('positive', 2)).snapshot.mode, 'DM_UNREAD');
});

test('future observations cannot poison ordering or keep an unread grant through clock rollback', async () => {
  const h = harness();
  assert.equal(await h.request('hello', {
    kind: 'positive', source: 'badge', count: 1, reliableAt: 200_000,
  }), null);
  assert.equal((await h.hello('positive')).snapshot.mode, 'DM_UNREAD');
  await h.advance(101_000);
  await h.request('hello', { kind: 'positive', source: 'badge', count: 2, sequence: 2, reliableAt: 101_000 });
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].reliableObservationAt, 101_000);

  // The state itself did not change on the second positive, but its latest
  // evidence is now in the future. A rollback must close that grant too.
  await h.advance(100_500);
  assert.equal((await h.status()).mode, 'BLOCKED');
  assert.equal(await h.request('hello', {
    kind: 'positive', source: 'badge', count: 3, sequence: 3, reliableAt: 101_000,
  }), null);
  await h.advance(100_600);
  const fresh = await h.request('hello', {
    kind: 'positive', source: 'badge', count: 3, sequence: 3, reliableAt: 100_600.5,
  });
  assert.equal(fresh.snapshot.mode, 'DM_UNREAD');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].reliableObservationAt, 100_600);
});

test('independently rounded clocks accept small skew without poisoning later observations', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  assert.equal(await h.request('hello', {
    kind: 'positive', source: 'badge', count: 1, reliableAt: 100_201,
  }), null, 'timestamps beyond the skew allowance are rejected');
  const positive = await h.request('hello', {
    kind: 'positive', source: 'badge', count: 1, reliableAt: 100_150.5,
  });
  assert.equal(positive.snapshot.mode, 'DM_UNREAD');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].reliableObservationAt, 100_000);
  await h.advance(100_001);
  const zero = await h.request('hello', {
    kind: 'zero', source: 'badge', count: 0, sequence: 2, reliableAt: 100_001,
  });
  assert.equal(zero.snapshot.mode, 'DM_GRACE');
  assert.equal(zero.snapshot.deadline, 105_001);
});

test('a delayed startup positive is ignored past its absolute lease boundary', async () => {
  const h = harness({ start: 104_000 });
  const delayed = await h.request('hello', { kind: 'positive', source: 'graphql', count: 1,
    reliableAt: 100_000, nativeLeaseUntil: 103_000 });
  assert.equal(delayed.snapshot.mode, 'CHECKING');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmMode, 'CHECKING');
});

test('a DOM badge corroboration clears a native lease and establishes newer reliable ordering', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello('positive', 1, {}, 'graphql');
  await h.advance(100_500);
  assert.equal((await h.hello('positive', 2)).snapshot.mode, 'DM_UNREAD');
  assert.equal((await h.status()).nativeLeaseUntil, undefined);
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmMode, 'DM_UNREAD');
  assert.equal(h.alarms.has('antiscroll:deadline'), false);

  await h.advance(100_600);
  assert.equal((await h.request('hello', {
    kind: 'zero', source: 'badge', count: 0, reliableAt: 100_100,
  }, { tabId: 2 })).snapshot.mode, 'DM_UNREAD');
  assert.equal((await h.hello('positive', 1, { tabId: 3 }, 'graphql')).snapshot.mode, 'DM_UNREAD');
  assert.equal(h.alarms.has('antiscroll:deadline'), false, 'another startup query cannot replace established DOM evidence');
  await h.advance(104_000, { fireTimer: true });
  assert.equal((await h.status()).mode, 'DM_UNREAD');
  const grace = await h.hello('zero', 3);
  assert.equal(grace.snapshot.mode, 'DM_GRACE');
  assert.equal(grace.snapshot.deadline, 109_000);
});

test('a changed positive badge count can reassert unread but title-only updates cannot', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.request('hello', { kind: 'positive', source: 'badge', count: 1, reliableAt: 100_000 });
  await h.advance(100_010);
  await h.request('hello', { kind: 'zero', source: 'badge', count: 0, reliableAt: 100_010 }, { tabId: 2 });
  assert.equal((await h.status()).mode, 'DM_GRACE');
  await h.advance(100_020);
  const unchanged = await h.request('hello', { kind: 'positive', source: 'badge', count: 1,
    sequence: 2, reliableAt: 100_020 });
  assert.equal(unchanged.snapshot.mode, 'DM_GRACE');
  assert.equal(unchanged.snapshot.deadline, 105_010);

  await h.advance(100_030);
  const changed = await h.request('hello', { kind: 'positive', source: 'badge', count: 2,
    sequence: 3, reliableAt: 100_030 });
  assert.equal(changed.snapshot.mode, 'DM_UNREAD');
  await h.advance(100_040);
  const newerZero = await h.request('hello', { kind: 'zero', source: 'badge', count: 0,
    sequence: 4, reliableAt: 100_040 });
  assert.equal(newerZero.snapshot.mode, 'DM_GRACE');
  assert.equal(newerZero.snapshot.deadline, 105_040);
  assert.equal(await h.request('hello', { kind: 'positive', source: 'badge', count: -1,
    sequence: 5, reliableAt: 100_040 }), null);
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

test('retired sequence history survives multiple document replacements without native IDs', async () => {
  const h = harness();
  const first = { documentId: 'first', senderOverrides: { documentId: undefined } };
  const second = { documentId: 'second', senderOverrides: { documentId: undefined } };
  const current = { documentId: 'current', senderOverrides: { documentId: undefined } };
  await h.hello('positive', 7, first);
  await h.request('pagehide', { sequence: 7 }, first);
  await h.hello('unknown', 1, second);
  await h.request('pagehide', { sequence: 1 }, second);
  await h.hello('unknown', 1, current);

  assert.equal(await h.hello('positive', 7, first), null);
  assert.equal((await h.status(current)).mode, 'TEMP_DM');

  // The same local document genuinely restored from BFCache can register a
  // newer episode, but delayed messages from its retired episode still fail.
  await h.request('pagehide', { sequence: 1 }, current);
  assert.equal((await h.hello('unknown', 8, first)).snapshot.mode, 'TEMP_DM');
  assert.equal(await h.hello('positive', 7, first), null);
  assert.equal((await h.status(first)).mode, 'TEMP_DM');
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

test('loading history updates keep the current committed Instagram document registered', async () => {
  const h = harness();
  h.browser.webNavigation.onCommitted.fire({ tabId: 1, frameId: 0, documentId: 'native-1' });
  await h.flush();
  await h.hello('positive');
  await h.hello('unknown', 1, { tabId: 2 });

  // Zen may report this same-document pushState as loading before the original
  // page has fired load. The native document and its observations stay valid.
  h.browser.tabs.onUpdated.fire(1, { status: 'loading', url: 'https://www.instagram.com/explore/' });
  await h.flush();
  assert.equal((await h.status({ tabId: 2 })).mode, 'DM_UNREAD');
  assert.equal((await h.hello('positive', 1)).snapshot.mode, 'DM_UNREAD');

  // A new native commit must still retire the previous document.
  h.browser.webNavigation.onCommitted.fire({ tabId: 1, frameId: 0, documentId: 'native-new' });
  await h.flush();
  assert.equal((await h.status({ tabId: 2 })).mode, 'TEMP_DM');
  assert.equal(await h.hello('positive', 1), null);
});

test('a failed storage write covers active tabs and retries the same absolute deadline', async () => {
  const h = harness({ storage: { settings: { graceSeconds: 5 } } });
  await h.hello('positive');
  await h.advance(100_100);
  h.failWrites();
  const failed = await h.hello('zero', 2);
  assert.equal(failed.snapshot.mode, 'BLOCKED');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmMode, 'DM_UNREAD');
  await h.advance(101_100, { fireTimer: true });
  const recovered = await h.status();
  assert.equal(recovered.mode, 'DM_GRACE');
  assert.equal(recovered.deadline, 105_100);
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].dmDeadline, recovered.deadline);
});

test('a failed startup read cannot overwrite unread authorization records before recovery', async () => {
  const storage = { settings: { graceSeconds: 5 }, authorizationContexts: {
    'regular:firefox-container-2': {
      version: 1, unread: 'zero', dmMode: 'BLOCKED', checkingDeadline: null,
      dmDeadline: null, fullDeadline: 105_000, updatedAt: 99_000,
    },
  } };
  const before = structuredClone(storage);
  const h = harness({ storage, failedReads: 2 });
  assert.equal(await h.hello(), null);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(storage, before);

  assert.equal((await h.hello()).snapshot.mode, 'CHECKING');
  const other = { tabId: 2, senderOverrides: { tab: { cookieStoreId: 'firefox-container-2' } } };
  assert.equal((await h.hello('unknown', 1, other)).snapshot.deadline, 105_000);
  await h.advance(103_000, { fireAlarm: true });
  assert.equal((await h.status()).deadline, 108_000, 'the original settings also survived the failed read');
});

test('a failed explicit FULL persistence does not grant browsing later on storage retry', async () => {
  const h = harness({ storage: { settings: { frictionEnabled: false, waitSeconds: 1 } } });
  await h.hello('zero');
  const challenge = await h.request('challenge-start');
  await h.advance(101_000);
  h.failWrites();
  assert.equal(await h.request('challenge-submit', { id: challenge.id, input: challenge.prompt }), false);
  await h.advance(102_000, { fireTimer: true });
  assert.equal((await h.status()).mode, 'BLOCKED');
  assert.equal(h.storage.authorizationContexts['regular:firefox-default'].fullDeadline, null);
});
