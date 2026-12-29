import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const source = await readFile(new URL('./account.js', import.meta.url), 'utf8');

function harness() {
  const context = vm.createContext({ crypto: webcrypto, TextEncoder });
  vm.runInContext(source, context, { filename: '.live-diagnostic/account.js' });
  return context.AntiScrollAccountContinuity;
}

function deferredHarness() {
  const pending = [];
  const inputs = [];
  const crypto = {
    getRandomValues: target => webcrypto.getRandomValues(target),
    subtle: { digest(_algorithm, input) {
      inputs.push(input);
      const copy = new Uint8Array(input).slice();
      return new Promise((resolve, reject) => pending.push({
        async release() {
          try { resolve(await webcrypto.subtle.digest('SHA-256', copy)); }
          catch (error) { reject(error); }
        },
      }));
    } },
  };
  const context = vm.createContext({ crypto, TextEncoder });
  vm.runInContext(source, context, { filename: '.live-diagnostic/account.js' });
  return { api: context.AntiScrollAccountContinuity, pending, inputs };
}

function response(viewers = ['account-a']) {
  return {
    data: { get_slide_mailbox_for_iris_subscription: { threads_by_folder: {
      edges: viewers.map((viewer, index) => ({ node: { as_ig_direct_thread: {
        id: `thread-${index}`,
        viewer: { interop_messaging_user_fbid: viewer },
        slide_read_receipts: [{ participant_fbid: viewer, watermark_timestamp_ms: '1000' }],
      } } })),
      page_info: { has_next_page: true },
    } } },
  };
}

const tabIds = new Map();
function begin(api, store, doc, episode, startedAt) {
  if (!tabIds.has(doc)) tabIds.set(doc, tabIds.size + 1);
  const tabId = tabIds.get(doc);
  assert.equal(api.registerDocument(store, tabId, doc, episode), true);
  return api.begin(store, tabId, doc, episode, startedAt);
}

