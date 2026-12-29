(() => {
  "use strict";

  const intentKinds = new Set(["enter-submit", "nearby-button"]);

  function classifyCandidate(sample) {
    if (!sample || !intentKinds.has(sample.intentKind) || sample.sameEpisode !== true) return "ineligible";
    if (!Number.isFinite(sample.elapsedMs) || sample.elapsedMs < 0 || sample.elapsedMs > 10000) return "expired";
    if (sample.baseline === true) return "baseline-only";
    if (sample.failedRows > 0) return "failure-marker-after-intent";
    if (sample.pendingToAcknowledged > 0) return "pending-to-ack-after-intent";
    if (sample.freshTailRows > 0) return "fresh-tail-row-after-intent";
    if (sample.freshRows > 0) return "fresh-row-after-intent";
    return "intent-only";
  }

  function advanceIntent(intent, sample) {
    const candidate = classifyCandidate(sample);
    if (candidate === "expired" || candidate === "ineligible") {
      return {intent: null, candidate: null};
    }
    if (candidate === "baseline-only" || candidate === "intent-only" || intent.reported.has(candidate)) {
      return {intent, candidate: null};
    }
    // A fresh row may be optimistic. Keep observing the same intent so a later
    // acknowledgment or failure can be distinguished from the structural change.
    intent.reported.add(candidate);
    return {intent, candidate};
  }

  globalThis.AntiScrollActivityProbe = Object.freeze({ classifyCandidate, advanceIntent });
})();
