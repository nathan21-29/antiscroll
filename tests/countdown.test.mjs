import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../content/countdown.js', import.meta.url), 'utf8');

function harness(options = {}) {
  let now = 100000;
  let nextId = 0;
  const timers = new Map();
  const document = new EventTarget();
  const window = new EventTarget();
  document.hidden = false;
  const nodes = [];
  class Element {
    constructor(tag) {
      this.tag = tag;
      this.attributes = new Map();
      this.children = [];
      this.textContent = '';
      this.events = new Map();
      this.style = new Map();
      this.style.setProperty = this.style.set.bind(this.style);
      nodes.push(this);
    }
    attachShadow() { this.shadow = new Element('shadow'); return this.shadow; }
    setAttribute(key, value) { this.attributes.set(key, value); }
    getAttribute(key) { return this.attributes.get(key) ?? null; }
    addEventListener(type, callback) { this.events.set(type, callback); }
    async click(isTrusted = true) { await this.events.get('click')?.({ isTrusted }); }
    append(...children) {
      for (const child of children) {
        child.remove();
        child.parent = this;
        this.children.push(child);
      }
    }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
      this.parent = null;
    }
    get isConnected() { return this === parent || Boolean(this.parent?.isConnected); }
  }
  const parent = new Element('root');
  document.createElement = tag => new Element(tag);
  class Sheet { replaceSync(value) { this.css = value; } }
  class Clock extends Date { static now() { return now; } }
  const context = vm.createContext({ document, window, Date: Clock, CSSStyleSheet: Sheet,
    setTimeout(callback, delay) { const id = ++nextId; timers.set(id, { callback, at: now + delay }); return id; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source, context);
  const view = context.AntiScrollCountdown.mount(parent, { onFinish: options.onFinish });
  const host = nodes.find(node => node.tag === 'div' && node.shadow);
  const indicator = host.shadow.children[0];
  return { view, host, parent, document, window, timers, indicator, finish: host.shadow.children[1],
    now: () => now,
    jump(ms) { now += ms; },
    tick() {
      const due = [...timers].filter(([, timer]) => timer.at <= now);
      for (const [id, timer] of due) { timers.delete(id); timer.callback(); }
    },
    grant(mode, ms, durationMs = ms) { view.update({ mode, deadline: now + ms, durationMs }); },
    text: () => indicator.children[2].textContent,
    ratio: () => indicator.children[0].style.get('--remaining'),
  };
}

test('renders rounded digital time and a clamped pie from the absolute deadline', () => {
  const h = harness();
  h.grant('DM_GRACE', 60001, 120000);
  assert.equal(h.text(), '01:01');
  assert.equal(h.host.getAttribute('role'), 'timer');
  assert.equal(h.host.getAttribute('aria-live'), 'off');
  assert.equal(h.host.getAttribute('aria-label'), 'DM grace, 01:01 remaining');
  assert.equal(h.ratio(), `${60001 / 120000 * 360}deg`);
  assert.equal([...h.timers.values()][0].at, h.now() + 1);
  h.jump(1); h.tick();
  assert.equal(h.text(), '01:00');
  h.grant('FULL', 3600001, 3600000);
  assert.equal(h.text(), '1:00:01');
  assert.equal(h.ratio(), '360deg');
  assert.equal(h.host.getAttribute('aria-label'), 'Browsing, 1:00:01 remaining');
  assert.equal(h.parent.children.length, 1);
});

test('hidden tabs stop timers and resume using current time, including pageshow', () => {
  const h = harness();
  h.grant('TEMP_DM', 12000);
  assert.equal(h.host.getAttribute('aria-label'), 'Temporary DMs, 00:12 remaining');
  h.document.hidden = true;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.timers.size, 0);
  assert.equal(h.parent.children.length, 0);
  h.jump(7500);
  h.document.hidden = false;
  h.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(h.text(), '00:05');
  h.jump(5000);
  h.window.dispatchEvent(new Event('pageshow'));
  assert.equal(h.parent.children.length, 0);
  assert.equal(h.timers.size, 0);
});

