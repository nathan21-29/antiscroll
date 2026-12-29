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

function fixture(path, { native = true } = {}) {
  let page = new URL(origin + path);
  let now = 1000;
  let observer;
  const calls = [];
  const document = { ...events(), documentElement: { contains: node => node?.isConnected }, querySelector: () => null };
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
  });
  return {
    calls,
    navigation,
    document,
    window,
    setNow(value) { now = value; },
    setPath(path) { page = new URL(origin + path); },
    mutate() { observer(); },
    click(path, { inArticle = false, inDialog = false, detached = false, outsideArticle = false,
      anchorless = false, target = '', download = false, ...overrides } = {}) {
      const anchor = {
        href: new URL(path, origin).href,
        target,
        isConnected: !detached,
        matches: selector => selector === 'a[href]',
        hasAttribute: name => name === 'download' && download,
      };
      const article = {
        matches: selector => selector === "[role='article'][aria-labelledby][tabindex]",
        contains: node => !outsideArticle && node === anchor,
        isConnected: !detached,
      };
      const dialog = { matches: selector => selector.includes("[role='dialog']") };
      const pathNodes = anchorless ? [] : [anchor];
      if (inArticle) pathNodes.push(article);
      if (inDialog) pathNodes.push(dialog);
      document.emit('click', {
        isTrusted: true, button: 0, composedPath: () => pathNodes,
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

test('an exact media anchor in a connected conversation article is covered until its URL commits', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.click(reel, { inArticle: true });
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

test('committed unrelated history consumes an exact media grant before authorization revalidation', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.click(reel, { inArticle: true });

  f.setPath(reel);
  f.window.navigation.emit('currententrychange');
  assert.equal(f.navigation.reconcile(unread), true, 'trusted same-tab navigation opens its exact item');

  // The controller may still be awaiting a fresh background decision when
  // the next route arrives, so do not reconcile between the two commits.
  f.setPath('/reel/Unrelated/');
  f.window.navigation.emit('currententrychange');
  assert.deepEqual(f.calls.slice(-3), ['cover', thread, 'routeChanged']);
  f.setPath(reel);
  f.window.navigation.emit('currententrychange');
  assert.equal(f.navigation.reconcile(unread), false, 'history cannot reuse the consumed grant');
});

test('history traversal through a conversation clears provenance, but same-item carousel changes preserve it', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  const post = '/p/Share1/';
  f.click(post, { inArticle: true });
  f.setPath(post + '?img_index=1');
  f.window.navigation.emit('currententrychange');
  f.setPath(post + '?img_index=2');
  f.window.navigation.emit('currententrychange');
  assert.equal(f.navigation.reconcile(unread), true);

  f.setPath(thread);
  f.window.navigation.emit('currententrychange');
  f.setPath(post);
  f.window.navigation.emit('currententrychange');
  assert.equal(f.navigation.reconcile(unread), false, 'leaving the opened item consumes its grant');
});

test('an attempted but canceled unrelated navigation preserves an opened exact media grant', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.click(reel, { inArticle: true });
  f.setPath(reel);
  f.window.navigation.emit('currententrychange');
  assert.equal(f.navigation.reconcile(unread), true);

  f.window.navigation.emit('navigate', { destination: { url: origin + '/explore/' } });
  assert.equal(f.calls.at(-1), 'cover', 'destination is covered before the attempted commit');
  f.window.navigation.emit('navigateerror');
  assert.equal(f.calls.at(-1), 'routeChanged');
  assert.equal(f.navigation.reconcile(unread), true, 'current item remains authorized after cancellation');
});

test('an intervening different conversation consumes pending provenance before a late matching route', () => {
  const f = fixture(thread, { native: false });
  f.navigation.reconcile(unread);
  f.click(reel, { inArticle: true });
  f.setPath('/direct/t/789/');
  f.mutate();
  f.setPath(reel);
  f.mutate();
  assert.equal(f.navigation.reconcile(unread), false);
});

test('unverified media attempts remain covered without authorizing a viewer', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.click(reel);
  assert.equal(f.navigation.reconcile(unread), false, 'unknown overlay stays covered');
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(unread), false, 'direct media stays covered');
});

test('dialog, detached, outside-article and cross-origin anchors cannot authorize a viewer', () => {
  for (const source of [
    { inArticle: true, inDialog: true },
    { inArticle: true, detached: true },
    { inArticle: true, outsideArticle: true },
  ]) {
    const f = fixture(thread);
    f.navigation.reconcile(unread);
    f.click(reel, source);
    f.setPath(reel);
    assert.equal(f.navigation.reconcile(unread), false);
  }
  const foreign = fixture(thread);
  foreign.navigation.reconcile(unread);
  foreign.click('https://instagram.com' + reel, { inArticle: true });
  foreign.setPath(reel);
  assert.equal(foreign.navigation.reconcile(unread), false);
});

test('anchorless previews, synthetic or modified clicks and separate-tab anchors cannot authorize media', () => {
  for (const event of [
    { anchorless: true }, { isTrusted: false }, { button: 1 }, { defaultPrevented: true },
    { ctrlKey: true }, { metaKey: true }, { altKey: true }, { shiftKey: true },
    { target: '_blank' }, { download: true },
  ]) {
    const f = fixture(thread);
    f.navigation.reconcile(unread);
    f.click(reel, { ...event, inArticle: true });
    assert.deepEqual(f.calls, [], 'non-grant clicks do not cover the native thread');
    f.setPath(reel);
    assert.equal(f.navigation.reconcile(unread), false);
  }
  const inbox = fixture('/direct/inbox/');
  inbox.navigation.reconcile(unread);
  inbox.click(reel, { inArticle: true });
  inbox.setPath(reel);
  assert.equal(inbox.navigation.reconcile(unread), false);
});

test('loss of authorization or reset discards exact media provenance', () => {
  const f = fixture(thread);
  f.navigation.reconcile(unread);
  f.click(reel, { inArticle: true });
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(unread), true);
  assert.equal(f.navigation.reconcile(blocked), false);
  assert.equal(f.navigation.reconcile(unread), false);
  f.navigation.reset();
  assert.equal(f.navigation.reconcile(unread), false);
});

test('an opened exact item survives continuously authorized grace renewal and unread transition', () => {
  const f = fixture(thread);
  const grace = { mode: 'DM_GRACE', deadline: 2000 };
  assert.equal(f.navigation.reconcile(grace), true);
  f.click(reel, { inArticle: true });
  f.setPath(reel);
  assert.equal(f.navigation.reconcile(grace), true);

  f.setNow(1500);
  const extended = { mode: 'DM_GRACE', deadline: 3000 };
  assert.equal(f.navigation.reconcile(extended), true);
  f.setNow(2001);
  assert.equal(f.navigation.reconcile(extended), true);
  assert.equal(f.navigation.reconcile(unread), true);
  f.setNow(3001);
  assert.equal(f.navigation.reconcile(unread), true);

  assert.equal(f.navigation.reconcile(blocked), false);
  assert.equal(f.navigation.reconcile(unread), false);
});

test('a delayed fresh DM snapshot does not revive expired exact media provenance', () => {
  for (const initial of [
    { mode: 'DM_GRACE', deadline: 2000 },
    { mode: 'DM_UNREAD', deadline: null, nativeLeaseUntil: 2000 },
  ]) {
    const f = fixture(thread);
    assert.equal(f.navigation.reconcile(initial), true);
    f.click(reel, { inArticle: true });
    f.setPath(reel);
    assert.equal(f.navigation.reconcile(initial), true);

    f.setNow(2000);
    assert.equal(f.navigation.reconcile(unread), false);
  }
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
