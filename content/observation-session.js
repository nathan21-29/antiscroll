(() => {
  "use strict";

  const documentId = crypto.randomUUID();
  const listeners = new Set();
  const nativeLeaseMs = 3000;
  let sequence = 0;
  let current = null;
  let root = document.documentElement;
  let pathname = location.pathname;
  // A native document ID already isolates the first episode. Firefox records
  // request starts in whole epoch milliseconds, including the navigation ms.
  let session = AntiScrollObservation.createObservationSession(documentId, Math.floor(performance.timeOrigin));
  let stopBadge = null;
  let active = true;
  let nativeLeaseUntil = null;
  let nativeLeaseTimer;
  let acceptNativeSince = -Infinity;

  function publish(result, decisionLatencyMs) {
    if (!result) return;
    const lease = result.kind === "positive" && result.source === "graphql"
      ? { nativeLeaseUntil: performance.timeOrigin + nativeLeaseUntil } : {};
    current = Object.freeze({ ...result, ...lease, sequence: ++sequence, decisionLatencyMs });
    for (const listener of listeners) listener(current);
  }

  function clearNativeLease() {
    clearTimeout(nativeLeaseTimer);
    nativeLeaseUntil = null;
  }

  function expireNativeLease() {
    if (!active || nativeLeaseUntil === null) return;
    const now = performance.now();
    if (now < nativeLeaseUntil) {
      // Timers may run slightly early after delay rounding. Keep the lease
      // bounded even when no further badge or controller events arrive.
      clearTimeout(nativeLeaseTimer);
      nativeLeaseTimer = setTimeout(expireNativeLease, nativeLeaseUntil - now);
      return;
    }
    // Only a request started after this window can establish a new native
    // positive. Delayed startup responses cannot renew the same episode.
    acceptNativeSince = performance.timeOrigin + nativeLeaseUntil;
    clearNativeLease();
    publish(session.expireNativePositive(now), 0);
  }

  function startNativeLease(observedAt) {
    if (nativeLeaseUntil !== null) return;
    nativeLeaseUntil = observedAt + nativeLeaseMs;
    nativeLeaseTimer = setTimeout(expireNativeLease, nativeLeaseMs);
  }

  function resetEpisode() {
    clearNativeLease();
    acceptNativeSince = -Infinity;
    root = document.documentElement;
    pathname = location.pathname;
    const observedAt = performance.now();
    // Firefox's webRequest timeStamp comes from Date.now(). Exclude the
    // entire reset millisecond, where an old and a new request are ambiguous.
    session = AntiScrollObservation.createObservationSession(documentId, Date.now() + 1);
    publish(session.badge({
      kind: "unknown",
      count: null,
      source: "badge",
      observedAt,
      titleCount: AntiScrollDetection.parseTitle(document.title),
    }), 0);
  }

  function reconcileEpisode() {
    if (root && root !== document.documentElement) {
      resetEpisode();
      return true;
    }
    root = document.documentElement;
    if (pathname !== location.pathname) {
      pathname = location.pathname;
      // Discard native requests from the previous route without discarding
      // continuous DOM evidence from the same document.
      acceptNativeSince = Date.now() + 1;
      clearNativeLease();
      publish(session.expireNativePositive(performance.now()), 0);
    }
    return false;
  }

  // A history update can change the route without mutating the badge or title.
  // Reacquire DOM evidence synchronously once the controller sees that change.
  function reconcile() {
    if (!active) return false;
    const routeChanged = pathname !== location.pathname;
    if (!reconcileEpisode()) {
      stopBadge?.reconcile?.();
      expireNativeLease();
      return routeChanged;
    }
    stopBadge?.();
    stopBadge = AntiScrollDetection.start(onBadge);
    return true;
  }

  function onBadge(result) {
    if (!active) return;
    reconcileEpisode();
    if (result.kind === "positive" || result.kind === "zero") clearNativeLease();
    else expireNativeLease();
    publish(session.badge(result), Math.max(0, performance.now() - result.observedAt));
  }

  function validNativeResult(result) {
    return result && result.source === "graphql" &&
      Number.isSafeInteger(result.sampledCount) && result.sampledCount >= 0 &&
      ["partial", "complete", "unknown"].includes(result.coverage) &&
      ((result.kind === "positive" && Number.isSafeInteger(result.count) && result.count > 0 &&
          result.count <= result.sampledCount) ||
       (result.kind === "unknown" && result.count === null));
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (!active || sender.id !== browser.runtime.id || message?.type !== "antiscroll:graphql-observation" ||
        !validNativeResult(message.result) || !Number.isFinite(message.requestStartedAt) ||
        !Number.isFinite(message.reliableAt)) return;
    reconcile();
    if (message.requestStartedAt < acceptNativeSince) return;
    const { kind, count, sampledCount, coverage } = message.result;
    const observedAt = performance.now();
    const result = session.graphql({ kind, count, sampledCount, coverage, source: "graphql" },
      message.requestStartedAt, observedAt);
    if (result?.kind === "positive") startNativeLease(observedAt);
    publish(result, Math.max(0, performance.timeOrigin + observedAt - message.reliableAt));
  });

  window.addEventListener("pagehide", () => {
    active = false;
    clearNativeLease();
    stopBadge?.();
  });

  window.addEventListener("pageshow", () => {
    if (active) return;
    active = true;
    resetEpisode();
    stopBadge = AntiScrollDetection.start(onBadge);
  });

  // The controller uses anonymous, ordered observations and explicitly reconciles
  // silent SPA history and root changes before requesting authorization again.
  globalThis.AntiScrollUnreadSession = Object.freeze({
    getCurrent: () => current,
    reconcile,
    subscribe(listener) {
      listeners.add(listener);
      if (current) listener(current);
      return () => listeners.delete(listener);
    },
  });
  stopBadge = AntiScrollDetection.start(onBadge);
})();
