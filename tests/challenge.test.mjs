import test from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

import '../shared/settings.js';
import '../shared/challenge.js';

const { createChallenge, matchesText, isValidChallenge, isComplete } = globalThis.AntiScrollChallenge;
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

test('malformed challenge records cannot be completed', () => {
  const challenge = createChallenge({ wordCount: 10, waitMs: 1000, now: 1000 });
  assert.equal(isValidChallenge(challenge), true);
  for (const change of [{ id: '' }, { id: 'x'.repeat(129) }, { readyAt: -1 },
    { wordCount: 1, prompt: 'word' }, { wordCount: 15 }, { prompt: 'x'.repeat(2001) }]) {
    const malformed = { ...challenge, ...change };
    assert.equal(isValidChallenge(malformed), false);
    assert.equal(isComplete(malformed, malformed.prompt, 3000), false);
  }
});

test('background monotonic wait cannot be shortened or prolonged by wall clock changes', () => {
  const challenge = createChallenge({ wordCount: 10, waitMs: 30_000, now: 1000, monotonicNow: 42.5 });
  assert.equal(challenge.readyMono, 30042.5);
  assert.equal(isComplete(challenge, challenge.prompt, 100_000, 43), false);
  assert.equal(isComplete(challenge, challenge.prompt, 100_000), false);
  assert.equal(isComplete(challenge, challenge.prompt, 1001, 30042.49), false);
  assert.equal(isComplete(challenge, challenge.prompt, 1001, 30042.5), true);
  assert.throws(() => createChallenge({ wordCount: 10, waitMs: 1000, now: 1000, monotonicNow: NaN }), RangeError);
});

