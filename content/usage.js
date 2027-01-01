(() => {
  "use strict";

  // The controller calls update after its gate has reconciled. This isolated
  // script never reads page-provided attributes or sends URLs or page text.
  let current = null;
  let inPage = true;
  let last = "";

  function report() {
    if (!current) return;
    const message = { type: "antiscroll:usage-view", ...current,
      visible: inPage && document.visibilityState === "visible" };
    const signature = JSON.stringify(message);
    if (signature === last) return;
    last = signature;
    browser.runtime.sendMessage(message).catch(() => { if (last === signature) last = ""; });
  }

  document.addEventListener("visibilitychange", report);
  addEventListener("pagehide", () => { inPage = false; report(); });
  addEventListener("pageshow", () => { inPage = true; last = ""; report(); });
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === browser.runtime.id && message?.type === "antiscroll:usage-refresh") {
      last = "";
      report();
    }
  });

  globalThis.AntiScrollUsageView = Object.freeze({
    update(site, mode, exposed, playing = false) {
      current = { site, mode, exposed: exposed === true, playing: playing === true };
      report();
    },
    refresh() { last = ""; report(); },
    clear() {
      if (current) { current = { ...current, exposed: false, playing: false }; report(); }
    },
  });
})();
