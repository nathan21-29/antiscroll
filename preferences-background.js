(() => {
  "use strict";

  const T = globalThis.AntiScrollThemes;
  let pending = Promise.resolve();
  const errors = Object.freeze({
    invalid: "Invalid theme request.",
    missing: "This palette was deleted in another settings tab.",
    conflict: "This palette changed in another settings tab. Cancel and reopen it to edit the latest version.",
    limit: "The custom theme limit has been reached.",
    version: "This theme data uses a newer format. It was left unchanged.",
    storage: "Unable to save the theme. Please try again.",
  });
  const fail = reason => ({ ok: false, error: errors[reason] });

  function newId(custom) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const id = `custom-${crypto.randomUUID()}`;
      if (T.validId(id) && !custom.some(item => item.id === id)) return id;
    }
    throw new Error("Unable to generate a unique theme ID");
  }

  async function updateTheme(operation) {
    try {
      if (!operation || typeof operation !== "object") return fail("invalid");
      const result = await browser.storage.local.get(T.STORAGE_KEY);
      const raw = result?.[T.STORAGE_KEY];
      // Never replace data written by a newer version of the extension.
      if (raw?.version != null && raw.version !== T.VERSION) return fail("version");
      const next = T.record(raw);
      const { type, id } = operation;
      const existing = next.custom.find(item => item.id === id);
      if (type === "apply") {
        if (!T.presets.some(item => item.id === id) && !existing) return fail("missing");
        next.activeId = id;
      } else if (type === "delete") {
        if (!T.validId(id)) return fail("invalid");
        if (!existing) return fail("missing");
        next.custom = next.custom.filter(item => item.id !== id);
        if (next.activeId === id) next.activeId = T.DEFAULT_ID;
      } else if (type === "save") {
        if (id !== null && !T.validId(id)) return fail("invalid");
        if (id && !existing) return fail("missing");
        if (existing && operation.base !== JSON.stringify({ name: existing.name, colors: existing.colors })) {
          return fail("conflict");
        }
        if (!id && next.custom.length >= T.MAX_CUSTOM) return fail("limit");
        const name = T.validName(operation.name);
        if (!name || !operation.colors || T.roles.some(role => !T.hex(operation.colors[role]))) {
          return fail("invalid");
        }
        const item = { id: id || newId(next.custom), name, colors: T.normalizeColors(operation.colors) };
        if (existing) next.custom = next.custom.map(theme => theme.id === id ? item : theme);
        else next.custom.push(item);
        next.activeId = item.id;
      } else return fail("invalid");
      await browser.storage.local.set({ [T.STORAGE_KEY]: next });
      return { ok: true, theme: next };
    } catch {
      return fail("storage");
    }
  }

  async function updateSettings(changes) {
    const { settings } = await browser.storage.local.get("settings");
    const current = AntiScrollSettings.normalize(settings);
    const patch = Object.fromEntries(Object.entries(changes ?? {})
      .filter(([key]) => Object.hasOwn(current, key)));
    const next = AntiScrollSettings.normalize({ ...current, ...patch });
    if (Object.keys(patch).length) await browser.storage.local.set({ settings: next });
    return { settings: next };
  }

  async function importProfile(value) {
    let profile;
    try {
      profile = AntiScrollProfile.validate(value);
    } catch {
      return { ok: false, error: "Invalid or unsupported settings profile." };
    }
    try {
      const stored = await browser.storage.local.get(T.STORAGE_KEY);
      const version = stored?.[T.STORAGE_KEY]?.version;
      if (version != null && version !== T.VERSION) return fail("version");
      const { settings, themes } = profile;
      await browser.storage.local.set({ settings, [T.STORAGE_KEY]: themes });
      return { ok: true, settings, themes };
    } catch {
      return { ok: false, error: "Unable to import the settings profile. Please try again." };
    }
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (!["antiscroll:settings-update", "antiscroll:theme-update", "antiscroll:profile-import"].includes(message?.type) ||
        sender.id !== browser.runtime.id ||
        sender.url?.split(/[?#]/, 1)[0] !== browser.runtime.getURL("options/index.html")) return;
    // Serialize the whole read/modify/write across all settings tabs, including
    // full profile replacement, so earlier edits cannot overwrite an import.
    const task = pending.then(() => {
      if (message.type === "antiscroll:settings-update") return updateSettings(message.changes);
      if (message.type === "antiscroll:theme-update") return updateTheme(message.operation);
      return importProfile(message.profile);
    });
    pending = task.catch(() => {});
    return task;
  });
})();
