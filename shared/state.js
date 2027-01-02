(() => {
  "use strict";

  const version = 1;
  const checkingDurationMs = 3000;
  const sendDurationMs = 300_000;
  const unreadKinds = new Set(["unknown", "positive", "zero"]);
  const dmModes = new Set(["CHECKING", "BLOCKED", "DM_UNREAD", "DM_GRACE", "TEMP_DM"]);

  function create(now) {
    return Object.freeze({
      version,
      unread: "unknown",
      dmMode: "CHECKING",
      checkingDeadline: now + checkingDurationMs,
      dmDeadline: null,
      dmDurationMs: null,
      pendingRead: false,
      sendDeadline: null,
      fullDeadline: null,
      fullDurationMs: null,
      updatedAt: now,
    });
  }

  function setDM(state, mode, deadline = null, duration = null) {
    state.dmMode = mode;
    state.checkingDeadline = null;
    state.dmDeadline = deadline;
    state.dmDurationMs = duration;
    if (mode !== "TEMP_DM") state.pendingRead = false;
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
        !optionalTime(value.fullDeadline) ||
        (value.sendDeadline !== undefined && (!optionalTime(value.sendDeadline) ||
          value.sendDeadline > value.updatedAt + sendDurationMs)) ||
        (value.pendingRead !== undefined && typeof value.pendingRead !== "boolean") ||
        (value.pendingRead === true && value.dmMode !== "TEMP_DM")) return false;

    const checking = value.dmMode === "CHECKING";
    const timed = value.dmMode === "DM_GRACE" || value.dmMode === "TEMP_DM";
    if (checking !== (value.checkingDeadline !== null) || timed !== (value.dmDeadline !== null)) return false;
    const maxDurationMs = AntiScrollSettings.durationLimits.max * 1000;
    for (const [duration, deadline] of [[value.dmDurationMs, value.dmDeadline], [value.fullDurationMs, value.fullDeadline]]) {
      if (duration !== undefined && (deadline === null ? duration !== null :
          !Number.isSafeInteger(duration) || duration <= 0 || duration > maxDurationMs)) return false;
    }
    if (value.checkingDeadline > value.updatedAt + checkingDurationMs ||
        value.dmDeadline > value.updatedAt + maxDurationMs ||
        value.fullDeadline > value.updatedAt + maxDurationMs) return false;
    if (value.dmMode === "DM_UNREAD") return value.unread === "positive";
    if (value.unread === "positive") return false;
    if (checking || value.dmMode === "TEMP_DM") return value.unread === "unknown";
    return true;
  }

  function reconcile(state, now, settings) {
    if (state.sendDeadline !== null && now >= state.sendDeadline) state.sendDeadline = null;
    if (state.fullDeadline !== null && now >= state.fullDeadline) {
      state.fullDeadline = null;
      state.fullDurationMs = null;
    }

    if (state.dmMode === "CHECKING" && now >= state.checkingDeadline) {
      // Anchor the fallback to the end of checking. Delayed alarms, sleep and
      // restart cannot shift this window forward.
      const deadline = state.checkingDeadline + settings.graceSeconds * 1000;
      if (now < deadline) setDM(state, "TEMP_DM", deadline, settings.graceSeconds * 1000);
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
      dmDurationMs: value.dmDurationMs ?? (value.dmDeadline === null ? null :
        Math.max(value.dmDeadline - now, AntiScrollSettings.normalize(settings).graceSeconds * 1000)),
      pendingRead: value.pendingRead === true,
      sendDeadline: value.sendDeadline ?? null,
      fullDeadline: value.fullDeadline,
      fullDurationMs: value.fullDurationMs ?? (value.fullDeadline === null ? null :
        Math.max(value.fullDeadline - now, AntiScrollSettings.normalize(settings).browseSeconds * 1000)),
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
      if (state.dmMode === "DM_UNREAD" || (state.dmMode === "TEMP_DM" && state.pendingRead)) {
        setDM(state, "DM_GRACE", now + settings.graceSeconds * 1000, settings.graceSeconds * 1000);
      } else if (state.dmMode !== "DM_GRACE") {
        setDM(state, "BLOCKED");
      }
    } else if (state.dmMode === "DM_UNREAD") {
      // Losing initialized evidence ends the indefinite unread grant. A single
      // fallback is available until another reliable positive is established.
      setDM(state, "TEMP_DM", now + settings.graceSeconds * 1000, settings.graceSeconds * 1000);
      state.pendingRead = true;
    }
  }

  function transition(previous, event, now, settings = AntiScrollSettings.defaults) {
    if (event?.type === "reset") return create(now);
    if (event?.type === "clock-rollback") return Object.freeze(blocked(now));
    const state = now < previous.updatedAt ? blocked(now) : { ...previous };
    settings = AntiScrollSettings.normalize(settings);
    reconcile(state, now, settings);

    if (event?.type === "observation") {
      applyObservation(state, event.kind, now, settings);
    } else if ((event?.type === "activity" || event?.type === "message-sent") &&
        state.dmMode === "DM_GRACE" && state.unread === "zero") {
      state.dmDeadline = now + settings.graceSeconds * 1000;
      state.dmDurationMs = settings.graceSeconds * 1000;
    }
    if (event?.type === "start-send" && state.sendDeadline === null &&
        state.dmMode !== "CHECKING" && state.fullDeadline === null) {
      state.sendDeadline = now + sendDurationMs;
    } else if (event?.type === "message-sent" && state.sendDeadline !== null) {
      state.sendDeadline = now + sendDurationMs;
    } else if (event?.type === "finish-full") {
      state.fullDeadline = null;
      state.fullDurationMs = null;
    } else if (event?.type === "start-full" && state.fullDeadline === null) {
      // The background dispatches this event only after validating the timed
      // challenge and the explicit start action. An active grant is immutable.
      const options = AntiScrollFriction.durationOptions(settings.browseSeconds * 1000);
      const duration = AntiScrollFriction.selectedDuration(event.durationMs, options);
      if (duration !== null) {
        state.fullDeadline = now + duration;
        state.fullDurationMs = duration;
      }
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
    const sendDeadline = state.sendDeadline !== null && now < state.sendDeadline ? state.sendDeadline : null;
    const sending = dmMode !== "DM_UNREAD" && sendDeadline !== null && sendDeadline >= (dmDeadline ?? 0);
    return Object.freeze({
      mode: fullDeadline !== null ? "FULL" : sending ? "DM_SEND" : dmMode,
      unread: state.unread,
      deadline: fullDeadline ?? (sending ? sendDeadline : dmDeadline),
      dmMode,
      dmDeadline,
      sendDeadline,
      fullDeadline,
      dmDurationMs: sending ? sendDurationMs : dmDeadline === null ? null : state.dmDurationMs,
      fullDurationMs: fullDeadline === null ? null : state.fullDurationMs,
    });
  }

  function nextDeadline(state) {
    const deadlines = [state.checkingDeadline, state.dmDeadline, state.sendDeadline, state.fullDeadline].filter(value => value !== null);
    return deadlines.length ? Math.min(...deadlines) : null;
  }

  globalThis.AntiScrollState = Object.freeze({ create, restore, transition, snapshot, nextDeadline });
})();
