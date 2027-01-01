(() => {
  "use strict";

  const defaults = Object.freeze({
    graceSeconds: 180,
    waitSeconds: 30,
    wordCount: 15,
    browseSeconds: 300,
    diagnostics: false,
    youtubeEnabled: true,
    youtubeBrowseSeconds: 300,
    youtubeDailySeconds: 1800,
    usageEnabled: true,
    usageRetentionDays: 90,
    frictionEnabled: true,
    frictionLevels: Object.freeze([
      Object.freeze({ wordCount: 15, waitSeconds: 30 }),
      Object.freeze({ wordCount: 25, waitSeconds: 60 }),
      Object.freeze({ wordCount: 50, waitSeconds: 120 }),
      Object.freeze({ wordCount: 100, waitSeconds: 180 }),
    ]),
  });
  const wordCounts = Object.freeze([10, 15, 25, 50, 100]);
  const usageRetentionDays = Object.freeze([7, 30, 90]);
  const durationLimits = Object.freeze({ min: 1, max: 3600 });

  function duration(value, fallback) {
    return Number.isInteger(value) && value >= durationLimits.min && value <= durationLimits.max
      ? value : fallback;
  }

  function normalize(value) {
    const levels = Array.isArray(value?.frictionLevels) && value.frictionLevels.length === 4
      ? Array.from(value.frictionLevels) : defaults.frictionLevels;
    const validLevels = levels.every((level, index) =>
      wordCounts.includes(level?.wordCount) && duration(level?.waitSeconds, null) !== null &&
      (index === 0 || (level.wordCount >= levels[index - 1].wordCount &&
        level.waitSeconds >= levels[index - 1].waitSeconds)));
    const frictionLevels = Object.freeze((validLevels ? levels : defaults.frictionLevels)
      .map(level => Object.freeze({ wordCount: level.wordCount, waitSeconds: level.waitSeconds })));
    return Object.freeze({
      graceSeconds: duration(value?.graceSeconds, defaults.graceSeconds),
      waitSeconds: duration(value?.waitSeconds, defaults.waitSeconds),
      wordCount: wordCounts.includes(value?.wordCount) ? value.wordCount : defaults.wordCount,
      browseSeconds: duration(value?.browseSeconds, defaults.browseSeconds),
      diagnostics: value?.diagnostics === true,
      youtubeEnabled: value?.youtubeEnabled !== false,
      youtubeBrowseSeconds: duration(value?.youtubeBrowseSeconds, defaults.youtubeBrowseSeconds),
      youtubeDailySeconds: Number.isInteger(value?.youtubeDailySeconds) && value.youtubeDailySeconds >= 1 &&
        value.youtubeDailySeconds <= 86400 ? value.youtubeDailySeconds : defaults.youtubeDailySeconds,
      usageEnabled: value?.usageEnabled !== false,
      usageRetentionDays: usageRetentionDays.includes(value?.usageRetentionDays)
        ? value.usageRetentionDays : defaults.usageRetentionDays,
      frictionEnabled: value?.frictionEnabled !== false,
      frictionLevels,
    });
  }

  globalThis.AntiScrollSettings = Object.freeze({ defaults, wordCounts, usageRetentionDays, durationLimits, normalize });
})();
