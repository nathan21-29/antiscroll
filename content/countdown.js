(() => {
  "use strict";

  const labels = Object.freeze({ DM_GRACE: "DM grace", TEMP_DM: "Temporary DMs", DM_SEND: "Messages", FULL: "Browsing" });

  // The caller supplies the deadline and the duration captured when the grant
  // was created. This view never makes an access decision.
  function formatTime(seconds) {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds / 60) % 60;
    const rest = seconds % 60;
    const pad = number => String(number).padStart(2, "0");
    return `${hours ? `${hours}:` : ""}${pad(minutes)}:${pad(rest)}`;
  }

  function mount(parent) {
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
      @media (max-width: 420px), (max-height: 420px) {
        :host { right: 6px !important; bottom: 6px !important; }
        .indicator { padding: 4px 8px 4px 6px; gap: 5px; font-size: 12px; }
        .pie { width: 16px; height: 16px; }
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
    shadow.append(indicator);
    const stopTheme = globalThis.AntiScrollThemes?.subscribe(theme =>
      globalThis.AntiScrollThemes.apply(host, theme));
    host.setAttribute("role", "timer");
    host.setAttribute("aria-live", "off");

    let grant = null;
    let timer = null;
    let expired = false;
    let destroyed = false;

    function stopTimer() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    }

    function hide() {
      stopTimer();
      host.remove();
    }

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
      if (host.getAttribute("aria-label") !== accessible) host.setAttribute("aria-label", accessible);
      if (!host.isConnected) parent.append(host);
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
        hide();
        return;
      }
      if (!grant || grant.mode !== value.mode || grant.deadline !== value.deadline ||
          grant.durationMs !== value.durationMs) {
        grant = { mode: value.mode, deadline: value.deadline, durationMs: value.durationMs };
        expired = false;
      }
      render();
    }

    function destroy() {
      destroyed = true;
      stopTheme?.();
      grant = null;
      hide();
      document.removeEventListener("visibilitychange", render);
      window.removeEventListener("pageshow", render);
    }

    document.addEventListener("visibilitychange", render);
    window.addEventListener("pageshow", render);
    return Object.freeze({ update, destroy });
  }

  globalThis.AntiScrollCountdown = Object.freeze({ mount });
})();