class FakeNode {
  constructor(tagName, root) {
    this.tagName = tagName;
    this.root = root;
    this.children = [];
    this.className = '';
    this.textContent = '';
    this.selectionStart = 0;
    this.value = '';
    this.readOnly = false;
    this.disabled = false;
    this.hidden = false;
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this.clientWidth = 400;
    this.offsetWidth = 10;
    this.offsetLeft = 0;
    this.style = { setProperty(name, value) { this[name] = value; } };
    this.dataset = {};
    this.attributes = new Map();
    this.handlers = new Map();
    this.classList = {
      contains: name => this.className.split(' ').includes(name),
      toggle: (name, included) => {
        const classes = new Set(this.className.split(' ').filter(Boolean));
        if (included) classes.add(name);
        else classes.delete(name);
        this.className = [...classes].join(' ');
      },
      add: (...names) => names.forEach(name => this.classList.toggle(name, true)),
      remove: (...names) => names.forEach(name => this.classList.toggle(name, false)),
    };
  }
  get value() { return this.textValue; }
  set value(value) {
    if (value !== this.textValue) this.selectionStart = value.length;
    this.textValue = value;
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
  removeAttribute(name) { this.attributes.delete(name); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  getRootNode() { return this.root; }
  getBoundingClientRect() { return { top: 10, bottom: 30, left: this.offsetLeft, right: this.offsetLeft + this.offsetWidth, width: this.offsetWidth, height: 20 }; }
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

function createUIHarness(callbacks = {}, wordCount = 10) {
  const root = { adoptedStyleSheets: [] };
  const window = new EventTarget();
  const panel = new FakeNode('section', root);
  const challenge = createChallenge({ wordCount, waitMs: 30_000, now: 1_000 });
  const calls = [];
  const challenges = [];
  let starts = 0;
  let now = 1_000;
  let monotonic = 0;
  const handlers = {
    start() {
      calls.push(['start']);
      const next = starts++ ? createChallenge({ wordCount, waitMs: 30_000, now }) : challenge;
      challenges.push(next);
      return next;
    },
    cancel(id) { calls.push(['cancel', id]); },
    submit(id, input) { calls.push(['submit', id, input]); return true; },
    ...callbacks,
  };
  let timer = null;
  const context = vm.createContext({
    AntiScrollChallenge: globalThis.AntiScrollChallenge,
    window,
    document: {
      createElement: tag => new FakeNode(tag, root),
      createDocumentFragment: () => new FakeNode('#fragment', root),
    },
    CSSStyleSheet: class { replaceSync() {} },
    Date: class extends Date { static now() { return now; } },
    performance: { now: () => monotonic },
    setInterval: callback => { timer = callback; return 1; },
    clearInterval: () => { timer = null; },
    setTimeout: () => 1,
    clearTimeout: () => {},
  });
  vm.runInContext(uiSource, context);
  const api = context.AntiScrollChallengeUI.mount(panel, handlers);
  return {
    api, challenge, challenges, calls, root, window,
    continueButton: panel.find(node => node.textContent === 'Continue anyway'),
    startButton: panel.find(node => node.textContent === 'Start browsing'),
    cancelButton: panel.find(node => node.textContent === 'Cancel'),
    container: panel.find(node => node.className === 'antiscroll-challenge'),
    input: panel.find(node => node.id === 'antiscroll-typing-input'),
    duration: panel.find(node => node.tagName === 'select'),
    durationSummary: panel.find(node => node.className === 'challenge-duration-summary'),
    alternative: panel.find(node => node.className === 'challenge-alternative'),
    plan: panel.find(node => node.tagName === 'input' && node.type === 'checkbox'),
    cooldown: panel.find(node => node.className === 'challenge-cooldown'),
    sendButton: panel.find(node => node.textContent === 'I want to send a message'),
    prompt: panel.find(node => node.className === 'challenge-prompt'),
    track: panel.find(node => node.className === 'challenge-track'),
    caret: panel.find(node => node.className === 'challenge-caret'),
    get extra() { return panel.find(node => node.className === 'challenge-extra-text'); },
    stats: panel.find(node => node.className === 'challenge-stats'),
    keys: panel.find(node => node.className === 'challenge-keyboard'),
    warnings: panel.find(node => node.textContent === 'Typing field is out of focus.'),
    feedback: panel.find(node => node.className === 'challenge-feedback'),
    timerActive: () => timer !== null,
    advance(value) { monotonic += Math.max(0, value - now); now = value; timer?.(); },
    jumpWall(value) { now = value; timer?.(); },
  };
}

test('duration choices are bounded, retained across snapshots and sent before the challenge', async () => {
  const requests = [];
  const challenge = createChallenge({ wordCount: 10, waitMs: 1000, now: 1000 });
  const ui = createUIHarness({ start: ms => { requests.push(ms); return { ...challenge, durationMs: ms }; } });
  ui.api.setAvailable(true);
  ui.api.setDurations([300000, 60000, 180000, 60000, -1, NaN, 3600001]);
  assert.deepEqual(ui.duration.children.map(option => option.value), ['60000', '180000', '300000']);
  ui.duration.value = '60000';
  await ui.duration.dispatch('change');
  ui.api.setDurations([60000, 180000]);
  assert.equal(ui.duration.value, '60000');
  await ui.continueButton.dispatch('click');
  assert.deepEqual(requests, [60000]);
  assert.equal(ui.durationSummary.hidden, false);
  assert.match(ui.durationSummary.textContent, /1 minute.*finish early/);
  await ui.cancelButton.dispatch('click');
  assert.equal(ui.durationSummary.hidden, true);
  ui.api.setDurations([]);
  await ui.continueButton.dispatch('click');
  assert.deepEqual(requests, [60000]);
  assert.equal(ui.continueButton.disabled, true);
});

test('quiet and breathing pauses require the wait and explicit start', async () => {
  for (const mode of ['wait', 'breathing']) {
    const challenge = createChallenge({ mode, wordCount: 10, waitMs: 1000, now: 1000 });
    const submits = [];
    const ui = createUIHarness({ start: () => challenge, submit: (id, input) => { submits.push(input); return true; } });
    ui.api.setAvailable(true);
    await ui.continueButton.dispatch('click');
    assert.equal(ui.alternative.hidden, false);
    assert.equal(ui.prompt.hidden, true);
    assert.equal(ui.startButton.disabled, true);
    ui.advance(2000);
    assert.equal(ui.startButton.disabled, false);
    assert.deepEqual(submits, []);
    await ui.startButton.dispatch('click');
    assert.deepEqual(submits, ['']);
  }
});

test('planning needs trusted confirmation and can be cancelled', async () => {
  const challenge = createChallenge({ mode: 'planning', wordCount: 10, waitMs: 1000, now: 1000 });
  const submits = [];
  const ui = createUIHarness({ start: () => challenge, submit: (id, input) => { submits.push(input); return true; } });
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  ui.advance(2000);
  ui.plan.checked = true;
  await ui.plan.dispatch('change', { isTrusted: false });
  assert.equal(ui.startButton.disabled, true);
  ui.plan.checked = true;
  await ui.plan.dispatch('change');
  assert.equal(ui.startButton.disabled, false);
  await ui.startButton.dispatch('click');
  assert.deepEqual(submits, ['planned']);
});

test('cooldown blocks recreational challenge while leaving messages available', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  ui.api.setCooldown(5000);
  assert.equal(ui.cooldown.hidden, false);
  assert.match(ui.cooldown.textContent, /Messages remain available/);
  assert.equal(ui.continueButton.disabled, true);
  assert.equal(ui.sendButton.disabled, false);
  await ui.continueButton.dispatch('click');
  assert.deepEqual(ui.calls, []);
  ui.api.setCooldown(0);
  assert.equal(ui.cooldown.hidden, true);
  assert.equal(ui.continueButton.disabled, false);
});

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
  assert.match(ui.track.children[0].className, /challenge-error/);
  assert.equal(ui.startButton.disabled, true);
  await ui.startButton.dispatch('click');
  assert.equal(ui.calls.length, 1);

  ui.input.value = correct;
  await ui.input.dispatch('input');
  assert.match(ui.track.children[0].className, /challenge-correct/);
  assert.equal(ui.startButton.disabled, true);
  await ui.startButton.dispatch('click');
  assert.equal(ui.calls.length, 1);

  ui.advance(ui.challenge.readyAt);
  assert.equal(ui.startButton.disabled, false);
  assert.equal(ui.calls.length, 1, 'timer and typing alone never submit');
  await ui.input.dispatch('compositionstart');
  assert.equal(ui.startButton.disabled, false, 'completed input ignores further composition');
  await ui.input.dispatch('compositionend');
  assert.equal(ui.startButton.disabled, false);
  await ui.startButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start'], ['submit', ui.challenge.id, correct]]);
  assert.equal(ui.container.hidden, true);
  assert.equal(ui.timerActive(), false);
});

