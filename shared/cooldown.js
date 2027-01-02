(() => {
  "use strict";

  const maxActive = 64;
  const safeTime = value => Number.isSafeInteger(value) && value >= 0;
  const safeKey = key => typeof key === "string" && /^[A-Za-z0-9_:-]{1,180}$/.test(key) &&
    !Object.hasOwn(Object.prototype, key) && key !== "prototype";
  const settingsFor = settings => AntiScrollSettings.normalize(settings);

  function make(updatedAt, streak = 0, cooldownUntil = null, active = {}) {
    return Object.freeze({ version: 1, updatedAt, streak, cooldownUntil,
      active: Object.freeze({ ...active }) });
  }

  function addTime(time, duration) {
    return Math.min(Number.MAX_SAFE_INTEGER, time + duration);
  }

  function valid(saved) {
    if (!saved || saved.version !== 1 || !safeTime(saved.updatedAt) ||
        !Number.isInteger(saved.streak) || saved.streak < 0 || saved.streak > 3 ||
        !(saved.cooldownUntil === null || safeTime(saved.cooldownUntil)) ||
        (saved.streak === 0) !== (saved.cooldownUntil === null) ||
        !saved.active || typeof saved.active !== "object" || Array.isArray(saved.active)) return false;
    const entries = Object.entries(saved.active);
    return entries.length <= maxActive && entries.every(([key, deadline]) =>
      safeKey(key) && safeTime(deadline) && deadline > saved.updatedAt);
  }

  // A damaged record or clock rollback must not silently erase a cooldown.
  function conservative(now, settings, previousTime = now) {
    const anchor = Math.max(now, previousTime);
    return make(anchor, 3, addTime(anchor, settings.cooldownMinutes[2] * 60_000));
  }

  function resetIfReady(state, time, settings) {
    if (state.cooldownUntil !== null &&
        time >= addTime(state.cooldownUntil, settings.cooldownResetMinutes * 60_000)) {
      state.streak = 0;
      state.cooldownUntil = null;
    }
  }

  function complete(state, time, settings) {
    resetIfReady(state, time, settings);
    state.streak = Math.min(3, state.streak + 1);
    const until = addTime(time, settings.cooldownMinutes[state.streak - 1] * 60_000);
    state.cooldownUntil = Math.max(state.cooldownUntil ?? 0, until);
  }

  function reconcile(saved, now, settings) {
    if (!safeTime(now)) throw new RangeError("Invalid clock");
    const config = settingsFor(settings);
    if (!config.cooldownEnabled || saved == null) return make(now);
    if (!valid(saved)) return conservative(now, config);
    if (now < saved.updatedAt) return conservative(now, config, saved.updatedAt);

    const state = { streak: saved.streak, cooldownUntil: saved.cooldownUntil };
    const active = { ...saved.active };
    // Process missed expiries in time order so sleep and restart preserve tiers.
    const expired = Object.entries(active).filter(([, deadline]) => deadline <= now)
      .sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]));
    for (const [key, deadline] of expired) {
      delete active[key];
      complete(state, deadline, config);
    }
    resetIfReady(state, now, config);
    return make(now, state.streak, state.cooldownUntil, active);
  }

  function policy(saved, now, settings) {
    const config = settingsFor(settings);
    const state = reconcile(saved, now, config);
    return Object.freeze({ cooldownEnabled: config.cooldownEnabled,
      cooldownUntil: state.cooldownUntil !== null && state.cooldownUntil > now ? state.cooldownUntil : null,
      cooldownTier: state.streak });
  }

  function start(saved, now, settings, key, deadline) {
    const config = settingsFor(settings);
    const state = reconcile(saved, now, config);
    if (!config.cooldownEnabled || !safeKey(key) || !safeTime(deadline) || deadline <= now ||
        (state.cooldownUntil !== null && state.cooldownUntil > now) ||
        Object.hasOwn(state.active, key) || Object.keys(state.active).length >= maxActive) return state;
    return make(state.updatedAt, state.streak, state.cooldownUntil, { ...state.active, [key]: deadline });
  }

  function finish(saved, now, settings, key, expectedDeadline) {
    const config = settingsFor(settings);
    const state = reconcile(saved, now, config);
    if (!config.cooldownEnabled || !safeKey(key) || !safeTime(expectedDeadline) ||
        !Object.hasOwn(state.active, key) || state.active[key] !== expectedDeadline) return state;
    const active = { ...state.active };
    delete active[key];
    const next = { streak: state.streak, cooldownUntil: state.cooldownUntil };
    complete(next, now, config);
    return make(now, next.streak, next.cooldownUntil, active);
  }

  // A policy change may shorten an existing grant. Never extend it here.
  function adjust(saved, now, settings, key, expectedDeadline, deadline, cancel = false) {
    const state = reconcile(saved, now, settings);
    if (!Object.hasOwn(state.active, key) || state.active[key] !== expectedDeadline) return state;
    if (!cancel && (deadline === null || deadline <= now)) return finish(state, now, settings, key, expectedDeadline);
    if (!cancel && (!safeTime(deadline) || deadline >= expectedDeadline)) return state;
    const active = { ...state.active };
    if (cancel) delete active[key]; else active[key] = deadline;
    return make(now, state.streak, state.cooldownUntil, active);
  }

  globalThis.AntiScrollCooldown = Object.freeze({ reconcile, start, finish, adjust, policy });
})();
