(() => {
  "use strict";
  const { start } = AntiScrollDetection;
  const startedAt = performance.now();
  let episode = 0;
  let pathname = location.pathname;
  let currentRoute = route();
  let observedRoot = document.documentElement;
  let observedMutationRoot = null;
  let lastVisibility = null;
  let scheduled = false;

  function route() {
    const path = location.pathname;
    if (path === "/") return "home";
    if (path === "/direct/inbox/") return "inbox";
    if (path.startsWith("/direct/t/")) return "thread";
    return "other";
  }
  function post(event) {
    browser.runtime.sendMessage({ type: "timing", timeOrigin: performance.timeOrigin,
      route: currentRoute, episode, ...event }).catch(() => {});
  }
  function resetEpisode(persisted = false) {
    episode += 1;
    lastVisibility = null;
    post({ event: "episode", navMs: performance.now(), persisted });
  }
  function checkEpisode() {
    const nextPath = location.pathname;
    const nextRoot = document.documentElement;
    const routeChanged = nextPath !== pathname;
    const rootChanged = nextRoot !== observedRoot;
    if (!routeChanged && !rootChanged) return;
    pathname = nextPath;
    currentRoute = route();
    observedRoot = nextRoot;
    if (rootChanged) observeRoot();
    resetEpisode();
    sampleVisibility();
  }
  function sampleVisibility() {
    scheduled = false;
    checkEpisode();
    const navMs = performance.now();
    const root = document.documentElement;
    const body = document.body;
    const nativeRevealed = root?.getAttribute("data-antiscroll-visible") === "true";
    const bodyVisible = body ? (() => {
      const style = getComputedStyle(body);
      return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
    })() : null;
    const gateHostPresent = Boolean(root?.querySelector("#antiscroll-gate"));
    const state = `${nativeRevealed}:${Boolean(body)}:${bodyVisible}:${gateHostPresent}`;
    if (state === lastVisibility) return;
    lastVisibility = state;
    post({ event: "visibility", navMs, nativeRevealed,
      bodyPresent: Boolean(body), bodyVisible, gateHostPresent });
  }
  function scheduleVisibility() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(sampleVisibility);
  }

  // This observer measures presentation only; it never informs classification.
  const visibilityObserver = new MutationObserver(records => {
    if (records.some(record => record.type === "attributes" || record.target === document.documentElement)) {
      scheduleVisibility();
    }
    checkEpisode();
  });
  function observeRoot() {
    if (document.documentElement === observedMutationRoot) return;
    visibilityObserver.disconnect();
    observedMutationRoot = document.documentElement;
    if (observedMutationRoot) visibilityObserver.observe(observedMutationRoot,
      { attributes: true, attributeFilter: ["data-antiscroll-visible"], childList: true });
  }
  observeRoot();
  new MutationObserver(() => {
    checkEpisode();
    observeRoot();
    scheduleVisibility();
  }).observe(document, { childList: true });

  post({ event: "start", navMs: startedAt });
  requestAnimationFrame(() => {
    const navMs = performance.now();
    const root = document.documentElement;
    const body = document.body;
    const nativeRevealed = root?.getAttribute("data-antiscroll-visible") === "true";
    const bodyVisible = body ? (() => {
      const style = getComputedStyle(body);
      return style.visibility !== "hidden" && style.display !== "none" && style.opacity !== "0";
    })() : null;
    post({ event: "first-frame", navMs, nativeRevealed, bodyPresent: Boolean(body), bodyVisible,
      gateHostPresent: Boolean(root?.querySelector("#antiscroll-gate")) });
    sampleVisibility();
  });

  start(result => {
    checkEpisode();
    post({ event: "signal", navMs: result.observedAt, kind: result.kind,
      count: result.count ?? null, titleCount: result.titleCount ?? null });
  });
  window.addEventListener("popstate", checkEpisode);
  window.addEventListener("pageshow", event => {
    if (event.persisted) resetEpisode(true);
    checkEpisode();
    scheduleVisibility();
  });
})();