test('the local countdown uses elapsed time after a wall-clock jump', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input');
  ui.jumpWall(ui.challenge.readyAt + 5000);
  assert.equal(ui.startButton.disabled, true);
  await ui.startButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start']]);
  ui.advance(ui.challenge.readyAt + 35_000);
  assert.equal(ui.startButton.disabled, false);
});

test('exact completion locks typing while waiting, and cancellation starts a fresh editable challenge', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  assert.equal(Boolean(ui.input.readOnly), false);
  assert.equal(ui.caret.hidden, false);

  ui.input.value = ui.challenge.prompt.slice(0, -1);
  await ui.input.dispatch('input');
  assert.equal(Boolean(ui.input.readOnly), false, 'corrections remain available before completion');
  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input');
  assert.equal(ui.input.readOnly, true);
  assert.equal(ui.caret.hidden, true);
  await ui.input.dispatch('blur');
  assert.equal(ui.warnings.getAttribute('aria-hidden'), 'true', 'completed input needs no focus warning');
  assert.equal(ui.startButton.disabled, true, 'the wait still applies');
  assert.equal(ui.cancelButton.disabled, false);
  assert.equal(ui.feedback.textContent, 'Typing complete. Finish waiting.');
  assert.equal((await ui.input.dispatch('beforeinput', { inputType: 'deleteContentBackward' })).prevented, true);
  ui.input.value = '';
  await ui.input.dispatch('input');
  assert.equal(ui.input.value, ui.challenge.prompt, 'unexpected edits cannot undo completion');
  ui.advance(ui.challenge.readyAt);
  assert.equal(ui.startButton.disabled, false);
  assert.deepEqual(ui.calls, [['start']], 'completion never submits automatically');

  await ui.cancelButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start'], ['cancel', ui.challenge.id]]);
  assert.equal(Boolean(ui.input.readOnly), false);
  assert.equal(ui.caret.hidden, false);
  assert.equal(ui.input.value, '');
  await ui.continueButton.dispatch('click');
  assert.notEqual(ui.challenges[1].id, ui.challenge.id);
  assert.equal(ui.challenges[1].readyAt, ui.challenge.readyAt + 30_000);
  assert.equal(Boolean(ui.input.readOnly), false);
  assert.equal(ui.caret.hidden, false);
  assert.equal(ui.startButton.disabled, true);
});

