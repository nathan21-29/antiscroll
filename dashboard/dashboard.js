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
      definition(parent, "Next challenge", data.policy.wordCount + " words · " + data.policy.waitSeconds + " s wait");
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
    } catch {
      if (serial !== request) return;
      $("status").textContent = "Usage summaries could not be loaded. Reopen this page to retry.";
    }
  }

  $("refresh").addEventListener("click", load);
  addEventListener("focus", load);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && document.hasFocus() &&
        ["usageHistory", "settings", "recreationLedger", "youtubeAuthorization"].some(key => key in changes)) load();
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
