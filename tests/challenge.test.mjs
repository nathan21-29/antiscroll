import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

import '../shared/settings.js';
import '../shared/challenge.js';

const { createChallenge, matchesText, isComplete } = globalThis.AntiScrollChallenge;
const counts = globalThis.AntiScrollSettings.wordCounts;
const uiSource = await readFile(new URL('../content/challenge.js', import.meta.url), 'utf8');

test('each supported challenge length samples unique local words and fixes the deadline', () => {
  for (const wordCount of counts) {
    const challenge = createChallenge({ wordCount, waitMs: 30_000, now: 1_000 });
    assert.equal(challenge.wordCount, wordCount);
    assert.equal(challenge.readyAt, 31_000);
    assert.match(challenge.id, /^[\da-f-]{36}$/);
    assert.match(challenge.prompt, /^[a-z]+(?: [a-z]+)*$/);
    const words = challenge.prompt.split(' ');
    assert.equal(words.length, wordCount);
    assert.equal(new Set(words).size, wordCount);
    assert.ok(Object.isFrozen(challenge));
  }
});

test('a new challenge has a fresh identity and validates counts and clocks', () => {
  const request = { wordCount: 15, waitMs: 30_000, now: 1_000 };
  const first = createChallenge(request);
  const second = createChallenge(request);
  assert.notEqual(first.id, second.id);
  for (const invalid of [{ wordCount: 16 }, { wordCount: '15' }, { waitMs: 0 },
    { waitMs: -1 }, { now: NaN }, { now: 0.5 }, { now: Number.MAX_SAFE_INTEGER }]) {
    assert.throws(() => createChallenge({ ...request, ...invalid }), RangeError);
  }
});

test('strict typing and elapsed time are both required, including the exact deadline boundary', () => {
  const challenge = createChallenge({ wordCount: 15, waitMs: 20_000, now: 1_000 });
  const prompt = challenge.prompt;
  for (const text of [null, '', prompt.slice(0, -1), prompt + ' ', prompt.toUpperCase(),
    prompt.replace(' ', '  '), prompt.replace(' ', '\n')]) {
    assert.equal(matchesText(challenge, text), false);
    assert.equal(isComplete(challenge, text, challenge.readyAt), false);
  }
  assert.equal(matchesText(challenge, prompt), true);
  assert.equal(isComplete(challenge, prompt, challenge.readyAt - 1), false);
  assert.equal(isComplete(challenge, prompt, challenge.readyAt), true);
  assert.equal(isComplete(challenge, prompt, challenge.readyAt + 1), true);
  assert.equal(isComplete(challenge, prompt, Infinity), false);
  assert.equal(isComplete(null, prompt, challenge.readyAt), false);
});