test('composition must finish before exact text can lock the challenge', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  ui.advance(ui.challenge.readyAt);
  await ui.input.dispatch('compositionstart');
  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input');
  assert.equal(ui.input.readOnly, false);
  assert.equal(ui.caret.hidden, false);
  assert.equal(ui.startButton.disabled, true);
  await ui.input.dispatch('compositionend');
  assert.equal(ui.input.readOnly, true);
  assert.equal(ui.caret.hidden, true);
  assert.equal(ui.startButton.disabled, false);
  assert.deepEqual(ui.calls, [['start']]);
});

test('active challenge centers the current character horizontally and remeasures on resize', async () => {
  const ui = createUIHarness({}, 100);
  assert.equal(getEventListeners(ui.window, 'resize').length, 0);
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  assert.equal(getEventListeners(ui.window, 'resize').length, 1);
  const chars = ui.track.children;
  chars.forEach((char, index) => { char.offsetLeft = index * 12; char.offsetWidth = 12; });
  ui.input.value = '?' + ui.challenge.prompt.slice(1, 30);
  await ui.input.dispatch('input');
  assert.match(chars[0].className, /challenge-error/);
  assert.match(chars[30].className, /challenge-current/);
  ui.window.dispatchEvent(new Event('resize'));
  assert.equal(ui.track.style.transform, 'translate3d(-366px, 0, 0)');
  chars.forEach((char, index) => { char.offsetLeft = index * 20; char.offsetWidth = 20; });
  ui.window.dispatchEvent(new Event('resize'));
  assert.equal(ui.track.style.transform, 'translate3d(-610px, 0, 0)');
  assert.equal(ui.caret.style.width, '20px');
  ui.input.selectionStart = 2;
  await ui.input.dispatch('selectionchange');
  assert.equal(ui.track.style.transform, 'translate3d(-50px, 0, 0)');
  assert.match(chars[2].className, /challenge-current/);
  assert.doesNotMatch(chars[30].className, /challenge-current/);
  ui.input.selectionStart = 0;
  await ui.input.dispatch('selectionchange');
  assert.match(chars[0].className, /challenge-error/);
  assert.match(chars[0].className, /challenge-current/);
  await ui.cancelButton.dispatch('click');
  assert.equal(getEventListeners(ui.window, 'resize').length, 0);
  assert.equal(ui.track.children.length, 0);
  assert.equal(ui.track.style.transform, 'translate3d(0, 0, 0)');
});

test('extra characters stay on the tape and the caret follows their measured width', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  const target = ui.challenge.prompt;
  ui.input.value = target + '!?';
  await ui.input.dispatch('input');
  assert.equal(ui.extra.children.map(node => node.textContent).join(''), '!?');
  assert.ok(ui.extra.children.every(node => node.className.includes('challenge-extra')));
  ui.extra.children[0].offsetLeft = 500;
  ui.extra.children[0].offsetWidth = 8;
  ui.extra.children[1].offsetLeft = 508;
  ui.extra.children[1].offsetWidth = 14;
  ui.window.dispatchEvent(new Event('resize'));
  assert.equal(ui.track.style.transform, 'translate3d(-529px, 0, 0)');
  assert.equal(ui.caret.style.width, '14px');
  ui.input.selectionStart = target.length;
  await ui.input.dispatch('selectionchange');
  assert.equal(ui.track.style.transform, 'translate3d(-504px, 0, 0)');
  assert.equal(ui.caret.style.width, '8px');
  ui.advance(ui.challenge.readyAt);
  assert.equal(ui.startButton.disabled, true);
  assert.match(ui.feedback.textContent, /Remove the extra text/);
  ui.input.value = target;
  await ui.input.dispatch('input');
  assert.equal(ui.extra.children.length, 0);
  assert.equal(ui.startButton.disabled, false);
  assert.equal(ui.feedback.textContent, 'Ready to start browsing.');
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
  assert.equal(ui.input.readOnly, false);
  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input');
  assert.equal(ui.startButton.disabled, false);
  assert.equal(ui.input.readOnly, true);
  await ui.cancelButton.dispatch('click');
  assert.deepEqual(ui.calls, [['start'], ['cancel', ui.challenge.id]]);
  assert.equal(ui.input.value, '');
  assert.equal(ui.timerActive(), false);
  assert.equal(ui.root.focused, ui.continueButton);
  await ui.startButton.dispatch('click');
  assert.equal(ui.calls.length, 2);
});

