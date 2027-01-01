(() => {
  "use strict";

  const STORAGE_KEY = "themes";
  const VERSION = 1;
  const DEFAULT_ID = "nocturne";
  const MAX_CUSTOM = 20;
  const defaults = Object.freeze({
    bg: "#000000", rail: "#181615", panel: "#201d1c", raised: "#332f2e", input: "#252120",
    border: "#806e68", cardBorder: "#302a28", divider: "#393331", shadow: "#000000",
    text: "#f8f5f4", secondaryText: "#d0c1bd", mutedText: "#b9aaa6",
    accentText: "#f0d3c9", onAccent: "#1e100e", accent: "#f0d3c9",
    secondaryAccent: "#ae9992", hover: "#f8e3dd", pressed: "#e1b7aa",
    selected: "#332f2e", disabled: "#ae9992", focus: "#f0d3c9",
    glassPrimary: "#f0d3c9", glassSecondary: "#684846", glassHover: "#855753",
    glassPressed: "#7e514e", glassHighlight: "#ffffff", glassRim: "#f0d3c9", scrim: "#000000",
    typingUntyped: "#a5948e", typingCorrect: "#ffffff", typingError: "#bd4141",
    typingExtra: "#883434", typingCaret: "#f0d3c9", selection: "#684846",
    keyBg: "#343231", keyText: "#b9aaa6", keyBorder: "#4c4441", keyActive: "#f0d3c9", keyError: "#883434",
    positive: "#92c9a2", warning: "#f0c77e", error: "#ff9186", info: "#9bbfe7",
    timerFill: "#f0d3c9", timerTrack: "#50423e", globe: "#f0d3c9", ambient: "#f0d3c9",
    lavaShadow: "#444444", lavaMid: "#888888", lavaHighlight: "#ffffff", backdrop: "#000000",
    chartGrid: "#393331", chartMessaging: "#92c9a2", chartIntentional: "#9bbfe7", chartRecreational: "#f0c77e",
  });
  const roles = Object.freeze(Object.keys(defaults));
  const groups = Object.freeze({
    Foundation: ["bg", "rail", "panel", "raised", "input", "border", "cardBorder", "divider", "shadow"],
    Typography: ["text", "secondaryText", "mutedText", "accentText", "onAccent"],
    Interactions: ["accent", "secondaryAccent", "hover", "pressed", "selected", "disabled", "focus"],
    "Glass controls": ["glassPrimary", "glassSecondary", "glassHover", "glassPressed", "glassHighlight", "glassRim", "scrim"],
    Typing: ["typingUntyped", "typingCorrect", "typingError", "typingExtra", "typingCaret", "selection"],
    Keyboard: ["keyBg", "keyText", "keyBorder", "keyActive", "keyError"],
    Status: ["positive", "warning", "error", "info", "timerFill", "timerTrack"],
    Effects: ["globe", "ambient", "lavaShadow", "lavaMid", "lavaHighlight", "backdrop"],
    Dashboard: ["chartGrid", "chartMessaging", "chartIntentional", "chartRecreational"],
  });
  const hex = value => typeof value === "string" && /^#[\da-f]{6}$/i.test(value) ? value.toLowerCase() : null;
  function normalizeColors(value) {
    return Object.fromEntries(roles.map(role => [role, hex(value?.[role]) || defaults[role]]));
  }
  function palette(overrides) { return Object.freeze(normalizeColors({ ...defaults, ...overrides })); }
  const presets = Object.freeze([
    { id: DEFAULT_ID, name: "Nocturne", light: false, colors: defaults },
    { id: "tide", name: "Tide", light: false, colors: palette({ bg: "#08151d", rail: "#0b1d27", cardBorder: "#213c49", secondaryAccent: "#78a8b8", panel: "#102632", raised: "#183542", input: "#122c37", border: "#527989", divider: "#284553", text: "#edfaff", secondaryText: "#c0dce6", mutedText: "#9abac6", accent: "#91dbe9", accentText: "#91dbe9", onAccent: "#09212b", focus: "#91dbe9", hover: "#c0f0f7", pressed: "#65bacb", selected: "#224553", glassPrimary: "#91dbe9", glassSecondary: "#255564", glassHover: "#346a79", glassPressed: "#20505e", glassRim: "#91dbe9", typingUntyped: "#9abac6", typingCorrect: "#edfaff", typingError: "#ff9195", typingExtra: "#ad535b", typingCaret: "#91dbe9", keyBg: "#183542", keyText: "#c0dce6", keyBorder: "#527989", keyActive: "#91dbe9", keyError: "#ad535b", timerFill: "#91dbe9", timerTrack: "#284553", globe: "#91dbe9", ambient: "#91dbe9", lavaShadow: "#144053", lavaMid: "#28819b", lavaHighlight: "#9feafa", backdrop: "#08151d", chartGrid: "#284553" }) },
    { id: "orchard", name: "Orchard", light: false, colors: palette({ bg: "#101810", rail: "#172218", cardBorder: "#2e422f", secondaryAccent: "#9bb78a", panel: "#1c291e", raised: "#293a2a", input: "#18251a", border: "#627c61", divider: "#364a36", text: "#f0f7e9", secondaryText: "#d2e3cb", mutedText: "#a8bfa2", accent: "#c7e89c", accentText: "#c7e89c", onAccent: "#192411", focus: "#c7e89c", hover: "#e0f6bd", pressed: "#a4c978", selected: "#293a2a", glassPrimary: "#c7e89c", glassSecondary: "#415b39", glassHover: "#516f45", glassPressed: "#385132", glassRim: "#c7e89c", typingUntyped: "#a8bfa2", typingCorrect: "#f0f7e9", typingCaret: "#c7e89c", keyBg: "#293a2a", keyText: "#d2e3cb", keyBorder: "#627c61", keyActive: "#c7e89c", timerFill: "#c7e89c", timerTrack: "#364a36", globe: "#c7e89c", ambient: "#c7e89c", lavaShadow: "#344c2c", lavaMid: "#70935b", lavaHighlight: "#d9f3b7", backdrop: "#101810", chartGrid: "#364a36" }) },
    { id: "paper", name: "Paper", light: true, colors: palette({ bg: "#f5f1e8", rail: "#e9e1d2", cardBorder: "#d4c8b5", panel: "#fffaf0", raised: "#e8dfcf", input: "#fffcf5", border: "#786b58", divider: "#d4c8b5", shadow: "#463622", text: "#272016", secondaryText: "#453a2c", mutedText: "#605342", accent: "#77502c", accentText: "#70421e", onAccent: "#fffaf0", secondaryAccent: "#735b45", hover: "#63401e", pressed: "#4b3017", selected: "#e8dfcf", disabled: "#756957", focus: "#795020", glassPrimary: "#77502c", glassSecondary: "#dcc7aa", glassHover: "#c9af8e", glassPressed: "#b89a76", glassHighlight: "#ffffff", glassRim: "#77502c", scrim: "#f5f1e8", typingUntyped: "#665644", typingCorrect: "#272016", typingError: "#a52226", typingExtra: "#8d2629", typingCaret: "#77502c", selection: "#dcc7aa", keyBg: "#e8dfcf", keyText: "#453a2c", keyBorder: "#786b58", keyActive: "#77502c", keyError: "#a52226", positive: "#28623b", warning: "#805300", error: "#a52226", info: "#24557b", timerFill: "#77502c", timerTrack: "#d4c8b5", globe: "#77502c", ambient: "#77502c", lavaShadow: "#c8ae87", lavaMid: "#dbc8a9", lavaHighlight: "#fffaf0", backdrop: "#f5f1e8", chartGrid: "#d4c8b5", chartMessaging: "#28623b", chartIntentional: "#24557b", chartRecreational: "#805300" }) },
  ].map(Object.freeze));
  const tokenName = role => `--as-${role.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)}`;
  const applied = new WeakMap();
  const validId = id => typeof id === "string" && /^custom-[a-z0-9-]{1,48}$/.test(id);
  const validName = name => typeof name === "string" ? name.trim().slice(0, 40) : "";
  function resolve(raw) {
    if (raw?.version != null && raw.version !== VERSION) raw = null;
    const custom = [];
    const seen = new Set();
    if (Array.isArray(raw?.custom)) for (const item of raw.custom) {
      if (custom.length >= MAX_CUSTOM) break;
      const name = validName(item?.name);
      if (!validId(item?.id) || !name || seen.has(item.id)) continue;
      seen.add(item.id);
      custom.push({ id: item.id, name, colors: normalizeColors(item.colors) });
    }
    const selected = [...presets, ...custom].find(item => item.id === raw?.activeId) || presets[0];
    const colors = selected.colors;
    return { version: VERSION, activeId: selected.id, custom, colors,
      tokens: Object.fromEntries(roles.map(role => [tokenName(role), colors[role]])) };
  }
  function record(value) {
    const { version, activeId, custom } = resolve(value);
    return { version, activeId, custom };
  }
  function apply(element, value) {
    const resolved = value?.tokens ? value : resolve(value);
    const colors = normalizeColors(resolved.colors);
    const signature = roles.map(role => colors[role]).join("");
    if (applied.get(element) === signature) return resolved;
    for (const role of roles) element.style.setProperty(tokenName(role), colors[role]);
    element.style.setProperty("--as-color-scheme", contrast(colors.bg, "#ffffff") > contrast(colors.bg, "#000000") ? "dark" : "light");
    applied.set(element, signature);
    return resolved;
  }
  function subscribe(callback) {
    const storage = globalThis.browser?.storage;
    let live = true, changed = false;
    const listener = (changes, area) => {
      if (area !== "local" || !Object.hasOwn(changes, STORAGE_KEY)) return;
      changed = true;
      if (live) callback(resolve(changes[STORAGE_KEY].newValue));
    };
    callback(resolve());
    let listening = false;
    try {
      if (storage?.onChanged && storage?.local) {
        storage.onChanged.addListener(listener);
        listening = true;
        Promise.resolve(storage.local.get(STORAGE_KEY)).then(result => {
          if (live && !changed) callback(resolve(result?.[STORAGE_KEY]));
        }).catch(() => {});
      }
    } catch {
      // A disabled or reloading extension retains the safe default palette.
    }
    return () => {
      live = false;
      if (listening) try { storage.onChanged.removeListener(listener); } catch {}
    };
  }
  function contrast(a, b) {
    function luminance(color) {
      const valid = hex(color);
      if (!valid) return 0;
      const [r, g, b] = [1, 3, 5].map(i => parseInt(valid.slice(i, i + 2), 16) / 255)
        .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
      return .2126 * r + .7152 * g + .0722 * b;
    }
    const x = luminance(a), y = luminance(b);
    return (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
  }
  globalThis.AntiScrollThemes = Object.freeze({ STORAGE_KEY, VERSION, DEFAULT_ID, MAX_CUSTOM,
    defaults, roles, groups, presets, hex, validId, validName, normalizeColors, resolve, record,
    tokenName, apply, subscribe, contrast });
})();
