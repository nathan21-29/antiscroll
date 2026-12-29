import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../.live-diagnostic/background.js', import.meta.url), 'utf8');

function makeObserver() {
  let listener;
  let requestStart;
  let resultCallback;
  const accountCalls = [];
  const context = vm.createContext({
    performance: { now: () => 10 },
    Date,
    URL,
    Set,
    Map,
    AntiScrollUnread: { classifyGraphQL: () => ({ kind: 'unknown' }) },
    AntiScrollAccountContinuity: {
      registerDocument: (...args) => { accountCalls.push(['register', ...args]); return true; },
      begin: (...args) => { accountCalls.push(['begin', ...args]); return { token: true }; },
      observe: (...args) => { accountCalls.push(['observe', ...args]); return Promise.resolve({ category: 'different', responseLatencyMs: 23 }); },
      forgetTab: (...args) => accountCalls.push(['forget', ...args]),
      clear: () => accountCalls.push(['clear']),
    },
    AntiScrollGraphQL: { observe: (_api, _classify, onResult, onRequestStart) => {
      resultCallback = onResult;
      requestStart = onRequestStart;
    } },
    browser: {
      runtime: {
        id: 'local-extension',
        getURL: path => `moz-extension://local/${path}`,
        onMessage: { addListener: callback => { listener = callback; } },
      },
      webRequest: {},
      tabs: { onRemoved: { addListener: callback => { context.removeTab = callback; } } },
      browserAction: { onClicked: { addListener() {} } },
    },
  });
  vm.runInContext(source, context, { filename: '.live-diagnostic/background.js' });
  const trusted = { id: 'local-extension', url: 'moz-extension://local/events.html', frameId: 0 };
  return { send: (message, sender = trusted) => listener(message, sender), requestStart: () => requestStart,
    deliverResult: (...args) => resultCallback(...args), accountCalls, removeTab: id => context.removeTab(id) };
}

const instagramSender = (overrides = {}) => ({
  id: 'local-extension', url: 'https://www.instagram.com/', frameId: 0, documentId: 'doc-a',
  tab: { id: 7, cookieStoreId: 'firefox-default', incognito: false }, ...overrides,
});

function timing(message, sender = instagramSender()) {
  return { type: 'timing', timeOrigin: 1000, navMs: 10, episode: 0, route: 'home', event: 'start', ...message };
}

test('live diagnostic accepts only fixed anonymous control markers from its top-level page', async () => {
  const observer = makeObserver();
  assert.equal(await observer.send({ type: 'mark-control', marker: 'positive-arrival' }), true);
  assert.equal(await observer.send({ type: 'mark-control', marker: 'user supplied label or account name' }), undefined);
  assert.equal(await observer.send({ type: 'mark-control', marker: 'read-last' }, {
    id: 'local-extension', url: 'moz-extension://local/events.html', frameId: 2,
  }), undefined);
  assert.equal(await observer.send({ type: 'mark-control', marker: 'cold-home' }, {
    id: 'other-extension', url: 'moz-extension://local/events.html', frameId: 0,
  }), undefined);
  const events = await observer.send({ type: 'read-events' });
  assert.equal(events.length, 1);
  assert.deepEqual({ ...events[0] }, { sequence: 1, elapsedMs: 0, event: 'control', marker: 'positive-arrival' });
});

test('clearing diagnostic events also resets timing-pair state without changing Instagram', async () => {
  const observer = makeObserver();
  await observer.send({ type: 'mark-control', marker: 'read-last' });
  assert.equal(await observer.send({ type: 'clear-events' }), true);
  assert.deepEqual([...await observer.send({ type: 'read-events' })], []);
});

test('one positive interval reports only its first gate reveal, even across later cover and reveal', async () => {
  const observer = makeObserver();
  const send = event => observer.send(timing(event), instagramSender());
  await send({ event: 'start', navMs: 0 });
  await send({ event: 'visibility', navMs: 5, nativeRevealed: false });
  await send({ event: 'signal', navMs: 10, kind: 'positive', count: 1 });
  await send({ event: 'visibility', navMs: 12, nativeRevealed: true });
  await send({ event: 'visibility', navMs: 30, nativeRevealed: false });
  await send({ event: 'visibility', navMs: 100, nativeRevealed: true });
  await send({ event: 'signal', navMs: 105, kind: 'positive', count: 1, titleCount: 1 });

  // A new positive interval receives its own measurement.
  await send({ event: 'signal', navMs: 110, kind: 'zero' });
  await send({ event: 'signal', navMs: 120, kind: 'positive', count: 1 });
  await send({ event: 'visibility', navMs: 130, nativeRevealed: false });
  await send({ event: 'visibility', navMs: 140, nativeRevealed: true });

  const pairs = [...await observer.send({ type: 'read-events' })]
    .filter(event => event.event === 'timing-pair')
    .map(event => [event.status, event.signalToVisibleMs]);
  assert.deepEqual(pairs, [
    ['waiting-for-reveal', null],
    ['revealed-after-signal', 2],
    ['already-visible-before-signal', null],
  ]);
});

