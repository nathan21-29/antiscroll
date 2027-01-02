(() => {
  "use strict";

  // A deliberately small YAML 1.2 subset for local profile files. Block maps
  // and lists, quoted strings, plain scalars, comments and empty [] / {} are
  // supported. Tags, aliases, anchors, directives, multiline scalars and
  // nonempty flow collections are unsupported. No code or YAML constructors run.
  const MAX_FILE_BYTES = 256 * 1024;
  const VERSION = 1;
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  function record(value) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    // Storage and extension messages may supply ordinary objects from another
    // realm. Accept their Object.prototype while excluding class instances.
    return prototype === null || (Object.getPrototypeOf(prototype) === null &&
      Object.prototype.toString.call(value) === "[object Object]" &&
      own(prototype, "constructor") && typeof prototype.constructor === "function" &&
      Function.prototype.toString.call(prototype.constructor) === Function.prototype.toString.call(Object));
  }
  const fail = message => { throw new Error(`Invalid profile: ${message}`); };

  function keys(value, required, optional = []) {
    if (!record(value)) fail("expected a mapping");
    for (const key of Object.keys(value)) {
      if (!required.includes(key) && !optional.includes(key)) fail(`unknown property ${key}`);
    }
    for (const key of required) if (!own(value, key)) fail(`missing property ${key}`);
  }

  function same(value, normalized) {
    if (Array.isArray(normalized)) {
      return Array.isArray(value) && value.length === normalized.length &&
        Object.keys(value).length === value.length &&
        normalized.every((item, index) => same(value[index], item));
    }
    if (record(normalized)) {
      return record(value) && Object.keys(value).length === Object.keys(normalized).length &&
        Object.keys(normalized).every(key => own(value, key) && same(value[key], normalized[key]));
    }
    return value === normalized;
  }

  function validate(profile) {
    keys(profile, ["version", "settings", "themes"]);
    if (profile.version !== VERSION) fail("unsupported version");
    const settings = globalThis.AntiScrollSettings.normalize(profile.settings);
    // Normalization is useful for storage recovery, but imports must never
    // silently replace malformed or unknown settings with defaults.
    if (!same(profile.settings, settings)) fail("invalid settings");
    const T = globalThis.AntiScrollThemes;
    const themes = profile.themes;
    keys(themes, ["version", "activeId", "custom"]);
    if (themes.version !== T.VERSION || !Array.isArray(themes.custom) ||
        themes.custom.length > T.MAX_CUSTOM ||
        Object.keys(themes.custom).length !== themes.custom.length ||
        !Array.from({ length: themes.custom.length }, (_, index) => own(themes.custom, index)).every(Boolean)) {
      fail("invalid themes");
    }
    const ids = new Set(T.presets.map(preset => preset.id));
    const custom = Array.from(themes.custom, item => {
      keys(item, ["id", "name", "colors"]);
      if (!T.validId(item.id) || ids.has(item.id)) fail("invalid or duplicate theme ID");
      ids.add(item.id);
      if (!item.name || T.validName(item.name) !== item.name) fail("invalid theme name");
      keys(item.colors, [], T.roles);
      for (const color of Object.values(item.colors)) if (!T.hex(color)) fail("invalid theme color");
      return { id: item.id, name: item.name, colors: T.normalizeColors(item.colors) };
    });
    if (!ids.has(themes.activeId)) fail("invalid active theme");
    return { version: VERSION, settings, themes: { version: T.VERSION, activeId: themes.activeId, custom } };
  }

  function emit(value, indent = 0) {
    const pad = " ".repeat(indent);
    const inline = item => {
      if (Array.isArray(item) && !item.length) return "[]";
      if (record(item) && !Object.keys(item).length) return "{}";
      if (item === null || typeof item !== "object") return JSON.stringify(item);
      return null;
    };
    const simple = inline(value);
    if (simple !== null) return pad + simple;
    if (Array.isArray(value)) return value.map(item => {
      const scalar = inline(item);
      return scalar === null ? pad + "-\n" + emit(item, indent + 2) : pad + "- " + scalar;
    }).join("\n");
    return Object.entries(value).map(([key, item]) => {
      const scalar = inline(item);
      return scalar === null ? pad + key + ":\n" + emit(item, indent + 2) : pad + key + ": " + scalar;
    }).join("\n");
  }

  function encode(settings, themes) {
    const T = globalThis.AntiScrollThemes;
    if (themes?.version != null && themes.version !== T.VERSION) fail("unsupported theme version");
    const profile = validate({ version: VERSION,
      settings: globalThis.AntiScrollSettings.normalize(settings),
      themes: T.record(themes) });
    const result = emit(profile) + "\n";
    checkSize(result);
    return result;
  }

  function checkSize(value) {
    if (typeof value !== "string" || value.length > MAX_FILE_BYTES ||
        new TextEncoder().encode(value).length > MAX_FILE_BYTES) fail("file too large");
  }

  function stripComment(line) {
    let quote = "";
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote === '"') {
        if (c === "\\") i++;
        else if (c === '"') quote = "";
      } else if (quote === "'") {
        if (c === "'" && line[i + 1] === "'") i++;
        else if (c === "'") quote = "";
      } else if ((c === '"' || c === "'") && (i === 0 || /[\s:]/.test(line[i - 1]))) quote = c;
      else if (c === "#" && (i === 0 || /\s/.test(line[i - 1]))) return line.slice(0, i).trimEnd();
    }
    if (quote) fail("unterminated quote");
    return line.trimEnd();
  }

  function scalar(raw) {
    const s = raw.trim();
    if (!s) fail("missing value");
    if (s[0] === '"') {
      try {
        const value = JSON.parse(s);
        if (typeof value === "string") return value;
      } catch {}
      fail("invalid double-quoted string");
    }
    if (s[0] === "'") {
      if (!/^'(?:[^']|'')*'$/.test(s)) fail("invalid single-quoted string");
      return s.slice(1, -1).replace(/''/g, "'");
    }
    if (s === "[]") return [];
    if (s === "{}") return {};
    if (s === "true") return true;
    if (s === "false") return false;
    if (s === "null" || s === "~") return null;
    if (/^-?(?:0|[1-9]\d*)$/.test(s)) {
      const n = Number(s);
      if (!Number.isSafeInteger(n)) fail("integer out of range");
      return n;
    }
    if (/^[!&*%@`|>\[\]{}?,]|^[-:](?:\s|$)|:\s|:$|[\r\n]/.test(s)) fail("unsupported YAML syntax");
    return s;
  }

  function mappingEntry(text) {
    let quote = "";
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (quote === '"') {
        if (c === "\\") i++;
        else if (c === '"') quote = "";
      } else if (quote === "'") {
        if (c === "'" && text[i + 1] === "'") i++;
        else if (c === "'") quote = "";
      } else if ((c === '"' || c === "'") && i === 0) quote = c;
      else if (c === ":" && (i + 1 === text.length || /\s/.test(text[i + 1]))) {
        const key = scalar(text.slice(0, i));
        if (typeof key !== "string" || !/^[A-Za-z][A-Za-z0-9]*$/.test(key) ||
            ["constructor", "prototype", "__proto__"].includes(key)) fail("invalid mapping key");
        return [key, text.slice(i + 1).trim()];
      }
    }
    return null;
  }

  function parse(text) {
    checkSize(text);
    const lines = [];
    for (const original of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
      if (/[\t\r\0]/.test(original)) fail("tabs or control characters");
      const line = stripComment(original);
      if (!line.trim()) continue;
      const indent = line.length - line.trimStart().length;
      if (indent % 2 || indent > 20) fail("invalid indentation");
      const content = line.slice(indent);
      // Accept the usual compact list-of-mappings form as well as a bare dash.
      if (/^-\s+/.test(content)) {
        const rest = content.replace(/^-\s+/, "");
        if (mappingEntry(rest)) {
          lines.push({ indent, content: "-" }, { indent: indent + 2, content: rest });
          continue;
        }
      }
      lines.push({ indent, content });
    }
    let index = 0;
    function block(indent) {
      if (index >= lines.length || lines[index].indent !== indent) fail("missing nested value");
      const list = /^-(?:\s|$)/.test(lines[index].content);
      const result = list ? [] : {};
      while (index < lines.length && lines[index].indent === indent) {
        const content = lines[index++].content;
        if (list) {
          if (!/^-(?:\s|$)/.test(content)) fail("mixed list and mapping");
          const rest = content.slice(1).trim();
          result.push(rest ? scalar(rest) : block(indent + 2));
        } else {
          const entry = mappingEntry(content);
          if (!entry) fail("expected mapping entry");
          const [key, rest] = entry;
          if (own(result, key)) fail("duplicate mapping key");
          result[key] = rest ? scalar(rest) : block(indent + 2);
        }
      }
      return result;
    }
    if (!lines.length) fail("empty file");
    const result = block(0);
    if (index !== lines.length) fail("unexpected indentation");
    return result;
  }

  function decode(text) { return validate(parse(text)); }
  globalThis.AntiScrollProfile = Object.freeze({ MAX_FILE_BYTES, encode, decode, validate });
})();
