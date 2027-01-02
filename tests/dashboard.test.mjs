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

async function harness({ retention = 90, privateWindow = false, enabled = true, customize } = {}) {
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
      const snapshot = { ...U.snapshot(history, now, retention), enabled,
        limits: { instagramBrowseSeconds: 300, dmGraceSeconds: 180, youtubeEnabled: true,
          youtubeBrowseSeconds: 300, youtubeDailySeconds: 1800 },
        policy: { enabled: true, tier: 2, count: 1, wordCount: 25, waitSeconds: 60 } };
      if (customize) customize(snapshot);
      return snapshot;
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

function habit(overrides = {}) {
  return { observed: true, attempts: 0, abandonments: 0, starts: 0, earlyFinishes: 0,
    expiries: 0, repeatStarts: 0, selectedMs: 0, selectedSessions: 0, foregroundMs: 0,
    measuredSessions: 0, unresolved: 0, ...overrides };
}

function definitions(node) {
  return Object.fromEntries(node.children.map(div => div.children.map(child => child.textContent)));
}

test('policy displays the selected challenge style and cooldown state', async () => {
  for (const [mode, label] of [['typing', '25 words'], ['wait', 'Quiet pause'],
    ['breathing', 'Breathing pause'], ['planning', 'Session planning']]) {
    const { get } = await harness({ customize(snapshot) {
      snapshot.policy.mode = mode;
      snapshot.policy.wordCount = mode === 'typing' ? 25 : 0;
      snapshot.cooldown = { cooldownEnabled: true, cooldownUntil: Date.now() + 600000, cooldownTier: 2 };
    } });
    const policy = definitions(get('policy'));
    assert.equal(policy['Next challenge'], label + ' · 60 s wait');
    assert.match(policy['Browsing cooldown'], /^Until /);
    assert.equal(policy['Cooldown streak tier'], '2');
  }
});

test('disabled, expired and unknown policy values are displayed safely', async () => {
  const disabled = await harness({ customize(snapshot) {
    snapshot.policy.mode = 'unexpected';
    snapshot.cooldown = { cooldownEnabled: false, cooldownUntil: Date.now() + 600000, cooldownTier: 2 };
  } });
  const policy = definitions(disabled.get('policy'));
  assert.equal(policy['Next challenge'], 'Unavailable');
  assert.equal(policy['Browsing cooldown'], 'Disabled');
  assert.equal(policy['Cooldown streak tier'], undefined);
  const expired = await harness({ customize(snapshot) {
    snapshot.cooldown = { cooldownEnabled: true, cooldownUntil: 1, cooldownTier: 0 };
  } });
  assert.equal(definitions(expired.get('policy'))['Browsing cooldown'], 'No active cooldown');
  assert.equal(definitions(expired.get('policy'))['Next challenge'], '25 words · 60 s wait');
});

test('habit summaries use resolved outcomes and measured or selected session denominators', async () => {
  const { get } = await harness({ customize(snapshot) {
    snapshot.habitTracking = { sinceDay: '2026-12-01', repeatWindowMs: 600000 };
    snapshot.days['2026-12-31'].instagram.habit = habit({ attempts: 8, abandonments: 2, starts: 4,
      earlyFinishes: 1, expiries: 2, repeatStarts: 1, selectedMs: 600000, selectedSessions: 2,
      foregroundMs: 90000, measuredSessions: 3, unresolved: 2 });
    snapshot.days['2026-12-31'].youtube.habit = habit({ attempts: 2, abandonments: 1, starts: 1 });
    snapshot.days['2026-12-20'].youtube.habit = habit({ attempts: 4, abandonments: 2, starts: 2,
      foregroundMs: 120000, measuredSessions: 2 });
  } });
  const day = definitions(get('habit-day'));
  assert.equal(day['Opening attempts'], '10');
  assert.equal(day['Abandonment rate'], '38%');
  assert.equal(day['Average foreground session'], '30 s');
  assert.equal(day['Average selected duration'], '5 min 0 s');
  assert.equal(day['Unresolved attempts'], '2');
  assert.match(get('habit-coverage').textContent, /10 minutes/);
  assert.match(get('habit-change').textContent, /6 more attempts/);
  assert.match(get('habit-change').textContent, /30 s shorter average foreground length/);
  assert.equal(get('habit-sites').children[0].children[1].textContent, '8');
});

test('legacy and partial histories do not invent outcomes or comparison baselines', async () => {
  const legacy = await harness();
  assert.equal(definitions(legacy.get('habit-day'))['Habit data'], 'Not recorded for this day');
  assert.match(legacy.get('habit-change').textContent, /unavailable/);
  const partial = await harness({ enabled: false, customize(snapshot) {
    snapshot.habitTracking = { sinceDay: '2026-12-30', repeatWindowMs: 600000 };
    snapshot.days['2026-12-31'].instagram.habit = habit({ attempts: 1, unresolved: 1 });
  } });
  assert.equal(definitions(partial.get('habit-day'))['Abandonment rate'], '—');
  assert.equal(definitions(partial.get('habit-day'))['Average foreground session'], '—');
  assert.match(partial.get('habit-coverage').textContent, /incomplete/);
  assert.match(partial.get('habit-coverage').textContent, /currently off/);
  assert.match(partial.get('habit-change').textContent, /unavailable/);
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