test('bulk insertion is rejected even if beforeinput is absent', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  ui.input.value = ui.challenge.prompt.slice(0, 3);
  await ui.input.dispatch('input', { inputType: 'insertText' });
  const prefix = ui.input.value;
  ui.advance(ui.challenge.readyAt);
  for (const inputType of ['insertFromPaste', 'insertFromPasteAsQuotation', 'insertFromDrop',
    'insertFromYank', 'insertReplacementText']) {
    assert.equal((await ui.input.dispatch('beforeinput', { inputType })).prevented, true);
    ui.input.value = ui.challenge.prompt;
    await ui.input.dispatch('input', { inputType });
    assert.equal(ui.input.value, prefix);
    assert.equal(ui.startButton.disabled, true);
  }
  ui.input.value = ui.challenge.prompt;
  await ui.input.dispatch('input', { inputType: 'insertText' });
  assert.equal(ui.startButton.disabled, false);
});

test('invalid challenge responses cannot mount a typing session', async () => {
  const ui = createUIHarness({ start: () => ({ id: 'bad', readyAt: -1, wordCount: 1, prompt: 'word' }) });
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  assert.equal(ui.timerActive(), false);
  assert.equal(ui.track.children.length, 0);
  assert.equal(ui.startButton.disabled, true);
  assert.equal(ui.continueButton.hidden, false);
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
  assert.equal(ui.track.children.length, 0);
});

