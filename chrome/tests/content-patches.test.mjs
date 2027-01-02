import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script, createContext, runInContext } from 'node:vm';
import { randomUUID } from 'node:crypto';
import { patchContent } from '../content-patches.mjs';
import { patchBackground } from '../background-patches.mjs';

const read = file => readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

function sessionFixture() {
  const events = new Map();
  const document = { documentElement: {}, title: 'Instagram' };
  let detector;
  let starts = 0;
  const detection = {
    parseTitle: () => null,
    start(callback) {
      starts++;
      detector = callback;
      callback({ kind: 'unknown', count: null, source: 'badge', titleCount: null, observedAt: 1 });
      const stop = () => {};
      stop.reconcile = () => {};
      return stop;
    },
  };
  const context = createContext({ document, crypto: { randomUUID }, performance: { now: () => 2 },
    AntiScrollDetection: detection, window: { addEventListener: (type, fn) => events.set(type, fn) } });
  runInContext(patchContent('content/observation-session.js', ''), context);
  return { context, document, events, emit: result => detector(result), starts: () => starts };
}

test('Chrome session publishes only badge evidence with a stable document identity', () => {
  const fixture = sessionFixture();
  const session = fixture.context.AntiScrollUnreadSession;
  const initial = session.getCurrent();
  assert.equal(initial.kind, 'unknown');
  assert.equal(initial.source, 'badge');
  assert.ok(initial.documentId);
  const observed = [];
  const unsubscribe = session.subscribe(result => observed.push(result));
  fixture.emit({ kind: 'positive', count: 1, source: 'badge', titleCount: null, observedAt: 2 });
  fixture.emit({ kind: 'zero', count: 0, source: 'badge', titleCount: null, observedAt: 3 });
  assert.deepEqual(observed.map(x => x.kind), ['unknown', 'positive', 'zero']);
  assert.ok(observed.every(x => x.documentId === initial.documentId));
  assert.ok(observed[2].sequence > observed[1].sequence);
  unsubscribe();
});

test('root replacement and cached-page restoration discard badge readiness', () => {
  const fixture = sessionFixture();
  const session = fixture.context.AntiScrollUnreadSession;
  fixture.emit({ kind: 'positive', count: 1, source: 'badge', titleCount: null, observedAt: 2 });
  fixture.document.documentElement = {};
  assert.equal(session.reconcile(), true);
  assert.equal(session.getCurrent().kind, 'unknown');
  assert.ok(session.getCurrent().documentId);
  assert.equal(fixture.starts(), 2);
  fixture.events.get('pagehide')();
  fixture.events.get('pageshow')();
  assert.equal(session.getCurrent().kind, 'unknown');
  assert.equal(fixture.starts(), 3);
});

test('synchronous detector callbacks cannot install stale handles after a nested root replacement', () => {
  const document = { documentElement: {}, title: 'Instagram' };
  const callbacks = [], stopped = [];
  const detection = {
    parseTitle: () => null,
    start(callback) {
      const index = callbacks.push(callback) - 1;
      callback({ kind: index === 1 ? 'positive' : 'unknown', count: index === 1 ? 1 : null,
        source: 'badge', titleCount: null, observedAt: 1 });
      const stop = () => stopped.push(index);
      stop.reconcile = () => {};
      return stop;
    },
  };
  const context = createContext({ document, crypto: { randomUUID }, performance: { now: () => 2 },
    AntiScrollDetection: detection, window: { addEventListener() {} } });
  runInContext(patchContent('content/observation-session.js', ''), context);
  const session = context.AntiScrollUnreadSession;
  session.subscribe(result => {
    if (result.kind !== 'positive') return;
    document.documentElement = {};
    session.reconcile();
  });
  document.documentElement = {};
  session.reconcile();
  assert.deepEqual(stopped, [0, 1]);
  assert.equal(session.getCurrent().kind, 'unknown');
  callbacks[1]({ kind: 'zero', count: 0, source: 'badge', titleCount: null, observedAt: 3 });
  assert.equal(session.getCurrent().kind, 'unknown');
});

test('Chrome gate styles reinforce initial coverage and controller invalidates cached grants', () => {
  const instagram = patchContent('content/styles.css', read('content/styles.css'));
  const youtube = patchContent('content/youtube.css', read('content/youtube.css'));
  assert.match(instagram, /:root:root:root:not\(\[data-antiscroll-visible="true"\]\)/);
  assert.match(youtube, /:root:root:root:not\(\[data-as-yt-open\]\)/);
  const controller = patchContent('content/youtube-controller.js', read('content/youtube-controller.js'));
  assert.match(controller, /pagehide[\s\S]*?\+\+revision; grant = null; render\(\)/);
  new Script(controller);
  assert.throws(() => patchContent('content/youtube-controller.js', 'changed'), /no longer matches/);
});

test('controller recovery composes with worker registration on Windows checkouts', () => {
  const original = read('content/controller.js').replace(/\r?\n/g, '\r\n');
  const controller = patchContent('content/controller.js', patchBackground('content/controller.js', original));
  assert.match(controller, /Math\.min\(30000, 250 \* 2 \*\* Math\.min\(retryCount\+\+, 7\)\)/);
  assert.match(controller, /result\?\.type === "antiscroll:needs-hello" && type !== "hello" && type !== "pagehide" && current/);
  assert.match(controller, /await browser\.runtime\.sendMessage\(\{ type: "antiscroll:hello"[\s\S]*?result = await browser\.runtime\.sendMessage\(request\)/);
  new Script(controller);
  const youtube = read('content/youtube-controller.js').replace(/\r?\n/g, '\r\n');
  new Script(patchContent('content/youtube-controller.js', youtube));
});
