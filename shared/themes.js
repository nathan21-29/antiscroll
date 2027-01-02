(() => {
  "use strict";

  const STORAGE_KEY = "themes";
  const VERSION = 1;
  const DEFAULT_ID = "nocturne"; // Stable storage ID for bliss+.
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

  // Photo references supply the foundation and effect colors. The shared dark
  // role mapping keeps brighter, related colors for readable text and controls.
  function photoPalette({
    bg, rail, panel, raised, input, border, divider,
    text, secondaryText, mutedText, accent, secondaryAccent, hover, pressed,
    glassSecondary, glassHover, glassPressed, lavaShadow, lavaMid, lavaHighlight,
    positive, warning, error, info, keyError,
  }) {
    return palette({
      bg, rail, panel, raised, input, border, cardBorder: divider, divider, shadow: bg,
      text, secondaryText, mutedText, accentText: accent, onAccent: bg, accent,
      secondaryAccent, hover, pressed, selected: raised, disabled: mutedText, focus: accent,
      glassPrimary: accent, glassSecondary, glassHover, glassPressed,
      glassHighlight: text, glassRim: accent, scrim: bg,
      typingUntyped: mutedText, typingCorrect: text, typingError: error,
      typingExtra: error, typingCaret: accent, selection: raised,
      keyBg: raised, keyText: text, keyBorder: border, keyActive: accent, keyError,
      positive, warning, error, info, timerFill: accent, timerTrack: raised,
      globe: accent, ambient: secondaryAccent, lavaShadow, lavaMid, lavaHighlight, backdrop: bg,
      chartGrid: divider, chartMessaging: positive, chartIntentional: info, chartRecreational: warning,
    });
  }

  const presets = Object.freeze([
    { id: DEFAULT_ID, name: "bliss+", category: "AntiScroll originals", light: false, colors: defaults },
    { id: "monokai", name: "Monokai", category: "Code editors", light: false, colors: palette({
      bg: "#272822", rail: "#1e1f1c", panel: "#30312a", raised: "#3e3d32", input: "#252620",
      border: "#777767", cardBorder: "#434439", divider: "#494a40", shadow: "#10110d",
      text: "#f8f8f2", secondaryText: "#e4e2d4", mutedText: "#c0bdab",
      accentText: "#a6e22e", onAccent: "#191d10", accent: "#a6e22e",
      secondaryAccent: "#f92672", hover: "#c3ef65", pressed: "#92ca23", selected: "#3e3d32",
      disabled: "#b6b3a1", focus: "#a6e22e",
      glassPrimary: "#a6e22e", glassSecondary: "#414d24", glassHover: "#4c5b2b",
      glassPressed: "#39481d", glassHighlight: "#f8f8f2", glassRim: "#a6e22e", scrim: "#272822",
      typingUntyped: "#b6b3a1", typingCorrect: "#a6e22e", typingError: "#ff679d",
      typingExtra: "#ff679d", typingCaret: "#e6db74", selection: "#49483e",
      keyBg: "#3e3d32", keyText: "#f8f8f2", keyBorder: "#717266", keyActive: "#a6e22e", keyError: "#591b36",
      positive: "#a6e22e", warning: "#e6db74", error: "#ff679d", info: "#66d9ef",
      timerFill: "#a6e22e", timerTrack: "#49483e", globe: "#a6e22e", ambient: "#e6db74",
      lavaShadow: "#35421c", lavaMid: "#718d35", lavaHighlight: "#a6e22e", backdrop: "#272822",
      chartGrid: "#494a40", chartMessaging: "#a6e22e", chartIntentional: "#66d9ef", chartRecreational: "#f92672",
    }) },
    { id: "one-dark-pro", name: "One Dark Pro", category: "Code editors", light: false, colors: palette({
      bg: "#282c34", rail: "#21252b", panel: "#2c313a", raised: "#3e4451", input: "#242830",
      border: "#707887", cardBorder: "#3e4451", divider: "#424956", shadow: "#17191e",
      text: "#e4e7ed", secondaryText: "#c8ccd4", mutedText: "#abb2bf",
      accentText: "#61afef", onAccent: "#151b24", accent: "#61afef",
      secondaryAccent: "#c678dd", hover: "#91c9f7", pressed: "#61a9e7", selected: "#353b45",
      disabled: "#a0a9b8", focus: "#61afef",
      glassPrimary: "#61afef", glassSecondary: "#314b66", glassHover: "#396084",
      glassPressed: "#294763", glassHighlight: "#e4e7ed", glassRim: "#61afef", scrim: "#282c34",
      typingUntyped: "#abb2bf", typingCorrect: "#98c379", typingError: "#e06c75",
      typingExtra: "#e06c75", typingCaret: "#61afef", selection: "#3e4451",
      keyBg: "#3e4451", keyText: "#c8ccd4", keyBorder: "#707887", keyActive: "#61afef", keyError: "#4f2833",
      positive: "#98c379", warning: "#e5c07b", error: "#f0838c", info: "#56b6c2",
      timerFill: "#61afef", timerTrack: "#3e4451", globe: "#61afef", ambient: "#c678dd",
      lavaShadow: "#283e59", lavaMid: "#426c94", lavaHighlight: "#61afef", backdrop: "#282c34",
      chartGrid: "#424956", chartMessaging: "#98c379", chartIntentional: "#61afef", chartRecreational: "#c678dd",
    }) },
    { id: "gmk-olivia", name: "GMK Olivia", category: "Keycap sets", light: true, colors: palette({
      bg: "#f4ede9", rail: "#e8d4cb", panel: "#fffaf5", raised: "#eddfd8", input: "#fffaf7",
      border: "#907773", cardBorder: "#decbc4", divider: "#e1d1ca", shadow: "#f3e8e0",
      text: "#302526", secondaryText: "#503d3e", mutedText: "#725859",
      accentText: "#7c3e4b", onAccent: "#fff6f0", accent: "#74313c",
      secondaryAccent: "#e9b9ad", hover: "#622633", pressed: "#511d29", selected: "#efd9d1",
      disabled: "#806766", focus: "#8c4052",
      glassPrimary: "#501c29", glassSecondary: "#e9b9ad", glassHover: "#e5b1a5",
      glassPressed: "#dca395", glassHighlight: "#fffaf5", glassRim: "#9a5d60", scrim: "#f4ede9",
      typingUntyped: "#795e5e", typingCorrect: "#302526", typingError: "#a62745",
      typingExtra: "#a62745", typingCaret: "#74313c", selection: "#e9b9ad",
      keyBg: "#332b2c", keyText: "#f4ddd4", keyBorder: "#514042", keyActive: "#74313c", keyError: "#efb3be",
      positive: "#38694c", warning: "#805019", error: "#a62745", info: "#425f82",
      timerFill: "#74313c", timerTrack: "#decbc4", globe: "#99616a", ambient: "#c68b82",
      lavaShadow: "#bb7b78", lavaMid: "#e5b1a5", lavaHighlight: "#f5d7ca", backdrop: "#f4ede9",
      chartGrid: "#e1d1ca", chartMessaging: "#38694c", chartIntentional: "#425f82", chartRecreational: "#9a5360",
    }) },
    { id: "gmk-wob", name: "GMK WoB", category: "Keycap sets", light: false, colors: palette({
      bg: "#121212", rail: "#1a1a1a", panel: "#202020", raised: "#303030", input: "#181818",
      border: "#777777", cardBorder: "#373737", divider: "#383838", shadow: "#000000",
      text: "#f5f5f5", secondaryText: "#d9d9d9", mutedText: "#bfbfbf",
      accentText: "#f5f5f5", onAccent: "#121212", accent: "#f5f5f5",
      secondaryAccent: "#a6a6a6", hover: "#ffffff", pressed: "#d4d4d4", selected: "#333333",
      disabled: "#a6a6a6", focus: "#f5f5f5",
      glassPrimary: "#f5f5f5", glassSecondary: "#383838", glassHover: "#505050",
      glassPressed: "#414141", glassHighlight: "#ffffff", glassRim: "#f5f5f5", scrim: "#121212",
      typingUntyped: "#a6a6a6", typingCorrect: "#ffffff", typingError: "#ff8c95",
      typingExtra: "#ff8c95", typingCaret: "#ffffff", selection: "#404040",
      keyBg: "#202020", keyText: "#f5f5f5", keyBorder: "#626262", keyActive: "#f5f5f5", keyError: "#76313a",
      positive: "#a9d8bb", warning: "#e6c58a", error: "#ff8c95", info: "#adcce9",
      timerFill: "#f5f5f5", timerTrack: "#404040", globe: "#f5f5f5", ambient: "#bfbfbf",
      lavaShadow: "#404040", lavaMid: "#888888", lavaHighlight: "#f5f5f5", backdrop: "#121212",
      chartGrid: "#383838", chartMessaging: "#f5f5f5", chartIntentional: "#a6a6a6", chartRecreational: "#767676",
    }) },
    { id: "gmk-darling", name: "GMK Darling", category: "Keycap sets", light: true, colors: palette({
      bg: "#f8e7eb", rail: "#f0d1da", panel: "#fff3f6", raised: "#f4dce3", input: "#fff7f9",
      border: "#aa7683", cardBorder: "#e4bcc8", divider: "#e4c7d0", shadow: "#f8e3e9",
      text: "#60142a", secondaryText: "#791d36", mutedText: "#874353",
      accentText: "#991635", onAccent: "#fff3f6", accent: "#88132e",
      secondaryAccent: "#e995ad", hover: "#721029", pressed: "#631020", selected: "#efc9d5",
      disabled: "#986172", focus: "#941937",
      glassPrimary: "#6e0d24", glassSecondary: "#edb5c4", glassHover: "#eba5b6",
      glassPressed: "#e79bad", glassHighlight: "#fff8fa", glassRim: "#b83953", scrim: "#f8e7eb",
      typingUntyped: "#8a4658", typingCorrect: "#60142a", typingError: "#b71b3d",
      typingExtra: "#b71b3d", typingCaret: "#88132e", selection: "#efc9d5",
      keyBg: "#971a34", keyText: "#ffe6ed", keyBorder: "#741126", keyActive: "#88132e", keyError: "#f29caf",
      positive: "#28664c", warning: "#825016", error: "#b71b3d", info: "#375e87",
      timerFill: "#88132e", timerTrack: "#e4bcc8", globe: "#aa2343", ambient: "#c76580",
      lavaShadow: "#ba3755", lavaMid: "#e1849e", lavaHighlight: "#f4bdcd", backdrop: "#f8e7eb",
      chartGrid: "#e4c7d0", chartMessaging: "#28664c", chartIntentional: "#375e87", chartRecreational: "#b71b3d",
    }) },
    { id: "gmk-botanical", name: "GMK Botanical", category: "Keycap sets", light: true, colors: palette({
      bg: "#edf0e6", rail: "#dce4d9", panel: "#f8f9f2", raised: "#e1e8dc", input: "#fcfcf7",
      border: "#748c7e", cardBorder: "#cdd8c8", divider: "#cbd8cd", shadow: "#e6ece0",
      text: "#203c32", secondaryText: "#3b5348", mutedText: "#526b5c",
      accentText: "#255940", onAccent: "#f3f8ee", accent: "#24543f",
      secondaryAccent: "#9fb8a2", hover: "#1c4735", pressed: "#163c2c", selected: "#dbe6d6",
      disabled: "#647c6b", focus: "#255940",
      glassPrimary: "#173b2b", glassSecondary: "#b5cbb3", glassHover: "#a2bea4",
      glassPressed: "#95b397", glassHighlight: "#fafcf6", glassRim: "#4e8268", scrim: "#edf0e6",
      typingUntyped: "#526b5c", typingCorrect: "#203c32", typingError: "#a12f43",
      typingExtra: "#a12f43", typingCaret: "#255940", selection: "#c9dcc5",
      keyBg: "#315d4e", keyText: "#edf0e6", keyBorder: "#25493b", keyActive: "#24543f", keyError: "#eebcc4",
      positive: "#28664c", warning: "#80591d", error: "#a12f43", info: "#315f82",
      timerFill: "#24543f", timerTrack: "#cdd8c8", globe: "#437d64", ambient: "#769d83",
      lavaShadow: "#5a8b71", lavaMid: "#9abca1", lavaHighlight: "#cddfcb", backdrop: "#edf0e6",
      chartGrid: "#cbd8cd", chartMessaging: "#28664c", chartIntentional: "#315f82", chartRecreational: "#80591d",
    }) },
    { id: "gmk-modern-dolch", name: "GMK Modern Dolch", category: "Keycap sets", light: false, colors: palette({
      bg: "#303638", rail: "#24292b", panel: "#383f41", raised: "#485052", input: "#2c3234",
      border: "#7e898c", cardBorder: "#4a5355", divider: "#4e585a", shadow: "#15191a",
      text: "#ecede8", secondaryText: "#d3d8d7", mutedText: "#b8c1bf",
      accentText: "#8ed2c3", onAccent: "#152522", accent: "#8ed2c3",
      secondaryAccent: "#ef9e96", hover: "#b0e4d8", pressed: "#76bdb0", selected: "#485456",
      disabled: "#a9b4b3", focus: "#8ed2c3",
      glassPrimary: "#8ed2c3", glassSecondary: "#3d5a55", glassHover: "#487067",
      glassPressed: "#344f49", glassHighlight: "#ecede8", glassRim: "#8ed2c3", scrim: "#303638",
      typingUntyped: "#b8c1bf", typingCorrect: "#ecede8", typingError: "#ef9e96",
      typingExtra: "#ef9e96", typingCaret: "#8ed2c3", selection: "#485456",
      keyBg: "#535c5e", keyText: "#ecede8", keyBorder: "#7e898c", keyActive: "#8ed2c3", keyError: "#753e40",
      positive: "#a4d5ad", warning: "#e6c48d", error: "#ef9e96", info: "#a1c9e7",
      timerFill: "#8ed2c3", timerTrack: "#485456", globe: "#8ed2c3", ambient: "#ef9e96",
      lavaShadow: "#375852", lavaMid: "#538b82", lavaHighlight: "#8ed2c3", backdrop: "#303638",
      chartGrid: "#4e585a", chartMessaging: "#8ed2c3", chartIntentional: "#a1c9e7", chartRecreational: "#ef9e96",
    }) },
    { id: "gmk-8008", name: "GMK 8008", category: "Keycap sets", light: false, colors: palette({
      bg: "#2b3543", rail: "#222b36", panel: "#343f4e", raised: "#414e5f", input: "#293340",
      border: "#79879a", cardBorder: "#455264", divider: "#4a5769", shadow: "#161e29",
      text: "#e9edf4", secondaryText: "#d0dbea", mutedText: "#b5c2d3",
      accentText: "#ff9ab9", onAccent: "#271724", accent: "#ff9ab9",
      secondaryAccent: "#9bacc2", hover: "#ffbdd2", pressed: "#f585a9", selected: "#3b4354",
      disabled: "#a9b7c8", focus: "#ff9ab9",
      glassPrimary: "#ff9ab9", glassSecondary: "#613b57", glassHover: "#794768",
      glassPressed: "#54334d", glassHighlight: "#f9eaf2", glassRim: "#ff9ab9", scrim: "#2b3543",
      typingUntyped: "#b5c2d3", typingCorrect: "#e9edf4", typingError: "#ff9295",
      typingExtra: "#ff9295", typingCaret: "#ff9ab9", selection: "#454b60",
      keyBg: "#414e5f", keyText: "#e9edf4", keyBorder: "#79879a", keyActive: "#ff9ab9", keyError: "#772f47",
      positive: "#9bd1ac", warning: "#edcc8e", error: "#ff9295", info: "#a5c7ef",
      timerFill: "#ff9ab9", timerTrack: "#4a5769", globe: "#ff9ab9", ambient: "#9bacc2",
      lavaShadow: "#55334e", lavaMid: "#b04d75", lavaHighlight: "#ff8aaf", backdrop: "#2b3543",
      chartGrid: "#4a5769", chartMessaging: "#9bd1ac", chartIntentional: "#a5c7ef", chartRecreational: "#ff9ab9",
    }) },
    { id: "tide", name: "Tide", category: "AntiScroll originals", light: false, colors: palette({ bg: "#08151d", rail: "#0b1d27", cardBorder: "#213c49", secondaryAccent: "#78a8b8", panel: "#102632", raised: "#183542", input: "#122c37", border: "#527989", divider: "#284553", text: "#edfaff", secondaryText: "#c0dce6", mutedText: "#9abac6", accent: "#91dbe9", accentText: "#91dbe9", onAccent: "#09212b", focus: "#91dbe9", hover: "#c0f0f7", pressed: "#65bacb", selected: "#224553", glassPrimary: "#91dbe9", glassSecondary: "#255564", glassHover: "#346a79", glassPressed: "#20505e", glassRim: "#91dbe9", typingUntyped: "#9abac6", typingCorrect: "#edfaff", typingError: "#ff9195", typingExtra: "#ad535b", typingCaret: "#91dbe9", keyBg: "#183542", keyText: "#c0dce6", keyBorder: "#527989", keyActive: "#91dbe9", keyError: "#ad535b", timerFill: "#91dbe9", timerTrack: "#284553", globe: "#91dbe9", ambient: "#91dbe9", lavaShadow: "#144053", lavaMid: "#28819b", lavaHighlight: "#9feafa", backdrop: "#08151d", chartGrid: "#284553" }) },
    { id: "orchard", name: "Orchard", category: "AntiScroll originals", light: false, colors: palette({ bg: "#101810", rail: "#172218", cardBorder: "#2e422f", secondaryAccent: "#9bb78a", panel: "#1c291e", raised: "#293a2a", input: "#18251a", border: "#627c61", divider: "#364a36", text: "#f0f7e9", secondaryText: "#d2e3cb", mutedText: "#a8bfa2", accent: "#c7e89c", accentText: "#c7e89c", onAccent: "#192411", focus: "#c7e89c", hover: "#e0f6bd", pressed: "#a4c978", selected: "#293a2a", glassPrimary: "#c7e89c", glassSecondary: "#415b39", glassHover: "#516f45", glassPressed: "#385132", glassRim: "#c7e89c", typingUntyped: "#a8bfa2", typingCorrect: "#f0f7e9", typingCaret: "#c7e89c", keyBg: "#293a2a", keyText: "#d2e3cb", keyBorder: "#627c61", keyActive: "#c7e89c", timerFill: "#c7e89c", timerTrack: "#364a36", globe: "#c7e89c", ambient: "#c7e89c", lavaShadow: "#344c2c", lavaMid: "#70935b", lavaHighlight: "#d9f3b7", backdrop: "#101810", chartGrid: "#364a36" }) },
    { id: "paper", name: "Paper", category: "AntiScroll originals", light: true, colors: palette({ bg: "#f5f1e8", rail: "#e9e1d2", cardBorder: "#d4c8b5", panel: "#fffaf0", raised: "#e8dfcf", input: "#fffcf5", border: "#786b58", divider: "#d4c8b5", shadow: "#463622", text: "#272016", secondaryText: "#453a2c", mutedText: "#605342", accent: "#77502c", accentText: "#70421e", onAccent: "#fffaf0", secondaryAccent: "#735b45", hover: "#63401e", pressed: "#4b3017", selected: "#e8dfcf", disabled: "#756957", focus: "#795020", glassPrimary: "#77502c", glassSecondary: "#dcc7aa", glassHover: "#c9af8e", glassPressed: "#b89a76", glassHighlight: "#ffffff", glassRim: "#77502c", scrim: "#f5f1e8", typingUntyped: "#665644", typingCorrect: "#272016", typingError: "#a52226", typingExtra: "#8d2629", typingCaret: "#77502c", selection: "#dcc7aa", keyBg: "#e8dfcf", keyText: "#453a2c", keyBorder: "#786b58", keyActive: "#77502c", keyError: "#a52226", positive: "#28623b", warning: "#805300", error: "#a52226", info: "#24557b", timerFill: "#77502c", timerTrack: "#d4c8b5", globe: "#77502c", ambient: "#77502c", lavaShadow: "#c8ae87", lavaMid: "#dbc8a9", lavaHighlight: "#fffaf0", backdrop: "#f5f1e8", chartGrid: "#d4c8b5", chartMessaging: "#28623b", chartIntentional: "#24557b", chartRecreational: "#805300" }) },
    { id: "green-plum", name: "Green Plum", category: "Everyday life · Earth & warmth", light: false,
      swatches: Object.freeze(["#698936", "#565a37", "#192825", "#3a4630", "#a1977e"]),
      colors: photoPalette({
        bg: "#192825", rail: "#22312a", panel: "#2b392d", raised: "#3a4630", input: "#213027",
        border: "#82916c", divider: "#565a37", text: "#f2f5e9", secondaryText: "#d8dfc8", mutedText: "#b5c3a7",
        accent: "#b9d681", secondaryAccent: "#a1977e", hover: "#d2e7a9", pressed: "#a7c66e",
        glassSecondary: "#465334", glassHover: "#52653b", glassPressed: "#3a492e",
        lavaShadow: "#3a4630", lavaMid: "#698936", lavaHighlight: "#b9d681",
        positive: "#b9d681", warning: "#f1ca91", error: "#ffa49b", info: "#a7cdd1", keyError: "#613b37",
      }) },
    { id: "amber-toast", name: "Amber Toast", category: "Everyday life · Earth & warmth", light: false,
      swatches: Object.freeze(["#8d4922", "#b77b45", "#15292a", "#40484a", "#bb9f8a"]),
      colors: photoPalette({
        bg: "#15292a", rail: "#1c2e2f", panel: "#29383a", raised: "#40484a", input: "#223335",
        border: "#8d8b80", divider: "#49504d", text: "#faf0e4", secondaryText: "#e6d2c0", mutedText: "#c9b5a3",
        accent: "#efb77e", secondaryAccent: "#bb9f8a", hover: "#ffd3a4", pressed: "#dda066",
        glassSecondary: "#8d4922", glassHover: "#9c592f", glassPressed: "#753d20",
        lavaShadow: "#8d4922", lavaMid: "#b77b45", lavaHighlight: "#efd0a6",
        positive: "#b0d4ac", warning: "#efc388", error: "#ffa199", info: "#9cced6", keyError: "#713d32",
      }) },
    { id: "strawberry-jam", name: "Strawberry Jam", category: "Everyday life · Earth & warmth", light: false,
      swatches: Object.freeze(["#9f2317", "#9f5548", "#353f40", "#162626", "#922e1e"]),
      colors: photoPalette({
        bg: "#162626", rail: "#1d2c2d", panel: "#253435", raised: "#353f40", input: "#202e2f",
        border: "#8b7671", divider: "#495052", text: "#fff0e8", secondaryText: "#ead1c7", mutedText: "#c9aeaa",
        accent: "#f5a28e", secondaryAccent: "#d58778", hover: "#ffc0ad", pressed: "#e5947f",
        glassSecondary: "#922e1e", glassHover: "#9f5548", glassPressed: "#822c24",
        lavaShadow: "#9f2317", lavaMid: "#9f5548", lavaHighlight: "#f6ad9a",
        positive: "#a9d7b9", warning: "#f2c48f", error: "#ff9ba8", info: "#9ecbd4", keyError: "#73333a",
      }) },
    { id: "fig-and-clay", name: "Fig & Clay", category: "Everyday life · Earth & warmth", light: false,
      swatches: Object.freeze(["#703030", "#482a28", "#83493e", "#3f3830", "#977d66"]),
      colors: photoPalette({
        bg: "#482a28", rail: "#392928", panel: "#3f3830", raised: "#50413a", input: "#43332e",
        border: "#997e70", divider: "#655047", text: "#fff3e6", secondaryText: "#e8d2bf", mutedText: "#d1b9a5",
        accent: "#e8baa0", secondaryAccent: "#d09083", hover: "#f8d5bc", pressed: "#d6aa91",
        glassSecondary: "#703030", glassHover: "#83493e", glassPressed: "#62332d",
        lavaShadow: "#703030", lavaMid: "#977d66", lavaHighlight: "#e8baa0",
        positive: "#c0d7a8", warning: "#f4d39d", error: "#ffb0b0", info: "#a9ccd5", keyError: "#763c40",
      }) },
    { id: "moon-jelly", name: "Moon Jelly", category: "Everyday life · Aquatic", light: false,
      swatches: Object.freeze(["#375289", "#042035", "#142e51", "#848cbd", "#15334f"]),
      colors: photoPalette({
        bg: "#042035", rail: "#0b253c", panel: "#142e51", raised: "#15334f", input: "#102940",
        border: "#7489b7", divider: "#294469", text: "#eff0ff", secondaryText: "#d5daf7", mutedText: "#adb8de",
        accent: "#b8c3f0", secondaryAccent: "#848cbd", hover: "#d5dcff", pressed: "#a9b6e7",
        glassSecondary: "#375289", glassHover: "#465e99", glassPressed: "#2b4277",
        lavaShadow: "#15334f", lavaMid: "#375289", lavaHighlight: "#c5c9f1",
        positive: "#96d7c5", warning: "#efce9b", error: "#ffa5bd", info: "#9fcbf5", keyError: "#58385e",
      }) },
    { id: "blue-current", name: "Blue Current", category: "Everyday life · Aquatic", light: false,
      swatches: Object.freeze(["#04516b", "#053450", "#052234", "#275869", "#648b9c"]),
      colors: photoPalette({
        bg: "#052234", rail: "#082b3d", panel: "#053450", raised: "#275869", input: "#0b3547",
        border: "#648b9c", divider: "#235267", text: "#edfaff", secondaryText: "#c9e4eb", mutedText: "#b2d1dc",
        accent: "#acdeed", secondaryAccent: "#648b9c", hover: "#caf2fa", pressed: "#9dd3e4",
        glassSecondary: "#04516b", glassHover: "#17627c", glassPressed: "#03455b",
        lavaShadow: "#053450", lavaMid: "#04516b", lavaHighlight: "#acdeed",
        positive: "#ace0c4", warning: "#f2d09b", error: "#ffa5ae", info: "#a0d5f3", keyError: "#553e51",
      }) },
    { id: "violet-jelly", name: "Violet Jelly", category: "Everyday life · Aquatic", light: false,
      swatches: Object.freeze(["#7681b7", "#1b2469", "#25338b", "#181c4b", "#455a91"]),
      colors: photoPalette({
        bg: "#181c4b", rail: "#171b45", panel: "#1b2469", raised: "#25338b", input: "#1c245d",
        border: "#7681b7", divider: "#455a91", text: "#f2efff", secondaryText: "#d9dcf9", mutedText: "#bec5ed",
        accent: "#c0caff", secondaryAccent: "#a2ade0", hover: "#dce1ff", pressed: "#b5bff0",
        glassSecondary: "#37478b", glassHover: "#455a91", glassPressed: "#263775",
        lavaShadow: "#1b2469", lavaMid: "#7681b7", lavaHighlight: "#dbd5ff",
        positive: "#a9e1c9", warning: "#f0d2a3", error: "#ffb0cb", info: "#a7d2ff", keyError: "#643b69",
      }) },
    { id: "glasswater", name: "Glasswater", category: "Everyday life · Aquatic", light: false,
      swatches: Object.freeze(["#407470", "#0f5451", "#3c5c67", "#162d35", "#124348"]),
      colors: photoPalette({
        bg: "#162d35", rail: "#1a373c", panel: "#124348", raised: "#204d52", input: "#16383f",
        border: "#729a9b", divider: "#3c5c67", text: "#eff9f6", secondaryText: "#d0e5df", mutedText: "#b4d4ce",
        accent: "#b1e1d6", secondaryAccent: "#88b7b2", hover: "#ccf1e7", pressed: "#9ed3c7",
        glassSecondary: "#0f5451", glassHover: "#407470", glassPressed: "#134947",
        lavaShadow: "#124348", lavaMid: "#407470", lavaHighlight: "#b1e1d6",
        positive: "#b1e1c1", warning: "#f4d5a5", error: "#ffa8ad", info: "#a5d4ee", keyError: "#58414a",
      }) },
    { id: "deep-sea", name: "Deep Sea", category: "Everyday life · Aquatic", light: false,
      swatches: Object.freeze(["#73a1d2", "#024387", "#06151c", "#012346", "#013066"]),
      colors: photoPalette({
        bg: "#06151c", rail: "#012346", panel: "#013066", raised: "#024387", input: "#092944",
        border: "#73a1d2", divider: "#214d78", text: "#edf6ff", secondaryText: "#d0e3f9", mutedText: "#afc9e6",
        accent: "#add8ff", secondaryAccent: "#73a1d2", hover: "#d0eaff", pressed: "#9ccbf6",
        glassSecondary: "#013b75", glassHover: "#185594", glassPressed: "#023060",
        lavaShadow: "#012346", lavaMid: "#024387", lavaHighlight: "#add8ff",
        positive: "#9fe0c8", warning: "#f0d19b", error: "#ffa7bb", info: "#add8ff", keyError: "#583b61",
      }) },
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
