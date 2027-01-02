(() => {
  "use strict";

  const $ = id => document.getElementById(id);
  const labels = { messaging: "Messaging", "shared-media": "DM-shared media",
    "intentional-video": "Intentional search and video", recreational: "Recreational", blocked: "Pause screen" };
  const siteLabels = { instagram: "Instagram", youtube: "YouTube" };
  let data = null;
  let budget = null;
  let request = 0;

  function duration(ms) {
    const seconds = Math.floor(Math.max(0, ms || 0) / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor(seconds % 3600 / 60);
    return (hours ? hours + " h " : "") + (minutes ? minutes + " min " : "") + (seconds % 60) + " s";
  }

  function dateLabel(key) {
    const [year, month, day] = key.split("-").map(Number);
    return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" })
      .format(new Date(year, month - 1, day, 12));
  }

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }

  function row(parent, values) {
    const tr = element("tr");
    for (const value of values) tr.append(element("td", value));
    parent.append(tr);
  }

  function definition(parent, label, value) {
    const div = element("div");
    div.append(element("dt", label), element("dd", value));
    parent.append(div);
  }

  function totals(day) {
    let foreground = 0, playback = 0;
    for (const site of Object.values(day ?? {})) {
      foreground += Object.values(site.foreground ?? {}).reduce((sum, n) => sum + n, 0);
      playback += site.playbackMs ?? 0;
    }
    return { foreground, playback };
  }

  const habitKeys = ["attempts", "abandonments", "starts", "earlyFinishes", "expiries",
    "repeatStarts", "selectedMs", "selectedSessions", "foregroundMs", "measuredSessions", "unresolved"];

  function habitTotals(keys, onlySite) {
    const result = Object.fromEntries(habitKeys.map(key => [key, 0]));
    result.observed = false;
    for (const key of keys) {
      for (const [site, metrics] of Object.entries(data.days[key] ?? {})) {
        if (onlySite && site !== onlySite) continue;
        const habit = metrics?.habit;
        if (!habit) continue;
        result.observed ||= habit.observed === true;
        for (const field of habitKeys) {
          if (Number.isSafeInteger(habit[field]) && habit[field] >= 0) result[field] += habit[field];
        }
      }
    }
    return result;
  }

  function calendarDays(startOffset, count) {
    const [year, month, day] = data.today.split("-").map(Number);
    return Array.from({ length: count }, (_, i) => {
      const date = new Date(year, month - 1, day + startOffset + i, 12);
      return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"),
        String(date.getDate()).padStart(2, "0")].join("-");
    });
  }

  function rate(numerator, denominator) {
    return denominator > 0 ? Math.round(100 * numerator / denominator) + "%" : "—";
  }

  function habitSummary(parent, habit) {
    parent.replaceChildren();
    definition(parent, "Opening attempts", String(habit.attempts));
    definition(parent, "Abandoned before browsing", String(habit.abandonments));
    definition(parent, "Started browsing", String(habit.starts));
    definition(parent, "Abandonment rate", rate(habit.abandonments, habit.abandonments + habit.starts));
    definition(parent, "Finished early", String(habit.earlyFinishes));
    definition(parent, "Expired", String(habit.expiries));
    definition(parent, "Early finish rate", rate(habit.earlyFinishes, habit.earlyFinishes + habit.expiries));
    definition(parent, "Repeat starts", String(habit.repeatStarts));
    definition(parent, "Repeat start rate", rate(habit.repeatStarts, habit.starts));
    definition(parent, "Average foreground session", habit.measuredSessions
      ? duration(habit.foregroundMs / habit.measuredSessions) : "—");
    definition(parent, "Average selected duration", habit.selectedSessions
      ? duration(habit.selectedMs / habit.selectedSessions) : "—");
    definition(parent, "Unresolved attempts", String(habit.unresolved));
  }

  function renderHabitDay() {
    const key = $("day").value;
    const habit = habitTotals([key]);
    const since = data.habitTracking?.sinceDay;
    if ((!since || key < since) && !habit.observed) {
      $("habit-day").replaceChildren();
      definition($("habit-day"), "Habit data", "Not recorded for this day");
      return;
    }
    habitSummary($("habit-day"), habit);
  }

  function renderHabit() {
    const recent = calendarDays(-6, 7), previous = calendarDays(-13, 7);
    const current = habitTotals(recent), prior = habitTotals(previous);
    const tracking = data.habitTracking;
    const since = tracking?.sinceDay;
    const windowMinutes = Number.isFinite(tracking?.repeatWindowMs) && tracking.repeatWindowMs > 0
      ? Math.round(tracking.repeatWindowMs / 60000) : null;
    const coverage = !since ? "No habit tracking history has been recorded yet."
      : since > recent[0] ? "Habit tracking began " + dateLabel(since) + ". This week is incomplete."
      : "Shows recorded activity through today.";
    $("habit-coverage").textContent = coverage
      + " Counts and trends reflect recorded events. Collection gaps or browser restarts can affect comparisons."
      + " Unresolved attempts are not counted as abandoned." + (windowMinutes
      ? " Repeat starts occur within " + windowMinutes + " minutes after a previous session ends on the same site." : "")
      + (!data.enabled ? " Optional collection is currently off." : "");
    if (!since && !current.observed) {
      $("habit-week").replaceChildren();
      definition($("habit-week"), "Habit data", "No recorded episodes");
    } else {
      habitSummary($("habit-week"), current);
    }
    $("habit-sites").replaceChildren();
    for (const site of ["instagram", "youtube"]) {
      const habit = habitTotals(recent, site);
      const known = Boolean(since || habit.observed);
      row($("habit-sites"), [siteLabels[site], known ? String(habit.attempts) : "—",
        known ? String(habit.starts) : "—", known ? String(habit.repeatStarts) : "—"]);
    }
    if (data.retentionDays < 14 || !since || since > previous[0]) {
      $("habit-change").textContent = "A full previous seven-day period is unavailable for comparison.";
      return;
    }
    const change = (n, label) => n === 0 ? "no change in " + label
      : Math.abs(n) + (n > 0 ? " more " : " fewer ") + label;
    const parts = [change(current.attempts - prior.attempts, "attempts"),
      change(current.starts - prior.starts, "starts"),
      change(current.repeatStarts - prior.repeatStarts, "repeat starts")];
    const a = current.abandonments + current.starts, b = prior.abandonments + prior.starts;
    if (a && b) {
      const points = Math.round(100 * current.abandonments / a - 100 * prior.abandonments / b);
      parts.push(points === 0 ? "no change in abandonment rate"
        : Math.abs(points) + " percentage points " + (points > 0 ? "higher" : "lower") + " abandonment rate");
    } else {
      parts.push("abandonment rate unavailable");
    }
    if (current.measuredSessions && prior.measuredSessions) {
      const delta = Math.round(current.foregroundMs / current.measuredSessions - prior.foregroundMs / prior.measuredSessions);
      parts.push(delta === 0 ? "no change in average foreground length"
        : duration(Math.abs(delta)) + (delta > 0 ? " longer" : " shorter") + " average foreground length");
    }
    $("habit-change").textContent = "Compared with the previous seven days, " + parts.join(", ") + ".";
  }

  function renderDay() {
    if (!data) return;
    const day = data.days[$("day").value];
    const total = totals(day);
    $("day-summary").textContent = duration(total.foreground) + " foreground · " + duration(total.playback) + " playback";
    $("breakdown").replaceChildren();
    $("choices").replaceChildren();
    let leaves = 0, cancels = 0, overrides = 0;
    for (const [site, metrics] of Object.entries(day ?? {})) {
      for (const [mode, ms] of Object.entries(metrics.foreground)) {
        if (ms > 0) row($("breakdown"), [siteLabels[site], labels[mode], duration(ms)]);
      }
      leaves += metrics.outcomes.leave;
      cancels += metrics.outcomes.cancel;
      overrides += metrics.outcomes.override;
    }
    if (!$("breakdown").children.length) row($("breakdown"), ["No activity", "—", "0 s"]);
    definition($("choices"), "Leave actions", String(leaves));
    definition($("choices"), "Canceled challenges", String(cancels));
    definition($("choices"), "Completed overrides", String(overrides));
    renderHabitDay();
  }

  function renderTrend() {
    const keys = Object.keys(data.days).sort();
    const recent = keys.slice(-7);
    const values = recent.map(key => totals(data.days[key]));
    const max = Math.max(1, ...values.map(value => value.foreground));
    $("bars").replaceChildren();
    $("trend").replaceChildren();
    recent.forEach((key, i) => {
      const value = values[i];
      const bar = element("div", undefined, "bar-column");
      const fill = element("div", undefined, "bar-fill");
      fill.style.height = (100 * value.foreground / max) + "%";
      bar.append(fill, element("span", dateLabel(key), "bar-label"));
      $("bars").append(bar);
      row($("trend"), [dateLabel(key), duration(value.foreground), duration(value.playback)]);
    });
    const sum = list => list.reduce((n, key) => n + totals(data.days[key]).foreground, 0);
    const current = sum(keys.slice(-7)), previous = sum(keys.slice(-14, -7));
    if (data.retentionDays < 14) {
      $("comparison").textContent = "Last 7 days: " + duration(current) +
        ". The previous week is outside the current retention period.";
      return;
    }
    const difference = current - previous;
    $("comparison").textContent = "Last 7 days: " + duration(current) + ". Previous 7 days: " + duration(previous) +
      ". " + (difference === 0 ? "No difference." : duration(Math.abs(difference)) +
      (difference > 0 ? " more." : " less."));
  }

  function renderPolicy() {
    const parent = $("policy");
    parent.replaceChildren();
    if (data.limits) {
      const limits = data.limits;
      definition(parent, "Instagram browsing window", duration(limits.instagramBrowseSeconds * 1000));
      definition(parent, "DM grace period", duration(limits.dmGraceSeconds * 1000));
      definition(parent, "YouTube browsing window", limits.youtubeEnabled ? duration(limits.youtubeBrowseSeconds * 1000) : "Disabled");
      definition(parent, "YouTube daily allowance", limits.youtubeEnabled ? duration(limits.youtubeDailySeconds * 1000) : "Disabled");
    }
    if (data.policy) {
      definition(parent, "Friction tier", data.policy.enabled ? String(data.policy.tier) : "Disabled");
      definition(parent, "Completed overrides today", String(data.policy.count));
      const mode = data.policy.mode === undefined ? "typing" : data.policy.mode;
      const names = { wait: "Quiet pause", breathing: "Breathing pause", planning: "Session planning" };
      const challenge = mode === "typing" ? data.policy.wordCount + " words"
        : Object.hasOwn(names, mode) ? names[mode] : null;
      definition(parent, "Next challenge", challenge && Number.isFinite(data.policy.waitSeconds)
        ? challenge + " · " + data.policy.waitSeconds + " s wait" : "Unavailable");
    }
    if (data.cooldown) {
      const cooldown = data.cooldown;
      const until = cooldown.cooldownUntil;
      let status = cooldown.cooldownEnabled ? "No active cooldown" : "Disabled";
      if (cooldown.cooldownEnabled && Number.isSafeInteger(until) && until > Date.now()) {
        const date = new Date(until);
        if (Number.isFinite(date.getTime())) {
          status = "Until " + new Intl.DateTimeFormat(undefined, {
            month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
          }).format(date);
        }
      }
      definition(parent, "Browsing cooldown", status);
      if (cooldown.cooldownEnabled && Number.isInteger(cooldown.cooldownTier) && cooldown.cooldownTier > 0) {
        definition(parent, "Cooldown streak tier", String(cooldown.cooldownTier));
      }
    }
    if (Number.isFinite(budget?.remainingMs)) {
      definition(parent, "YouTube recreational allowance remaining", duration(budget.remainingMs));
      definition(parent, "Allowance accounting", "Elapsed grant time, including time away from the tab");
    }
    if (!parent.children.length) definition(parent, "Policy", "No policy information available");
  }

  async function load() {
    const serial = ++request;
    try {
      const [result, allowance] = await Promise.all([
        browser.runtime.sendMessage({ type: "antiscroll:usage-snapshot" }),
        browser.runtime.sendMessage({ type: "antiscroll:youtube-budget" }).catch(() => null),
      ]);
      if (serial !== request) return;
      if (result?.private) {
        $("status").textContent = "Usage statistics are unavailable in private windows.";
        $("clear").disabled = true;
        $("refresh").disabled = true;
        return;
      }
      if (!result?.days) throw new Error("No usage snapshot");
      data = result;
      budget = allowance;
      $("status").textContent = data.enabled ? "" : "Optional statistics are off. Existing history remains until cleared or pruned.";
      $("retention").textContent = "Optional aggregates are kept for up to " + data.retentionDays +
        " local calendar days. Private windows are excluded. Clearing statistics leaves access policy counters intact.";
      const selection = $("day").value;
      const keys = Object.keys(data.days).sort().reverse();
      $("day").replaceChildren(...keys.map(key => {
        const option = element("option", dateLabel(key) + " · " + key);
        option.value = key;
        return option;
      }));
      $("day").value = keys.includes(selection) ? selection : data.today;
      renderPolicy();
      renderDay();
      renderTrend();
      renderHabit();
    } catch {
      if (serial !== request) return;
      $("status").textContent = "Usage summaries could not be loaded. Reopen this page to retry.";
    }
  }

  $("refresh").addEventListener("click", load);
  addEventListener("focus", load);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && document.hasFocus() &&
        ["usageHistory", "settings", "recreationLedger", "cooldownLedger", "youtubeAuthorization"].some(key => key in changes)) load();
  });
  $("day").addEventListener("change", renderDay);
  $("clear").addEventListener("click", () => { $("confirm").hidden = false; $("clear-cancel").focus(); });
  $("clear-cancel").addEventListener("click", () => { $("confirm").hidden = true; $("clear").focus(); });
  $("clear-confirm").addEventListener("click", async () => {
    try {
      const result = await browser.runtime.sendMessage({ type: "antiscroll:usage-clear" });
      if (!result?.ok) throw new Error("History was not cleared");
      $("confirm").hidden = true;
      $("clear").focus();
      await load();
      $("status").textContent = "Statistics history cleared.";
    } catch { $("status").textContent = "Could not clear statistics. Please try again."; }
  });
  AntiScrollThemes.subscribe(theme => AntiScrollThemes.apply(document.documentElement, theme));
  load();
})();