test('live diagnostic page exposes only the fixed controls and local event export actions', async () => {
  const html = await readFile(new URL('../.live-diagnostic/events.html', import.meta.url), 'utf8');
  const script = await readFile(new URL('../.live-diagnostic/events.js', import.meta.url), 'utf8');
  for (const marker of ['cold-home', 'unread-reload', 'positive-arrival', 'read-last', 'non-dm-notification',
    'account-switch-a-to-b', 'account-switch-b-to-a']) assert.match(html, new RegExp(marker));
  assert.match(html, /id="clear"/);
  assert.match(html, /id="export"/);
  assert.match(html, /id="copy"/);
  assert.match(script, /type: "clear-events"/);
  assert.match(script, /type: "mark-control"/);
  assert.match(script, /execCommand\("copy"\)/);
  assert.doesNotMatch(script, /fetch\s*\(|XMLHttpRequest/);
});

test('companion request token is tied to trusted cookie store, native document, and current episode boundary', async () => {
  const observer = makeObserver();
  await observer.send(timing({}), instagramSender());
  const begin = observer.requestStart();
  assert.equal(begin({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1009 }), null);
  assert.deepEqual(begin({ tabId: 7, documentId: 'other-doc', requestStartedAt: 1011 }), null);
  assert.equal(begin({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1010 }).token, true);
  assert.equal(begin({ tabId: 8, documentId: 'doc-a', requestStartedAt: 1010 }), null);
  assert.equal(observer.accountCalls.filter(call => call[0] === 'begin').length, 1);

  await observer.send(timing({ event: 'episode', episode: 1, navMs: 20 }), instagramSender());
  assert.equal(begin({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1015 }), null,
    'request started before new episode boundary must not get a token');
  assert.equal(begin({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1020 }).token, true);
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').at(-1)[4], 2,
    'diagnostic episode is monotonically incremented');

  await observer.send(timing({ event: 'start', timeOrigin: 2000, navMs: 0, episode: 0 }), instagramSender({ documentId: 'doc-b' }));
  assert.equal(begin({ tabId: 7, documentId: 'doc-b', requestStartedAt: 2000 }).token, true,
    'new native document receives a later diagnostic episode');
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').at(-1)[4], 3);
  assert.equal(begin({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1021 }), null,
    'late request from retired native document is skipped');
});

test('missing store metadata, wrong origin, invalid tab id, and stale timing messages cannot register account state', async () => {
  const observer = makeObserver();
  await observer.send(timing({}), instagramSender({ tab: { id: 7, incognito: false } }));
  await observer.send(timing({}), instagramSender({ tab: { id: -1, cookieStoreId: 'firefox-default', incognito: false } }));
  await observer.send(timing({}), instagramSender({ url: 'https://example.com/', tab: { id: 7, cookieStoreId: 'firefox-default', incognito: false } }));
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').length, 0);

  await observer.send(timing({ timeOrigin: 3000, navMs: 0 }), instagramSender({ documentId: 'doc-new' }));
  await observer.send(timing({ timeOrigin: 2000, navMs: 20 }), instagramSender({ documentId: 'doc-old' }));
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').length, 1);
});

test('store-context changes invalidate the old tab lease and clear/tab removal reach the account helper', async () => {
  const observer = makeObserver();
  await observer.send(timing({}), instagramSender());
  await observer.send(timing({}), instagramSender({ tab: { id: 7, cookieStoreId: 'firefox-private', incognito: true } }));
  assert.ok(observer.accountCalls.some(call => call[0] === 'forget' && call[1] === 'regular:firefox-default'));
  assert.equal(observer.requestStart()({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1010 }), null);
  await observer.send(timing({}), instagramSender({ tab: { id: 7, cookieStoreId: 'firefox-private', incognito: true } }));
  assert.equal(observer.requestStart()({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1010 }), null,
    'same-document context mismatch remains blocked after subsequent timing events');

  await observer.send({ type: 'clear-events' });
  assert.ok(observer.accountCalls.some(call => call[0] === 'clear'));
  observer.removeTab(7);
  assert.equal(observer.accountCalls.some(call => call[0] === 'register' && call[1] === 'private:firefox-private'), false,
    'mismatched context is never registered under the new cookie store');
});

