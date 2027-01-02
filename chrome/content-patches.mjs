// Chrome injects manifest CSS at author origin and cannot filter response
// streams. Keep the Firefox sources intact while building the Chrome package.
function replaceOnce(source, before, after, file) {
  const index = source.indexOf(before);
  if (index < 0 || source.indexOf(before, index + before.length) >= 0) {
    throw new Error(`Chrome content patch no longer matches ${file}: ${before.slice(0, 60)}`);
  }
  return source.slice(0, index) + after + source.slice(index + before.length);
}

// No page-world interception or additional network permissions. The shared
// badge detector reports a positive immediately and a zero only after a badge
// was observed in the same continuous DOM. Initial empty badges stay unknown.
const badgeSession = `(() => {
  "use strict";
  const documentId = crypto.randomUUID();
  const listeners = new Set();
  let sequence = 0;
  let current = null;
  let root = document.documentElement;
  let stopBadge = null;
  let active = true;
  let generation = 0;
  function publish(result) {
    if (!result) return;
    current = Object.freeze({ ...result, sequence: ++sequence, decisionLatencyMs:
      Math.max(0, performance.now() - result.observedAt) });
    for (const listener of listeners) listener(current);
  }
  function onBadge(result) {
    if (!active) return;
    if (root !== document.documentElement) {
      restart(true);
      return;
    }
    if (current && current.kind === result.kind && current.count === result.count &&
        current.titleCount === result.titleCount) return;
    publish({ ...result, documentId });
  }
  function restart(reset) {
    const token = ++generation;
    stopBadge?.();
    stopBadge = null;
    root = document.documentElement;
    if (reset) publish({ kind: "unknown", count: null, source: "badge", observedAt: performance.now(),
      titleCount: AntiScrollDetection.parseTitle(document.title), documentId });
    if (!active || token !== generation) return;
    // start() emits synchronously. A subscriber may reconcile or replace the
    // root during that callback, so never install an obsolete stop handle.
    const stop = AntiScrollDetection.start(result => {
      if (token === generation) onBadge(result);
    });
    if (!active || token !== generation) stop();
    else stopBadge = stop;
  }
  function reconcile() {
    if (!active) return false;
    if (root !== document.documentElement) {
      restart(true);
      return true;
    }
    stopBadge?.reconcile?.();
    return false;
  }
  window.addEventListener("pagehide", () => { active = false; ++generation; stopBadge?.(); stopBadge = null; });
  window.addEventListener("pageshow", () => {
    if (active) return;
    active = true;
    restart(true);
  });
  globalThis.AntiScrollUnreadSession = Object.freeze({ getCurrent: () => current, reconcile,
    subscribe(listener) {
      listeners.add(listener);
      if (current) listener(current);
      return () => listeners.delete(listener);
    },
  });
  restart(false);
})();\n`;

// Specificity is deliberately higher than ordinary site author rules because
// Chrome has no manifest css_origin setting. The native page remains mounted.
const instagramGateCss = `
/* Chrome manifest CSS is author-origin. Reinforce the initial gate. */
:root:root:root:not([data-antiscroll-visible="true"]) {
  background: #000 !important; overflow: hidden !important;
}
:root:root:root:not([data-antiscroll-visible="true"]) > :not(#antiscroll-gate),
:root:root:root:not([data-antiscroll-visible="true"]) body :is(:modal, :popover-open, :fullscreen),
:root:root:root:not([data-antiscroll-visible="true"]) body ::backdrop {
  opacity: 0 !important; visibility: hidden !important;
  pointer-events: none !important; transition: none !important;
}
:root:root:root:not([data-antiscroll-visible="true"]) > #antiscroll-gate {
  position: fixed !important; inset: 0 !important;
  z-index: 2147483647 !important; opacity: 1 !important;
  visibility: visible !important;
}
`;

const youtubeGateCss = `
/* Chrome manifest CSS is author-origin. Reinforce the initial gate. */
:root:root:root:not([data-as-yt-open]) { background: #000 !important; overflow: hidden !important; }
:root:root:root:not([data-as-yt-open]) > body,
:root:root:root:not([data-as-yt-open]) > :not(head):not(body):not(#as-yt-gate) {
  opacity: 0 !important; visibility: hidden !important; pointer-events: none !important;
  transition: none !important;
}
:root:root:root:not([data-as-yt-open]) :is(dialog[open], [popover], :fullscreen) {
  display: none !important;
}
:root:root:root:not([data-as-yt-open]) > #as-yt-gate {
  position: fixed !important; inset: 0 !important; z-index: 2147483647 !important;
  opacity: 1 !important; visibility: visible !important;
}
`;

export function patchContent(file, source) {
  // Anchors also work on Windows checkouts with CRLF line endings.
  if (["content/controller.js", "content/youtube-controller.js"].includes(file)) {
    source = source.replace(/\r\n/g, "\n");
  }
  if (file === "content/observation-session.js") return badgeSession;
  if (file === "content/styles.css") return source + instagramGateCss;
  if (file === "content/youtube.css") return source + youtubeGateCss;
  if (file === "content/controller.js") {
    // A service worker can be stopped or fail to start temporarily. A failed
    // hello stays covered and retries with a capped backoff until it succeeds.
    return replaceOnce(source,
      '    if (!active || retryCount >= 3) return;\n' +
      '    retryTimer = setTimeout(sync, 250 * 2 ** retryCount++);',
      '    if (!active || document.hidden) return;\n' +
      '    retryTimer = setTimeout(sync, Math.min(30000, 250 * 2 ** Math.min(retryCount++, 7)));', file);
  }
  if (file === "content/youtube-controller.js") {
    return replaceOnce(source, '  render(); refresh();\n})();',
      '  window.addEventListener("pagehide", () => {\n' +
      '    // Cached documents must revalidate grants on restoration.\n' +
      '    ++revision; grant = null; render();\n' +
      '  });\n  render(); refresh();\n})();', file);
  }
  return source;
}
