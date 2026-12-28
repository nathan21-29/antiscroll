(() => {
  "use strict";

  const defaults = Object.freeze({
    graceSeconds: 180,
    waitSeconds: 30,
    wordCount: 15,
    browseSeconds: 300,
    diagnostics: false,
  });
  const wordCounts = Object.freeze([10, 15, 25, 50, 100]);
  const durationLimits = Object.freeze({ min: 1, max: 3600 });

  function duration(value, fallback) {
    return Number.isInteger(value) && value >= durationLimits.min && value <= durationLimits.max
      ? value : fallback;
  }

  function normalize(value) {
    return Object.freeze({
      graceSeconds: duration(value?.graceSeconds, defaults.graceSeconds),
      waitSeconds: duration(value?.waitSeconds, defaults.waitSeconds),
      wordCount: wordCounts.includes(value?.wordCount) ? value.wordCount : defaults.wordCount,
      browseSeconds: duration(value?.browseSeconds, defaults.browseSeconds),
      diagnostics: value?.diagnostics === true,
    });
  }

  globalThis.AntiScrollSettings = Object.freeze({ defaults, wordCounts, durationLimits, normalize });
})();
