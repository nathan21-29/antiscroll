import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { createContext, runInContext } from "node:vm";
import { patchBackground } from "../background-patches.mjs";

const read = file => readFileSync(new URL("../../" + file, import.meta.url), "utf8");
const clone = value => JSON.parse(JSON.stringify(value));
function event() {
  const listeners = [];
  return { addListener: fn => listeners.push(fn), emit: (...args) => listeners.map(fn => fn(...args)), listeners };
}
function area() {
  const data = {};
  return {
    data,
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      return clone(Object.fromEntries(list.filter(key => key in data).map(key => [key, data[key]])));
    },
    async set(values) { Object.assign(data, clone(values)); },
  };
}
function fixture() {
  return { local: area(), session: area(), frames: new Map(), time: 1800000000000 };
}
function start(f) {
  const message = event(), committed = event(), updated = event(), sent = [];
  const browser = {
    runtime: { id: "extension", onMessage: message, getURL: path => "chrome-extension://extension/" + path },
    storage: { local: f.local, session: f.session, onChanged: event() },
    tabs: {
      onActivated: event(), onRemoved: event(), onUpdated: updated,
      query: async () => [], sendMessage: async (id, body) => { sent.push([id, clone(body)]); },
    },
    windows: { onRemoved: event(), getAll: async () => [] },
    webNavigation: {
      onCommitted: committed, onHistoryStateUpdated: event(),
      getFrame: async ({ tabId }) => f.getFrame ? f.getFrame(tabId) : f.frames.get(tabId) ?? null,
    },
    alarms: { onAlarm: event(), create() {}, clear: async () => true },
  };
  class ClockDate extends Date { static now() { return f.time; } }
  const origin = f.time - 1000;
  const context = createContext({
    browser, crypto: webcrypto, Date: ClockDate, URL, console,
    performance: { timeOrigin: origin, now: () => f.time - origin },
    setTimeout: () => 0, clearTimeout() {},
  });
  const scripts = [
    "shared/settings.js", "shared/state.js", "shared/challenge.js", "shared/friction.js",
    "shared/cooldown.js", "shared/youtube-routes.js", "shared/youtube-budget.js",
    "authorization.js", "youtube-authorization.js",
  ];
  for (const file of scripts) runInContext(patchBackground(file, read(file)), context, { filename: file });
  async function request(tabId, body, url = "https://www.instagram.com/direct/inbox/") {
    const sender = { id: "extension", frameId: 0, documentId: "native-" + tabId, url,
      tab: { id: tabId, windowId: tabId, active: true, incognito: false } };
    const results = message.emit(body, sender).filter(value => value !== undefined);
    return results.length ? await results[0] : undefined;
  }
  async function drain() { await context.AntiScrollRecreation.run(async () => {}); }
  return { request, drain, sent, updated, committed, context };
}
function observation(f, tabId, sequence, kind) {
  return { type: "antiscroll:hello", documentId: "document-" + tabId, sequence, kind,
    count: kind === "positive" ? 1 : kind === "zero" ? 0 : null, source: "badge", reliableAt: f.time };
}
function frame(f, tabId) {
  f.frames.set(tabId, { documentId: "native-" + tabId, url: "https://www.instagram.com/direct/inbox/" });
}

test("verified badge source survives worker restart and reading starts grace across tabs", async () => {
  const f = fixture();
  frame(f, 1); frame(f, 2);
  let worker = start(f);
  assert.equal((await worker.request(1, observation(f, 1, 1, "positive"))).snapshot.mode, "DM_UNREAD");
  await worker.request(2, observation(f, 2, 1, "positive"));
  await worker.drain();
  f.time += 100;
  worker = start(f);
  await worker.drain();
  const result = await worker.request(2, observation(f, 2, 2, "zero"));
  assert.equal(result.snapshot.mode, "DM_GRACE");
  assert.ok(worker.sent.some(([tab, message]) => tab === 1 && message.snapshot?.mode === "DM_GRACE"));
});

