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
const expansionDefaults = { youtubeEnabled: true, youtubeBrowseSeconds: 300, youtubeDailySeconds: 1800,
  usageEnabled: true, usageRetentionDays: 90, frictionEnabled: true, frictionLevels: [
    { wordCount: 15, waitSeconds: 30 }, { wordCount: 25, waitSeconds: 60 },
    { wordCount: 50, waitSeconds: 120 }, { wordCount: 100, waitSeconds: 180 },
  ] };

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
  const patches = [];
  let savedSettings = null;
  let onChanged;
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
    browser: { runtime: { async sendMessage(message) {
      if (message.type !== 'antiscroll:settings-update') return storage.sendMessage?.(message) ?? null;
      const changes = structuredClone(message.changes);
      patches.push(changes);
      const settings = structuredClone(context.AntiScrollSettings.normalize({ ...savedSettings, ...changes }));
      writes.push({ settings });
      await storage.set?.({ settings });
      savedSettings = settings;
      return { settings };
    } }, storage: { onChanged: { addListener(listener) { onChanged = listener; } }, local: {
      async get(key) {
        reads.push(key);
        const result = storage.get ? storage.get() : {};
        savedSettings = result.settings;
        return result;
      },
    } } },
  });
  for (const [index, source] of sources.entries()) {
    // The independent theme widget uses a real DOM and has separate tests.
    if (scripts[index] !== 'theme.js') vm.runInContext(source, context);
  }
  const field = id => nodes.get(id);
  return {
    field, writes, reads, patches,
    externalSettings(settings) {
      savedSettings = settings;
      onChanged({ settings: { newValue: settings } }, 'local');
    },
    selectedSections: () => links.filter(link => link.getAttribute('aria-current') === 'location').map(link => link.hash),
    visibleSections: () => links.filter(link => !field(link.hash.slice(1)).hidden).map(link => link.hash),
    navigate(hash) {
      location.hash = hash;
      windowHandlers.get('hashchange')();
    },
    refocus: () => windowHandlers.get('focus')(),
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
  assert.deepEqual(scripts, ['../shared/settings.js', '../shared/friction.js', '../shared/themes.js', 'theme.js', 'options.js']);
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
    browseSeconds: 120, wordCount: 25, diagnostics: true, ...expansionDefaults } }]);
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

test('YouTube and adaptive friction settings validate and preserve all expansion values', async () => {
  const ui = harness();
  await ui.ready();
  assert.equal(ui.field('youtubeEnabled').checked, true);
  assert.equal(ui.field('youtubeDailySeconds').valueAsNumber, 1800);
  assert.equal(ui.field('frictionEnabled').checked, true);
  assert.equal(ui.field('frictionWords4').value, '100');
  ui.input('youtubeDailySeconds', 86401);
  await ui.submit();
  assert.equal(ui.focused(), 'youtubeDailySeconds');
  ui.input('youtubeDailySeconds', 600);
  ui.input('frictionWait3', 5);
  await ui.submit();
  assert.equal(ui.focused(), 'frictionWait3');
  ui.input('frictionWait3', 150);
  ui.field('usageEnabled').checked = false;
  ui.input('usageRetentionDays', 30);
  await ui.submit();
  assert.equal(ui.writes[0].settings.youtubeDailySeconds, 600);
  assert.equal(ui.writes[0].settings.frictionLevels[2].waitSeconds, 150);
  assert.equal(ui.writes[0].settings.usageEnabled, false);
  assert.equal(ui.writes[0].settings.usageRetentionDays, 30);
});

test('reset tiers corrects validation feedback without saving unrelated settings', async () => {
  const ui = harness({}, '#usage-section');
  await ui.ready();
  ui.input('frictionWait3', 1);
  await ui.submit();
  assert.deepEqual(ui.visibleSections(), ['#friction-section']);
  assert.equal(ui.field('frictionWait3').getAttribute('aria-invalid'), 'true');
  ui.field('friction-reset').dispatch('click');
  assert.equal(ui.field('frictionWait3').valueAsNumber, 120);
  assert.equal(ui.field('frictionWait3').getAttribute('aria-invalid'), null);
  assert.equal(ui.field('status').textContent, '');
  assert.deepEqual(ui.writes, []);
  ui.input('usageRetentionDays', 8);
  await ui.submit();
  assert.equal(ui.focused(), 'usageRetentionDays');
  assert.deepEqual(ui.visibleSections(), ['#usage-section']);
});

