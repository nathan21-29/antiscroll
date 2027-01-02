import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import vm from "node:vm";

const themes = await readFile(new URL("../shared/themes.js", import.meta.url), "utf8");
const background = await readFile(new URL("../preferences-background.js", import.meta.url), "utf8");

function harness(initial) {
  let stored = structuredClone(initial), handler, writes = 0, reads = 0, beforeWrite = null;
  const page = "moz-extension://test/options/index.html";
  const browser = { runtime: { id: "test", getURL: path => `moz-extension://test/${path}`,
    onMessage: { addListener(fn) { handler = fn; } } },
    storage: { local: {
      async get() { reads++; return { themes: structuredClone(stored) }; },
      async set(value) { writes++; if (beforeWrite) await beforeWrite(); stored = structuredClone(value.themes); },
    } } };
  const context = vm.createContext({ browser, crypto: { randomUUID } });
  vm.runInContext(themes, context); vm.runInContext(background, context);
  const send = (operation, sender = { id: "test", url: page }) =>
    handler({ type: "antiscroll:theme-update", operation }, sender);
  return { send, page, defaults: structuredClone(context.AntiScrollThemes.defaults),
    get stored() { return stored; }, get reads() { return reads; }, get writes() { return writes; },
    intercept(fn) { beforeWrite = fn; } };
}

test("theme updates are restricted to the options page and validate all input", async () => {
  const h = harness();
  assert.equal(h.send({ type: "apply", id: "paper" }, { id: "test", url: "https://www.instagram.com/" }), undefined);
  assert.equal(h.send({ type: "apply", id: "paper" }, { id: "other", url: h.page }), undefined);
  assert.equal(h.reads, 0);
  for (const operation of [
    { type: "save", id: null, name: "", colors: h.defaults },
    { type: "save", id: null, name: "Bad", colors: { ...h.defaults, bg: "url(x)" } },
    { type: "delete", id: "paper" },
    { type: "apply", id: "missing" },
  ]) assert.equal((await h.send(operation)).ok, false);
  assert.equal(h.writes, 0);
});

test("concurrent saves serialize read-modify-write and retain both palettes", async () => {
  const h = harness();
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  h.intercept(() => wait);
  const first = h.send({ type: "save", id: null, name: "First", colors: h.defaults });
  const second = h.send({ type: "save", id: null, name: "Second", colors: h.defaults });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.reads, 1);
  release();
  assert.equal((await first).ok, true);
  assert.equal((await second).ok, true);
  assert.deepEqual(h.stored.custom.map(item => item.name), ["First", "Second"]);
  assert.equal(h.stored.activeId, h.stored.custom[1].id);
  const deleted = await h.send({ type: "delete", id: h.stored.activeId });
  assert.equal(deleted.ok, true);
  assert.equal(h.stored.activeId, "nocturne");
  assert.equal(h.stored.custom.length, 1);
});

test("storage failures do not poison the queue or overwrite newer formats", async () => {
  const h = harness({ version: 99, activeId: "future", custom: [] });
  assert.equal((await h.send({ type: "apply", id: "paper" })).ok, false);
  assert.equal(h.stored.version, 99);
  assert.equal(h.writes, 0);
  const other = harness({ version: 1, activeId: "nocturne", custom: [] });
  other.intercept(() => { throw Error("disk unavailable"); });
  assert.equal((await other.send({ type: "apply", id: "paper" })).ok, false);
  assert.equal(other.stored.activeId, "nocturne");
  other.intercept(null);
  assert.equal((await other.send({ type: "apply", id: "tide" })).ok, true);
  assert.equal(other.stored.activeId, "tide");
});

test("editing preserves order and rejects a palette deleted in another tab", async () => {
  const h = harness();
  await h.send({ type: "save", id: null, name: "First", colors: h.defaults });
  await h.send({ type: "save", id: null, name: "Second", colors: h.defaults });
  const id = h.stored.custom[0].id;
  const base = JSON.stringify({ name: h.stored.custom[0].name, colors: h.stored.custom[0].colors });
  assert.equal((await h.send({ type: "save", id, name: "Renamed", colors: h.defaults, base })).ok, true);
  assert.equal((await h.send({ type: "save", id, name: "Stale", colors: h.defaults, base })).ok, false);
  assert.deepEqual(h.stored.custom.map(item => item.name), ["Renamed", "Second"]);
  await h.send({ type: "delete", id });
  assert.equal((await h.send({ type: "save", id, name: "Stale", colors: h.defaults })).ok, false);
  assert.deepEqual(h.stored.custom.map(item => item.name), ["Second"]);
});
