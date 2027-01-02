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

test("bliss+ preserves the original default and expanded presets are selectable with readable colors", () => {
  const original = T.presets.find(preset => preset.name === "bliss+");
  assert.equal(original.id, "nocturne");
  assert.equal(T.resolve({ version: 1, activeId: "nocturne" }).colors, T.defaults);
  assert.equal(original.colors.bg, "#000000");
  assert.equal(original.colors.accent, "#f0d3c9");
  assert.equal(original.colors.lavaHighlight, "#ffffff");

  const expanded = [
    ["monokai", "Monokai"], ["one-dark-pro", "One Dark Pro"], ["gmk-olivia", "GMK Olivia"],
    ["gmk-wob", "GMK WoB"], ["gmk-darling", "GMK Darling"], ["gmk-botanical", "GMK Botanical"],
    ["gmk-modern-dolch", "GMK Modern Dolch"], ["gmk-8008", "GMK 8008"],
    ["green-plum", "Green Plum"], ["amber-toast", "Amber Toast"], ["strawberry-jam", "Strawberry Jam"],
    ["fig-and-clay", "Fig & Clay"], ["moon-jelly", "Moon Jelly"], ["blue-current", "Blue Current"],
    ["violet-jelly", "Violet Jelly"], ["glasswater", "Glasswater"], ["deep-sea", "Deep Sea"],
  ];
  const pairs = [
    ["text", "panel", 4.5], ["text", "input", 4.5], ["secondaryText", "panel", 4.5],
    ["mutedText", "bg", 4.5], ["accentText", "bg", 4.5], ["accent", "rail", 4.5],
    ["accent", "selected", 4.5], ["onAccent", "glassPrimary", 4.5], ["onAccent", "hover", 4.5],
    ["onAccent", "pressed", 4.5], ["typingUntyped", "bg", 4.5], ["typingCorrect", "bg", 4.5],
    ["typingExtra", "bg", 3], ["keyText", "keyBg", 4.5], ["onAccent", "keyActive", 4.5],
    ["typingCorrect", "keyError", 4.5], ["timerFill", "timerTrack", 3], ["timerFill", "panel", 4.5],
    ["positive", "panel", 4.5], ["warning", "panel", 4.5], ["error", "panel", 4.5], ["info", "panel", 4.5],
    ["chartMessaging", "panel", 3], ["chartIntentional", "panel", 3], ["chartRecreational", "panel", 3],
  ];
  for (const [id, name] of expanded) {
    const preset = T.presets.find(item => item.id === id);
    assert.equal(preset?.name, name);
    const state = T.resolve({ version: 1, activeId: id });
    assert.equal(state.activeId, id);
    assert.deepEqual(T.record(state), { version: 1, activeId: id, custom: [] });
    for (const [foreground, background, minimum] of pairs) {
      assert.ok(T.contrast(state.colors[foreground], state.colors[background]) >= minimum,
        `${name}: ${foreground} / ${background}`);
    }
    const values = new Map();
    T.apply({ style: { setProperty: (key, value) => values.set(key, value) } }, state);
    for (const role of T.roles) assert.equal(values.get(T.tokenName(role)), preset.colors[role]);
    assert.equal(values.get("--as-color-scheme"), preset.light ? "light" : "dark");
  }
});

test("photographic palettes retain all five sampled swatches and each preset has a collection", () => {
  const references = {
    "green-plum": ["#698936", "#565a37", "#192825", "#3a4630", "#a1977e"],
    "amber-toast": ["#8d4922", "#b77b45", "#15292a", "#40484a", "#bb9f8a"],
    "strawberry-jam": ["#9f2317", "#9f5548", "#353f40", "#162626", "#922e1e"],
    "fig-and-clay": ["#703030", "#482a28", "#83493e", "#3f3830", "#977d66"],
    "moon-jelly": ["#375289", "#042035", "#142e51", "#848cbd", "#15334f"],
    "blue-current": ["#04516b", "#053450", "#052234", "#275869", "#648b9c"],
    "violet-jelly": ["#7681b7", "#1b2469", "#25338b", "#181c4b", "#455a91"],
    "glasswater": ["#407470", "#0f5451", "#3c5c67", "#162d35", "#124348"],
    "deep-sea": ["#73a1d2", "#024387", "#06151c", "#012346", "#013066"],
  };
  const categoryCounts = new Map();
  for (const preset of T.presets) {
    assert.ok(preset.category);
    categoryCounts.set(preset.category, (categoryCounts.get(preset.category) || 0) + 1);
    if (!Object.hasOwn(references, preset.id)) continue;
    assert.deepEqual(preset.swatches, references[preset.id]);
    for (const color of preset.swatches) assert.ok(Object.values(preset.colors).includes(color), preset.id);
  }
  assert.deepEqual([...categoryCounts], [
    ["AntiScroll originals", 4], ["Code editors", 2], ["Keycap sets", 6],
    ["Everyday life · Earth & warmth", 4], ["Everyday life · Aquatic", 5],
  ]);
  assert.equal(new Set(T.presets.map(preset => preset.id)).size, T.presets.length);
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
