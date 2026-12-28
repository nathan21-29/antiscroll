import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const pageURL = new URL('../options/index.html', import.meta.url);
const html = await readFile(pageURL, 'utf8');
const scripts = Array.from(html.matchAll(/<script\s+defer\s+src="([^"]+)"/g), match => match[1]);
const sources = await Promise.all(scripts.map(path => readFile(new URL(path, pageURL), 'utf8')));
const durationIds = ['graceSeconds', 'waitSeconds', 'browseSeconds'];
const defaults = { graceSeconds: 180, waitSeconds: 30, browseSeconds: 300, wordCount: 15, diagnostics: false };

class Field {
  constructor(attributes = {}, focus = () => {}) {
    this.attributes = new Map(Object.entries(attributes));
    this.name = attributes.name;
    this.disabled = Object.hasOwn(attributes, 'disabled');
    this.checked = false;
    this.value = '';
    this.children = [];
    this.classes = new Set();
    this.handlers = new Map();
    this.focus = focus;
    this.classList = {
      toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name),
      contains: name => this.classes.has(name),
    };
  }
  get value() { return this.textValue; }
  set value(value) { this.textValue = String(value); }
  get valueAsNumber() { return this.value.trim() ? Number(this.value) : NaN; }
  append(node) { this.children.push(node); }
  removeAttribute(name) { this.attributes.delete(name); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  addEventListener(type, handler) { this.handlers.set(type, handler); }
  dispatch(type, event) { return this.handlers.get(type)(event); }
}

function harness(storage = {}) {
  let focused = null;
  const nodes = new Map();
  for (const match of html.matchAll(/<[\w-]+\b([^>]*\bid="([^"]+)"[^>]*)>/g)) {
    const attributes = Object.fromEntries(Array.from(match[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g),
      attribute => [attribute[1], attribute[2] ?? '']));
    nodes.set(match[2], new Field(attributes, () => { focused = match[2]; }));
  }
  const writes = [];
  const reads = [];
  const context = vm.createContext({
    document: {
      getElementById: id => nodes.get(id),
      createElement: () => new Field(),
    },
    browser: { storage: { local: {
      async get(key) {
        reads.push(key);
        return storage.get ? storage.get() : {};
      },
      async set(data) {
        // Normalize into the test realm to compare the actual storage payload.
        writes.push(structuredClone(data));
        return storage.set?.(data);
      },
    } } },
  });
  for (const source of sources) vm.runInContext(source, context);
  const field = id => nodes.get(id);
  return {
    field, writes, reads,
    focused: () => focused,
    values: () => ({
      ...Object.fromEntries(durationIds.map(id => [id, field(id).valueAsNumber])),
      wordCount: Number(field('wordCount').value),
      diagnostics: field('diagnostics').checked,
    }),
    async ready() { await new Promise(resolve => setImmediate(resolve)); },
    async submit() {
      let prevented = false;
      await field('settings').dispatch('submit', { preventDefault: () => { prevented = true; } });
      assert.equal(prevented, true);
    },
    input(id, value) {
      field(id).value = value;
      field('settings').dispatch('input', { target: field(id) });
    },
  };
}

test('the options page loads its shared validator first and labels the controls and status', () => {
  assert.deepEqual(scripts, ['../shared/settings.js', 'options.js']);
  for (const id of [...durationIds, 'wordCount', 'diagnostics']) {
    assert.match(html, new RegExp(`<label[^>]*for="${id}"`));
  }
  for (const id of durationIds) {
    assert.match(html, new RegExp(`<input[^>]*id="${id}"[^>]*type="number"[^>]*aria-describedby="durationHelp"`));
  }
  assert.match(html, /id="controls" disabled/);
  assert.match(html, /id="status" role="status" aria-live="polite"/);
});

test('missing settings load every default and populate the validated limits and choices', async () => {
  const ui = harness();
  assert.equal(ui.field('controls').disabled, true);
  await ui.ready();
  assert.equal(ui.field('controls').disabled, false);
  assert.deepEqual(ui.reads, ['settings']);
  assert.deepEqual(ui.values(), defaults);
  for (const id of durationIds) {
    assert.equal(Number(ui.field(id).min), 1);
    assert.equal(Number(ui.field(id).max), 3600);
  }
  assert.match(ui.field('durationHelp').textContent, /1 to 3600/);
  assert.deepEqual(ui.field('wordCount').children.map(option => option.value), ['10', '15', '25', '50', '100']);
  assert.deepEqual(ui.writes, []);
});

