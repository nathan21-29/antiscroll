import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const script = await readFile(new URL('../shared/unread.js', import.meta.url), 'utf8');
const context = vm.createContext({});
vm.runInContext(script, context, { filename: 'shared/unread.js' });
const { classifyGraphQL } = context.AntiScrollUnread;

const operation = 'IGDChatTabsJewelOffMsysQuery';
function payload({
  threads = [],
  hasNextPage = false,
} = {}) {
  return {
    data: {
      get_slide_mailbox_for_iris_subscription: {
        threads_by_folder: {
          edges: threads.map(thread => ({ node: { as_ig_direct_thread: thread } })),
          page_info: { has_next_page: hasNextPage },
        },
      },
    },
  };
}

function thread(overrides = {}) {
  return {
    id: 'thread-1',
    viewer: { interop_messaging_user_fbid: 'viewer-1' },
    marked_as_unread: false,
    last_activity_timestamp_ms: '2000',
    slide_read_receipts: [
      { participant_fbid: 'viewer-1', watermark_timestamp_ms: '2000' },
    ],
    is_muted: false,
    ...overrides,
  };
}

test('validated unread receipt comparison reports a positive candidate', () => {
  const result = classifyGraphQL(operation, payload({
    threads: [thread({ last_activity_timestamp_ms: '2001' })],
    hasNextPage: true,
  }));
  assert.deepEqual({ ...result }, {
    kind: 'positive', count: 1, source: 'graphql', sampledCount: 1, coverage: 'partial',
  });
});

test('explicit unread flag is actionable only with complete own receipt evidence', () => {
  const result = classifyGraphQL(operation, payload({
    threads: [thread({ marked_as_unread: true })],
  }));
  assert.equal(result.kind, 'positive');
  assert.equal(result.count, 1);
});

test('equal activity and own watermark remains unknown rather than confirmed zero', () => {
  const result = classifyGraphQL(operation, payload({ threads: [thread()] }));
  assert.equal(result.kind, 'unknown');
  assert.equal(result.count, null);
  assert.equal(result.coverage, 'complete');
});

test('partial zero remains unknown', () => {
  const result = classifyGraphQL(operation, payload({
    threads: [thread()],
    hasNextPage: true,
  }));
  assert.equal(result.kind, 'unknown');
  assert.equal(result.coverage, 'partial');
});

test('complete sampled-folder zero still does not claim global zero', () => {
  const result = classifyGraphQL(operation, payload({
    threads: [thread()],
    hasNextPage: false,
  }));
  assert.equal(result.kind, 'unknown');
  assert.equal(result.coverage, 'complete');
});

test('badge query without per-thread viewer identity is unknown', () => {
  const result = classifyGraphQL('IGDBadgeCountOffMsysQuery', payload({
    threads: [thread({ viewer: undefined, last_activity_timestamp_ms: '2001' })],
  }));
  assert.equal(result.kind, 'unknown');
});

test('missing own identity, receipt, or timestamp is unknown', () => {
  const cases = [
    thread({ viewer: undefined }),
    thread({ slide_read_receipts: [{ participant_fbid: 'other', watermark_timestamp_ms: '1000' }] }),
    thread({ slide_read_receipts: [{ participant_fbid: 'viewer-1' }] }),
    thread({ last_activity_timestamp_ms: null }),
    thread({ slide_read_receipts: [{ participant_fbid: 'viewer-1', watermark_timestamp_ms: '' }] }),
  ];
  for (const candidate of cases) {
    assert.equal(classifyGraphQL(operation, payload({ threads: [candidate] })).kind, 'unknown');
  }
});

test('muted rows cannot establish a positive or zero result', () => {
  const result = classifyGraphQL(operation, payload({
    threads: [thread({ is_muted: true, marked_as_unread: true, last_activity_timestamp_ms: '3000' })],
  }));
  assert.equal(result.kind, 'unknown');
  assert.equal(result.coverage, 'complete');
});

test('wrong identity and malformed structures return anonymous unknown results', () => {
  const wrongIdentity = classifyGraphQL(operation, payload({
    threads: [thread({
      viewer: { interop_messaging_user_fbid: 'viewer-2' },
      last_activity_timestamp_ms: '3000',
    })],
  }));
  const malformed = classifyGraphQL(operation, { data: { unexpected: true } });
  assert.equal(wrongIdentity.kind, 'unknown');
  assert.equal(malformed.kind, 'unknown');
  assert.equal(malformed.count, null);
  assert.deepEqual(Object.keys(malformed).sort(), ['count', 'coverage', 'kind', 'sampledCount', 'source']);
});

test('unsupported operations are ignored', () => {
  assert.equal(classifyGraphQL('OtherOperation', payload({ threads: [thread()] })).kind, 'unknown');
});

test('GraphQL errors cannot establish a positive from partial error data', () => {
  const response = payload({ threads: [thread({ last_activity_timestamp_ms: '3000' })] });
  response.errors = [{ message: 'synthetic failure' }];
  assert.equal(classifyGraphQL(operation, response).kind, 'unknown');
});

test('duplicate positive rows count the same thread only once', () => {
  const candidate = thread({ last_activity_timestamp_ms: '3000' });
  const result = classifyGraphQL(operation, payload({ threads: [candidate, candidate] }));
  assert.equal(result.kind, 'positive');
  assert.equal(result.count, 1);
});

test('inconsistent viewer identities in a single mailbox sample are unknown', () => {
  const first = thread({ last_activity_timestamp_ms: '3000' });
  const second = thread({
    id: 'thread-2',
    viewer: { interop_messaging_user_fbid: 'viewer-2' },
    slide_read_receipts: [{ participant_fbid: 'viewer-2', watermark_timestamp_ms: '2000' }],
  });
  for (const threads of [[first, second], [second, first]]) {
    const result = classifyGraphQL(operation, payload({ threads }));
    assert.deepEqual({ ...result }, {
      kind: 'unknown', count: null, source: 'graphql', sampledCount: 2, coverage: 'complete',
    });
  }
});

test('classification is stateless across calls; ordering policy remains with its caller', () => {
  const positive = payload({ threads: [thread({ last_activity_timestamp_ms: '3000' })] });
  const unknown = payload({ threads: [thread()] });
  assert.equal(classifyGraphQL(operation, positive).kind, 'positive');
  assert.equal(classifyGraphQL(operation, unknown).kind, 'unknown');
  assert.equal(classifyGraphQL(operation, positive).kind, 'positive');
});