test("a challenge survives suspension and cannot be replayed after a durable grant", async () => {
  const f = fixture(); frame(f, 1);
  let worker = start(f);
  await worker.request(1, observation(f, 1, 1, "zero"));
  const challenge = await worker.request(1, { type: "antiscroll:challenge-start", documentId: "document-1", sequence: 1, durationMs: 300000 });
  assert.ok(challenge?.id);
  f.time = challenge.readyAt + 1;
  worker = start(f);
  await worker.drain();
  const submit = { type: "antiscroll:challenge-submit", documentId: "document-1", sequence: 1,
    id: challenge.id, input: challenge.prompt };
  assert.equal(await worker.request(1, submit), true);
  worker = start(f);
  await worker.drain();
  assert.notEqual(await worker.request(1, submit), true);
});

test("restoration rejects replaced native documents and queued off-site navigation", async () => {
  const f = fixture(); frame(f, 1);
  let worker = start(f);
  await worker.request(1, observation(f, 1, 1, "positive"));
  f.frames.set(1, { documentId: "replacement", url: "https://example.com/" });
  worker = start(f);
  worker.updated.emit(1, { status: "loading" });
  await worker.drain();
  const result = await worker.request(1, { type: "antiscroll:sync", documentId: "document-1", sequence: 1 });
  assert.equal(result, null);
});

test("a delayed hello cannot re-register a replaced native document", async () => {
  const f = fixture(); frame(f, 1);
  let worker = start(f);
  await worker.request(1, observation(f, 1, 1, "positive"));
  f.frames.set(1, { documentId: "replacement", url: "https://example.com/" });
  worker.updated.emit(1, { status: "loading", url: "https://example.com/" });
  await worker.drain();
  assert.equal(await worker.request(1, observation(f, 1, 2, "positive")), null);
  // The same check applies with no remembered commit after a cold wake.
  worker = start(f);
  await worker.drain();
  assert.equal(await worker.request(1, observation(f, 1, 2, "positive")), null);
});

test("a navigation while getFrame is pending rejects the old hello", async () => {
  const f = fixture(); frame(f, 1);
  const oldFrame = f.frames.get(1);
  let entered, release;
  const reading = new Promise(resolve => { entered = resolve; });
  f.getFrame = () => {
    entered();
    return new Promise(resolve => { release = () => resolve(oldFrame); });
  };
  const worker = start(f);
  const request = worker.request(1, observation(f, 1, 1, "positive"));
  await reading;
  f.frames.set(1, { documentId: "replacement", url: "https://example.com/" });
  worker.updated.emit(1, { status: "loading", url: "https://example.com/" });
  release();
  assert.equal(await request, null);
  await worker.drain();
});

test("an explicitly selected YouTube video survives worker restart and navigation", async () => {
  const f = fixture();
  let worker = start(f);
  const search = "https://www.youtube.com/results?search_query=test";
  const watch = "https://www.youtube.com/watch?v=abcdefghijk";
  await worker.request(3, { type: "yt:state" }, search);
  assert.equal(await worker.request(3, { type: "yt:select", url: watch }, search), true);
  worker = start(f);
  worker.committed.emit({ frameId: 0, tabId: 3, url: watch, documentId: "native-3" });
  await worker.drain();
  assert.equal((await worker.request(3, { type: "yt:state" }, watch)).videoId, "abcdefghijk");
});

test("YouTube challenge survives suspension and cannot be submitted twice", async () => {
  const f = fixture();
  const watch = "https://www.youtube.com/watch?v=abcdefghijk";
  let worker = start(f);
  await worker.request(3, { type: "yt:state" }, watch);
  const challenge = await worker.request(3, { type: "yt:challenge", durationMs: 300000 }, watch);
  assert.ok(challenge?.id);
  f.time = challenge.readyAt + 1;
  worker = start(f);
  await worker.drain();
  const submit = { type: "yt:submit", id: challenge.id, input: challenge.prompt };
  assert.equal(await worker.request(3, submit, watch), true);
  worker = start(f);
  await worker.drain();
  assert.notEqual(await worker.request(3, submit, watch), true);
  assert.ok(f.session.data.youtubeTransient.sessions.some(([scope]) => scope === "regular:chrome-default"));
});
