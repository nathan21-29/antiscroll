import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import '../shared/usage.js';

const source = await readFile(new URL('../dashboard/dashboard.js', import.meta.url), 'utf8');
const U = globalThis.AntiScrollUsage;

class Node {
  constructor() { this.children = []; this.style = {}; this.events = {}; this.value = ''; this.textContent = ''; }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(name, fn) { this.events[name] = fn; }
  focus() {}
}

async function harness({ retention = 90, privateWindow = false } = {}) {
  const now = new Date(2026, 11, 31, 12).getTime();
  const history = U.normalize(null, now);
  U.recordInterval(history, 'instagram', 'messaging', now, now + 60000, false);
  U.recordInterval(history, 'youtube', 'intentional-video', now, now + 30000, true);
  U.recordOutcome(history, 'instagram', 'leave', now);
  const ids = new Map(), calls = [];
  const document = {
    getElementById(id) { if (!ids.has(id)) ids.set(id, new Node()); return ids.get(id); },
    createElement() { return new Node(); },
    hasFocus() { return true; },
    documentElement: {},
  };
  const browser = {
    runtime: { async sendMessage(message) {
      calls.push(message.type);
      if (message.type === 'antiscroll:youtube-budget') return { remainingMs: 120000 };
      if (message.type === 'antiscroll:usage-clear') return { ok: true };
      if (privateWindow) return { private: true };
      return { ...U.snapshot(history, now, retention), enabled: true,
        limits: { instagramBrowseSeconds: 300, dmGraceSeconds: 180, youtubeEnabled: true,
          youtubeBrowseSeconds: 300, youtubeDailySeconds: 1800 },
        policy: { enabled: true, tier: 2, count: 1, wordCount: 25, waitSeconds: 60 } };
    } },
    storage: { onChanged: { addListener() {} } },
  };
  vm.runInNewContext(source, { document, browser, addEventListener() {},
    AntiScrollThemes: { subscribe() {}, apply() {} }, Intl, Date });
  await new Promise(resolve => setImmediate(resolve));
  return { get: id => document.getElementById(id), calls };
}

test('dashboard renders labeled daily, playback, trend and policy summaries', async () => {
  const { get, calls } = await harness();
  assert.match(get('day-summary').textContent, /1 min 30 s foreground · 30 s playback/);
  assert.equal(get('breakdown').children.length, 2);
  assert.equal(get('trend').children.length, 7);
  assert.equal(get('bars').children.length, 7);
  assert.equal(get('policy').children.length, 9);
  assert.equal(get('policy').children[0].children[0].textContent, 'Instagram browsing window');
  assert.equal(get('policy').children[3].children[1].textContent, '30 min 0 s');
  assert.match(get('comparison').textContent, /Last 7 days: 1 min 30 s/);
  assert.match(get('retention').textContent, /90 local calendar days/);
  await get('refresh').events.click();
  assert.ok(calls.filter(type => type === 'antiscroll:usage-snapshot').length >= 2);
  await get('clear').events.click();
  assert.equal(get('confirm').hidden, false);
  await get('clear-confirm').events.click();
  assert.ok(calls.includes('antiscroll:usage-clear'));
});

test('short retention does not imply a previous week of zero use', async () => {
  const { get } = await harness({ retention: 7 });
  assert.match(get('comparison').textContent, /outside the current retention period/);
});

test('private dashboard does not expose or clear regular statistics', async () => {
  const { get } = await harness({ privateWindow: true });
  assert.match(get('status').textContent, /unavailable in private windows/);
  assert.equal(get('clear').disabled, true);
  assert.equal(get('breakdown').children.length, 0);
});
