import assert from 'node:assert/strict';
import test from 'node:test';
import '../shared/routes.js';

const { classifyRoute, isDmRoute, isMediaRoute, createMediaGrant, reconcileMediaGrant } =
  globalThis.AntiScrollRoutes;
const origin = 'https://www.instagram.com';
const route = path => classifyRoute(origin + path);
const thread = '/direct/t/12345/';
const reel = '/reel/Abc_de-1/';
const makeGrant = (overrides = {}) => createMediaGrant({
  origin: origin + thread,
  destination: origin + reel,
  now: 1000,
  deadline: 31_000,
  trusted: true,
  ...overrides,
});

test('recognized messaging URLs are limited to the exact inbox and thread routes', () => {
  assert.equal(route('/direct/inbox').kind, 'inbox');
  assert.equal(route('/direct/inbox/?next=ignored').path, '/direct/inbox/');
  assert.equal(route(thread).threadId, '12345');
  assert.equal(isDmRoute(route(thread)), true);
  assert.equal(isDmRoute(classifyRoute('https://instagram.com/direct/t/example_1')), true);
  for (const path of ['/direct/', '/direct/requests/', '/direct/new/', '/direct/t/123/info/',
    '/direct/inbox/subpage/', '/direct/t/', '/direct/t/%2Fexplore/', '/direct/inbox//']) {
    assert.equal(isDmRoute(route(path)), false, path);
  }
});

test('home, Explore, Reels, exact media, and unknown routes are distinct', () => {
  assert.equal(route('/?variant=following').kind, 'home');
  assert.equal(route('/explore/tags/sample/').kind, 'explore');
  assert.equal(route('/reels/').kind, 'reels');
  assert.equal(route('/account/reels/').kind, 'reels');
  assert.equal(route(reel).kind, 'reel');
  assert.equal(route(reel).mediaId, 'Abc_de-1');
  assert.equal(route('/p/Post1/?img_index=2').kind, 'post');
  assert.equal(isMediaRoute(route('/reels/SomeId/')), false);
  assert.equal(isMediaRoute(route('/p/Post1/additional/')), false);
  assert.equal(isMediaRoute(route('/p/%41/')), false);
  assert.equal(route('/account/').kind, 'other');
});

test('only the two HTTPS Instagram origins are recognized', () => {
  for (const url of [
    'http://www.instagram.com/direct/inbox/',
    'https://www.instagram.com.example.org/direct/inbox/',
    'https://example.org/@www.instagram.com/direct/inbox/',
    'https://www.instagram.com:8443/direct/inbox/',
    'https://user:pass@www.instagram.com/direct/inbox/',
    '/direct/inbox/', 'invalid',
  ]) {
    assert.equal(classifyRoute(url).kind, 'external', url);
  }
});

test('a grant requires a verified click from a same-origin conversation to exact media', () => {
  assert.ok(makeGrant());
  for (const overrides of [
    { trusted: false },
    { origin: origin + '/direct/inbox/' },
    { origin: origin + '/' },
    { destination: origin + '/reels/' },
    { destination: origin + '/p/' },
    { destination: 'https://instagram.com' + reel },
    { destination: 'https://evil.example' + reel },
    { deadline: 1000 },
    { deadline: Infinity },
    { now: NaN },
  ]) {
    assert.equal(makeGrant(overrides), null, JSON.stringify(overrides));
  }
});

test('an exact click can open its identified reel and stay on the same route', () => {
  const pending = makeGrant();
  assert.equal(reconcileMediaGrant(pending, route(thread), 2000).grant, pending);
  const opened = reconcileMediaGrant(pending, route(reel), 3000);
  assert.equal(opened.allowed, true);
  assert.equal(opened.grant.opened, true);
  assert.equal(reconcileMediaGrant(opened.grant, route('/reel/Abc_de-1?img_index=3#media'), 17_000).grant,
    opened.grant);
});

test('same-post carousel query changes preserve its exact shortcode', () => {
  const pending = makeGrant({ destination: origin + '/p/Post1/' });
  const opened = reconcileMediaGrant(pending, route('/p/Post1/?img_index=1'), 2000);
  assert.equal(opened.allowed, true);
  assert.equal(reconcileMediaGrant(opened.grant, route('/p/Post1/?img_index=2'), 3000).allowed, true);
});