test('verified companion evidence reports anonymous A to B to A continuity', async () => {
  const api = harness();
  const first = await api.observe(begin(api, 'regular:firefox-default', 'doc-1', 1, 10),
    'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 20);
  const second = await api.observe(begin(api, 'regular:firefox-default', 'doc-2', 1, 30),
    'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 45);
  const third = await api.observe(begin(api, 'regular:firefox-default', 'doc-3', 1, 50),
    'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 70);
  assert.deepEqual([first.category, second.category, third.category], ['baseline', 'different', 'different']);
  for (const result of [first, second, third]) {
    assert.deepEqual(Object.keys(result).sort(), ['category', 'responseLatencyMs']);
    assert.equal(JSON.stringify(result).includes('account-'), false);
    assert.equal(JSON.stringify(result).includes('digest'), false);
  }
  assert.equal(first.responseLatencyMs, 10);
});

test('same verified viewer is same; wrong operation and inconsistent/missing own receipts are missing', async () => {
  const api = harness();
  const a = await api.observe(begin(api, 'store-a', 'doc-a', 1, 1),
    'IGDChatTabsJewelOffMsysQuery', response(), 2);
  const same = await api.observe(begin(api, 'store-a', 'doc-b', 1, 3),
    'IGDChatTabsJewelOffMsysQuery', response(), 4);
  const wrongOperation = await api.observe(begin(api, 'store-a', 'doc-c', 1, 5),
    'IGDBadgeCountOffMsysQuery', response(['account-b']), 6);
  const inconsistent = await api.observe(begin(api, 'store-a', 'doc-d', 1, 7),
    'IGDChatTabsJewelOffMsysQuery', response(['account-a', 'account-b']), 8);
  const missingReceiptPayload = response();
  missingReceiptPayload.data.get_slide_mailbox_for_iris_subscription.threads_by_folder.edges[0]
    .node.as_ig_direct_thread.slide_read_receipts = [{ participant_fbid: 'other', watermark_timestamp_ms: '1' }];
  const missingReceipt = await api.observe(begin(api, 'store-a', 'doc-e', 1, 9),
    'IGDChatTabsJewelOffMsysQuery', missingReceiptPayload, 10);
  const invalidReceiptTypePayload = response();
  invalidReceiptTypePayload.data.get_slide_mailbox_for_iris_subscription.threads_by_folder.edges[0]
    .node.as_ig_direct_thread.slide_read_receipts = [{ participant_fbid: {}, watermark_timestamp_ms: '1000' }];
  const invalidReceiptType = await api.observe(begin(api, 'store-a', 'doc-f', 1, 11),
    'IGDChatTabsJewelOffMsysQuery', invalidReceiptTypePayload, 12);
  assert.deepEqual([a.category, same.category, wrongOperation.category, inconsistent.category, missingReceipt.category,
    invalidReceiptType.category], ['baseline', 'same', 'missing', 'missing', 'missing', 'missing']);
});

test('stale episode and out-of-order responses cannot replace the latest store identity', async () => {
  const api = harness();
  const initial = begin(api, 'store-a', 'doc-a', 1, 1);
  const baseline = await api.observe(initial, 'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 2);
  const old = begin(api, 'store-a', 'doc-a', 1, 3);
  const newest = begin(api, 'store-a', 'doc-a', 1, 4);
  const [oldResult, newResult] = await Promise.all([
    api.observe(old, 'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 10),
    api.observe(newest, 'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 11),
  ]);
  assert.equal(baseline.category, 'baseline');
  assert.equal(oldResult.category, 'stale');
  assert.equal(newResult.category, 'same');

  const staleEpisode = begin(api, 'store-a', 'doc-a', 1, 12);
  assert.equal(api.registerDocument('store-a', tabIds.get('doc-a'), 'doc-a', 2), true);
  const stale = await api.observe(staleEpisode, 'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 13);
  assert.equal(stale.category, 'stale');
  const latest = await api.observe(begin(api, 'store-a', 'doc-a', 2, 14),
    'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 15);
  assert.equal(latest.category, 'same');
});

test('cookie stores are isolated and unsupported payloads reveal no identity', async () => {
  const api = harness();
  const first = await api.observe(begin(api, 'store-a', 'doc-a', 1, 1),
    'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 2);
  const otherStore = await api.observe(begin(api, 'store-b', 'doc-b', 1, 3),
    'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 4);
  const malformed = await api.observe(begin(api, 'store-a', 'doc-c', 1, 5),
    'IGDChatTabsJewelOffMsysQuery', { errors: [{ message: 'private' }] }, 8);
  assert.deepEqual([first.category, otherStore.category, malformed.category], ['baseline', 'baseline', 'missing']);
  assert.equal(malformed.responseLatencyMs, 3);
  assert.equal(JSON.stringify(malformed).includes('private'), false);
});

test('duplicate document registration is idempotent and newer requests stale older digest completions', async () => {
  const { api, pending } = deferredHarness();
  const tabId = 77;
  const token = api.begin('store-a', tabId, 'doc-a', 1, 1);
  const first = api.observe(token, 'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 2);
  assert.equal(api.registerDocument('store-a', tabId, 'doc-a', 1), true);
  await pending[0].release();
  assert.equal((await first).category, 'baseline');

  const olderToken = api.begin('store-a', tabId, 'doc-a', 1, 3);
  const older = api.observe(olderToken, 'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 4);
  const newerToken = api.begin('store-a', tabId, 'doc-a', 1, 5);
  const newer = api.observe(newerToken, 'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 6);
  await pending[1].release();
  assert.equal((await older).category, 'stale');
  await pending[2].release();
  assert.equal((await newer).category, 'same');
});

test('document replacement during pending digest makes its result stale', async () => {
  const { api, pending } = deferredHarness();
  const tabId = 88;
  const initial = api.begin('store-a', tabId, 'doc-old', 10, 1);
  const first = api.observe(initial, 'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 2);
  await pending[0].release();
  assert.equal((await first).category, 'baseline');

  const oldDocument = api.begin('store-a', tabId, 'doc-old', 10, 3);
  const pendingOld = api.observe(oldDocument, 'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 4);
  assert.equal(api.registerDocument('store-a', tabId, 'doc-new', 11), true);
  await pending[1].release();
  assert.equal((await pendingOld).category, 'stale');
});

test('encoded digest input is wiped immediately and tab removal or clear invalidates pending work', async () => {
  const { api, pending, inputs } = deferredHarness();
  const first = api.begin('store-a', 99, 'doc-a', 1, 1);
  const pendingTab = api.observe(first, 'IGDChatTabsJewelOffMsysQuery', response(['account-a']), 2);
  assert.ok(inputs[0].every(byte => byte === 0), 'encoded ID and store bytes are wiped before digest settles');
  assert.equal(api.forgetTab('store-a', 99), true);
  await pending[0].release();
  assert.equal((await pendingTab).category, 'stale');

  const another = api.begin('store-a', 100, 'doc-b', 1, 3);
  const pendingClear = api.observe(another, 'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 4);
  assert.equal(api.clear(), undefined);
  await pending[1].release();
  assert.equal((await pendingClear).category, 'stale');

  const afterClear = api.begin('store-a', 101, 'doc-c', 1, 5);
  const baseline = api.observe(afterClear, 'IGDChatTabsJewelOffMsysQuery', response(['account-b']), 6);
  await pending[2].release();
  assert.equal((await baseline).category, 'baseline', 'clearing events discards prior continuity state');
});
