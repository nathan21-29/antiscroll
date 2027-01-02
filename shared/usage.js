(() => {
  "use strict";

  const version = 1;
  const retentionDays = 90;
  const sites = ["instagram", "youtube"];
  const modes = ["messaging", "shared-media", "intentional-video", "recreational", "blocked"];
  const outcomes = ["leave", "cancel", "override"];
  const habitFields = ["attempts", "abandonments", "starts", "earlyFinishes", "expiries", "repeatStarts",
    "selectedMs", "selectedSessions", "foregroundMs", "measuredSessions", "unresolved"];
  const repeatWindowMs = 10 * 60 * 1000;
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
      playbackMs: 0, outcomes: Object.fromEntries(outcomes.map(outcome => [outcome, 0])),
      habit: { ...Object.fromEntries(habitFields.map(field => [field, 0])), observed: false } };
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
    let habitSinceDay = null;
    if (raw?.version !== version || !raw.days || typeof raw.days !== "object") return { version, days, habitSinceDay };
    const first = dayKey(shiftDay(now, -(retention - 1)));
    const last = dayKey(now);
    if (validDay(raw.habitSinceDay) && raw.habitSinceDay <= last) habitSinceDay = raw.habitSinceDay;
    for (const [day, source] of Object.entries(raw.days)) {
      if (!validDay(day) || day < first || day > last || !source || typeof source !== "object") continue;
      const target = emptyDay();
      for (const site of sites) {
        for (const mode of modes) target[site].foreground[mode] = counter(source[site]?.foreground?.[mode]);
        target[site].playbackMs = counter(source[site]?.playbackMs);
        for (const outcome of outcomes) target[site].outcomes[outcome] = counter(source[site]?.outcomes?.[outcome]);
        for (const field of habitFields) target[site].habit[field] = counter(source[site]?.habit?.[field]);
        target[site].habit.observed = source[site]?.habit?.observed === true;
      }
      days[day] = target;
    }
    return { version, days, habitSinceDay };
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

  function habitBucket(data, site, day) {
    if (!sites.includes(site) || !validDay(day)) return null;
    const habit = (data.days[day] ??= emptyDay())[site].habit;
    habit.observed = true;
    if (!data.habitSinceDay || day < data.habitSinceDay) data.habitSinceDay = day;
    return habit;
  }

  // Episode identities and lifecycle state are held only by the background tracker.
  function recordHabit(data, site, event, now, { attemptDay = null, selectedMs = null, repeat = false } = {}) {
    const fields = { attempt: "attempts", abandon: "abandonments", start: "starts",
      "early-finish": "earlyFinishes", expire: "expiries" };
    if (!sites.includes(site) || !Object.hasOwn(fields, event)) return;
    const habit = habitBucket(data, site, dayKey(now));
    if (!habit) return;
    const field = fields[event];
    habit[field] = add(habit[field], 1);
    if (event === "attempt") habit.unresolved = add(habit.unresolved, 1);
    if ((event === "abandon" || event === "start") && validDay(attemptDay) && data.days[attemptDay]) {
      const original = data.days[attemptDay][site].habit;
      original.unresolved = Math.max(0, original.unresolved - 1);
    }
    if (event === "start") {
      if (Number.isSafeInteger(selectedMs) && selectedMs > 0) {
        habit.selectedMs = add(habit.selectedMs, selectedMs);
        habit.selectedSessions = add(habit.selectedSessions, 1);
      }
      if (repeat) habit.repeatStarts = add(habit.repeatStarts, 1);
    }
  }

  // Attribute foreground to the grant's start day so session averages use
  // the same cohort as selected duration, even when a grant crosses midnight.
  function recordHabitForeground(data, site, start, end, firstMeasurement, sessionDay) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || end <= start || !data.days[sessionDay]) return false;
    const habit = habitBucket(data, site, sessionDay);
    if (!habit) return false;
    habit.foregroundMs = add(habit.foregroundMs, end - start);
    if (firstMeasurement) habit.measuredSessions = add(habit.measuredSessions, 1);
    return true;
  }

  function snapshot(data, now, retention = retentionDays) {
    if (![7, 30, 90].includes(retention)) retention = retentionDays;
    const days = {};
    for (const [day, value] of Object.entries(data.days)) days[day] = value;
    for (let offset = -Math.min(13, retention - 1); offset <= 0; offset++) {
      const key = dayKey(shiftDay(now, offset));
      days[key] ??= emptyDay();
    }
    return { version, today: dayKey(now), retentionDays: retention, days,
      habitTracking: { repeatWindowMs, sinceDay: data.habitSinceDay ?? null } };
  }

  globalThis.AntiScrollUsage = Object.freeze({ version, retentionDays, sites: Object.freeze(sites),
    modes: Object.freeze(modes), outcomes: Object.freeze(outcomes), dayKey, shiftDay, validDay,
    emptyDay, normalize, split, recordInterval, recordOutcome, recordHabit, recordHabitForeground,
    repeatWindowMs, snapshot });
})();