test('clock jumps and delayed timers use wall time and expired grants do not revive', () => {
  const h = harness();
  const grant = { mode: 'FULL', deadline: h.now() + 10000, durationMs: 10000 };
  h.view.update(grant);
  h.jump(-5000);
  h.window.dispatchEvent(new Event('pageshow'));
  assert.equal(h.text(), '00:15');
  assert.equal(h.ratio(), '360deg');
  h.jump(20000); h.tick();
  assert.equal(h.parent.children.length, 0);
  h.jump(-20000);
  h.window.dispatchEvent(new Event('pageshow'));
  h.view.update(grant);
  assert.equal(h.parent.children.length, 0);
  h.grant('DM_GRACE', 30000);
  assert.equal(h.text(), '00:30');
  assert.equal(h.parent.children.length, 1);
});

test('shared deadline resets replace timers; untimed or invalid state removes the display', () => {
  const h = harness();
  h.grant('DM_GRACE', 10000);
  h.jump(4000); h.tick();
  assert.equal(h.text(), '00:06');
  h.grant('DM_GRACE', 10000);
  assert.equal(h.text(), '00:10');
  assert.equal(h.timers.size, 1);
  for (const value of [{ mode: 'DM_UNREAD' }, { mode: 'BLOCKED' },
    { mode: 'FULL', deadline: NaN, durationMs: 1000 },
    { mode: 'FULL', deadline: h.now() + 1000, durationMs: 0 }, null]) {
    h.view.update(value);
    assert.equal(h.parent.children.length, 0);
    assert.equal(h.timers.size, 0);
    h.grant('FULL', 1000);
  }
  h.view.destroy();
  assert.equal(h.parent.children.length, 0);
  assert.equal(h.timers.size, 0);
  h.window.dispatchEvent(new Event('pageshow'));
  h.document.dispatchEvent(new Event('visibilitychange'));
  h.grant('FULL', 1000);
  assert.equal(h.parent.children.length, 0);
});

test('shadow styling isolates the indicator and adapts to narrow and short panes', () => {
  const h = harness();
  const css = h.host.shadow.adoptedStyleSheets[0].css;
  assert.match(css, /pointer-events: none/);
  assert.match(css, /conic-gradient/);
  assert.match(css, /font-variant-numeric: tabular-nums/);
  assert.match(css, /@media \(max-width: 420px\), \(max-height: 420px\)/);
  assert.match(css, /AntiScroll Montserrat/);
  assert.equal(h.indicator.getAttribute('aria-hidden'), 'true');
});

test('only explicit trusted recreational finishes call the authority', async () => {
  const calls = [];
  const h = harness({ onFinish: grant => { calls.push(grant); } });
  h.grant('DM_GRACE', 10000);
  assert.equal(h.finish.hidden, true);
  await h.finish.click();
  h.grant('FULL', 10000);
  assert.equal(h.finish.hidden, false);
  assert.equal(h.host.getAttribute('role'), 'group');
  await h.finish.click(false);
  assert.equal(calls.length, 0);
  await h.finish.click();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].mode, 'FULL');
  assert.equal(calls[0].deadline, h.now() + 10000);
  h.grant('YT_FULL', 12000);
  await h.finish.click();
  assert.equal(calls[1].mode, 'YT_FULL');
  h.jump(12000);
  await h.finish.click();
  assert.equal(calls.length, 2);
});

test('finish can retry after failure and cannot overlap an outstanding request', async () => {
  let reject;
  let calls = 0;
  const h = harness({ onFinish: () => { calls++; return new Promise((_, fail) => { reject = fail; }); } });
  h.grant('FULL', 10000);
  const pending = h.finish.click();
  assert.equal(h.finish.disabled, true);
  await h.finish.click();
  assert.equal(calls, 1);
  reject(new Error('offline'));
  await pending;
  assert.equal(h.finish.disabled, false);
  assert.equal(h.finish.textContent, 'Finish browsing');
});

test('container fullscreen moves the controls into and out of the top layer', () => {
  const h = harness({ onFinish() {} });
  h.grant('YT_FULL', 10000);
  const player = { localName: 'div', children: [], append(child) {
    child.remove(); child.parent = this; this.children.push(child);
  } };
  h.document.fullscreenElement = player;
  h.document.dispatchEvent(new Event('fullscreenchange'));
  assert.equal(player.children[0], h.host);
  h.document.fullscreenElement = null;
  h.document.dispatchEvent(new Event('fullscreenchange'));
  assert.equal(player.children.length, 0);
  assert.equal(h.parent.children[0], h.host);
});
