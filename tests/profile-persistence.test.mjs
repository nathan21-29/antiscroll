import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import vm from "node:vm";

const sources = await Promise.all(["shared/settings.js", "shared/themes.js", "shared/profile.js", "preferences-background.js"]
  .map(path => readFile(new URL(`../${path}`, import.meta.url), "utf8")));
const page = "moz-extension://test/options/index.html";
const tick = () => new Promise(resolve => setImmediate(resolve));

function harness(initial = {}) {
  const stored = structuredClone(initial), writes = [], reads = [];
  let handler, beforeRead, beforeWrite;
  const browser = { runtime: { id: "test", getURL: path => `moz-extension://test/${path}`,
    onMessage: { addListener(fn) { handler = fn; } } }, storage: { local: {
    async get(key) {
      reads.push(key);
      if (beforeRead) await beforeRead(key);
      return { [key]: structuredClone(stored[key]) };
    },
    async set(value) {
      if (beforeWrite) await beforeWrite(value);
      writes.push(structuredClone(value));
      Object.assign(stored, structuredClone(value));
    },
  } } };
  const context = vm.createContext({ browser, crypto: { randomUUID }, TextEncoder });
  for (const source of sources) vm.runInContext(source, context);
  // Browser messages are deserialized in the receiving extension's realm.
  function inRealm(value) {
    context.jsonValue = JSON.stringify(value);
    return vm.runInContext("JSON.parse(jsonValue)", context);
  }
  function send(message, sender = { id: "test", url: page }) {
    return handler(inRealm(message), sender);
  }
  const profile = () => structuredClone(vm.runInContext(`({ version: 1,
    settings: AntiScrollSettings.normalize({ graceSeconds: 42, wordCount: 25 }),
    themes: { version: 1, activeId: "custom-test", custom: [{ id: "custom-test", name: "Test palette",
      colors: AntiScrollThemes.normalizeColors({ bg: "#123456" }) }] } })`, context));
  return { send, profile, stored, writes, reads,
    import: value => send({ type: "antiscroll:profile-import", profile: value }),
    settings: changes => send({ type: "antiscroll:settings-update", changes }),
    theme: operation => send({ type: "antiscroll:theme-update", operation }),
    onRead(fn) { beforeRead = fn; }, onWrite(fn) { beforeWrite = fn; } };
}

test("only the extension options page can import a profile", async () => {
  const h = harness();
  const message = { type: "antiscroll:profile-import", profile: h.profile() };
  for (const sender of [{ id: "other", url: page }, { id: "test", url: "https://www.instagram.com/" },
    { id: "test", url: `${page}/other` }, { id: "test" }]) assert.equal(h.send(message, sender), undefined);
  assert.equal(h.reads.length, 0);
  assert.equal(h.writes.length, 0);
  assert.equal((await h.send(message, { id: "test", url: `${page}?tab=themes#profile` })).ok, true);
});

test("import replaces both preferences in one write and leaves unrelated storage untouched", async () => {
  const h = harness({ settings: { old: true }, themes: { version: 1 }, usage: { days: [1] }, access: { deadline: 123 } });
  const p = h.profile();
  const result = await h.import(p);
  assert.equal(result.ok, true);
  assert.deepEqual(structuredClone(result.settings), p.settings);
  assert.deepEqual(structuredClone(result.themes), p.themes);
  assert.equal(h.writes.length, 1);
  assert.deepEqual(Object.keys(h.writes[0]).sort(), ["settings", "themes"]);
  assert.deepEqual(h.stored, { settings: p.settings, themes: p.themes, usage: { days: [1] }, access: { deadline: 123 } });
});

test("invalid and unsupported profiles never write", async () => {
  const h = harness({ settings: { unchanged: true }, themes: { version: 1 } });
  const p = h.profile();
  for (const value of [null, "bad", {}, { ...p, version: 2 }, { ...p, extra: true },
    { ...p, settings: { ...p.settings, wordCount: 11 } },
    { ...p, themes: { ...p.themes, activeId: "missing" } },
    { ...p, themes: { ...p.themes, custom: [{ ...p.themes.custom[0], colors: { bg: "url(x)" } }] } }]) {
    assert.equal((await h.import(value)).ok, false);
  }
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.stored, { settings: { unchanged: true }, themes: { version: 1 } });
});

test("newer stored theme formats cannot be replaced by imports", async () => {
  const h = harness({ themes: { version: 99, activeId: "future" }, settings: { old: true } });
  assert.equal((await h.import(h.profile())).ok, false);
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.stored, { themes: { version: 99, activeId: "future" }, settings: { old: true } });
});

test("failed reads and writes leave preferences intact and do not poison later work", async () => {
  const h = harness({ themes: { version: 1, activeId: "nocturne", custom: [] }, settings: { original: true } });
  h.onRead(() => { throw Error("read failure"); });
  assert.equal((await h.import(h.profile())).ok, false);
  h.onRead(null);
  h.onWrite(() => { throw Error("write failure"); });
  assert.equal((await h.import(h.profile())).ok, false);
  assert.equal(h.writes.length, 0);
  assert.deepEqual(h.stored.settings, { original: true });
  h.onWrite(null);
  assert.equal((await h.import(h.profile())).ok, true);
  assert.equal((await h.settings({ graceSeconds: 81 })).settings.graceSeconds, 81);
});

test("settings, themes and imports share one read-modify-write queue", async () => {
  const h = harness();
  const p = h.profile();
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  h.onWrite(() => gate);
  const first = h.settings({ graceSeconds: 10 });
  const second = h.theme({ type: "apply", id: "paper" });
  const third = h.import(p);
  const fourth = h.settings({ waitSeconds: 77 });
  const fifth = h.theme({ type: "apply", id: "tide" });
  await tick();
  assert.equal(h.reads.length, 1);
  release();
  const results = await Promise.all([first, second, third, fourth, fifth]);
  assert.equal(results[0].settings.graceSeconds, 10);
  assert.equal(results[1].ok, true);
  assert.equal(results[2].ok, true);
  assert.equal(results[3].settings.graceSeconds, 42);
  assert.equal(results[4].ok, true);
  assert.equal(h.stored.settings.graceSeconds, 42);
  assert.equal(h.stored.settings.waitSeconds, 77);
  assert.equal(h.stored.themes.activeId, "tide");
  assert.deepEqual(h.stored.themes.custom, p.themes.custom);
  assert.deepEqual(h.writes.map(value => Object.keys(value).sort()),
    [["settings"], ["themes"], ["settings", "themes"], ["settings"], ["themes"]]);
});
