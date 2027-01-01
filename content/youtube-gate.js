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
    button,input{font:inherit;border-radius:12px;border:1px solid var(--as-border,#666);padding:10px 14px}
    button{cursor:pointer;background:var(--as-panel,#292929);color:inherit}
    input{background:var(--as-input,#222);color:inherit;min-width:0;flex:1}
    button:focus-visible,input:focus-visible{outline:2px solid var(--as-focus,#f3cfc2)}
    button:disabled{opacity:.5;cursor:default} [hidden]{display:none!important}
    .prompt{line-height:1.8;overflow-wrap:anywhere;color:var(--as-secondary-text,#ccc)}
    @media (forced-colors: active) {
      :host{background:Canvas;color:CanvasText}
      h1,p{text-shadow:none}
    }
  `);
  root.adoptedStyleSheets = [sheet];
  const { viewport, effect } = appearance.mountBackground(host, () => host.isConnected && !host.hidden);
  root.append(viewport);
  const main = document.createElement("main"); root.append(main);
  main.innerHTML = `<h1>Pause on YouTube</h1><p>Choose a video or search intentionally.</p>
    <form><input aria-label="Search YouTube" placeholder="Search YouTube" required><button>Search</button></form>
    <div class="actions"><button id="watch" hidden>Watch this video</button><button id="continue">Continue anyway</button><button id="leave">Leave YouTube</button></div>
    <p id="budget"></p><section hidden><p id="timer" role="status"></p><p class="prompt"></p>
    <input id="typing" aria-label="Type the displayed words" autocomplete="off" spellcheck="false">
    <div class="actions"><button id="start" disabled>Start browsing</button><button id="cancel">Cancel</button></div></section>`;
  const el = s => root.querySelector(s);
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
    host, el, mount,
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
