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
    this.id = attributes.id;
    this.name = attributes.name;
    this.disabled = Object.hasOwn(attributes, 'disabled');
    this.hidden = Object.hasOwn(attributes, 'hidden');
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
  closest(selector) {
    assert.equal(selector, 'section');
    return this.section;
  }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  removeAttribute(name) { this.attributes.delete(name); }
  setAttribute(name, value) { this.attributes.set(name, value); }
  addEventListener(type, handler) { this.handlers.set(type, handler); }
  dispatch(type, event) { return this.handlers.get(type)(event); }
}

function harness(storage = {}, initialHash = '') {
  let focused = null;
  const nodes = new Map();
  for (const match of html.matchAll(/<[\w-]+\b([^>]*\bid="([^"]+)"[^>]*)>/g)) {
    const attributes = Object.fromEntries(Array.from(match[1].matchAll(/([\w-]+)(?:="([^"]*)")?/g),
      attribute => [attribute[1], attribute[2] ?? '']));
    nodes.set(match[2], new Field(attributes, () => { focused = match[2]; }));
  }
  const writes = [];
  const reads = [];
  const links = Array.from(html.matchAll(/<a href="(#[^"]+)"([^>]*)>([\s\S]*?)<\/a>/g), match => {
    const link = new Field();
    link.hash = match[1];
    link.textContent = match[3].replace(/<[^>]+>/g, '').trim();
    if (match[2].includes('aria-current="location"')) link.setAttribute('aria-current', 'location');
    return link;
  });
  for (const match of html.matchAll(/<section\b[^>]*id="([^"]+)"[^>]*>([\s\S]*?)<\/section>/g)) {
    for (const field of match[2].matchAll(/<(?:input|select)\b[^>]*id="([^"]+)"/g)) {
      nodes.get(field[1]).section = nodes.get(match[1]);
    }
  }
  const location = { hash: initialHash };
  const windowHandlers = new Map();
  const context = vm.createContext({
    document: {
      getElementById: id => nodes.get(id),
      createElement: () => new Field(),
      querySelectorAll: selector => {
        assert.equal(selector, '.section-nav a');
        return links;
      },
    },
    location,
    history: { replaceState: (_, __, hash) => { location.hash = hash; } },
    window: { addEventListener: (type, handler) => windowHandlers.set(type, handler) },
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
    selectedSections: () => links.filter(link => link.getAttribute('aria-current') === 'location').map(link => link.hash),
    visibleSections: () => links.filter(link => !field(link.hash.slice(1)).hidden).map(link => link.hash),
    navigate(hash) {
      location.hash = hash;
      windowHandlers.get('hashchange')();
    },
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
    const field = html.match(new RegExp(`<(?:input|select)\\b[^>]*id="${id}"[^>]*>`))?.[0];
    assert.ok(field, `missing field ${id}`);
    const descriptions = field.match(/aria-describedby="([^"]+)"/)?.[1].split(/\s+/) ?? [];
    assert.ok(descriptions.length, `${id} needs a description`);
    for (const description of descriptions) {
      assert.ok(html.includes(`id="${description}"`), `missing description ${description}`);
    }
    if (durationIds.includes(id)) {
      assert.match(field, /type="number"/);
      assert.ok(descriptions.includes('durationHelp'), `${id} needs duration validation help`);
    }
  }
  assert.match(html, /id="controls" disabled/);
  assert.match(html, /id="status" role="status" aria-live="polite"/);
});

test('section navigation shows one pane and updates its title without discarding edits', async () => {
  const ui = harness({}, '#diagnostics-section');
  await ui.ready();
  assert.deepEqual(ui.selectedSections(), ['#diagnostics-section']);
  assert.deepEqual(ui.visibleSections(), ['#diagnostics-section']);
  assert.equal(ui.field('page-title').textContent, 'Diagnostics');
  ui.input('graceSeconds', 95);
  ui.field('settings-pane').scrollTop = 80;
  ui.navigate('#browsing-override');
  assert.deepEqual(ui.selectedSections(), ['#browsing-override']);
  assert.deepEqual(ui.visibleSections(), ['#browsing-override']);
  assert.equal(ui.field('page-title').textContent, 'Browsing override');
  assert.equal(ui.field('settings-pane').scrollTop, 0);
  ui.navigate('#diagnostics-section');
  assert.deepEqual(ui.selectedSections(), ['#diagnostics-section']);
  assert.deepEqual(ui.visibleSections(), ['#diagnostics-section']);
  ui.navigate('#unknown');
  assert.deepEqual(ui.selectedSections(), ['#direct-messages']);
  assert.deepEqual(ui.visibleSections(), ['#direct-messages']);
  assert.equal(ui.field('page-title').textContent, 'Direct messages');
  ui.navigate('');
  assert.deepEqual(ui.selectedSections(), ['#direct-messages']);
  assert.equal(ui.values().graceSeconds, 95);
  assert.deepEqual(ui.writes, []);
});

test('saving reveals the pane containing an invalid setting before focusing it', async () => {
  const ui = harness({}, '#diagnostics-section');
  await ui.ready();
  ui.input('graceSeconds', 0);
  await ui.submit();
  assert.deepEqual(ui.visibleSections(), ['#direct-messages']);
  assert.deepEqual(ui.selectedSections(), ['#direct-messages']);
  assert.equal(ui.focused(), 'graceSeconds');
  ui.input('graceSeconds', 180);
  ui.input('wordCount', 12);
  await ui.submit();
  assert.deepEqual(ui.visibleSections(), ['#browsing-override']);
  assert.deepEqual(ui.selectedSections(), ['#browsing-override']);
  assert.equal(ui.focused(), 'wordCount');
  assert.deepEqual(ui.writes, []);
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

test('duration validation rejects invalid numbers and identifies each field accessibly', async () => {
  const ui = harness();
  await ui.ready();
  for (const [id, invalidValues] of [
    ['graceSeconds', ['', '0', '1.5', '3601', 'Infinity']],
    ['waitSeconds', ['0']],
    ['browseSeconds', ['0']],
  ]) {
    for (const value of invalidValues) {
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
      assert.equal(ui.field('status').textContent, '');
      assert.equal(ui.field('status').classList.contains('error'), false);
    }
  }
});

test('unsupported typing lengths are rejected with focus and an accessible error', async () => {
  const ui = harness();
  await ui.ready();
  for (const choice of ['', '12']) {
    ui.input('wordCount', choice);
    await ui.submit();
    assert.equal(ui.field('wordCount').attributes.get('aria-invalid'), 'true');
    assert.equal(ui.focused(), 'wordCount');
    assert.match(ui.field('status').textContent, /available typing word counts/);
    assert.equal(ui.field('status').classList.contains('error'), true);
    assert.deepEqual(ui.writes, []);
  }
});

test('saving accepts both duration boundaries, a changed word count, and local diagnostics', async () => {
  const ui = harness();
  await ui.ready();
  ui.input('graceSeconds', 1);
  ui.input('waitSeconds', 3600);
  ui.input('browseSeconds', 120);
  ui.field('diagnostics').checked = true;
  ui.input('wordCount', 25);
  await ui.submit();
  assert.deepEqual(ui.writes, [{ settings: { graceSeconds: 1, waitSeconds: 3600,
    browseSeconds: 120, wordCount: 25, diagnostics: true } }]);
  assert.equal(ui.field('controls').disabled, false);
  assert.equal(ui.field('status').textContent, 'Settings saved.');
  assert.equal(ui.field('status').classList.contains('error'), false);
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
