import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import "../shared/themes.js";

const T = globalThis.AntiScrollThemes;

test("default and original presets cover every role and meet text contrast targets", () => {
  assert.equal(T.resolve().activeId, T.DEFAULT_ID);
  assert.deepEqual([...new Set(Object.values(T.groups).flat())].sort(), [...T.roles].sort());
  for (const preset of T.presets) {
    for (const role of T.roles) assert.match(preset.colors[role], /^#[0-9a-f]{6}$/);
    for (const [foreground, background, minimum] of [
      ["text", "bg", 4.5], ["mutedText", "panel", 4.5],
      ["text", "rail", 4.5], ["secondaryText", "rail", 4.5],
      ["onAccent", "accent", 4.5], ["typingError", "bg", 3], ["focus", "bg", 3],
    ]) assert.ok(T.contrast(preset.colors[foreground], preset.colors[background]) >= minimum, preset.id);
  }
});

test("custom records are bounded, stable, validated and migrate missing colors", () => {
  const raw = { version: 1, activeId: "custom-a", custom: [
    { id: "custom-a", name: "  Example  ", colors: { bg: "#AABBCC", text: "url(https://bad)" } },
    { id: "custom-a", name: "Duplicate" }, { id: "preset", name: "Invalid" },
    ...Array.from({ length: 40 }, (_, i) => ({ id: `custom-${i}`, name: `Palette ${i}` })),
  ] };
  const result = T.resolve(raw);
  assert.equal(result.custom.length, T.MAX_CUSTOM);
  assert.equal(result.custom[0].name, "Example");
  assert.equal(result.colors.bg, "#aabbcc");
  assert.equal(result.colors.text, T.defaults.text);
  assert.equal(result.colors.globe, T.defaults.globe);
  assert.equal(result.tokens["--as-bg"], "#aabbcc");
  assert.equal(T.resolve({ ...raw, version: 900 }).activeId, T.DEFAULT_ID);
  assert.equal(T.resolve({ ...raw, activeId: "deleted" }).activeId, T.DEFAULT_ID);
  assert.equal(T.hex("#123"), null);
  assert.equal(T.hex("red; background: url(x)"), null);
});

test("applying a palette only writes validated scoped tokens", () => {
  const values = new Map();
  T.apply({ style: { setProperty: (key, value) => values.set(key, value) } },
    { tokens: { "--unsafe": "url(x)" }, colors: { bg: "#ffffff", text: "bad" } });
  assert.equal(values.get("--as-bg"), "#ffffff");
  assert.equal(values.get("--as-text"), T.defaults.text);
  assert.equal(values.get("--as-color-scheme"), "light");
  assert.equal(values.has("--unsafe"), false);
});

test("storage changes win over a late initial read and unsubscribe stops updates", async () => {
  const source = await readFile(new URL("../shared/themes.js", import.meta.url), "utf8");
  let listener, complete;
  const browser = { storage: {
    onChanged: { addListener: fn => { listener = fn; }, removeListener: fn => { if (listener === fn) listener = null; } },
    local: { get: () => new Promise(resolve => { complete = resolve; }) },
  } };
  const context = vm.createContext({ browser });
  vm.runInContext(source, context);
  const seen = [];
  const stop = context.AntiScrollThemes.subscribe(theme => seen.push(theme.activeId));
  listener({ themes: { newValue: { version: 1, activeId: "tide" } } }, "local");
  complete({ themes: { version: 1, activeId: "paper" } });
  await Promise.resolve();
  assert.deepEqual(seen, ["nocturne", "tide"]);
  stop();
  assert.equal(listener, null);
});
