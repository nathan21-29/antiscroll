import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import "../shared/settings.js";
import "../shared/themes.js";
import "../shared/profile.js";

const P = globalThis.AntiScrollProfile;
const S = globalThis.AntiScrollSettings;
const T = globalThis.AntiScrollThemes;
const base = () => ({
  version: 1,
  settings: structuredClone(S.defaults),
  themes: T.record(),
});

test("round-trips every setting and full custom palettes", () => {
  const profile = base();
  Object.assign(profile.settings, {
    graceSeconds: 1, waitSeconds: 3600, wordCount: 100, browseSeconds: 42,
    diagnostics: true, youtubeEnabled: false, youtubeBrowseSeconds: 80,
    youtubeDailySeconds: 86400, usageEnabled: false, usageRetentionDays: 7,
    frictionEnabled: false, cooldownEnabled: true, cooldownMinutes: [1, 80, 180],
    cooldownResetMinutes: 1440, challengeMode: "planning", pauseSeconds: 6,
    frictionLevels: [
      { wordCount: 10, waitSeconds: 1 }, { wordCount: 15, waitSeconds: 2 },
      { wordCount: 25, waitSeconds: 3 }, { wordCount: 50, waitSeconds: 3600 },
    ],
  });
  profile.themes = T.record({ version: 1, activeId: "custom-a", custom: [
    { id: "custom-a", name: 'Café: "Night" #1', colors: { bg: "#ABCDEF" } },
    { id: "custom-b", name: "O'Brien \\ ☀", colors: { text: "#123456" } },
  ] });
  const yaml = P.encode(profile.settings, profile.themes);
  assert.match(yaml, /^version: 1\nsettings:\n/);
  assert.match(yaml, /bg: "#abcdef"/);
  assert.deepEqual(P.decode(yaml), profile);
  assert.deepEqual(P.validate(profile), profile);
});

test("supports comments, quoted keys, single quotes, compact mappings and default colors", () => {
  const yaml = P.encode(S.defaults, T.record()).replace(
    "themes:\n  version: 1\n  activeId: \"nocturne\"\n  custom: []",
    `themes: # appearance
  "version": 1
  activeId: 'custom-sample'
  custom:
    - id: custom-sample
      name: 'O''Brien #1' # comment
      colors:
        bg: '#ABCDEF'`);
  const profile = P.decode("\uFEFF# profile\r\n" + yaml.replaceAll("\n", "\r\n"));
  assert.equal(profile.themes.activeId, "custom-sample");
  assert.equal(profile.themes.custom[0].name, "O'Brien #1");
  assert.equal(profile.themes.custom[0].colors.bg, "#abcdef");
  assert.equal(profile.themes.custom[0].colors.text, T.defaults.text);
});

test("rejects invalid schema and settings without silently normalizing", () => {
  const changes = [
    p => { p.version = 2; }, p => { p.extra = true; },
    p => { delete p.settings.graceSeconds; },
    p => { p.settings.graceSeconds = 0; },
    p => { p.settings.wordCount = "15"; },
    p => { p.settings.youtubeDailySeconds = 86401; },
    p => { p.settings.cooldownMinutes = [10, 5, 20]; },
    p => { p.settings.frictionLevels[1].extra = 1; },
    p => { p.settings.frictionLevels[1].waitSeconds = 1; },
    p => { p.settings.challengeMode = "other"; },
    p => { p.themes.version = 2; },
    p => { p.themes.activeId = "missing"; },
    p => { p.themes.custom = [{ id: "monokai", name: "Bad", colors: {} }]; },
    p => { p.themes.custom = [{ id: "custom-x", name: "Bad", colors: { bg: "red" } }]; },
    p => { p.themes.custom = [{ id: "custom-x", name: "Bad", colors: { unknown: "#abcdef" } }]; },
    p => { p.themes.custom = [{ id: "custom-x", name: "Bad", colors: {} },
      { id: "custom-x", name: "Duplicate", colors: {} }]; },
    p => { p.themes.custom = [{ id: "custom-x", name: "  ", colors: {} }]; },
    p => { p.themes.custom = Array.from({ length: T.MAX_CUSTOM + 1 },
      (_, i) => ({ id: `custom-${i}`, name: "Theme", colors: {} })); },
  ];
  for (const change of changes) {
    const profile = base();
    change(profile);
    assert.throws(() => P.validate(profile), /Invalid profile/);
  }
});

test("rejects unsafe or malformed YAML and duplicate keys", () => {
  const valid = P.encode(S.defaults, T.record());
  for (const input of [
    "", "version: 1\nversion: 1\n", "version: &a 1\n", "version: *a\n",
    "version: !!str 1\n", "%YAML 1.2\n---\n", "version: |\n  text\n",
    "version: [1, 2]\n", "version: {x: 1}\n", "__proto__: {}\n",
    "constructor: {}\n", "version:\n\t1\n", "version:\n   x: 1\n",
    'version: "unterminated\n', "version: 9007199254740992\n",
    valid.replace("  graceSeconds: 180", "  graceSeconds: 180\n  graceSeconds: 180"),
    valid + "---\n", valid.replace("  wordCount: 15", "  wordCount: !custom 15"),
  ]) assert.throws(() => P.decode(input), /Invalid profile/, input.slice(0, 60));
  assert.equal({}.polluted, undefined);
});

test("enforces UTF-8 byte bounds", () => {
  assert.throws(() => P.decode("x".repeat(P.MAX_FILE_BYTES + 1)), /too large/);
  assert.throws(() => P.decode("#" + "é".repeat(P.MAX_FILE_BYTES / 2)), /too large/);
  assert.throws(() => P.decode(null), /too large/);
});

test("export does not silently replace an unsupported stored theme version", () => {
  assert.throws(() => P.encode(S.defaults, { version: 99, activeId: "future" }), /unsupported theme version/);
});

test("accepts plain cross-realm records and preserves escaped theme names", () => {
  const profile = base();
  profile.themes = T.record({ version: 1, activeId: "custom-control", custom: [
    { id: "custom-control", name: 'Line\nTwo\t"quoted" \\ end', colors: {} },
  ] });
  const foreign = vm.runInNewContext("JSON.parse(json)", { json: JSON.stringify(profile) });
  assert.deepEqual(P.validate(foreign), profile);
  assert.deepEqual(P.decode(P.encode(foreign.settings, foreign.themes)), profile);
  class NotARecord { constructor() { Object.assign(this, profile); } }
  assert.throws(() => P.validate(new NotARecord()), /Invalid profile/);
  const polluted = JSON.parse(JSON.stringify(profile).replace('"version":1', '"__proto__":{},"version":1'));
  assert.throws(() => P.validate(polluted), /Invalid profile/);
});
