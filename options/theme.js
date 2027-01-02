(() => {
  "use strict";

  function mount(container) {
    const T = globalThis.AntiScrollThemes;
    if (!container || !T) return () => {};
    let state = T.resolve();
    let view = "presets", draft = null, disposed = false, saving = false, themeRevision = 0;
    const node = (tag, text, className) => {
      const el = document.createElement(tag);
      if (text) el.textContent = text;
      if (className) el.className = className;
      return el;
    };
    function button(text, action, secondary = true) {
      const el = node("button", text, secondary ? "theme-secondary" : "");
      el.type = "button";
      el.addEventListener("click", action);
      return el;
    }
    const root = node("div", "", "theme-settings");
    const focusTargets = new Map();
    function target(element, key) {
      focusTargets.set(key, element);
      element.dataset.themeFocus = key;
      return element;
    }
    function focus(key) {
      const element = focusTargets.get(key);
      if (element && !element.disabled && element.isConnected) element.focus();
    }
    const tabs = node("div", "", "theme-tabs");
    const currentPreview = node("div");
    const sample = preview(currentPreview);
    const cards = node("div", "", "theme-collections");
    const editor = node("div", "", "theme-editor");
    const notice = node("p", "", "theme-note");
    notice.setAttribute("role", "status");
    root.append(tabs, currentPreview, cards, editor, notice);
    container.replaceChildren(root);
    // Theme text fields live inside the settings form. Enter edits the
    // palette without accidentally submitting unrelated friction settings.
    root.addEventListener("keydown", event => {
      if (event.key === "Enter" && event.target.matches('input[type="text"]')) event.preventDefault();
    });
    root.addEventListener("input", event => event.stopPropagation());

    function preview(parent) {
      const sample = node("div", "", "theme-preview");
      sample.setAttribute("aria-label", "Theme preview");
      const text = node("span", "", "sample-text");
      text.append(node("span", "Type ", "sample-correct"), node("span", "with ", "sample-caret"),
        node("span", "care", "sample-error"), document.createTextNode("."));
      sample.append(node("span", "AntiScroll"), text, node("span", "Start", "sample-action"),
        node("span", "", "sample-timer"), node("span", "", "sample-effect"));
      parent.append(sample);
      return sample;
    }
    async function write(operation) {
      if (saving) return false;
      saving = true;
      try {
        const revision = themeRevision;
        const result = await browser.runtime.sendMessage({ type: "antiscroll:theme-update", operation });
        if (!result?.ok) {
          notice.textContent = result?.error || "Unable to save the theme. Please try again.";
          return false;
        }
        // A later storage event may already have arrived while the reply
        // was in flight. Never replace that newer state with this reply.
        if (revision === themeRevision) state = T.resolve(result.theme);
        notice.textContent = "Theme saved.";
        return true;
      } catch {
        notice.textContent = "Unable to save the theme. Please try again.";
        return false;
      } finally { saving = false; }
    }
    function changeView(next) {
      if (saving) return;
      view = next;
      draft = null;
      notice.textContent = "";
      render();
      focus(`tab-${next}`);
    }
    function begin(source, editing = false) {
      if (saving) return;
      view = "custom";
      draft = {
        id: editing ? source.id : null,
        name: editing ? source.name : `${source.name} copy`.slice(0, 40),
        colors: { ...source.colors },
        base: editing ? JSON.stringify({ name: source.name, colors: source.colors }) : null,
      };
      notice.textContent = "";
      render();
      focus("name");
    }
    async function remove(item) {
      if (saving || draft) return;
      if (!window.confirm(`Delete “${item.name}”? `)) return;
      const ok = await write({ type: "delete", id: item.id });
      if (ok && draft?.id === item.id) draft = null;
      render();
      focus(`tab-${view}`);
    }
    function card(item, custom) {
      const el = node("article", "", "theme-card");
      el.dataset.active = String(state.activeId === item.id);
      el.append(node(custom ? "h3" : "h4", item.name));
      const swatches = node("div", "", "theme-swatches");
      swatches.setAttribute("aria-hidden", "true");
      const colors = item.swatches || ["bg", "panel", "accent", "secondaryAccent", "text", "typingError"]
        .map(role => item.colors[role]);
      for (const color of colors) {
        const swatch = node("span");
        swatch.style.backgroundColor = color;
        swatch.title = color;
        swatches.append(swatch);
      }
      el.append(swatches);
      const actions = node("div", "", "theme-card-actions");
      const active = state.activeId === item.id;
      const use = target(button(active ? "Active" : "Apply", async () => {
        await write({ type: "apply", id: item.id });
        render();
        focus(`edit-${item.id}`);
      }), `apply-${item.id}`);
      use.disabled = active;
      actions.append(use, target(button(custom ? "Edit" : "Customize", () => begin(item, custom)), `edit-${item.id}`));
      if (custom) {
        actions.append(button("Duplicate", () => begin(item)), button("Delete", () => void remove(item)));
      }
      // Keep the current draft intact until it is saved or cancelled.
      if (draft) for (const action of actions.children) action.disabled = true;
      el.append(actions);
      return el;
    }
    function title(role) {
      return role.replace(/[A-Z]/g, letter => ` ${letter.toLowerCase()}`).replace(/^./, c => c.toUpperCase());
    }
    function renderEditor() {
      editor.replaceChildren();
      editor.hidden = !draft;
      if (!draft) return;
      editor.append(node("h3", draft.id ? "Edit palette" : "New palette"));
      const nameLabel = node("label", "Theme name");
      const name = target(node("input", "", "theme-name"), "name");
      name.type = "text";
      name.maxLength = 40;
      name.value = draft.name;
      nameLabel.append(name);
      editor.append(nameLabel);
      name.addEventListener("input", () => { draft.name = name.value; validate(); });
      const sample = preview(editor);
      const warning = node("p", "", "theme-warning");
      warning.setAttribute("role", "status");
      editor.append(warning);
      const fields = new Map();
      function updatePreview() {
        T.apply(sample, { version: T.VERSION, activeId: "custom-preview",
          custom: [{ id: "custom-preview", name: "Preview", colors: draft.colors }] });
      }
      function validate() {
        const invalid = [...fields.values()].some(pair => !T.hex(pair.text.value));
        const pairs = [["text", "bg", 4.5], ["text", "panel", 4.5],
          ["secondaryText", "panel", 4.5], ["mutedText", "panel", 4.5],
          ["onAccent", "accent", 4.5], ["onAccent", "glassPrimary", 4.5],
          ["typingUntyped", "bg", 4.5], ["typingCorrect", "bg", 4.5],
          ["typingError", "bg", 3], ["keyText", "keyBg", 4.5],
          ["timerFill", "timerTrack", 3], ["focus", "bg", 3]];
        const warnings = pairs.filter(([a, b, min]) => T.contrast(draft.colors[a], draft.colors[b]) < min)
          .map(([a, b]) => `${title(a)} / ${title(b)}`);
        warning.textContent = warnings.length ? `Low contrast: ${warnings.join(", ")}. Adjust these colors or restore defaults.` : "";
        save.disabled = invalid || !T.validName(draft.name);
      }
      for (const [group, roles] of Object.entries(T.groups)) {
        const details = node("details");
        if (group === "Foundation") details.open = true;
        details.append(node("summary", group));
        const grid = node("div", "", "theme-fields");
        for (const role of roles) {
          const field = node("div", "", "theme-field");
          const label = node("label", title(role));
          const picker = node("input");
          picker.type = "color";
          picker.value = draft.colors[role];
          picker.setAttribute("aria-label", `${title(role)} color picker`);
          const text = node("input");
          text.type = "text";
          text.maxLength = 7;
          text.value = draft.colors[role];
          text.setAttribute("aria-label", `${title(role)} hex color`);
          label.append(picker);
          const restore = button("↺", () => {
            draft.colors[role] = T.defaults[role];
            picker.value = text.value = draft.colors[role];
            text.removeAttribute("aria-invalid");
            updatePreview(); validate();
          });
          restore.title = `Restore ${title(role)}`;
          restore.setAttribute("aria-label", restore.title);
          fields.set(role, { picker, text });
          picker.addEventListener("input", () => {
            draft.colors[role] = text.value = picker.value;
            text.removeAttribute("aria-invalid");
            updatePreview(); validate();
          });
          text.addEventListener("input", () => {
            const color = T.hex(text.value);
            if (color) {
              draft.colors[role] = picker.value = color;
              text.removeAttribute("aria-invalid");
              updatePreview();
            } else text.setAttribute("aria-invalid", "true");
            validate();
          });
          field.append(label, text, restore);
          grid.append(field);
        }
        details.append(grid);
        editor.append(details);
      }
      const actions = node("div", "", "theme-actions");
      const save = button("Save and apply", async () => {
        if (saving || !draft) return;
        const snapshot = { ...draft, colors: { ...draft.colors } };
        // A pending storage write must not discard later keystrokes. Keep
        // the draft visible while preventing edits until the write settles.
        editor.inert = true;
        editor.setAttribute("aria-busy", "true");
        notice.textContent = "Saving theme…";
        let ok;
        try {
          ok = await write({ type: "save", id: snapshot.id, name: snapshot.name,
            colors: snapshot.colors, base: snapshot.base });
        } finally {
          editor.inert = false;
          editor.removeAttribute("aria-busy");
        }
        if (ok && draft && draft.id === snapshot.id) {
          draft = null;
          render();
          focus("tab-custom");
        } else if (!ok) save.focus();
      }, false);
      actions.append(save, button("Cancel", () => { if (!saving) { draft = null; render(); focus("tab-custom"); } }),
        button("Restore default colors", () => {
          draft.colors = { ...T.defaults };
          renderEditor();
          focus("name");
        }));
      editor.append(actions);
      updatePreview();
      validate();
    }
    function render() {
      if (disposed) return;
      focusTargets.clear();
      T.apply(sample, state);
      tabs.replaceChildren();
      for (const [key, label] of [["presets", "Presets"], ["custom", "Custom"]]) {
        const tab = target(button(label, () => changeView(key)), `tab-${key}`);
        tab.setAttribute("aria-pressed", String(view === key));
        tab.disabled = !!draft;
        tabs.append(tab);
      }
      cards.replaceChildren();
      if (view === "presets") {
        const categories = new Set(T.presets.map(item => item.category));
        for (const category of categories) {
          const section = node("section", "", "theme-category");
          section.setAttribute("aria-label", category);
          const grid = node("div", "", "theme-cards");
          for (const item of T.presets.filter(item => item.category === category)) {
            grid.append(card(item, false));
          }
          section.append(node("h3", category), grid);
          cards.append(section);
        }
      } else {
        const grid = node("div", "", "theme-cards");
        for (const item of state.custom) grid.append(card(item, true));
        const create = button("Create from active theme", () => {
          const active = [...T.presets, ...state.custom].find(item => item.id === state.activeId);
          begin(active || T.presets[0]);
        });
        create.disabled = !!draft;
        grid.append(create);
        cards.append(grid);
      }
      renderEditor();
    }
    const stop = T.subscribe(theme => {
      themeRevision++;
      state = theme;
      T.apply(document.documentElement, theme);
      T.apply(sample, theme);
      // Storage changes should never interrupt a draft or reset its focus.
      if (!draft) {
        const key = document.activeElement?.dataset?.themeFocus;
        render();
        if (key) focus(key);
      }
    });
    return () => { disposed = true; stop(); container.replaceChildren(); };
  }
  globalThis.AntiScrollThemeOptions = Object.freeze({ mount });
})();