test('invalidation is scoped to the challenge identity, including pending responses', async () => {
  let resolveStart;
  const ui = createUIHarness({ start: () => new Promise(resolve => { resolveStart = resolve; }) });
  ui.api.setAvailable(true);
  const pending = ui.continueButton.dispatch('click');
  ui.api.invalidate(ui.challenge.id);
  resolveStart(ui.challenge);
  await pending;
  assert.equal(ui.timerActive(), false, 'invalidated pending response is never displayed');

  const next = ui.continueButton.dispatch('click');
  const replacement = createChallenge({ wordCount: 10, waitMs: 30_000, now: 1000 });
  resolveStart(replacement);
  await next;
  ui.api.invalidate(ui.challenge.id);
  assert.equal(ui.timerActive(), true, 'an old invalidation cannot reset the new challenge');
  ui.api.invalidate(replacement.id);
  assert.equal(ui.timerActive(), false);
  assert.deepEqual(ui.calls, []);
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

test('typing updates word progress and accuracy while the keymap reacts to presses', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  const [progress, accuracy] = ui.stats.children;
  const keyFor = letter => ui.keys.find(node => node.textContent === (letter === ' ' ? 'space' : letter));
  const first = ui.challenge.prompt[0];
  assert.equal(progress.textContent, '0 / 10 words');
  assert.equal(accuracy.textContent, '100% accuracy');
  assert.doesNotMatch(keyFor(first).className, /challenge-next|challenge-pressed/);

  await ui.input.dispatch('keydown', { key: first });
  assert.match(keyFor(first).className, /challenge-pressed/);
  await ui.input.dispatch('keyup', { key: first });
  assert.match(keyFor(first).className, /challenge-pressed/, 'quick taps remain visible');
  await keyFor(first).dispatch('animationend');
  assert.doesNotMatch(keyFor(first).className, /challenge-pressed/);
  const wrong = first === 'x' ? 'z' : 'x';
  await ui.input.dispatch('keydown', { key: wrong, getModifierState: name => name === 'CapsLock' });
  assert.match(keyFor(wrong).className, /challenge-wrong/);
  const caps = ui.container.find(node => node.textContent === 'Caps Lock is on.');
  assert.equal(caps.getAttribute('aria-hidden'), 'false');
  assert.match(caps.className, /warning-visible/);
  await ui.input.dispatch('blur');
  assert.equal(ui.warnings.getAttribute('aria-hidden'), 'false');
  assert.match(ui.warnings.className, /warning-visible/);
  assert.equal(caps.getAttribute('aria-hidden'), 'false', 'both warnings can be visible');
  assert.doesNotMatch(keyFor(wrong).className, /challenge-pressed|challenge-wrong/);
  await ui.input.dispatch('focus');
  assert.equal(ui.warnings.getAttribute('aria-hidden'), 'true');
  assert.doesNotMatch(ui.warnings.className, /warning-visible/);

  const firstWord = ui.challenge.prompt.split(' ')[0];
  ui.input.value = firstWord + ' ?';
  await ui.input.dispatch('input');
  assert.equal(progress.textContent, '1 / 10 words');
  assert.equal(accuracy.textContent, `${Math.round((firstWord.length + 1) / (firstWord.length + 2) * 100)}% accuracy`);
  ui.input.selectionStart = 0;
  await ui.input.dispatch('selectionchange');
  assert.doesNotMatch(keyFor(first).className, /challenge-next/, 'moving the caret does not predict keys');
  assert.equal(ui.startButton.disabled, true);
  assert.deepEqual(ui.calls, [['start']]);
});

test('punctuation reacts to real presses and repeated keys restart the flash', async () => {
  const ui = createUIHarness();
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  const keyFor = letter => ui.keys.find(node => node.textContent === letter);
  for (const letter of ['[', ']', ';', "'", ',', '.', '/']) assert.ok(keyFor(letter));
  const key = keyFor(';');
  let reflows = 0;
  Object.defineProperty(key, 'offsetWidth', { get() { reflows++; return 10; } });
  await ui.input.dispatch('keydown', { key: ';', isTrusted: false });
  assert.doesNotMatch(key.className, /challenge-pressed/);
  await ui.input.dispatch('keydown', { key: ';' });
  await ui.input.dispatch('keyup', { key: ';' });
  assert.match(key.className, /challenge-pressed/);
  assert.match(key.className, /challenge-wrong/);
  await ui.input.dispatch('keydown', { key: ';' });
  assert.equal(reflows, 0);
  assert.match(key.className, /challenge-pressed/);
  assert.match(key.className, /challenge-alternate/);
  await ui.input.dispatch('keydown', { key: ';' });
  assert.equal(reflows, 0);
  assert.doesNotMatch(key.className, /challenge-alternate/);
  const other = keyFor(',');
  await ui.input.dispatch('keydown', { key: ',' });
  await key.dispatch('animationend');
  assert.match(other.className, /challenge-pressed/, 'a previous key finishing cannot clear the active flash');
  await other.dispatch('animationend');
  assert.doesNotMatch(other.className, /challenge-pressed|challenge-wrong/);
  await ui.input.dispatch('keydown', { key: ';', ctrlKey: true });
  assert.doesNotMatch(key.className, /challenge-pressed|challenge-wrong/);
});

test('every supported length renders one tape character per prompt character', async () => {
  for (const count of counts) {
    const ui = createUIHarness({}, count);
    ui.api.setAvailable(true);
    await ui.continueButton.dispatch('click');
    assert.equal(ui.track.children.map(node => node.textContent).join(''), ui.challenge.prompt);
    ui.input.value = ui.challenge.prompt;
    await ui.input.dispatch('input');
    assert.equal(ui.stats.children[0].textContent, `${count} / ${count} words`);
    assert.equal(ui.stats.children[1].textContent, '100% accuracy');
    assert.equal(ui.startButton.disabled, true);
    ui.advance(ui.challenge.readyAt);
    assert.equal(ui.startButton.disabled, false);
    await ui.cancelButton.dispatch('click');
    assert.equal(ui.track.children.length, 0);
  }
});

test('progress and accuracy remain correct after edits, deletions and extra characters', async () => {
  const ui = createUIHarness({}, 25);
  ui.api.setAvailable(true);
  await ui.continueButton.dispatch('click');
  const target = ui.challenge.prompt;
  const states = [target.slice(0, 18), target.slice(0, 6) + '?' + target.slice(7, 18),
    target.slice(0, 5), '?' + target.slice(1, 30), target.slice(0, 30),
    target + ' xyz', target.slice(0, -3), target.slice(0, -1) + '?', target];
  for (const value of states) {
    ui.input.value = value;
    await ui.input.dispatch('input');
    const correct = [...value].filter((letter, index) => letter === target[index]).length;
    let prefix = 0;
    while (prefix < value.length && value[prefix] === target[prefix]) prefix++;
    const completed = [...target.matchAll(/ /g)].filter(match => match.index + 1 <= prefix).length
      + Number(prefix === target.length);
    assert.equal(ui.stats.children[0].textContent, `${completed} / 25 words`);
    assert.equal(ui.stats.children[1].textContent, `${value.length ? Math.round(correct / value.length * 100) : 100}% accuracy`);
    for (const [index, character] of ui.track.children.slice(0, target.length).entries()) {
      assert.equal(character.className.includes('challenge-correct'), index < value.length && value[index] === target[index]);
      assert.equal(character.className.includes('challenge-error'), index < value.length && value[index] !== target[index]);
    }
  }
});