test('persisted bfcache episode advances monotonically and old ordinary document events stay rejected', async () => {
  const observer = makeObserver();
  await observer.send(timing({ timeOrigin: 1000 }), instagramSender({ documentId: 'doc-a' }));
  await observer.send(timing({ timeOrigin: 2000, navMs: 0, episode: 0 }), instagramSender({ documentId: 'doc-b' }));
  await observer.send(timing({ timeOrigin: 1000, navMs: 400, episode: 1, event: 'episode', persisted: true }), instagramSender({ documentId: 'doc-a' }));
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').at(-1)[4], 3);
  await observer.send(timing({ timeOrigin: 1000, navMs: 450, episode: 1, event: 'signal', kind: 'positive' }), instagramSender({ documentId: 'doc-a' }));
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').at(-1)[4], 3,
    'ordinary event from the active restored document remains accepted without duplicate registration');
  await observer.send(timing({ timeOrigin: 2000, navMs: 50, episode: 0 }), instagramSender({ documentId: 'doc-b' }));
  assert.equal(observer.accountCalls.filter(call => call[0] === 'register').at(-1)[4], 3,
    'ordinary delayed event from the newer retired document does not roll state forward');
});

test('companion response emits anonymous category and timings; missing token is explicit missing', async () => {
  const observer = makeObserver();
  await observer.send(timing({}), instagramSender());
  const token = observer.requestStart()({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1010 });
  observer.deliverResult({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1010,
    operation: 'IGDChatTabsJewelOffMsysQuery', token, payload: { privateViewer: 'sensitive' },
    result: { kind: 'unknown', count: null, source: 'graphql', sampledCount: 0, coverage: 'unknown' } });
  await new Promise(resolve => setImmediate(resolve));
  let events = [...await observer.send({ type: 'read-events' })];
  const continuity = events.find(event => event.event === 'account-continuity');
  assert.deepEqual({ category: continuity.category, responseMs: continuity.responseMs }, { category: 'different', responseMs: 23 });
  assert.equal(JSON.stringify(continuity).includes('sensitive'), false);

  observer.deliverResult({ tabId: 7, documentId: 'doc-a', requestStartedAt: 1020,
    operation: 'IGDChatTabsJewelOffMsysQuery', token: null, payload: null,
    result: { kind: 'unknown', count: null, source: 'graphql', sampledCount: 0, coverage: 'unknown' } });
  await new Promise(resolve => setImmediate(resolve));
  events = [...await observer.send({ type: 'read-events' })];
  assert.equal(events.filter(event => event.event === 'account-continuity').at(-1).category, 'missing');
});

test('temporary GraphQL adapter passes exact stream bytes and only exposes companion payload to synchronous result callback', async () => {
  const graphqlSource = await readFile(new URL('../.live-diagnostic/graphql.js', import.meta.url), 'utf8');
  let requestListener;
  let resultCallback;
  let capturedStart;
  let filter;
  const api = {
    onBeforeRequest: { addListener: callback => { requestListener = callback; }, removeListener() {} },
    filterResponseData: () => (filter = {
      writes: [],
      write(data) { this.writes.push(new Uint8Array(data).slice()); },
      disconnect() {},
    }),
  };
  const context = vm.createContext({ URL, URLSearchParams, TextDecoder, ArrayBuffer });
  vm.runInContext(graphqlSource, context, { filename: '.live-diagnostic/graphql.js' });
  context.AntiScrollGraphQL.observe(api, (_operation, payload) => ({ kind: payload.value }), result => { resultCallback = result; }, start => {
    capturedStart = start;
    return 'opaque-token';
  });
  requestListener({ requestId: 'local-request-id', tabId: 7, documentId: 'doc-a', frameId: 0,
    method: 'POST', timeStamp: 1000, documentUrl: 'https://www.instagram.com/',
    url: 'https://www.instagram.com/api/graphql',
    requestBody: { formData: { fb_api_req_friendly_name: ['IGDChatTabsJewelOffMsysQuery'] } } });
  assert.deepEqual({ ...capturedStart }, { tabId: 7, documentId: 'doc-a', requestStartedAt: 1000,
    operation: 'IGDChatTabsJewelOffMsysQuery' });
  assert.ok(filter);
  const bytes = new TextEncoder().encode('{"value":"ok"}');
  const original = [...bytes];
  filter.ondata({ data: bytes.buffer });
  filter.onstop();
  assert.deepEqual([...filter.writes[0]], original);
  assert.equal(resultCallback.token, 'opaque-token');
  assert.equal(resultCallback.result.kind, 'ok');
  assert.deepEqual({ ...resultCallback.payload }, { value: 'ok' });
});

test('temporary account observer adds no tab, cookie, or broad host permissions', async () => {
  const manifest = JSON.parse(await readFile(new URL('../.live-diagnostic/manifest.json', import.meta.url), 'utf8'));
  assert.deepEqual(manifest.permissions, [
    'https://www.instagram.com/*', 'https://instagram.com/*', 'webRequest', 'webRequestBlocking',
  ]);
  assert.deepEqual(manifest.background.scripts, ['unread.js', 'account.js', 'graphql.js', 'background.js']);
});
