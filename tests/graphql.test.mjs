import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const graphqlSource = await readFile(new URL('../shared/graphql.js', import.meta.url), 'utf8');
const unreadSource = await readFile(new URL('../shared/unread.js', import.meta.url), 'utf8');
const context = vm.createContext({ URL, URLSearchParams, TextDecoder, TextEncoder, ArrayBuffer });
vm.runInContext(unreadSource, context, { filename: 'shared/unread.js' });
vm.runInContext(graphqlSource, context, { filename: 'shared/graphql.js' });
const { extractOperation, observe } = context.AntiScrollGraphQL;

const allowedOperation = 'IGDChatTabsJewelOffMsysQuery';
const encoder = new TextEncoder();

function rawBody(text) {
  return { raw: [{ bytes: encoder.encode(text).buffer }] };
}

function fixture({ classify = context.AntiScrollUnread.classifyGraphQL, onResult = () => {} } = {}) {
  let listener;
  let registration;
  let removed;
  const filters = new Map();
  const api = {
    onBeforeRequest: {
      addListener(callback, filter, extra) {
        listener = callback;
        registration = { filter, extra };
      },
      removeListener(callback) { removed = callback; },
    },
    filterResponseData(requestId) {
      const filter = {
        written: [],
        disconnectCount: 0,
        write(bytes) { this.written.push(new Uint8Array(bytes).slice()); },
        disconnect() { this.disconnectCount += 1; },
      };
      filters.set(requestId, filter);
      return filter;
    },
  };
  const stop = observe(api, classify, onResult);
  return {
    fire: details => {
      const patterns = registration?.filter?.urls ?? [];
      if (patterns.some(pattern => details.url.startsWith(pattern.slice(0, -1)))) listener(details);
    },
    get registration() { return registration; },
    filters,
    stop,
    get removed() { return removed; },
  };
}

function request(overrides = {}) {
  return {
    requestId: 'request-1',
    tabId: 7,
    frameId: 0,
    documentId: 'document-1',
    documentUrl: 'https://www.instagram.com/',
    url: 'https://www.instagram.com/api/graphql',
    method: 'POST',
    timeStamp: 123.5,
    requestBody: { formData: { fb_api_req_friendly_name: [allowedOperation] } },
    ...overrides,
  };
}

function bytes(...chunks) {
  return chunks.flatMap(chunk => [...new Uint8Array(chunk)]);
}

function runResponse(filter, chunks, eventName = 'onstop') {
  for (const chunk of chunks) filter.ondata({ data: chunk.buffer.slice(chunk.byteOffset, chunk.byteOffset + chunk.byteLength) });
  filter[eventName]?.();
}

test('registers an exact Instagram GraphQL URL filter and blocking request body access', () => {
  const h = fixture();
  assert.deepEqual(JSON.parse(JSON.stringify(h.registration)), {
    filter: { urls: ['https://www.instagram.com/api/graphql*', 'https://instagram.com/api/graphql*'] },
    extra: ['blocking', 'requestBody'],
  });
  h.stop();
  assert.equal(h.removed !== undefined, true);
});

test('extracts only a single allowlisted form field', () => {
  assert.equal(extractOperation({ formData: { fb_api_req_friendly_name: [allowedOperation] } }), allowedOperation);
  assert.equal(extractOperation({ formData: { fb_api_req_friendly_name: ['OtherOperation'] } }), null);
  assert.equal(extractOperation({ formData: { fb_api_req_friendly_name: [allowedOperation, allowedOperation] } }), null);
  assert.equal(extractOperation({ error: 'unavailable' }), null);
});

test('extracts allowlisted operation from bounded raw form bytes', () => {
  const body = rawBody(`fb_api_req_friendly_name=${allowedOperation}&irrelevant=value`);
  assert.equal(extractOperation(body), allowedOperation);
  assert.equal(extractOperation(rawBody('fb_api_req_friendly_name=OtherOperation')), null);
  assert.equal(extractOperation(rawBody(`fb_api_req_friendly_name=${allowedOperation}&fb_api_req_friendly_name=${allowedOperation}`)), null);
  assert.equal(extractOperation({ raw: [{ bytes: encoder.encode('fb_api_req_friendly_name=%FF').buffer }] }), null);
  assert.equal(extractOperation({ raw: [{ bytes: new ArrayBuffer(131073) }] }), null);
});

test('rejects invalid endpoint, frame, document origin, and request metadata', () => {
  const h = fixture();
  for (const details of [
    request({ url: 'https://www.instagram.com/api/graphql/other' }),
    request({ url: 'https://evil.example/api/graphql' }),
    request({ documentUrl: 'https://evil.example/' }),
    request({ frameId: 2 }),
    request({ tabId: -1 }),
    request({ method: 'GET' }),
    request({ documentId: undefined }),
    request({ documentId: '' }),
    request({ tabId: undefined }),
    request({ timeStamp: undefined }),
    request({ requestBody: { formData: { fb_api_req_friendly_name: ['Other'] } } }),
  ]) h.fire(details);
  assert.equal(h.filters.size, 0);
});

test('limits concurrent response inspections and releases capacity on completion', () => {
  const h = fixture();
  for (let index = 0; index < 9; index++) h.fire(request({ requestId: String(index) }));
  assert.equal(h.filters.size, 8);
  h.filters.get('0').onstop();
  h.fire(request({ requestId: '9' }));
  assert.equal(h.filters.size, 9);
  assert.ok(h.filters.has('9'));
});

