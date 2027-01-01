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

  async function update(operation) {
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

  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== "antiscroll:theme-update" || sender.id !== browser.runtime.id) return;
    const page = browser.runtime.getURL("options/index.html");
    if (sender.url !== page && !sender.url?.startsWith(`${page}#`)) return;
    // Serialize the entire read/modify/write across all settings tabs.
    const task = pending.then(() => update(message.operation));
    pending = task.catch(() => {});
    return task;
  });
})();
