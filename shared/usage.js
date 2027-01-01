(() => {
  "use strict";

  const version = 1;
  const retentionDays = 90;
  const sites = ["instagram", "youtube"];
  const modes = ["messaging", "shared-media", "intentional-video", "recreational", "blocked"];
  const outcomes = ["leave", "cancel", "override"];
  const maxCounter = Number.MAX_SAFE_INTEGER;

  function dayKey(time) {
    const date = new Date(time);
    if (!Number.isFinite(date.getTime())) return null;
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0")].join("-");
  }

  function shiftDay(time, days) {
    const date = new Date(time);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + days);
    return date.getTime();
  }

  function validDay(key) {
    if (typeof key !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return false;
    const [year, month, day] = key.split("-").map(Number);
    return year >= 1970 && year <= 9998 && dayKey(new Date(year, month - 1, day, 12).getTime()) === key;
  }

  function emptySite() {
    return { foreground: Object.fromEntries(modes.map(mode => [mode, 0])),
      playbackMs: 0, outcomes: Object.fromEntries(outcomes.map(outcome => [outcome, 0])) };
  }

  function emptyDay() {
    return Object.fromEntries(sites.map(site => [site, emptySite()]));
  }

  function counter(value) {
    return Number.isSafeInteger(value) && value >= 0 ? value : 0;
  }

  function add(a, b) { return Math.min(maxCounter, counter(a) + counter(b)); }

  function normalize(raw, now, retention = retentionDays) {
    if (![7, 30, 90].includes(retention)) retention = retentionDays;
    const days = {};
    if (raw?.version !== version || !raw.days || typeof raw.days !== "object") return { version, days };
    const first = dayKey(shiftDay(now, -(retention - 1)));
    const last = dayKey(now);
    for (const [day, source] of Object.entries(raw.days)) {
      if (!validDay(day) || day < first || day > last || !source || typeof source !== "object") continue;
      const target = emptyDay();
      for (const site of sites) {
        for (const mode of modes) target[site].foreground[mode] = counter(source[site]?.foreground?.[mode]);
        target[site].playbackMs = counter(source[site]?.playbackMs);
        for (const outcome of outcomes) target[site].outcomes[outcome] = counter(source[site]?.outcomes?.[outcome]);
      }
      days[day] = target;
    }
    return { version, days };
  }

  // Calendar midnights are calculated locally, including daylight-saving changes.
  function split(start, end, visit) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end <= start) return;
    let cursor = start;
    while (cursor < end) {
      const midnight = new Date(cursor);
      midnight.setHours(24, 0, 0, 0);
      const next = Math.min(end, midnight.getTime());
      if (!Number.isFinite(next) || next <= cursor) break;
      visit(dayKey(cursor), next - cursor);
      cursor = next;
    }
  }

  function recordInterval(data, site, mode, start, end, playing) {
    if (!sites.includes(site) || !modes.includes(mode)) return;
    split(start, end, (day, ms) => {
      const bucket = (data.days[day] ??= emptyDay())[site];
      bucket.foreground[mode] = add(bucket.foreground[mode], ms);
      if (playing && site === "youtube" && ["intentional-video", "recreational"].includes(mode)) {
        bucket.playbackMs = add(bucket.playbackMs, ms);
      }
    });
  }

  function recordOutcome(data, site, outcome, now) {
    if (!sites.includes(site) || !outcomes.includes(outcome)) return;
    const bucket = (data.days[dayKey(now)] ??= emptyDay())[site];
    bucket.outcomes[outcome] = add(bucket.outcomes[outcome], 1);
  }

  function snapshot(data, now, retention = retentionDays) {
    if (![7, 30, 90].includes(retention)) retention = retentionDays;
    const days = {};
    for (const [day, value] of Object.entries(data.days)) days[day] = value;
    for (let offset = -Math.min(13, retention - 1); offset <= 0; offset++) {
      const key = dayKey(shiftDay(now, offset));
      days[key] ??= emptyDay();
    }
    return { version, today: dayKey(now), retentionDays: retention, days };
  }

  globalThis.AntiScrollUsage = Object.freeze({ version, retentionDays, sites: Object.freeze(sites),
    modes: Object.freeze(modes), outcomes: Object.freeze(outcomes), dayKey, shiftDay, validDay,
    emptyDay, normalize, split, recordInterval, recordOutcome, snapshot });
})();
