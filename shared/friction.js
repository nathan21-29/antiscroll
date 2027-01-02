(() => {
  "use strict";

  // Calendar days are local to the browser. Keep the latest observed day when
  // clocks or time zones move backwards so a rollback cannot reset friction.
  function dayKey(now) {
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError("Invalid clock");
    const date = new Date(now);
    const year = date.getFullYear();
    if (!Number.isFinite(year) || year < 1900 || year > 9999) throw new RangeError("Invalid date");
    return `${String(year).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function validDay(day) {
    if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
    const [year, month, date] = day.split("-").map(Number);
    if (year < 1900 || year > 9999) return false;
    const value = new Date(Date.UTC(year, month - 1, date));
    return value.getUTCFullYear() === year && value.getUTCMonth() === month - 1 && value.getUTCDate() === date;
  }

  function ledgerFor(saved, now) {
    const today = dayKey(now);
    if (saved == null) return Object.freeze({ version: 1, day: today, count: 0 });
    if (saved.version !== 1 || !validDay(saved.day) || !Number.isSafeInteger(saved.count) || saved.count < 0) {
      // Unknown data must not silently lower the required effort.
      return Object.freeze({ version: 1, day: today, count: 3 });
    }
    if (today > saved.day) return Object.freeze({ version: 1, day: today, count: 0 });
    return Object.freeze({ version: 1, day: saved.day, count: saved.count });
  }

  function policy(settings, count, day = null, mode = null) {
    const normalized = AntiScrollSettings.normalize(settings);
    if (!Number.isSafeInteger(count) || count < 0) throw new RangeError("Invalid override count");
    const tier = normalized.frictionEnabled ? Math.min(count + 1, 4) : 1;
    const floor = normalized.frictionEnabled ? normalized.frictionLevels[tier - 1] : null;
    mode = AntiScrollSettings.challengeModes.includes(mode) ? mode : normalized.challengeMode;
    return Object.freeze({ day, count, tier, mode, enabled: normalized.frictionEnabled,
      wordCount: mode === "typing" ? Math.max(normalized.wordCount, floor?.wordCount ?? 0) : 0,
      waitSeconds: mode === "typing" ? Math.max(normalized.waitSeconds, floor?.waitSeconds ?? 0) :
        Math.max(normalized.pauseSeconds, tier > 1 ? floor?.waitSeconds ?? 0 : 0) });
  }

  function stricter(required, existing) {
    return !existing || required.wordCount > existing.wordCount || required.waitSeconds > existing.waitSeconds;
  }

  // Include the exact available maximum, even when a daily allowance leaves
  // less than one minute. Options and grants use integer milliseconds.
  function durationOptions(maxMs, remainingMs = Infinity) {
    if (!Number.isSafeInteger(maxMs) || maxMs <= 0 ||
        !(remainingMs === Infinity || Number.isSafeInteger(remainingMs) && remainingMs > 0)) return [];
    const limit = Math.min(maxMs, remainingMs);
    return [...new Set([60_000, 180_000, 300_000, limit].filter(ms => ms <= limit))].sort((a, b) => a - b);
  }

  function selectedDuration(value, options) {
    // Old content scripts may omit the choice. Explicit invalid values never
    // fall back to a longer grant.
    if (!options.length) return null;
    if (value === undefined) return options[options.length - 1];
    return Number.isSafeInteger(value) && options.includes(value) ? value : null;
  }

  globalThis.AntiScrollFriction = Object.freeze({ dayKey, ledgerFor, policy, stricter, durationOptions, selectedDuration });
})();
