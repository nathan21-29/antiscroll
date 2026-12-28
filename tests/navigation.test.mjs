import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';

const routeSource = await readFile(new URL('../shared/routes.js', import.meta.url), 'utf8');
const navigationSource = await readFile(new URL('../content/navigation.js', import.meta.url), 'utf8');
const origin = 'https://www.instagram.com';
const thread = '/direct/t/12345/';
const reel = '/reel/Share1/';
const unread = { mode: 'DM_UNREAD', deadline: null };
const blocked = { mode: 'BLOCKED', deadline: null };

function events() {
  const handlers = new Map();
  return {
    addEventListener(name, callback) {
      handlers.set(name, callback);
    },
    emit(name, event) {
      handlers.get(name)?.(event);
    },
  };
}

function fixture(path, { native = true, verify } = {}) {
  let page = new URL(origin + path);
  let now = 1000;
  let observer;
  const calls = [];
  const document = { ...events(), documentElement: {}, querySelector: () => null };
  const window = { ...events(), navigation: native ? events() : undefined };
  const context = vm.createContext({
    document, window, URL,
    Date: class extends Date { static now() { return now; } },
    get location() { return page; },
    MutationObserver: class {
      constructor(callback) { observer = callback; }
      observe() {}
      disconnect() {}
    },
    queueMicrotask,
  });
  vm.runInContext(routeSource, context);
  vm.runInContext(navigationSource, context);
  const navigation = context.AntiScrollNavigation.create({
    cover: () => calls.push('cover'),
    navigate: path => calls.push(path),
    onRouteChange: () => calls.push('routeChanged'),
    isConversationMediaLink: verify,
  });
  return {
    calls,
    navigation,
    document,
    window,
    setNow(value) { now = value; },
    setPath(path) { page = new URL(origin + path); },
    mutate() { observer(); },
    click(path, overrides = {}) {
      const anchor = {
        href: origin + path,
        target: '',
        matches: selector => selector === 'a[href]',
        hasAttribute: () => false,
      };
      document.emit('click', {
        isTrusted: true, button: 0, composedPath: () => [anchor],
        ...overrides,
      });
    },
  };
}

test('new DM authorization redirects known distracting routes once, while covered', () => {
  for (const path of ['/', '/explore/', '/reels/', '/p/Share1/', reel]) {
    const f = fixture(path);
    assert.equal(f.navigation.reconcile(unread), false);
    assert.deepEqual(f.calls, ['cover', '/direct/inbox/']);
    assert.equal(f.navigation.reconcile(unread), false);
    assert.deepEqual(f.calls, ['cover', '/direct/inbox/', 'cover']);
    f.setPath('/direct/inbox/');
    assert.equal(f.navigation.reconcile(unread), true);
  }
});

test('unrecognized and account routes are covered without an initial redirect', () => {
  const f = fixture('/accounts/login/');
  assert.equal(f.navigation.reconcile(unread), false);
  assert.deepEqual(f.calls, ['cover']);
});

test('already authorized DMs allow exact thread and inbox routes, later forbidden routes gate', () => {
  const f = fixture(thread);
  assert.equal(f.navigation.reconcile(unread), true);
  f.setPath('/direct/inbox/');
  assert.equal(f.navigation.reconcile(unread), true);
  f.setPath('/explore/');
  assert.equal(f.navigation.reconcile(unread), false);
  assert.deepEqual(f.calls, ['cover']);
});

test('full access and DM grace are locally checked against absolute deadlines', () => {
  const f = fixture('/');
  const full = { mode: 'FULL', deadline: 2000 };
  assert.equal(f.navigation.reconcile(full), true);
  f.setNow(2000);
  assert.equal(f.navigation.reconcile(unread), false);
  assert.deepEqual(f.calls, ['cover']);
  f.setPath(thread);
  const grace = { mode: 'DM_GRACE', deadline: 3000 };
  assert.equal(f.navigation.reconcile(grace), true);
  f.setNow(3000);
  assert.equal(f.navigation.reconcile(grace), false);
});

test('native navigation pre-covers forbidden destination and reports the committed route', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.window.navigation.emit('navigate', { destination: { url: origin + '/explore/' } });
  assert.deepEqual(f.calls, ['cover']);
  f.setPath('/explore/');
  f.window.navigation.emit('currententrychange');
  assert.deepEqual(f.calls, ['cover', 'cover', 'routeChanged']);
  f.window.navigation.emit('currententrychange');
  assert.equal(f.calls.length, 3);
});

test('the mutation and popstate fallback rechecks URL/root without duplicate reports', () => {
  const f = fixture(thread, { native: false });
  f.navigation.reconcile(unread);
  f.mutate();
  assert.deepEqual(f.calls, []);
  f.setPath('/explore/');
  f.mutate();
  f.window.emit('popstate');
  assert.deepEqual(f.calls, ['cover', 'routeChanged']);
  f.document.documentElement = {};
  f.mutate();
  assert.deepEqual(f.calls, ['cover', 'routeChanged', 'cover', 'routeChanged']);
});

test('a verified exact media click is covered until the exact URL is committed', () => {
  const f = fixture(thread, { verify: () => true });
  f.navigation.reconcile(unread);
  f.click(reel);
  assert.deepEqual(f.calls, ['cover', 'routeChanged']);
  assert.equal(f.navigation.reconcile(unread), false, 'same-URL viewer remains covered');
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(unread), true);
  f.setPath('/reel/Unrelated/');
  assert.equal(f.navigation.reconcile(unread), false);
  assert.deepEqual(f.calls.slice(-2), ['cover', thread]);
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(unread), false, 'revoked grant cannot be reused');
});

test('unverified and cross-origin media attempts do not authorize a viewer', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.click(reel);
  assert.equal(f.navigation.reconcile(unread), false, 'unknown overlay stays covered');
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(unread), false, 'direct media stays covered');
  const verified = fixture(thread, { verify: () => true });
  verified.navigation.reconcile(unread);
  verified.click(reel, { isTrusted: false });
  verified.setPath(reel);
  assert.equal(verified.navigation.reconcile(unread), false, 'synthetic click cannot authorize');
});

test('loss of authorization or reset discards exact media provenance', () => {
  const f = fixture(thread, { verify: () => true });
  f.navigation.reconcile(unread);
  f.click(reel);
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(unread), true);
  assert.equal(f.navigation.reconcile(blocked), false);
  assert.equal(f.navigation.reconcile(unread), false);
  f.navigation.reset();
  assert.equal(f.navigation.reconcile(unread), false);
});

test('held viewer recovery is available only on its originating DM route during authorization', () => {
  const f = fixture(thread + '?source=messages');
  const grace = { mode: 'DM_GRACE', deadline: 2000 };
  assert.equal(f.navigation.reconcile(grace), true);
  assert.equal(f.navigation.heldMediaRecoveryPath(), null);
  f.click(reel);
  assert.equal(f.navigation.reconcile(grace), false);
  assert.equal(f.navigation.heldMediaRecoveryPath(), thread);
  f.setNow(2000);
  assert.equal(f.navigation.heldMediaRecoveryPath(), null);

  f.navigation.reconcile(unread);
  f.click(reel);
  assert.equal(f.navigation.heldMediaRecoveryPath(), thread);
  f.setPath(reel);
  assert.equal(f.navigation.heldMediaRecoveryPath(), null);
  f.navigation.reconcile(unread);
  f.setPath(thread);
  assert.equal(f.navigation.reconcile(unread), true);
  assert.equal(f.navigation.heldMediaRecoveryPath(), null);
});
