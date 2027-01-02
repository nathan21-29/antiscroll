import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const themes = await readFile(new URL("../shared/themes.js", import.meta.url), "utf8");
const editor = await readFile(new URL("../options/theme.js", import.meta.url), "utf8");
const background = await readFile(new URL("../preferences-background.js", import.meta.url), "utf8");

function harness({ deferSet = false } = {}) {
  let listener, messageListener, stored = { version: 1, activeId: "nocturne", custom: [] };
  let release, reject;
  const pending = deferSet ? new Promise((resolve, fail) => { release = resolve; reject = fail; }) : null;
  let document;
  class Element {
    constructor(tag) {
      this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {};
      this.listeners = {}; this.style = { values: {}, setProperty(k, v) { this.values[k] = v; } };
    }
    set textContent(value) { this.text = value; this.children = []; }
    get textContent() { return this.text || ""; }
    append(...children) {
      for (const child of children) { child.parent = this; this.children.push(child); }
    }
    replaceChildren(...children) { for (const child of this.children) child.parent = null; this.children = []; this.append(...children); }
    setAttribute(k, v) { this.attributes[k] = v; }
    removeAttribute(k) { delete this.attributes[k]; }
    getAttribute(k) { return this.attributes[k] ?? null; }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    get isConnected() { return this === document.documentElement || !!this.parent?.isConnected; }
    focus() { document.activeElement = this; }
    matches(selector) { return selector === 'input[type="text"]' && this.tag === "input" && this.type === "text"; }
    async fire(type, extra = {}) {
      const event = { target: this, stopped: false, prevented: false, ...extra,
        stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
      for (let item = this; item && !event.stopped; item = item.parent) {
        for (const fn of item.listeners[type] || []) await fn(event);
      }
      return event;
    }
  }
  document = { createElement: tag => new Element(tag), createTextNode: text => ({ text }),
    documentElement: new Element("html"), activeElement: null };
  const container = new Element("div"); document.documentElement.append(container);
  const browser = { runtime: { id: "test", getURL: path => `moz-extension://test/${path}`,
    onMessage: { addListener(fn) { messageListener = fn; } },
    sendMessage: message => messageListener(message, { id: "test", url: "moz-extension://test/options/index.html" }) },
    storage: { onChanged: { addListener(fn) { listener = fn; }, removeListener() { listener = null; } },
    local: { async get() { return { themes: stored }; }, async set(value) {
      if (pending) await pending;
      stored = value.themes; listener?.({ themes: { newValue: stored } }, "local");
    } } } };
  const context = vm.createContext({ document, browser, window: { confirm: () => true },
    crypto: { randomUUID: () => "test-id" } });
  vm.runInContext(themes, context); vm.runInContext(background, context); vm.runInContext(editor, context);
  const stop = context.AntiScrollThemeOptions.mount(container);
  function find(predicate, parent = container) {
    if (predicate(parent)) return parent;
    for (const child of parent.children || []) { const result = find(predicate, child); if (result) return result; }
  }
  const byText = text => find(el => el.textContent === text);
  const byKey = key => find(el => el.dataset?.themeFocus === key);
  return { document, container, find, byText, byKey, stop, release, reject, get stored() { return stored; },
    external(value) { stored = value; listener?.({ themes: { newValue: value } }, "local"); } };
}

test("editing remains local, handles keyboard and survives external theme changes", async () => {
  const h = harness();
  await h.byKey("edit-tide").fire("click");
  assert.equal(h.document.activeElement, h.byKey("name"));
  const name = h.byKey("name");
  name.value = "Ocean";
  const input = await name.fire("input");
  assert.equal(input.stopped, true);
  assert.equal((await name.fire("keydown", { key: "Enter" })).prevented, true);
  const picker = h.find(el => el.tag === "input" && el.type === "color");
  assert.equal((await picker.fire("keydown", { key: "Enter" })).prevented, false);
  h.external({ version: 1, activeId: "paper", custom: [] });
  assert.equal(h.byKey("name"), name);
  assert.equal(h.document.activeElement, name);
  assert.equal(h.document.documentElement.style.values["--as-bg"], "#f5f1e8");
  assert.equal(h.stored.activeId, "paper");
  await h.byText("Save and apply").fire("click");
  assert.equal(h.stored.activeId, "custom-test-id");
  assert.equal(h.stored.custom[0].name, "Ocean");
  assert.equal(h.stored.custom[0].colors.bg, "#08151d");
  assert.equal(h.document.activeElement, h.byKey("tab-custom"));
  h.stop();
});

test("pending saves lock the draft and failed writes retain it for correction", async () => {
  const h = harness({ deferSet: true });
  await h.byKey("edit-nocturne").fire("click");
  const name = h.byKey("name");
  name.value = "My palette";
  await name.fire("input");
  const editor = h.find(el => el.className === "theme-editor");
  const saving = h.byText("Save and apply").fire("click");
  assert.equal(editor.inert, true);
  assert.equal(editor.getAttribute("aria-busy"), "true");
  h.reject(new Error("Storage unavailable"));
  await saving;
  assert.equal(editor.inert, false);
  assert.equal(editor.getAttribute("aria-busy"), null);
  assert.equal(h.byKey("name"), name);
  assert.equal(name.value, "My palette");
  assert.equal(h.document.activeElement, h.byText("Save and apply"));
  assert.equal(h.stored.activeId, "nocturne");
  h.stop();
});

test("invalid hex prevents saving until corrected and cancel preserves storage", async () => {
  const h = harness();
  await h.byKey("edit-nocturne").fire("click");
  const hex = h.find(el => el.getAttribute?.("aria-label") === "Bg hex color");
  const save = h.byText("Save and apply");
  hex.value = "red"; await hex.fire("input");
  assert.equal(hex.getAttribute("aria-invalid"), "true");
  assert.equal(save.disabled, true);
  hex.value = "#123456"; await hex.fire("input");
  assert.equal(save.disabled, false);
  await h.byText("Cancel").fire("click");
  assert.equal(h.stored.activeId, "nocturne");
  assert.equal(h.stored.custom.length, 0);
  assert.equal(h.document.activeElement, h.byKey("tab-custom"));
  h.stop();
});
