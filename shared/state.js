(() => {
  "use strict";

  const version = 1;
  const checkingDurationMs = 3000;
  const unreadKinds = new Set(["unknown", "positive", "zero"]);
  const dmModes = new Set(["CHECKING", "BLOCKED", "DM_UNREAD", "DM_GRACE", "TEMP_DM"]);

  function create(now) {
    return Object.freeze({
      version,
      unread: "unknown",
      dmMode: "CHECKING",
      checkingDeadline: now + checkingDurationMs,
      dmDeadline: null,
      fullDeadline: null,
      updatedAt: now,
    });
  }

  function setDM(state, mode, deadline = null) {
    state.dmMode = mode;
    state.checkingDeadline = null;
    state.dmDeadline = deadline;
  }

  function blocked(now) {
    const state = { ...create(now) };
    setDM(state, "BLOCKED");
    return state;
  }

  function time(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function optionalTime(value) {
    return value === null || time(value);
  }

  function validPersistedState(value) {
    if (!value || value.version !== version || !unreadKinds.has(value.unread) ||
        !dmModes.has(value.dmMode) || !time(value.updatedAt) ||
        !optionalTime(value.checkingDeadline) || !optionalTime(value.dmDeadline) ||
        !optionalTime(value.fullDeadline)) return false;

    const checking = value.dmMode === "CHECKING";
    const timed = value.dmMode === "DM_GRACE" || value.dmMode === "TEMP_DM";
    if (checking !== (value.checkingDeadline !== null) || timed !== (value.dmDeadline !== null)) return false;
    const maxDurationMs = AntiScrollSettings.durationLimits.max * 1000;
    if (value.checkingDeadline > value.updatedAt + checkingDurationMs ||
        value.dmDeadline > value.updatedAt + maxDurationMs ||
        value.fullDeadline > value.updatedAt + maxDurationMs) return false;
    if (value.dmMode === "DM_UNREAD") return value.unread === "positive";
    if (value.unread === "positive") return false;
    if (checking || value.dmMode === "TEMP_DM") return value.unread === "unknown";
    return true;
  }

  function reconcile(state, now, settings) {
    if (state.fullDeadline !== null && now >= state.fullDeadline) state.fullDeadline = null;

    if (state.dmMode === "CHECKING" && now >= state.checkingDeadline) {
      // Anchor the fallback to the end of checking. Delayed alarms, sleep and
      // restart cannot shift this window forward.
      const deadline = state.checkingDeadline + settings.graceSeconds * 1000;
      if (now < deadline) setDM(state, "TEMP_DM", deadline);
      else setDM(state, "BLOCKED");
    } else if (state.dmDeadline !== null && now >= state.dmDeadline) {
      setDM(state, "BLOCKED");
    }
  }

  function restore(value, now, settings = AntiScrollSettings.defaults) {
    if (value === null || value === undefined) return create(now);
    if (!validPersistedState(value) || now < value.updatedAt) return Object.freeze(blocked(now));

    const state = {
      version,
      unread: value.unread,
      dmMode: value.dmMode,
      checkingDeadline: value.checkingDeadline,
      dmDeadline: value.dmDeadline,
      fullDeadline: value.fullDeadline,
      updatedAt: now,
    };
    if (state.dmMode === "DM_UNREAD") {
      // Startup must establish that a previous positive is still reliable.
      state.unread = "unknown";
      state.dmMode = "CHECKING";
      state.checkingDeadline = now + checkingDurationMs;
    }
    reconcile(state, now, AntiScrollSettings.normalize(settings));
    return Object.freeze(state);
  }

  function applyObservation(state, kind, now, settings) {
    if (!unreadKinds.has(kind)) return;
    state.unread = kind;

    if (kind === "positive") {
      setDM(state, "DM_UNREAD");
    } else if (kind === "zero") {
      if (state.dmMode === "DM_UNREAD") {
        setDM(state, "DM_GRACE", now + settings.graceSeconds * 1000);
      } else if (state.dmMode !== "DM_GRACE") {
        setDM(state, "BLOCKED");
      }
    } else if (state.dmMode === "DM_UNREAD") {
      // Losing initialized evidence ends the indefinite unread grant. A single
      // fallback is available until another reliable positive is established.
      setDM(state, "TEMP_DM", now + settings.graceSeconds * 1000);
    }
  }

  function transition(previous, event, now, settings = AntiScrollSettings.defaults) {
    if (event?.type === "reset") return create(now);
    const state = now < previous.updatedAt ? blocked(now) : { ...previous };
    settings = AntiScrollSettings.normalize(settings);
    reconcile(state, now, settings);

    if (event?.type === "observation") {
      applyObservation(state, event.kind, now, settings);
    } else if (event?.type === "activity" && state.dmMode === "DM_GRACE" && state.unread === "zero") {
      state.dmDeadline = now + settings.graceSeconds * 1000;
    } else if (event?.type === "start-full" && state.fullDeadline === null) {
      // The background dispatches this event only after validating the timed
      // challenge and the explicit start action. An active grant is immutable.
      state.fullDeadline = now + settings.browseSeconds * 1000;
    }

    if (Object.keys(state).every(key => state[key] === previous[key])) return previous;
    state.updatedAt = now;
    return Object.freeze(state);
  }

  function snapshot(state, now) {
    if (now < state.updatedAt) state = blocked(now);
    const dmExpired = state.dmDeadline !== null && now >= state.dmDeadline;
    const dmMode = dmExpired ? "BLOCKED" : state.dmMode;
    const dmDeadline = dmExpired ? null : state.dmDeadline;
    const fullDeadline = state.fullDeadline !== null && now < state.fullDeadline ? state.fullDeadline : null;
    return Object.freeze({
      mode: fullDeadline !== null ? "FULL" : dmMode,
      unread: state.unread,
      deadline: fullDeadline ?? dmDeadline,
      dmMode,
      dmDeadline,
      fullDeadline,
    });
  }

  function nextDeadline(state) {
    const deadlines = [state.checkingDeadline, state.dmDeadline, state.fullDeadline].filter(value => value !== null);
    return deadlines.length ? Math.min(...deadlines) : null;
  }

  globalThis.AntiScrollState = Object.freeze({ create, restore, transition, snapshot, nextDeadline });
})();