test('an unrelated item denies access and returns to the originating conversation', () => {
  const opened = reconcileMediaGrant(makeGrant(), route(reel), 2000).grant;
  for (const path of ['/reel/Other/', '/p/Abc_de-1/', '/reel/abc_de-1/', '/reels/', '/explore/', '/']) {
    assert.deepEqual(reconcileMediaGrant(opened, route(path), 3000), {
      allowed: false, grant: null, returnTo: thread,
    });
  }
});

test('different threads and inbox navigation clear pending or opened grants', () => {
  const pending = makeGrant();
  const opened = reconcileMediaGrant(pending, route(reel), 2000).grant;
  for (const grant of [pending, opened]) {
    for (const path of ['/direct/inbox/', '/direct/t/789/']) {
      assert.deepEqual(reconcileMediaGrant(grant, route(path), 3000), {
        allowed: true, grant: null, returnTo: null,
      });
    }
  }
  const back = reconcileMediaGrant(opened, route(thread), 3000);
  assert.deepEqual(back, { allowed: true, grant: null, returnTo: null });
  assert.equal(reconcileMediaGrant(back.grant, route(reel), 4000).allowed, false);
});

test('a grant is bounded by its pending opening window and the parent deadline', () => {
  const pending = makeGrant();
  assert.equal(reconcileMediaGrant(pending, route(reel), 16_000).allowed, false);
  const opened = reconcileMediaGrant(pending, route(reel), 2000).grant;
  assert.equal(reconcileMediaGrant(opened, route(reel), 30_999).allowed, true);
  assert.deepEqual(reconcileMediaGrant(opened, route(reel), 31_000), {
    allowed: false, grant: null, returnTo: null,
  });
  const short = makeGrant({ deadline: 3000 });
  assert.equal(short.openBy, 16_000);
  assert.equal(reconcileMediaGrant(short, route(reel), 3000).allowed, false);
  const unread = makeGrant({ deadline: null });
  assert.equal(reconcileMediaGrant(unread, route(reel), 15_999).allowed, true);
});

test('a continuously valid parent deadline can change without changing exact media provenance', () => {
  const opened = reconcileMediaGrant(makeGrant({ deadline: 3000 }), route(reel), 2000).grant;
  const extended = reconcileMediaGrant(opened, route(reel), 2500, 5000);
  assert.equal(extended.allowed, true);
  assert.equal(extended.grant.deadline, 5000);
  const unread = reconcileMediaGrant(extended.grant, route(reel), 4000, null);
  assert.equal(unread.allowed, true);
  assert.equal(unread.grant.deadline, null);
  assert.equal(reconcileMediaGrant(unread.grant, route(reel), 5001).allowed, true);
  assert.deepEqual(reconcileMediaGrant(unread.grant, route('/reel/Other/'), 5001), {
    allowed: false, grant: null, returnTo: thread,
  });
});

test('a renewed pending grant can open after its original deadline but never after its click cap', () => {
  const pending = makeGrant({ deadline: 3000 });
  const extended = reconcileMediaGrant(pending, route(thread), 2500, 20_000).grant;
  assert.equal(extended.openBy, 16_000);
  assert.equal(reconcileMediaGrant(extended, route(reel), 15_999).allowed, true);
  assert.equal(reconcileMediaGrant(extended, route(reel), 16_000, null).allowed, false);
});

test('a new parent deadline cannot revive an already expired media grant', () => {
  const pending = makeGrant({ deadline: 3000 });
  const opened = reconcileMediaGrant(pending, route(reel), 2000).grant;
  for (const grant of [pending, opened]) {
    for (const deadline of [5000, null]) {
      assert.deepEqual(reconcileMediaGrant(grant, route(reel), 3000, deadline), {
        allowed: false, grant: null, returnTo: null,
      });
    }
  }
});

test('a direct or external media URL cannot inherit a grant automatically', () => {
  assert.equal(reconcileMediaGrant(null, route(reel), 2000).allowed, false);
  const opened = reconcileMediaGrant(makeGrant(), route(reel), 2000).grant;
  assert.equal(reconcileMediaGrant(opened, classifyRoute('https://instagram.com' + reel), 3000).allowed, false);
  assert.equal(reconcileMediaGrant(opened, classifyRoute('https://example.org' + reel), 3000).returnTo, null);
});