test('invalid or older stored values fall back independently and valid values survive loading', async () => {
  const ui = harness({ get: () => ({ settings: {
    graceSeconds: 0, waitSeconds: 90, browseSeconds: '300', wordCount: 20, diagnostics: 'true',
  } }) });
  await ui.ready();
  assert.deepEqual(ui.values(), { ...defaults, waitSeconds: 90 });
  assert.deepEqual(ui.writes, []);
});

test('every duration rejects missing, fractional and out-of-range input accessibly', async () => {
  const ui = harness();
  await ui.ready();
  for (const id of durationIds) {
    for (const value of ['', '0', '-1', '1.5', '3601', 'Infinity', 'NaN']) {
      ui.input(id, value);
      await ui.submit();
      assert.equal(ui.field(id).attributes.get('aria-invalid'), 'true', id);
      assert.equal(ui.focused(), id);
      assert.match(ui.field('status').textContent, /whole number of seconds/);
      assert.equal(ui.field('status').classList.contains('error'), true);
      assert.equal(ui.field('controls').disabled, false);
      assert.deepEqual(ui.writes, []);
      ui.input(id, defaults[id]);
      assert.equal(ui.field(id).attributes.has('aria-invalid'), false);
    }
  }
});

test('unsupported typing lengths are rejected with focus and an accessible error', async () => {
  const ui = harness();
  await ui.ready();
  for (const choice of ['','12', '101', '15.5']) {
    ui.input('wordCount', choice);
    await ui.submit();
    assert.equal(ui.field('wordCount').attributes.get('aria-invalid'), 'true');
    assert.equal(ui.focused(), 'wordCount');
    assert.match(ui.field('status').textContent, /available typing word counts/);
    assert.equal(ui.field('status').classList.contains('error'), true);
    assert.deepEqual(ui.writes, []);
  }
});

test('saving accepts every supported length, both duration boundaries, and local diagnostics', async () => {
  const ui = harness();
  await ui.ready();
  ui.input('graceSeconds', 1);
  ui.input('waitSeconds', 3600);
  ui.input('browseSeconds', 120);
  ui.field('diagnostics').checked = true;
  for (const wordCount of [10, 15, 25, 50, 100]) {
    ui.input('wordCount', wordCount);
    await ui.submit();
    assert.deepEqual(ui.writes.at(-1), { settings: { graceSeconds: 1, waitSeconds: 3600,
      browseSeconds: 120, wordCount, diagnostics: true } });
    assert.equal(ui.field('controls').disabled, false);
    assert.equal(ui.field('status').textContent, 'Settings saved.');
    assert.equal(ui.field('status').classList.contains('error'), false);
  }
  const reopened = harness({ get: () => ui.writes.at(-1) });
  await reopened.ready();
  assert.deepEqual(reopened.values(), ui.values());
});

test('a pending save disables the form, and a failed save restores it for retry', async () => {
  let rejectSave;
  const ui = harness({ set: () => new Promise((_, reject) => { rejectSave = reject; }) });
  await ui.ready();
  const pending = ui.submit();
  assert.equal(ui.field('controls').disabled, true);
  await ui.submit();
  assert.equal(ui.writes.length, 1);
  rejectSave(new Error('Storage unavailable'));
  await pending;
  assert.equal(ui.field('controls').disabled, false);
  assert.match(ui.field('status').textContent, /could not be saved/);
  assert.equal(ui.field('status').classList.contains('error'), true);
});

test('a failed load announces a reload error and leaves the form disabled', async () => {
  const ui = harness({ get: () => { throw new Error('Storage unavailable'); } });
  await ui.ready();
  assert.equal(ui.field('controls').disabled, true);
  assert.match(ui.field('status').textContent, /could not be loaded/);
  assert.equal(ui.field('status').classList.contains('error'), true);
  await ui.submit();
  assert.deepEqual(ui.writes, []);
});
