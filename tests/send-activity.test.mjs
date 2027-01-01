import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { webcrypto } from 'node:crypto';
import vm from 'node:vm';

const source = await readFile(new URL('../content/send-activity.js', import.meta.url), 'utf8');

function fixture() {
  let now = 0;
  let timerId = 0;
  let sent = 0;
  let eligible = true;
  const timers = new Map();
  const observers = new Set();
  const listeners = new Map();
  const row = (text, attributes = {}) => ({
    textContent: text, attributes,
    getAttribute(name) { return this.attributes[name] ?? null; },
    querySelectorAll() { return []; },
  });
  const rows = [row('older conversation row')];
  const scope = { isConnected: true, querySelectorAll: () => rows };
  const editor = { isConnected: true, value: '', closest: selector => selector.startsWith('main') ? scope : editor };
  const document = { documentElement: {}, body: scope, addEventListener(type, listener) { listeners.set(type, listener); } };
  const location = { href: 'https://www.instagram.com/direct/t/example/', pathname: '/direct/t/example/' };
  const context = vm.createContext({
    document, location, crypto: webcrypto, queueMicrotask: callback => callback(),
    performance: { now: () => now }, AntiScrollRoutes: { classifyRoute: () => ({ kind: 'thread' }) },
    MutationObserver: class {
      constructor(callback) { this.callback = callback; }
      observe() { observers.add(this.callback); }
      disconnect() { observers.delete(this.callback); }
    },
    setTimeout(callback, delay) { timers.set(++timerId, { callback, at: now + delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
  });
  vm.runInContext(source, context);
  const activity = context.AntiScrollSendActivity.start({ eligible: () => eligible, onSent: () => sent++ });
  const mutate = () => { for (const callback of [...observers]) callback(); };
  const advance = ms => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now && timers.delete(id)) timer.callback();
    }
  };
  return {
    editor, rows, row, mutate, advance, activity, location, sent: () => sent,
    setEligible(value) { eligible = value; },
    submit(text, overrides = {}) {
      editor.value = text;
      listeners.get('keydown')({ isTrusted: true, key: 'Enter', target: editor, ...overrides });
    },
    append(text, attributes = {}) {
      editor.value = '';
      const added = row(text, attributes);
      rows.push(added);
      mutate();
      return added;
    },
  };
}

test('a matching outgoing row renews once only after the composer clears and pending status settles', () => {
  const h = fixture();
  h.submit('a new message');
  const pending = h.append('a new message', { 'data-pending': '' });
  h.advance(1500);
  assert.equal(h.sent(), 0);
  pending.attributes = { 'data-message-status': 'sent' };
  h.mutate();
  h.advance(999);
  assert.equal(h.sent(), 0);
  h.advance(1);
  assert.equal(h.sent(), 1);
  h.mutate();
  h.advance(1000);
  assert.equal(h.sent(), 1);
});

test('untrusted submits, unrelated tail rows and known failures never renew', () => {
  const h = fixture();
  h.submit('scripted text', { isTrusted: false });
  h.append('scripted text');
  h.advance(1500);
  h.submit('actual draft');
  h.append('unrelated message');
  h.advance(1500);
  assert.equal(h.sent(), 0);
  h.submit('failed draft');
  h.append('failed draft', { 'data-message-status': 'sent', 'data-status': 'error' });
  h.advance(1500);
  assert.equal(h.sent(), 0);
  h.submit('old history');
  h.rows.unshift(h.row('old history'));
  h.editor.value = '';
  h.mutate();
  h.advance(1500);
  assert.equal(h.sent(), 0);
});

test('leaving a conversation or losing authorization cancels a pending renewal', () => {
  const h = fixture();
  h.submit('new draft');
  h.append('new draft');
  h.location.pathname = '/direct/t/other/';
  h.advance(1000);
  assert.equal(h.sent(), 0);
  h.submit('another draft');
  h.append('another draft');
  h.setEligible(false);
  h.advance(1000);
  assert.equal(h.sent(), 0);
});

test('replacing the original tail cannot turn hydrated history into a send', () => {
  const h = fixture();
  h.rows.push(h.row('original tail'));
  h.submit('draft');
  h.rows.pop();
  h.append('draft');
  h.advance(1500);
  assert.equal(h.sent(), 0);
});

test('duplicate matching rows leave the send ambiguous', () => {
  const h = fixture();
  h.submit('draft');
  h.rows.push(h.row('draft'));
  h.append('draft');
  h.advance(1500);
  assert.equal(h.sent(), 0);
});