test('a delayed policy refresh cannot overwrite a newer override and budget snapshot', async () => {
  let releaseFirst;
  let requests = 0;
  const ui = harness({ sendMessage: ({ type }) => {
    if (type === 'antiscroll:youtube-budget') return { remainingMs: 3000 };
    requests++;
    if (requests === 1) return new Promise(resolve => { releaseFirst = resolve; });
    return { count: 2 };
  } });
  await ui.ready();
  await ui.refocus();
  assert.match(ui.field('friction-preview').textContent, /2 completed today.*50 words and 120 seconds/);
  assert.match(ui.field('youtube-budget-status').textContent, /3 seconds/);
  releaseFirst({ count: 0 });
  await ui.ready();
  assert.match(ui.field('friction-preview').textContent, /2 completed today.*50 words and 120 seconds/);
});

test('settings updates from another tab preserve local edits and cannot be overwritten by a stale save', async () => {
  const ui = harness();
  await ui.ready();
  ui.input('graceSeconds', 90);
  ui.externalSettings({ ...defaults, ...expansionDefaults, youtubeEnabled: false, usageEnabled: false });
  assert.equal(ui.field('youtubeEnabled').checked, false);
  assert.equal(ui.field('usageEnabled').checked, false);
  assert.equal(ui.field('graceSeconds').valueAsNumber, 90);
  await ui.submit();
  assert.deepEqual(ui.patches, [{ graceSeconds: 90 }]);
  assert.equal(ui.writes[0].settings.youtubeEnabled, false);
  assert.equal(ui.writes[0].settings.usageEnabled, false);
});

test('background serializes settings patches and rejects content-page senders', async () => {
  const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  const settingsSource = await readFile(new URL('../shared/settings.js', import.meta.url), 'utf8');
  const listeners = [];
  const sender = { id: 'antiscroll@local', url: 'moz-extension://test/options/index.html#usage-section' };
  let current = null, release, fail = false;
  const context = vm.createContext({
    browser: {
      runtime: { id: sender.id, getURL: path => `moz-extension://test/${path}`, onMessage: { addListener: fn => listeners.push(fn) } },
      browserAction: { onClicked: { addListener() {} } },
      webRequest: {},
      storage: { local: {
        async get() { return { settings: current }; },
        async set({ settings }) {
          if (fail) throw new Error('storage unavailable');
          if (!current) await new Promise(resolve => { release = resolve; });
          current = structuredClone(settings);
        },
      } },
    },
    AntiScrollGraphQL: { observe() {} }, AntiScrollUnread: { classifyGraphQL() {} },
  });
  vm.runInContext(settingsSource, context);
  vm.runInContext(source, context);
  const edit = (changes, from = sender) => listeners[0]({ type: 'antiscroll:settings-update', changes }, from);
  assert.equal(edit({ youtubeEnabled: false }, { ...sender, url: 'https://www.youtube.com/' }), undefined);
  const a = edit({ youtubeEnabled: false, ignored: 'field' });
  const b = edit({ graceSeconds: 80, usageEnabled: false });
  await new Promise(resolve => setImmediate(resolve));
  release();
  await Promise.all([a, b]);
  assert.equal(current.youtubeEnabled, false);
  assert.equal(current.usageEnabled, false);
  assert.equal(current.graceSeconds, 80);
  assert.equal(Object.hasOwn(current, 'ignored'), false);
  fail = true;
  await assert.rejects(edit({ graceSeconds: 81 }), /storage unavailable/);
  fail = false;
  await edit({ graceSeconds: 82 });
  assert.equal(current.graceSeconds, 82);
});