class FakeNode {
  constructor(tagName, root) {
    this.tagName = tagName;
    this.root = root;
    this.children = [];
    this.className = '';
    this.textContent = '';
    this.value = '';
    this.scrollTop = 0;
    this.attributes = new Map();
    this.handlers = new Map();
    this.classList = {
      toggle: (name, included) => {
        const classes = new Set(this.className.split(' ').filter(Boolean));
        if (included) classes.add(name);
        else classes.delete(name);
        this.className = [...classes].join(' ');
      },
      add: name => this.classList.toggle(name, true),
      remove: name => this.classList.toggle(name, false),
    };
  }
  append(...nodes) {
    for (const node of nodes) {
      if (node.tagName === '#fragment') this.children.push(...node.children);
      else this.children.push(node);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  setAttribute(name, value) { this.attributes.set(name, value); }
  getRootNode() { return this.root; }
  getBoundingClientRect() { return { top: 10, bottom: 30 }; }
  focus() { this.root.focused = this; }
  addEventListener(type, callback) { this.handlers.set(type, callback); }
  async dispatch(type, properties = {}) {
    const event = { isTrusted: true, prevented: false, preventDefault() { this.prevented = true; }, ...properties };
    await this.handlers.get(type)?.(event);
    return event;
  }
  find(predicate) {
    if (predicate(this)) return this;
    for (const child of this.children) {
      const found = child.find(predicate);
      if (found) return found;
    }
  }
}

function createUIHarness(callbacks = {}) {
  const root = { adoptedStyleSheets: [] };
  const panel = new FakeNode('section', root);
  const challenge = createChallenge({ wordCount: 10, waitMs: 30_000, now: 1_000 });
  const calls = [];
  const handlers = {
    start() { calls.push(['start']); return challenge; },
    cancel(id) { calls.push(['cancel', id]); },
    submit(id, input) { calls.push(['submit', id, input]); return true; },
    ...callbacks,
  };
  let now = 1_000;
  let timer = null;
  const context = vm.createContext({
    AntiScrollChallenge: globalThis.AntiScrollChallenge,
    document: {
      createElement: tag => new FakeNode(tag, root),
      createDocumentFragment: () => new FakeNode('#fragment', root),
    },
    CSSStyleSheet: class { replaceSync() {} },
    Date: { now: () => now },
    setInterval: callback => { timer = callback; return 1; },
    clearInterval: () => { timer = null; },
  });
  vm.runInContext(uiSource, context);
  const api = context.AntiScrollChallengeUI.mount(panel, handlers);
  return {
    api, challenge, calls, root,
    continueButton: panel.find(node => node.textContent === 'Continue anyway'),
    startButton: panel.find(node => node.textContent === 'Start browsing'),
    cancelButton: panel.find(node => node.textContent === 'Cancel'),
    container: panel.find(node => node.className === 'antiscroll-challenge'),
    input: panel.find(node => node.tagName === 'textarea'),
    prompt: panel.find(node => node.className === 'challenge-prompt'),
    timerActive: () => timer !== null,
    advance(value) { now = value; timer?.(); },
  };
}

test('challenge UI requires correct typing, elapsed wait, and an explicit start action', async () => {
  const ui = createUIHarness();
  assert.equal(ui.container.hidden, true);
  ui.api.setAvailable(true);
  assert.equal(ui.container.hidden, false);
  await ui.continueButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start']]);
  assert.equal(ui.root.focused, ui.input);
  assert.equal(ui.startButton.disabled, true);
  assert.equal(ui.timerActive(), true);

  const correct = ui.challenge.prompt;
  ui.input.value = '?' + correct.slice(1);
  await ui.input.dispatch('input');
  assert.match(ui.prompt.children[0].className, /challenge-error/);
  assert.equal(ui.startButton.disabled, true);
  await ui.startButton.dispatch('click');
  assert.equal(ui.calls.length, 1);

  ui.input.value = correct;
  await ui.input.dispatch('input');
  assert.match(ui.prompt.children[0].className, /challenge-correct/);
  assert.equal(ui.startButton.disabled, true);
  await ui.startButton.dispatch('click');
  assert.equal(ui.calls.length, 1);

  ui.advance(ui.challenge.readyAt);
  assert.equal(ui.startButton.disabled, false);
  assert.equal(ui.calls.length, 1, 'timer and typing alone never submit');
  await ui.input.dispatch('compositionstart');
  assert.equal(ui.startButton.disabled, true);
  await ui.input.dispatch('compositionend');
  assert.equal(ui.startButton.disabled, false);
  await ui.startButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start'], ['submit', ui.challenge.id, correct]]);
  assert.equal(ui.container.hidden, true);
  assert.equal(ui.timerActive(), false);
});

test('paste and drop are prevented, wait-first completion still requires typing, and cancellation resets UI', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  for (const type of ['paste', 'drop', 'dragover']) {
    assert.equal((await ui.input.dispatch(type)).prevented, true);
  }
  for (const inputType of ['insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromDrop']) {
    assert.equal((await ui.input.dispatch('beforeinput', { inputType })).prevented, true);
  }
  assert.equal((await ui.input.dispatch('beforeinput', { inputType: 'insertText' })).prevented, false);

  ui.advance(ui.challenge.readyAt);
  assert.equal(ui.startButton.disabled, true);
  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input');
  assert.equal(ui.startButton.disabled, false);
  await ui.cancelButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start'], ['cancel', ui.challenge.id]]);
  assert.equal(ui.input.value, '');
  assert.equal(ui.timerActive(), false);
  assert.equal(ui.root.focused, ui.continueButton);
  await ui.startButton.dispatch('click');
  assert.equal(ui.calls.length, 2);
});

test('hiding a pending challenge cancels its identity and ignores late start responses', async () => {
  let resolveStart;
  const cancelled = [];
  const ui = createUIHarness({
    start: () => new Promise(resolve => { resolveStart = resolve; }),
    cancel: id => cancelled.push(id),
  });
  ui.api.setAvailable(true);
  const pending = ui.continueButton.dispatch('click');
  ui.api.setAvailable(false);
  resolveStart(ui.challenge);
  await pending;
  assert.deepEqual(cancelled, [ui.challenge.id]);
  assert.equal(ui.container.hidden, true);
  assert.equal(ui.timerActive(), false);
  assert.equal(ui.prompt.children.length, 0);
});

test('synthetic button clicks and inserted text cannot complete the challenge', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click', { isTrusted: false });
  assert.deepEqual(ui.calls, []);
  await ui.continueButton.dispatch('click');
  ui.advance(ui.challenge.readyAt);

  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input', { isTrusted: false });
  assert.equal(ui.input.value, '');
  assert.equal(ui.startButton.disabled, true);
  await ui.startButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start']]);

  ui.input.value = ui.challenge.prompt;
  assert.equal((await ui.input.dispatch('beforeinput', { inputType: 'insertText' })).prevented, true);
  assert.equal(ui.input.value, '');

  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input');
  assert.equal(ui.startButton.disabled, false);
  await ui.startButton.dispatch('click', { isTrusted: false });
  await ui.cancelButton.dispatch('click', { isTrusted: false });
  assert.deepEqual(ui.calls, [['start']]);
  await ui.startButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start'], ['submit', ui.challenge.id, ui.challenge.prompt]]);
});
