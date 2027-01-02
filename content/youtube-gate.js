(() => {
  "use strict";
  const appearance = AntiScrollPauseAppearance;
  const host = document.createElement("div");
  host.id = "as-yt-gate";
  const root = host.attachShadow({ mode: "closed" });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host{all:initial;position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:var(--as-bg,#000);color:var(--as-text,#f8f5f4);color-scheme:var(--as-color-scheme,dark);font:400 16px/1.5 ${appearance.fontFamily};-moz-osx-font-smoothing:grayscale}
    ${appearance.backgroundStyles(":host(:not([hidden]))", ".glow-viewport:has(~ main section:not([hidden]))")}
    *{box-sizing:border-box} main{position:relative;z-index:1;width:min(92vw,540px);padding:24px;max-height:95vh;overflow:auto}
    h1{font-size:clamp(28px,6vw,52px);line-height:1.12;font-weight:600;letter-spacing:-.045em;margin:0 0 12px;text-shadow:0 2px 12px var(--as-shadow,#000)}
    p{color:var(--as-muted-text,#b9aaa6);text-shadow:0 1px 8px var(--as-shadow,#000),0 0 4px var(--as-shadow,#000)}
    form,.actions{display:flex;gap:8px;flex-wrap:wrap;margin:12px 0}
    button,input,select{font:inherit;border-radius:12px;border:1px solid var(--as-border,#666);padding:10px 14px}
    button{cursor:pointer;background:var(--as-panel,#292929);color:inherit}
    input,select{background:var(--as-input,#222);color:inherit;min-width:0}
    input{flex:1}
    button:focus-visible,input:focus-visible,select:focus-visible{outline:2px solid var(--as-focus,#f3cfc2);outline-offset:3px}
    #duration-choice{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;color:var(--as-muted-text,#b9aaa6);margin:12px 0}
    main:has(section:not([hidden])) #duration-choice{display:none}
    #duration-summary{color:var(--as-accent,#f0d3c9);font-weight:600}
    #cooldown{color:var(--as-muted-text,#b9aaa6)}
    #plan-label{display:flex;align-items:baseline;gap:8px;margin:12px 0}
    #plan-confirm{accent-color:var(--as-accent,#f0d3c9);flex:none}
    button:disabled{opacity:.5;cursor:default} [hidden]{display:none!important}
    .prompt{line-height:1.8;overflow-wrap:anywhere;color:var(--as-secondary-text,#ccc)}
    @media (forced-colors: active) {
      :host{background:Canvas;color:CanvasText}
      h1,p{text-shadow:none}
    }
    @media (max-width:420px), (max-height:480px) {
      main{width:100%;padding:12px;max-height:100vh}
      button,input,select{padding:7px 10px}
      form,.actions,#duration-choice{margin:8px 0}
    }
  `);
  root.adoptedStyleSheets = [sheet];
  const { viewport, effect } = appearance.mountBackground(host, () => host.isConnected && !host.hidden);
  root.append(viewport);
  const main = document.createElement("main"); root.append(main);
  main.innerHTML = `<h1>Pause on YouTube</h1><p id="status" role="status">Choose a video or search intentionally.</p>
    <form><input aria-label="Search YouTube" placeholder="Search YouTube" required><button>Search</button></form>
    <label id="duration-choice">Browsing duration<select id="duration" disabled></select></label>
    <div class="actions"><button id="watch" hidden>Watch this video</button><button id="continue" disabled>Continue anyway</button><button id="leave">Leave YouTube</button></div>
    <p id="budget"></p><p id="cooldown" role="status" hidden></p><section hidden><p id="duration-summary"></p><p id="timer" role="timer" aria-live="off"></p>
    <div id="alternative" hidden><p id="alternative-copy"></p><label id="plan-label" hidden>
      <input type="checkbox" id="plan-confirm">I have chosen what I want to do and when I will finish.</label></div>
    <p class="prompt" id="typing-prompt"></p>
    <input id="typing" aria-label="Type the displayed words" aria-describedby="typing-prompt" autocomplete="off" autocapitalize="off" spellcheck="false">
    <div class="actions"><button id="start" disabled>Start browsing</button><button id="cancel">Cancel</button></div></section>`;
  const el = s => root.querySelector(s);
  let durations = [];
  function durationText(ms) {
    const seconds = Math.ceil(ms / 1000);
    if (seconds % 60 === 0) return `${seconds / 60} ${seconds === 60 ? "minute" : "minutes"}`;
    return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
  }
  function setDurations(optionsMs) {
    const next = Array.isArray(optionsMs) ? [...new Set(optionsMs.filter(ms =>
      Number.isSafeInteger(ms) && ms > 0 && ms <= 3600000))].sort((a, b) => a - b).slice(0, 8) : [];
    if (next.length === durations.length && next.every((ms, i) => ms === durations[i])) return;
    const select = el("#duration"), previous = Number(select.value);
    durations = next;
    select.replaceChildren(...next.map(ms => {
      const option = document.createElement("option");
      option.value = String(ms);
      option.textContent = durationText(ms);
      return option;
    }));
    select.value = String(next.includes(previous) ? previous : next.at(-1) || "");
  }
  function setChallengeDuration(ms) {
    el("#duration-summary").textContent = Number.isSafeInteger(ms) && ms > 0
      ? `Browsing session · ${durationText(ms)}. You can finish early.` : "";
  }
  el("form").addEventListener("submit", e => {
    e.preventDefault(); const q = el("form input").value.trim();
    if (q) location.href = "https://www.youtube.com/results?search_query=" + encodeURIComponent(q);
  });
  function mount() {
    if (document.documentElement && !host.isConnected) {
      document.documentElement.append(host);
      if (!host.hidden) effect.activate();
    }
  }
  if (document.documentElement) mount(); else new MutationObserver((_, o) => { if (document.documentElement) { mount(); o.disconnect(); } }).observe(document, {childList:true});
  globalThis.AntiScrollYouTubeGate = {
    host, el, mount, setDurations, setChallengeDuration,
    show() {
      if (host.hidden) {
        host.hidden = false;
        if (host.isConnected) effect.activate();
      }
      mount();
    },
    hide() {
      effect.reset();
      host.hidden = true;
    },
  };
  globalThis.AntiScrollThemes?.subscribe(theme => {
    AntiScrollThemes.apply(host, theme);
    effect.setPalette(theme.colors.globe, theme.colors.ambient);
  });
  void appearance.loadFont();
})();
