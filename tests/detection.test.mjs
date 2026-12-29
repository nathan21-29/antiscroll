import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

await import('../content/detection.js');
const detection = globalThis.AntiScrollDetection;

test('badge parser accepts numeric descendant spans and 9+ without matching labels', () => {
  const makeAnchor = (...texts) => ({
    querySelectorAll: () => texts.map((textContent) => ({ textContent })),
  });

  assert.equal(detection.parseBadge(makeAnchor('Messages', ' 1 ')), 1);
  assert.equal(detection.parseBadge(makeAnchor('Messages', '9+')), 9);
  assert.equal(detection.parseBadge(makeAnchor('Messages 1')), null);
  assert.equal(detection.parseBadge(makeAnchor('10 unread')), null);
  assert.equal(detection.parseBadge(null), null);
});

test('title parser accepts only a leading parenthesized count', () => {
  assert.equal(detection.parseTitle('(1) Instagram'), 1);
  assert.equal(detection.parseTitle(' (9+) Instagram · Messages'), 9);
  assert.equal(detection.parseTitle('Instagram (1)'), null);
  assert.equal(detection.parseTitle('(1)Instagram'), null);
  assert.equal(detection.parseTitle('Instagram'), null);
});

test('title-only notification count is reported as corroboration, never positive', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.document.title = '(1) Instagram';
    notify(env.head.title);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.equal(results.at(-1).count, null);
    assert.equal(results.at(-1).titleCount, 1);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('initial empty badge stays unknown; same initialized anchor can transition to zero', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    assert.equal(results.at(-1).kind, 'unknown');

    env.anchor.setBadge('1');
    notify(env.anchor);
    assert.deepEqual(results.at(-1), {
      kind: 'positive',
      count: 1,
      source: 'badge',
      observedAt: results.at(-1).observedAt,
      titleCount: null,
    });

    env.anchor.setBadge(null);
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'zero');
    assert.equal(results.at(-1).count, 0);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('replacing the inbox anchor resets readiness to unknown', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    const replacement = new FakeAnchor();
    env.replaceAnchor(replacement);
    notifyActiveAncestors();
    assert.equal(results.at(-1).kind, 'unknown');
    assert.equal(results.at(-1).count, null);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('a title change invalidates a replaced inbox anchor without waiting for its ancestor observer', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    env.replaceAnchor(new FakeAnchor());
    env.document.title = '(2) Instagram';
    notify(env.head.title);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.equal(results.at(-1).titleCount, 2);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('moving the inbox anchor resets readiness before the structural observer runs', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    env.anchor.parentElement = { parentElement: env.document.documentElement };
    env.anchor.setBadge(null);
    // A badge mutation can be queued before the reparenting mutation.
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.ok(!results.some((result) => result.kind === 'zero'));
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('a same-path detach and reinsert invalidates readiness before the structural callback', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);

    // A framework can remove and reinsert the same ancestor during one task,
    // leaving the final DOM path identical even though its badge was rebuilt.
    const structure = FakeObserver.instances.find(observer => observer.active && observer.targets.has(env.nav));
    structure.records.push({ removedNodes: [env.nav] }, { removedNodes: [] });
    env.anchor.setBadge(null);
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.ok(!results.some(result => result.kind === 'zero'));
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('same-path anchor removal invalidates readiness when the structural observer runs first', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    env.anchor.setBadge(null);
    const structure = FakeObserver.instances.find(observer => observer.active && observer.targets.has(env.nav));
    structure.callback([{ removedNodes: [env.anchor] }, { removedNodes: [] }]);
    assert.equal(results.at(-1).kind, 'unknown');
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('unrelated ancestor child removals do not invalidate an initialized badge', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    const structure = FakeObserver.instances.find(observer => observer.active && observer.targets.has(env.nav));
    structure.records.push({ removedNodes: [{}] });
    env.anchor.setBadge(null);
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'zero');
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('unsupported text on the known numeric badge is unknown until a positive is observed again', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    env.anchor.span.textContent = '1 unread';
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'unknown');
    env.anchor.setBadge(null);
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'unknown');
    env.anchor.setBadge('9+');
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'positive');
    env.anchor.span.textContent = '';
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'zero');
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('pathname changes invalidate prior badge readiness before another empty observation', () => {
  const env = makeEnvironment();
  env.document.location = { pathname: '/' };
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    env.document.location.pathname = '/direct/inbox/';
    env.anchor.setBadge(null);
    notify(env.anchor);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.equal(results.at(-1).count, null);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('early root and head replacement reattaches root, head, and title observers', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    const root = { parentElement: null };
    const head = { parentElement: root, title: { textContent: 'Instagram' } };
    env.nav.parentElement = root;
    env.document.documentElement = root;
    env.document.head = head;
    env.head = head;
    notify(env.document);

    assert.ok(FakeObserver.instances.some((observer) => observer.active && observer.target === root));
    assert.ok(FakeObserver.instances.some((observer) => observer.active && observer.target === head));
    env.document.title = '(2) Instagram';
    notify(head.title);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.equal(results.at(-1).titleCount, 2);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('a queued title mutation cannot replay a detached root badge into the new document episode', () => {
  const env = makeEnvironment();
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    env.anchor.setBadge('1');
    notify(env.anchor);
    const oldTitle = env.head.title;
    const root = { parentElement: null };
    const head = { parentElement: root, title: { textContent: '(2) Instagram' } };
    env.replaceAnchor(new FakeAnchor());
    env.nav.parentElement = root;
    env.document.documentElement = root;
    env.document.head = head;
    env.document.title = '(2) Instagram';
    const beforeReplacement = results.length;

    // The old title observer may run before the queued document/root observer.
    notify(oldTitle);
    assert.equal(results.at(-1).kind, 'unknown');
    assert.equal(results.at(-1).titleCount, 2);
    assert.ok(results.slice(beforeReplacement).every(result => result.kind === 'unknown'));
    notify(env.document);
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('discovery ignores disconnected and unrelated additions without rescanning the document', () => {
  const env = makeEnvironment({ empty: true });
  const oldDocument = globalThis.document;
  const oldObserver = globalThis.MutationObserver;
  globalThis.document = env.document;
  globalThis.MutationObserver = FakeObserver;
  FakeObserver.instances = [];

  try {
    const results = [];
    const stop = detection.start((result) => results.push(result));
    const queryCount = env.document.queryCount;
    const detached = new FakeAnchor();
    detached.isConnected = false;
    notifyDiscovery(env.document.documentElement, [{ type: 'childList', addedNodes: [detached] }]);
    notifyDiscovery(env.document.documentElement, [{ type: 'childList', addedNodes: [{ nodeType: 1, isConnected: true }] }]);
    assert.equal(env.document.queryCount, queryCount);
    assert.equal(results.at(-1).kind, 'unknown');

    const connected = new FakeAnchor();
    connected.parentElement = env.nav;
    env.nav.anchor = connected;
    notifyDiscovery(env.document.documentElement, [{ type: 'childList', addedNodes: [connected] }]);
    assert.ok(FakeObserver.instances.some((observer) => observer.active && observer.target === connected));
    assert.equal(results.at(-1).kind, 'unknown');
    stop();
  } finally {
    globalThis.document = oldDocument;
    globalThis.MutationObserver = oldObserver;
  }
});

test('detector source has no broad polling or network APIs', async () => {
  const source = await readFile(new URL('../content/detection.js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /setInterval|fetch\s*\(|XMLHttpRequest|webRequest/);
});

class FakeObserver {
  static instances = [];
  constructor(callback) {
    this.callback = callback;
    this.target = null;
    this.targets = new Set();
    this.records = [];
    this.active = false;
    FakeObserver.instances.push(this);
  }
  observe(target, options) {
    this.target = target;
    this.options = options;
    this.targets.add(target);
    this.active = true;
  }
  disconnect() {
    this.records = [];
    this.active = false;
  }
  takeRecords() {
    const records = this.records;
    this.records = [];
    return records;
  }
}

class FakeAnchor {
  constructor() {
    this.nodeType = 1;
    this.parentElement = null;
    this.isConnected = true;
    this.span = null;
    this.href = '/direct/inbox/';
  }
  setBadge(text) {
    this.span = text === null ? null : { textContent: text };
  }
  querySelectorAll(selector) {
    return selector === 'span' && this.span ? [this.span] : [];
  }
  contains(node) {
    return this.span === node && node !== null;
  }
  matches(selector) {
    return selector === 'a[href="/direct/inbox/"]' && this.href === '/direct/inbox/';
  }
}

function makeEnvironment({ empty = false } = {}) {
  const root = { parentElement: null };
  const nav = { parentElement: root, anchor: null };
  const head = {
    parentElement: root,
    title: { textContent: 'Instagram', parentElement: null },
    querySelector: (selector) => selector === 'title' ? head.title : null,
  };
  const anchor = new FakeAnchor();
  anchor.parentElement = nav;
  nav.anchor = anchor;
  const document = {
    documentElement: root,
    head,
    title: 'Instagram',
    queryCount: 0,
    querySelector(selector) {
      this.queryCount += 1;
      if (selector === 'a[href="/direct/inbox/"]') return nav.anchor?.isConnected ? nav.anchor : null;
      if (selector === 'title') return this.head?.title ?? null;
      if (selector === 'head') return this.head;
      return null;
    },
  };
  const env = {
    document,
    anchor,
    head,
    nav,
    replaceAnchor(replacement) {
      nav.anchor.isConnected = false;
      replacement.parentElement = nav;
      nav.anchor = replacement;
    },
  };
  if (empty) nav.anchor = null;
  return env;
}

function notify(target) {
  for (const observer of FakeObserver.instances) {
    if (observer.active && observer.target === target) observer.callback([]);
  }
}

function notifyActiveAncestors() {
  for (const observer of FakeObserver.instances) {
    if (observer.active && observer.target && !observer.target.querySelectorAll) observer.callback([]);
  }
}

function notifyDiscovery(target, records) {
  for (const observer of FakeObserver.instances) {
    if (observer.active && observer.target === target && observer.options.subtree && observer.options.attributes) {
      observer.callback(records);
    }
  }
}