test('forwards original bytes exactly across split UTF-8 chunks and publishes only sanitized summary/metadata', () => {
  const published = [];
  const h = fixture({ onResult: result => published.push(result) });
  h.fire(request());
  const filter = h.filters.get('request-1');
  const encoded = encoder.encode(JSON.stringify({
    data: { get_slide_mailbox_for_iris_subscription: { threads_by_folder: {
      edges: [{ node: { as_ig_direct_thread: {
        id: 'id', viewer: { interop_messaging_user_fbid: 'viewer' },
        marked_as_unread: false, last_activity_timestamp_ms: '11',
        slide_read_receipts: [{ participant_fbid: 'viewer', watermark_timestamp_ms: '10' }],
        is_muted: false,
      } } }], page_info: { has_next_page: true },
    } } }, label: 'café', private_message_text: 'do not publish',
  }));
  const split = encoded.findIndex(byte => byte === 0xc3) + 1;
  runResponse(filter, [encoded.slice(0, split), encoded.slice(split)]);
  assert.deepEqual(bytes(...filter.written), [...encoded]);
  assert.equal(filter.disconnectCount, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(published[0])), {
    tabId: 7,
    documentId: 'document-1',
    requestStartedAt: 123.5,
    result: { kind: 'positive', count: 1, source: 'graphql', sampledCount: 1, coverage: 'partial' },
  });
  assert.equal(JSON.stringify(published).includes('do not publish'), false);
  assert.equal(JSON.stringify(published).includes('café'), false);
});

test('malformed and oversized response streams are passed through and summarized as unknown', () => {
  for (const chunks of [
    [encoder.encode('{"bad":')],
    [Uint8Array.from([0xc3, 0x28])],
    [new Uint8Array(512 * 1024), Uint8Array.from([7])],
  ]) {
    const published = [];
    const h = fixture({ onResult: value => published.push(value) });
    h.fire(request());
    const filter = h.filters.get('request-1');
    runResponse(filter, chunks);
    assert.deepEqual(bytes(...filter.written), chunks.flatMap(chunk => [...chunk]));
    assert.equal(published.length, 1);
    assert.equal(published[0].result.kind, 'unknown');
  }
});

test('an oversized response stays connected and passes every later byte through without retaining it', () => {
  const published = [];
  const h = fixture({ onResult: value => published.push(value) });
  h.fire(request());
  const filter = h.filters.get('request-1');
  const first = new Uint8Array(512 * 1024);
  const trailing = encoder.encode('sensitive trailing response bytes');
  filter.ondata({ data: first.buffer });
  assert.equal(filter.disconnectCount, 0, 'exceeding the budget does not disconnect the native stream');
  filter.ondata({ data: trailing.buffer });
  assert.equal(filter.disconnectCount, 0);
  filter.onstop();
  assert.deepEqual(bytes(...filter.written), [...first, ...trailing]);
  assert.equal(filter.disconnectCount, 1);
  assert.equal(published.length, 1);
  assert.equal(published[0].result.kind, 'unknown');
  assert.equal(JSON.stringify(published).includes('sensitive'), false);
});

test('early disconnect, native filter errors, and write exceptions publish one unknown result', () => {
  const earlyResults = [];
  const earlyHarness = fixture({ onResult: result => earlyResults.push(result) });
  earlyHarness.fire(request());
  const earlyFilter = earlyHarness.filters.get('request-1');
  earlyFilter.onerror();
  earlyFilter.onstop();
  assert.equal(earlyResults.length, 1);
  assert.equal(earlyResults[0].result.kind, 'unknown');

  const failedResults = [];
  const failed = fixture({ onResult: result => failedResults.push(result) });
  failed.fire(request());
  const failedFilter = failed.filters.get('request-1');
  failedFilter.write = () => { throw new Error('write failed'); };
  failedFilter.ondata({ data: encoder.encode('payload').buffer });
  failedFilter.onstop();
  assert.equal(failedResults.length, 1);
  assert.equal(failedResults[0].result.kind, 'unknown');
});

test('classifier exceptions and filter creation failures stay non-blocking', () => {
  const classifierErrors = [];
  const throwingClassifier = fixture({ classify: () => { throw new Error('bad schema'); }, onResult: value => classifierErrors.push(value) });
  throwingClassifier.fire(request());
  runResponse(throwingClassifier.filters.get('request-1'), [encoder.encode('{}')]);
  assert.equal(classifierErrors[0].result.kind, 'unknown');

  let callback;
  const api = {
    onBeforeRequest: { addListener: fn => { callback = fn; }, removeListener() {} },
    filterResponseData() { throw new Error('not available'); },
  };
  observe(api, context.AntiScrollUnread.classifyGraphQL, () => assert.fail('must not publish'));
  assert.doesNotThrow(() => callback(request()));
});

test('unknown GraphQL classification publishes only the fixed summary schema', () => {
  const published = [];
  const h = fixture({ onResult: value => published.push(value) });
  h.fire(request());
  runResponse(h.filters.get('request-1'), [encoder.encode(JSON.stringify({
    data: { private_message_text: 'secret', unexpected: { id: 'private' } },
  }))]);
  assert.deepEqual({ ...published[0].result }, {
    kind: 'unknown', count: null, source: 'graphql', sampledCount: 0, coverage: 'unknown',
  });
  assert.equal(JSON.stringify(published).includes('secret'), false);
});
