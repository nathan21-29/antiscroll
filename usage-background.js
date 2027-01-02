(() => {
  "use strict";

  // Only the policy authorities may set a tab's mode. The content view reports
  // visibility and whether that mode is actually exposed in its own document.
  function create({ storage, now = Date.now, schedule = setTimeout, unschedule = clearTimeout } = {}) {
    const U = AntiScrollUsage;
    const tabs = new Map();
    const seen = new Set();
    // Identities never leave memory. A bounded lifecycle cache deduplicates
    // retries and links foreground intervals to grants across tabs.
    const episodes = new Map();
    const lastEnds = new Map();
    const episodeLimit = 2048;
    const checkpointMs = 15000;
    const maximumGapMs = 30000;
    let data = U.normalize(null, now());
    let enabled = true;
    let retention = U.retentionDays;
    let focusedWindow = null;
    let activeTabs = new Map();
    let interval = null;
    let timer = null;
    let retentionTimer = null;
    let writes = Promise.resolve();
    let loaded = false;
    let storageReadable = true;
    let retentionDay = U.dayKey(now());
    let settings = AntiScrollSettings.defaults;
    let pruneOnLoad = false;

    function persist(force = false) {
      if (!loaded || !storage || (!storageReadable && !force)) return Promise.resolve(false);
      data = U.normalize(data, now(), retention);
      retentionDay = U.dayKey(now());
      const copy = JSON.parse(JSON.stringify(data));
      writes = writes.then(() => storage.set({ usageHistory: copy })).then(() => true, () => false);
      return writes;
    }

    const ready = (storage ? storage.get(["usageHistory", "settings"]).then(saved => {
      settings = AntiScrollSettings.normalize(saved.settings);
      retention = settings.usageRetentionDays;
      data = U.normalize(saved.usageHistory, now(), retention);
      enabled = settings.usageEnabled;
      pruneOnLoad = saved.usageHistory?.version === U.version && saved.usageHistory.days &&
        Object.keys(saved.usageHistory.days).some(day => !Object.hasOwn(data.days, day));
    }).catch(() => { enabled = false; storageReadable = false; }) : Promise.resolve()).then(async () => {
      loaded = true;
      if (pruneOnLoad) await persist();
      scheduleRetention();
      reconcile();
    });

    function scheduleRetention() {
      if (retentionTimer !== null) unschedule(retentionTimer);
      const time = now(), midnight = new Date(time);
      midnight.setHours(24, 0, 0, 0);
      retentionTimer = schedule(() => {
        retentionTimer = null;
        const normalized = U.normalize(data, now(), retention);
        const pruned = Object.keys(data.days).some(day => !Object.hasOwn(normalized.days, day));
        data = normalized;
        retentionDay = U.dayKey(now());
        if (pruned) persist();
        scheduleRetention();
      }, Math.max(1, midnight.getTime() - time));
      // Node test processes should not stay alive solely for retention.
      retentionTimer?.unref?.();
    }

    function eligible(time) {
      const tabId = activeTabs.get(focusedWindow);
      const tab = tabs.get(tabId);
      if (!loaded || !enabled || !tab || tab.private || !tab.visible || !tab.exposed ||
          (tab.deadline !== null && time >= tab.deadline)) return null;
      return { tabId, site: tab.site, mode: tab.viewMode, playing: tab.playing === true,
        sessionId: tab.viewMode === "recreational" ? tab.sessionId : null };
    }

    function same(a, b) {
      return a && b && a.tabId === b.tabId && a.site === b.site && a.mode === b.mode &&
        a.playing === b.playing && a.sessionId === b.sessionId;
    }

    function flush(time) {
      if (!interval) return;
      const end = Math.min(time, interval.deadline ?? Infinity);
      const elapsed = end - interval.start;
      // Sleep, clock changes and suspended extension processes cannot create
      // long intervals. At most one checkpoint's data is lost on a crash.
      if (elapsed > 0 && time - interval.start <= maximumGapMs) {
        if (U.dayKey(time) !== retentionDay) {
          data = U.normalize(data, time, retention);
          retentionDay = U.dayKey(time);
        }
        U.recordInterval(data, interval.site, interval.mode, interval.start, end, interval.playing);
        const episode = interval.sessionId && episodes.get(JSON.stringify([interval.site, interval.sessionId]));
        if (episode?.state === "started") {
          if (U.recordHabitForeground(data, interval.site, interval.start, end, !episode.measured, episode.startDay)) {
            episode.measured = true;
          }
        }
        persist();
      }
      interval = null;
    }

    function reconcile() {
      const time = now();
      if (timer !== null) unschedule(timer);
      timer = null;
      const next = eligible(time);
      if (interval && same(interval, next) && time >= interval.start && time - interval.start < checkpointMs &&
          (interval.deadline === null || time < interval.deadline)) {
        interval.deadline = tabs.get(next.tabId).deadline;
      } else {
        flush(time);
        if (next) interval = { ...next, start: time, deadline: tabs.get(next.tabId).deadline };
      }
      if (interval) {
        const delay = Math.max(1, Math.min(checkpointMs - (time - interval.start),
          (interval.deadline ?? Infinity) - time));
        timer = schedule(reconcile, delay);
      }
    }

    function setTab(tabId, spec) {
      if (!Number.isInteger(tabId) || tabId < 0 || !U.sites.includes(spec?.site) || !U.modes.includes(spec?.mode)) return;
      const old = tabs.get(tabId);
      const allowedModes = [...new Set([spec.mode, ...(Array.isArray(spec.allowedModes) ? spec.allowedModes : [])])]
        .filter(mode => U.modes.includes(mode));
      const sessionId = spec.private !== true && typeof spec.sessionId === "string" &&
        spec.sessionId.length > 0 && spec.sessionId.length <= 200 ? spec.sessionId : null;
      const unchanged = old && old.site === spec.site && old.mode === spec.mode &&
        JSON.stringify(old.allowedModes) === JSON.stringify(allowedModes) && old.private === (spec.private === true) &&
        old.sessionId === sessionId;
      tabs.set(tabId, { site: spec.site, mode: spec.mode, private: spec.private === true,
        allowedModes, sessionId, viewMode: unchanged ? old.viewMode : null,
        deadline: Number.isSafeInteger(spec.deadline) && spec.deadline >= 0 ? spec.deadline : null,
        visible: unchanged ? old.visible : false, exposed: unchanged ? old.exposed : false,
        playing: unchanged ? old.playing : false, documentId: old?.site === spec.site ? old.documentId : null });
      reconcile();
    }

    function view(tabId, report, documentId = null) {
      const tab = tabs.get(tabId);
      if (!tab || report?.site !== tab.site || !tab.allowedModes.includes(report?.mode)) return;
      if (tab.documentId && documentId && tab.documentId !== documentId) return;
      if (documentId) tab.documentId = documentId;
      tab.visible = report.visible === true;
      tab.exposed = report.exposed === true;
      tab.viewMode = report.mode;
      tab.playing = tab.site === "youtube" && ["intentional-video", "recreational"].includes(tab.viewMode)
        && tab.visible && tab.exposed && activeTabs.get(focusedWindow) === tabId && report.playing === true;
      reconcile();
    }

    function resetView(tabId, documentId = null) {
      const tab = tabs.get(tabId);
      if (tab) { tab.visible = false; tab.exposed = false; tab.playing = false; tab.documentId = documentId; }
      reconcile();
    }

    function removeTab(tabId, site) {
      if (site && tabs.get(tabId)?.site !== site) return;
      tabs.delete(tabId);
      // Removing an authority's claim does not deactivate the browser tab.
      // Its active status remains valid across a cross-site navigation.
      if (!site) for (const [windowId, id] of activeTabs) if (id === tabId) activeTabs.delete(windowId);
      reconcile();
    }

    function clearInactivePlayback() {
      const active = activeTabs.get(focusedWindow);
      for (const [id, tab] of tabs) if (id !== active) tab.playing = false;
    }
    function focus(windowId) { focusedWindow = windowId; clearInactivePlayback(); reconcile(); }
    function activate(windowId, tabId) { activeTabs.set(windowId, tabId); clearInactivePlayback(); reconcile(); }
    function closeWindow(windowId) {
      activeTabs.delete(windowId);
      if (focusedWindow === windowId) focusedWindow = null;
      reconcile();
    }

    async function outcome(site, kind, id, isPrivate) {
      await ready;
      if (!enabled || isPrivate || !U.sites.includes(site) || !U.outcomes.includes(kind) ||
          typeof id !== "string" || !id.length || id.length > 200) return;
      const key = JSON.stringify([site, kind, id]);
      if (seen.has(key)) return;
      seen.add(key);
      if (seen.size > 2048) seen.delete(seen.values().next().value);
      if (U.dayKey(now()) !== retentionDay) {
        data = U.normalize(data, now(), retention);
        retentionDay = U.dayKey(now());
      }
      U.recordOutcome(data, site, kind, now());
      await persist();
    }

    async function habit(site, event, id, options = {}) {
      await ready;
      if (!enabled || options?.private === true || !U.sites.includes(site) ||
          !["attempt", "abandon", "start", "early-finish", "expire"].includes(event) ||
          typeof id !== "string" || !id.length || id.length > 200) return;
      const key = JSON.stringify([site, id]);
      let episode = episodes.get(key);
      if ((event === "attempt" && episode) ||
          (event === "abandon" && episode?.state !== "attempted") ||
          (event === "start" && episode && episode.state !== "attempted") ||
          (["early-finish", "expire"].includes(event) && episode?.state !== "started")) return;
      const time = now();
      // Split any live foreground interval before changing the session state.
      flush(time);
      if (!episode) {
        episode = { state: null, attemptDay: null, startDay: null, measured: false };
        episodes.set(key, episode);
        if (episodes.size > episodeLimit) episodes.delete(episodes.keys().next().value);
      }
      const lastEnd = lastEnds.get(site);
      const repeat = event === "start" && Number.isSafeInteger(lastEnd) &&
        time >= lastEnd && time - lastEnd <= U.repeatWindowMs;
      U.recordHabit(data, site, event, time, { attemptDay: episode.attemptDay,
        selectedMs: options?.selectedMs, repeat });
      if (event === "attempt") { episode.state = "attempted"; episode.attemptDay = U.dayKey(time); }
      if (event === "abandon") episode.state = "abandoned";
      if (event === "start") { episode.state = "started"; episode.startDay = U.dayKey(time); }
      if (["early-finish", "expire"].includes(event)) {
        episode.state = "ended";
        lastEnds.set(site, time);
      }
      reconcile();
      await persist();
    }

    function resetHabitMemory() { episodes.clear(); lastEnds.clear(); }

    async function setEnabled(value) {
      await ready;
      const next = storageReadable && value === true;
      if (enabled === next) return;
      flush(now());
      enabled = next;
      resetHabitMemory();
      reconcile();
    }

    async function setPreferences(preferences) {
      await ready;
      const normalized = AntiScrollSettings.normalize(preferences);
      const nextRetention = normalized.usageRetentionDays;
      const nextEnabled = storageReadable && normalized.usageEnabled;
      // Policy limits may change without changing analytics preferences.
      settings = normalized;
      if (retention === nextRetention && enabled === nextEnabled) return;
      flush(now());
      const changedRetention = retention !== nextRetention;
      retention = nextRetention;
      enabled = nextEnabled;
      if (!enabled) resetHabitMemory();
      let saved = null;
      if (changedRetention) {
        // Prune the in-memory and durable copies immediately. Increasing the
        // setting later cannot recover discarded records.
        data = U.normalize(data, now(), retention);
        saved = persist();
      }
      reconcile();
      if (saved) await saved;
    }

    async function clear() {
      await ready;
      flush(now());
      data = U.normalize(null, now(), retention);
      resetHabitMemory();
      const saving = persist(true);
      reconcile();
      const saved = await saving;
      if (saved && !storageReadable) { storageReadable = true; enabled = settings.usageEnabled; }
      reconcile();
      return saved;
    }

    async function snapshot() {
      await ready;
      flush(now());
      const normalized = U.normalize(data, now(), retention);
      const pruned = Object.keys(data.days).some(day => !Object.hasOwn(normalized.days, day));
      data = normalized;
      reconcile();
      if (pruned) await persist();
      return { ...U.snapshot(data, now(), retention), enabled, limits: {
        instagramBrowseSeconds: settings.browseSeconds, dmGraceSeconds: settings.graceSeconds,
        youtubeEnabled: settings.youtubeEnabled, youtubeBrowseSeconds: settings.youtubeBrowseSeconds,
        youtubeDailySeconds: settings.youtubeDailySeconds,
      } };
    }

    return Object.freeze({ ready, setTab, view, resetView, removeTab, focus, activate, closeWindow,
      outcome, habit, setEnabled, setPreferences, clear, snapshot, hasTab: id => tabs.has(id), setPlayback(tabId, playing, documentId = null) {
        const tab = tabs.get(tabId);
        if (tab?.site !== "youtube" || (tab.documentId && documentId && tab.documentId !== documentId)) return;
        tab.playing = playing === true && tab.visible && tab.exposed && activeTabs.get(focusedWindow) === tabId
          && ["intentional-video", "recreational"].includes(tab.viewMode);
        reconcile();
      } });
  }

  globalThis.AntiScrollUsageTracker = Object.freeze({ create });

  if (typeof browser === "undefined") return;
  const service = create({ storage: browser.storage.local });
  globalThis.AntiScrollUsageService = service;

  // Window focus and active tabs are browser-owned. No tab URLs or identities
  // are stored. The initial query cannot overwrite a newer event.
  let focusGeneration = 0;
  const activationGeneration = new Map();
  function refreshFocusedView() {
    // The content view supplies the current native player state again after
    // focus changes, including when both windows remain visible.
    browser.windows.getLastFocused().then(window => {
      if (!window.focused) return;
      return browser.tabs.query({ active: true, windowId: window.id });
    }).then(tabs => {
      if (tabs?.[0] && service.hasTab(tabs[0].id)) {
        browser.tabs.sendMessage(tabs[0].id, { type: "antiscroll:usage-refresh" }, { frameId: 0 }).catch(() => {});
      }
    }).catch(() => {});
  }
  browser.windows.onFocusChanged.addListener(id => {
    focusGeneration++;
    service.focus(id === browser.windows.WINDOW_ID_NONE ? null : id);
    if (id !== browser.windows.WINDOW_ID_NONE) refreshFocusedView();
  });
  browser.tabs.onActivated.addListener(({ windowId, tabId }) => {
    activationGeneration.set(windowId, (activationGeneration.get(windowId) ?? 0) + 1);
    service.activate(windowId, tabId);
    if (service.hasTab(tabId)) {
      browser.tabs.sendMessage(tabId, { type: "antiscroll:usage-refresh" }, { frameId: 0 }).catch(() => {});
    }
  });
  browser.tabs.onRemoved.addListener(id => service.removeTab(id));
  browser.windows.onRemoved.addListener(id => { activationGeneration.delete(id); service.closeWindow(id); });
  browser.webNavigation.onCommitted.addListener(({ tabId, frameId, documentId }) => {
    if (frameId === 0) service.resetView(tabId, documentId ?? null);
  });
  const initialFocusGeneration = focusGeneration;
  browser.windows.getLastFocused().then(window => {
    if (focusGeneration === initialFocusGeneration && window.focused) service.focus(window.id);
  }).catch(() => {});
  browser.tabs.query({ active: true }).then(tabs => {
    for (const tab of tabs) if (!activationGeneration.has(tab.windowId)) service.activate(tab.windowId, tab.id);
  }).catch(() => {});
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) service.setPreferences(changes.settings.newValue);
  });

  function siteFor(value) {
    try {
      const url = new URL(value);
      if (url.protocol !== "https:") return null;
      if (["instagram.com", "www.instagram.com"].includes(url.hostname)) return "instagram";
      if (["youtube.com", "www.youtube.com", "m.youtube.com"].includes(url.hostname)) return "youtube";
    } catch {}
    return null;
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === "antiscroll:usage-view") {
      if (sender.id === browser.runtime.id && sender.frameId === 0 && sender.tab?.incognito !== true &&
          Number.isInteger(sender.tab?.id) && siteFor(sender.url) === message.site) {
        service.view(sender.tab.id, message, sender.documentId ?? null);
      }
      return undefined;
    }
    // Only extension pages may read or clear aggregates.
    if (!["antiscroll:usage-snapshot", "antiscroll:usage-clear"].includes(message?.type)) return undefined;
    if (sender.id !== browser.runtime.id || !sender.url?.startsWith(browser.runtime.getURL(""))) return undefined;
    if (sender.tab?.incognito === true) return Promise.resolve({ private: true });
    if (message.type === "antiscroll:usage-clear") return service.clear().then(ok => ({ ok }));
    return (async () => {
      const result = await service.snapshot();
      if (typeof AntiScrollRecreation !== "undefined") await AntiScrollRecreation.ready;
      const policy = typeof AntiScrollRecreation !== "undefined"
        ? await AntiScrollRecreation.policy({ private: false, now: Date.now() }) : null;
      const cooldown = globalThis.AntiScrollRecreation?.cooldown?.({ private: false, now: Date.now() }) ?? null;
      return { ...result, policy, cooldown };
    })();
  });
})();
