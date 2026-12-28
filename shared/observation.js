(() => {
  "use strict";

  // Scope evidence to one active document episode. A DOM-confirmed state
  // outranks delayed startup data, and partial zero never erases a positive.
  function createObservationSession(documentId, startedAt) {
    let sequence = 0;
    let seenReliableBadge = false;
    let lastPositiveRequest = -Infinity;
    let current = null;

    function publish(result, observedAt) {
      if (current && current.kind === result.kind && current.count === result.count &&
          current.source === result.source && current.titleCount === result.titleCount &&
          current.sampledCount === result.sampledCount && current.coverage === result.coverage) return null;
      current = Object.freeze({ ...result, documentId, observedAt, sequence: ++sequence });
      return current;
    }

    function badge(result) {
      if (result.kind === "positive" || result.kind === "zero") seenReliableBadge = true;
      if (result.kind === "unknown" && !seenReliableBadge && current?.kind === "positive") return null;
      return publish(result, result.observedAt);
    }

    function graphql(result, requestStartedAt, observedAt) {
      if (seenReliableBadge || !Number.isFinite(requestStartedAt) || requestStartedAt < startedAt ||
          requestStartedAt < lastPositiveRequest) return null;
      if (result.kind !== "positive") {
        if (current?.kind === "positive") return null;
        return publish(result, observedAt);
      }
      lastPositiveRequest = requestStartedAt;
      return publish(result, observedAt);
    }

    function expireNativePositive(observedAt) {
      if (seenReliableBadge || current?.kind !== "positive" || current.source !== "graphql") return null;
      return publish({ kind: "unknown", count: null, source: "graphql",
        sampledCount: current.sampledCount, coverage: current.coverage }, observedAt);
    }

    return Object.freeze({ badge, graphql, expireNativePositive, getCurrent: () => current });
  }

  globalThis.AntiScrollObservation = Object.freeze({ createObservationSession });
})();
