(() => {
  "use strict";

  const labels = Object.freeze({ DM_GRACE: "DM grace", TEMP_DM: "Temporary DMs", DM_SEND: "Messages", FULL: "Browsing", YT_FULL: "Browsing" });

  // The caller supplies the deadline and the duration captured when the grant
  // was created. This view never makes an access decision.
  function formatTime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const rest = seconds % 60;
    const pad = number => String(number).padStart(2, "0");
    return `${hours ? `${hours}:` : ""}${pad(minutes)}:${pad(rest)}`;
  }

  function mount(parent, { onFinish } = {}) {
    const host = document.createElement("div");
    const shadow = host.attachShadow({ mode: "closed" });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      :host {
        all: initial !important;
        position: fixed !important;
        right: max(12px, env(safe-area-inset-right)) !important;
        bottom: max(12px, env(safe-area-inset-bottom)) !important;
        z-index: 2147483646 !important;
        pointer-events: none !important;
        display: flex !important; align-items: center !important; gap: 6px !important;
        color-scheme: var(--as-color-scheme, dark) !important;
      }
      .indicator {
        display: flex; align-items: center; gap: 8px;
        box-sizing: border-box; padding: 7px 11px 7px 8px;
        border: 1px solid var(--as-border, #73645f); border-radius: 999px;
        background: var(--as-panel, #181615); color: var(--as-timer-fill, #f0d3c9);
        box-shadow: 0 2px 12px color-mix(in srgb, var(--as-shadow, #000) 40%, transparent);
        font: 600 13px/1.2 'AntiScroll Montserrat', Montserrat, system-ui, sans-serif;
        font-variant-numeric: tabular-nums;
      }
      .pie {
        display: block; width: 20px; height: 20px; flex: none; border-radius: 50%;
        background: conic-gradient(var(--as-timer-fill, #f0d3c9) 0deg var(--remaining), var(--as-timer-track, #50423e) var(--remaining) 360deg);
      }
      .mode { color: var(--as-secondary-text, #d0c1bd); font-weight: 400; }
      button {
        pointer-events: auto; cursor: pointer; padding: 7px 11px;
        border: 1px solid var(--as-border, #73645f); border-radius: 999px;
        background: var(--as-panel, #181615); color: var(--as-text, #f8f5f4);
        font: 600 13px/1.2 'AntiScroll Montserrat', Montserrat, system-ui, sans-serif;
      }
      button:hover:not(:disabled) { background: var(--as-raised, #332f2e); }
      button:focus-visible { outline: 2px solid var(--as-focus, #f0d3c9); outline-offset: 3px; }
      button:disabled { cursor: default; }
      button[hidden] { display: none !important; }
      @media (max-width: 420px), (max-height: 420px) {
        :host { right: 6px !important; bottom: 6px !important; }
        .indicator { padding: 4px 8px 4px 6px; gap: 5px; font-size: 12px; }
        .pie { width: 16px; height: 16px; }
        button { padding: 4px 8px; font-size: 12px; }
      }
    `);
    shadow.adoptedStyleSheets = [sheet];
    const indicator = document.createElement("div");
    indicator.className = "indicator";
    const pie = document.createElement("span");
    pie.className = "pie";
    const modeText = document.createElement("span");
    modeText.className = "mode";
    const timeText = document.createElement("span");
    indicator.setAttribute("aria-hidden", "true");
    indicator.append(pie, modeText, timeText);
    const finish = document.createElement("button");
    finish.type = "button";
    finish.textContent = "Finish browsing";
    finish.hidden = true;
    shadow.append(indicator, finish);
    const stopTheme = globalThis.AntiScrollThemes?.subscribe(theme =>
      globalThis.AntiScrollThemes.apply(host, theme));
    host.setAttribute("role", "timer");
    host.setAttribute("aria-live", "off");

    let grant = null;
    let timer = null;
    let expired = false;
    let destroyed = false;
    let finishing = false;

    finish.addEventListener("click", async event => {
      if (!event.isTrusted || !grant || finishing || !["FULL", "YT_FULL"].includes(grant.mode) ||
          grant.deadline <= Date.now() || typeof onFinish !== "function") return;
      const current = grant;
      finishing = true;
      finish.disabled = true;
      finish.textContent = "Finishing…";
      try { await onFinish(Object.freeze({ ...current })); } catch { /* Retry remains available. */ }
      if (grant === current && !destroyed) {
        finishing = false;
        finish.disabled = false;
        finish.textContent = "Finish browsing";
      }
    });

    function stopTimer() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }

    function hide() {
      stopTimer();
      host.remove();
      mountedAt = null;
    }

    let mountedAt = null;

    function render() {
      stopTimer();
      if (destroyed || !grant || expired) {
        hide();
        return;
      }
      const left = grant.deadline - Date.now();
      if (left <= 0) {
        expired = true;
        hide();
        return;
      }
      // No DOM or timer work is needed in a background tab. Visibility and
      // pageshow re-read the wall clock instead of replaying missed ticks.
      if (document.hidden) {
        hide();
        return;
      }
      const seconds = Math.ceil(left / 1000);
      const time = formatTime(seconds);
      const label = labels[grant.mode];
      if (modeText.textContent !== label) modeText.textContent = label;
      if (timeText.textContent !== time) timeText.textContent = time;
      const ratio = Math.max(0, Math.min(1, left / grant.durationMs));
      pie.style.setProperty("--remaining", `${ratio * 360}deg`);
      const accessible = `${label}, ${time} remaining`;
      const canFinish = typeof onFinish === "function" && ["FULL", "YT_FULL"].includes(grant.mode);
      finish.hidden = !canFinish;
      host.setAttribute("role", canFinish ? "group" : "timer");
      if (host.getAttribute("aria-label") !== accessible) host.setAttribute("aria-label", accessible);
      // Fullscreen puts the selected element in the top layer. A sibling of
      // that element cannot be seen or operated while the player is fullscreen.
      const fullscreen = document.fullscreenElement;
      const target = fullscreen && !["video", "audio", "iframe", "canvas", "img", "object", "embed"].includes(fullscreen.localName)
        ? fullscreen : parent;
      if (!host.isConnected || mountedAt !== target) {
        target.append(host);
        mountedAt = target;
      }
      // The ring and digits share the same one-second cadence. Wake at the
      // next rounded-second boundary, including when first mounted mid-second.
      timer = setTimeout(render, Math.max(1, left - (seconds - 1) * 1000));
    }

    function update(value) {
      if (destroyed) return;
      if (!value || !Object.hasOwn(labels, value.mode) || !Number.isFinite(value.deadline) ||
          !Number.isFinite(value.durationMs) || value.durationMs <= 0) {
        grant = null;
        expired = false;
        finishing = false;
        finish.disabled = false;
        finish.textContent = "Finish browsing";
        hide();
        return;
      }
      if (!grant || grant.mode !== value.mode || grant.deadline !== value.deadline ||
          grant.durationMs !== value.durationMs) {
        grant = { mode: value.mode, deadline: value.deadline, durationMs: value.durationMs };
        expired = false;
        finishing = false;
        finish.disabled = false;
        finish.textContent = "Finish browsing";
      }
      render();
    }

    function destroy() {
      destroyed = true;
      stopTheme?.();
      grant = null;
      hide();
      document.removeEventListener("visibilitychange", render);
      document.removeEventListener("fullscreenchange", render);
      window.removeEventListener("pageshow", render);
    }

    document.addEventListener("visibilitychange", render);
    document.addEventListener("fullscreenchange", render);
    window.addEventListener("pageshow", render);
    return Object.freeze({ update, destroy });
  }

  globalThis.AntiScrollCountdown = Object.freeze({ mount });
})();
