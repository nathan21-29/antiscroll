(() => {
  "use strict";
  const B = AntiScrollYouTubeBudget, R = AntiScrollYouTubeRoutes;
  const grants = new Map(), challenges = new Map(), videos = new Map(), tabs = new Set(), episodes = new Map(), sessions = new Map();
  const alarm = "antiscroll:youtube-deadline";
  let checkpointTimer = null;
  let logical = Date.now(), lastMono = performance.now(), clockUnsafe = false;
  function clockNow() {
    const mono = performance.now(), wall = Date.now();
    logical = Math.max(wall, logical + Math.max(0, mono - lastMono));
    lastMono = mono;
    clockUnsafe = logical - wall > 2000;
    return Math.floor(logical);
  }
  let settings = AntiScrollSettings.defaults, records = {}, loaded;
  const fresh = now => ({ day: B.dayKey(now), usedMs: 0, deadline: null, updatedAt: now });
  const key = tab => typeof tab.cookieStoreId === "string" && tab.cookieStoreId.length > 0 && tab.cookieStoreId.length <= 128 ? (tab.incognito ? "private:" : "regular:") + tab.cookieStoreId : "private:tab:" + tab.id;
  loaded = browser.storage.local.get(["settings", "youtubeAuthorization"]).then(s => {
    settings = AntiScrollSettings.normalize(s.settings);
    records = s.youtubeAuthorization && typeof s.youtubeAuthorization === "object" ? s.youtubeAuthorization : {};
  }).catch(() => { records = null; });
  browser.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes.settings) {
      settings = AntiScrollSettings.normalize(changes.settings.newValue);
      if (!settings.youtubeEnabled) { videos.clear(); sessions.clear(); invalidateChallenges(() => true); }
      notify(); schedule();
      const configuration = settings;
      AntiScrollRecreation.run(async () => {
        await loaded;
        if (!records) return;
        const now = clockNow(), next = { ...records }, stagedGrants = new Map(grants), changes = [];
        for (const scope of ["regular:budget", "private:budget"]) {
          const old = grants.get(scope) || records[scope];
          if (!old) continue;
          let state = B.reconcile(old, now, configuration.youtubeDailySeconds * 1000);
          if (!configuration.youtubeEnabled) state = { ...state, deadline:null };
          stagedGrants.set(scope, state);
          if (scope === "regular:budget") next[scope] = state;
          const prefix = scope.startsWith("regular:") ? "regular:" : "private:";
          const owners = new Map([...Object.entries(records), ...grants]);
          for (const [key, own] of owners) {
            if (!key.startsWith(prefix) || key === scope || !Number.isSafeInteger(own?.deadline)) continue;
            const deadline = state.deadline === null ? null : Math.min(own.deadline, state.deadline);
            if (deadline !== own.deadline) changes.push({ scope: key, previous: own.deadline, deadline,
              cancel: !configuration.youtubeEnabled });
            if (deadline === null || deadline <= now) {
              stagedGrants.delete(key);
              if (prefix === "regular:") delete next[key];
            } else {
              const adjusted = { ...own, deadline };
              stagedGrants.set(key, adjusted);
              if (prefix === "regular:") next[key] = adjusted;
            }
          }
        }
        const ok = AntiScrollRecreation.adjustCooldown
          ? await AntiScrollRecreation.adjustCooldown({ site:"youtube", changes, writes:{youtubeAuthorization:next} })
          : await browser.storage.local.set({youtubeAuthorization:next}).then(() => true, () => false);
        if (ok) {
          records = next; grants.clear();
          for (const [key, value] of stagedGrants) grants.set(key, value);
          for (const change of changes) {
            const session = sessions.get(change.scope);
            if (!session) continue;
            if (change.deadline === null || change.deadline <= now) {
              sessions.delete(change.scope);
              if (!change.cancel) habit("expire", session.id, change.scope);
            } else session.deadline = change.deadline;
          }
        } else { records = null; grants.clear(); }
        schedule(); notify();
      }).catch(() => {});
    }
  });
  function notify(reason) {
    for (const tab of tabs) browser.tabs.sendMessage(tab, {type:"yt:refresh", ...(reason ? {reason} : {})}, {frameId:0}).catch(() => tabs.delete(tab));
  }
  function invalidateChallenges(predicate) {
    for (const [tab, entry] of challenges) if (predicate(entry, tab)) {
      challenges.delete(tab);
      browser.tabs.sendMessage(tab, {type:"yt:invalidate", id:entry.id}, {frameId:0}).catch(() => {});
    }
  }
  function schedule() {
    const now = clockNow();
    expireSessions(now);
    clearTimeout(checkpointTimer);
    const deadlines = [...Object.values(records || {}), ...grants.values()]
      .map(s => s?.deadline).filter(d => Number.isSafeInteger(d) && d > now);
    if (deadlines.length) {
      browser.alarms.create(alarm, {when:Math.min(...deadlines)});
      checkpointTimer = setTimeout(checkpoint, Math.min(30000, Math.max(1, Math.min(...deadlines)-now)));
    }
    else browser.alarms.clear(alarm).catch(() => {});
  }
  browser.alarms.onAlarm.addListener(a => { if (a.name === alarm) { notify(); schedule(); } });
  loaded.then(schedule);
  const budgetKey = k => k.startsWith("regular:") ? "regular:budget" : "private:budget";
  function habit(event, id, k, selectedMs) {
    if (id) Promise.resolve(globalThis.AntiScrollUsageService?.habit?.("youtube", event, id,
      { private: !k.startsWith("regular:"), selectedMs })).catch(() => {});
  }
  function expireSessions(now) {
    for (const [k, session] of sessions) if (now >= session.deadline) {
      sessions.delete(k);
      habit("expire", session.id, k);
    }
  }
  function durationOptions(k, now) {
    const state = read(k, now);
    const remaining = Math.max(0, settings.youtubeDailySeconds * 1000 - state.usedMs);
    const shared = budget(k, now);
    // A second container can join an existing shared allowance window without
    // moving its deadline forward.
    return AntiScrollFriction.durationOptions(settings.youtubeBrowseSeconds * 1000,
      Math.min(remaining, shared.deadline === null ? Infinity : Math.max(0, shared.deadline - now)));
  }
  function budget(k, now) {
    if (clockUnsafe || !records) return { ...fresh(now), usedMs:settings.youtubeDailySeconds * 1000 };
    const scope = budgetKey(k);
    const old = grants.get(scope) || records?.[scope];
    if (old) return B.reconcile(old, now, settings.youtubeDailySeconds * 1000);
    // Legacy per-container records cannot establish the shared remaining budget.
    if (scope === "regular:budget" && Object.keys(records || {}).some(key => key.startsWith("regular:"))) {
      return { ...fresh(now), usedMs:settings.youtubeDailySeconds * 1000 };
    }
    return fresh(now);
  }
  function read(k, now) {
    const shared = budget(k, now), own = grants.get(k) || records?.[k];
    const deadline = Number.isSafeInteger(own?.deadline) && shared.deadline !== null
      ? Math.min(own.deadline, shared.deadline) : null;
    return { ...shared, deadline:deadline !== null && deadline > now ? deadline : null };
  }
  function snapshot(k, tabId, now) {
    const state = read(k, now);
    return { fullDeadline: state.deadline, remainingMs: Math.max(0, settings.youtubeDailySeconds * 1000 - state.usedMs),
      ...AntiScrollRecreation.cooldown?.({ private: !k.startsWith("regular:") }),
      fullDurationMs: state.deadline === null ? null : (sessions.get(k)?.durationMs ?? grants.get(k)?.durationMs ?? records?.[k]?.durationMs ?? null),
      durationOptionsMs: durationOptions(k, now),
      videoId: videos.get(tabId)?.k === k ? videos.get(tabId).id : null, enabled: settings.youtubeEnabled !== false };
  }
  const types = new Set(["yt:state","yt:select","yt:challenge","yt:cancel","yt:submit","yt:leave","yt:playback","yt:end","yt:finish"]);
  browser.runtime.onMessage.addListener((m, sender) => {
    if (m?.type === "antiscroll:youtube-budget" && sender.id === browser.runtime.id && sender.url?.startsWith(browser.runtime.getURL(""))) {
      return AntiScrollRecreation.run(async () => { await loaded; return { remainingMs: snapshot(key(sender.tab || {cookieStoreId:"firefox-default", id:0}), 0, clockNow()).remainingMs }; });
    }
    if (!types.has(m?.type) || sender.id !== browser.runtime.id || sender.frameId !== 0 || !sender.tab || R.classify(sender.url).kind === "unknown" && !/^https:\/\/(www\.|m\.)?youtube\.com\//.test(sender.url || "")) return;
    return AntiScrollRecreation.run(async () => {
      await loaded;
      await AntiScrollRecreation.ready;
      const tab = sender.tab.id, k = key(sender.tab), now = clockNow(), route = R.classify(sender.url);
      expireSessions(now);
      if (m.type === "yt:state") tabs.add(tab);
      if (settings.youtubeEnabled === false) { globalThis.AntiScrollUsageService?.removeTab(tab, "youtube"); return { enabled: false }; }
      if (m.type === "yt:state") {
        tabs.add(tab);
        if (!episodes.has(tab)) episodes.set(tab, { native:sender.documentId, id:crypto.randomUUID() });
        const v = videos.get(tab);
        if (v && v.k !== k) videos.delete(tab);
        else if (v && route.kind === "watch" && v.id === route.id && (v.active || now < v.until)) v.active = true;
        else if (v && (v.active || now >= v.until || route.kind === "watch")) videos.delete(tab);
        const snap = snapshot(k, tab, now);
        const mode = snap.fullDeadline > now ? "recreational" : route.kind === "search" || route.kind === "watch" && route.id === snap.videoId ? "intentional-video" : "blocked";
        globalThis.AntiScrollUsageService?.setTab(tab, {site:"youtube", mode, private:!k.startsWith("regular:"), deadline:snap.fullDeadline, sessionId:mode === "recreational" ? sessions.get(k)?.id ?? null : null, allowedModes:[]});
        return snap;
      }
      if (m.type === "yt:playback") {
        if (episodes.get(tab)?.native !== sender.documentId) return false;
        globalThis.AntiScrollUsageService?.setPlayback(tab, m.playing === true, sender.documentId ?? null); return true;
      }
      if (m.type === "yt:end") {
        if (episodes.get(tab)?.native !== sender.documentId || videos.get(tab)?.k !== k) return false;
        videos.delete(tab); return true;
      }
      if (sender.tab.active === false) return false;
      if (m.type === "yt:finish") {
        const current = read(k, now), shared = budget(k, now);
        if (!episodes.has(tab) || episodes.get(tab).native !== sender.documentId ||
            current.deadline === null || !Number.isSafeInteger(m.deadline) || m.deadline !== current.deadline || !records) return false;
        const retained = { ...records };
        delete retained[k];
        const others = new Map([...Object.entries(records), ...grants]);
        const prefix = k.startsWith("regular:") ? "regular:" : "private:";
        const scope = budgetKey(k);
        const otherDeadlines = [...others].filter(([key, value]) => key !== k && key !== scope &&
          key.startsWith(prefix) && Number.isSafeInteger(value?.deadline) && value.deadline > now)
          .map(([, value]) => value.deadline);
        const next = { ...shared, deadline: otherDeadlines.length ? Math.min(shared.deadline ?? Infinity, Math.max(...otherDeadlines)) : null };
        retained[scope] = next;
        const ok = await AntiScrollRecreation.finishCooldown({ private: !k.startsWith("regular:"), now,
          site: "youtube", scope: k, deadline: m.deadline, writes: { youtubeAuthorization: retained } });
        if (!ok) return false;
        if (k.startsWith("regular:")) records = retained;
        grants.delete(k);
        grants.set(scope, next);
        habit("early-finish", sessions.get(k)?.id, k);
        sessions.delete(k);
        schedule(); notify(); return true;
      }
      if (m.type === "yt:select") {
        const target = R.classify(m.url);
        if (target.kind !== "watch" || !(route.kind === "search" || route.kind === "watch" && route.id === target.id)) return false;
        videos.set(tab, { k, id: target.id, until: now + 15000, active: route.kind === "watch" }); return true;
      }
      if (m.type === "yt:challenge") {
        if (snapshot(k, tab, now).remainingMs <= 0 || read(k, now).deadline) return null;
        if (AntiScrollRecreation.cooldown?.({ private: !k.startsWith("regular:") })?.cooldownUntil) return null;
        const options = durationOptions(k, now);
        const durationMs = AntiScrollFriction.selectedDuration(m.durationMs, options);
        if (durationMs === null) return null;
        const policy = await AntiScrollRecreation.policy({ private: !k.startsWith("regular:"), now });
        const challenge = AntiScrollChallenge.createChallenge({ wordCount: policy.wordCount, waitMs: policy.waitSeconds * 1000, now:Date.now(), monotonicNow:performance.now(), mode: policy.mode });
        const entry = { ...challenge, policy, durationMs, implicitDuration: m.durationMs === undefined,
          durationOptionsMs: options, episodeId: challenge.id, k, native: sender.documentId };
        habit("attempt", entry.episodeId, k, durationMs);
        challenges.set(tab, entry); return { ...challenge, policy, durationMs, durationOptionsMs: options };
      }
      if (m.type === "yt:cancel" || m.type === "yt:leave") {
        const entry = challenges.get(tab), episode = episodes.get(tab);
        if (m.type === "yt:cancel" && (!entry || entry.k !== k || entry.native !== sender.documentId || entry.id !== m.id)) return false;
        if (m.type === "yt:leave" && (!episode || episode.native !== sender.documentId)) return false;
        if (m.type === "yt:leave" || m.explicit === true) {
          globalThis.AntiScrollUsageService?.outcome("youtube", m.type === "yt:leave" ? "leave" : "cancel", m.type === "yt:leave" ? episode.id : entry.id, !k.startsWith("regular:"));
        }
        if (m.type === "yt:cancel" && m.explicit === true) habit("abandon", entry.episodeId, k);
        if (m.type === "yt:leave" && challenges.get(tab)?.native === sender.documentId) {
          habit("abandon", challenges.get(tab).episodeId, k);
        }
        challenges.delete(tab); return true;
      }
      if (m.type === "yt:submit") {
        const entry = challenges.get(tab);
        if (!entry || entry.k !== k || entry.native !== sender.documentId || entry.id !== m.id ||
            !AntiScrollChallenge.isComplete(entry, m.input, Date.now(), performance.now())) return false;
        const options = durationOptions(k, now);
        const durationMs = AntiScrollFriction.selectedDuration(entry.implicitDuration ? undefined : entry.durationMs, options);
        if (durationMs === null) {
          invalidateChallenges((pending, id) => id === tab);
          return false;
        }
        if (!records) return false;
        if (AntiScrollRecreation.cooldown?.({ private: !k.startsWith("regular:") })?.cooldownUntil) return false;
        const current = read(k, now), shared = budget(k, now);
        const nextShared = shared.deadline ? shared : B.start(shared, now, durationMs, settings.youtubeDailySeconds * 1000);
        const next = { ...nextShared, deadline: nextShared.deadline === null ? null : Math.min(nextShared.deadline, now + durationMs),
          durationMs };
        if (current.deadline || !next.deadline) return false;
        const retained = Object.fromEntries(Object.entries(records).filter(([key, value]) => key === "regular:budget" || value?.deadline > now));
        const writes = k.startsWith("regular:") ? { youtubeAuthorization: { ...retained, [budgetKey(k)]: nextShared, [k]: next } } : {};
        const result = await AntiScrollRecreation.commit({ private: !k.startsWith("regular:"), now, challenge: entry, writes, site: "youtube",
          scope: k, deadline: next.deadline });
        if (!result.ok) {
          if (result.reason === "stricter") {
            const policy = result.policy;
            const replacement = AntiScrollChallenge.createChallenge({ wordCount:policy.wordCount, waitMs:policy.waitSeconds*1000, now:Date.now(), monotonicNow:performance.now(), mode: policy.mode });
            const details = { durationMs: entry.durationMs, durationOptionsMs: durationOptions(k, clockNow()) };
            challenges.set(tab, { ...replacement, ...details, episodeId: entry.episodeId, policy, k, native:sender.documentId });
            return { replacement: { ...replacement, ...details, policy } };
          }
          return false;
        }
        if (k.startsWith("regular:")) records = writes.youtubeAuthorization;
        grants.set(k, next); grants.set(budgetKey(k), nextShared);
        sessions.set(k, { id: entry.episodeId, deadline: next.deadline, durationMs });
        habit("start", entry.episodeId, k, durationMs);
        challenges.delete(tab);
        invalidateChallenges(pending => pending.k === k);
        schedule(); notify(); return true;
      }
    });
  });
  browser.tabs.onRemoved.addListener(tab => AntiScrollRecreation.run(async () => { videos.delete(tab); challenges.delete(tab); tabs.delete(tab); episodes.delete(tab); globalThis.AntiScrollUsageService?.removeTab(tab, "youtube"); }));
  browser.webNavigation.onCommitted.addListener(d => {
    if (d.frameId !== 0) return;
    episodes.delete(d.tabId);
    if (!/^https:\/\/(www\.|m\.)?youtube\.com\//.test(d.url)) { tabs.delete(d.tabId); globalThis.AntiScrollUsageService?.removeTab(d.tabId, "youtube"); }
    const v = videos.get(d.tabId);
    if (v && !( !v.active && clockNow() < v.until && R.classify(d.url).id === v.id)) videos.delete(d.tabId);
    challenges.delete(d.tabId);
  });
  browser.webNavigation.onHistoryStateUpdated.addListener(d => {
    if (d.frameId !== 0 || !tabs.has(d.tabId)) return;
    const v = videos.get(d.tabId), r = R.classify(d.url);
    if (v?.active && (r.kind !== "watch" || r.id !== v.id)) videos.delete(d.tabId);
    browser.tabs.sendMessage(d.tabId, {type:"yt:refresh", reason:"route"}, {frameId:0}).catch(() => {});
  });
  browser.windows.onRemoved.addListener(() => AntiScrollRecreation.run(async () => {
    const windows = await browser.windows.getAll().catch(() => null);
    if (!windows || windows.some(w => w.incognito)) return;
    for (const k of grants.keys()) if (k.startsWith("private:")) grants.delete(k);
    for (const [tab, entry] of challenges) if (entry.k.startsWith("private:")) challenges.delete(tab);
    for (const [tab, video] of videos) if (video.k?.startsWith("private:")) videos.delete(tab);
    schedule();
  }));
  function checkpoint() {
    AntiScrollRecreation.run(async () => {
      await loaded;
      const now = clockNow(), scope = "regular:budget", old = grants.get(scope) || records?.[scope];
      expireSessions(now);
      if (old?.deadline && records) {
        const state = budget(scope, now), next = { ...records, [scope]:state };
        try { await browser.storage.local.set({youtubeAuthorization:next}); records = next; grants.set(scope,state); }
        catch { records = null; notify(); }
      }
      schedule();
    }).catch(() => {});
  }
  globalThis.AntiScrollYouTube = Object.freeze({ cooldownChanged: () => notify("policy"), dashboard: async () => {
    await loaded;
    const now = clockNow(), state = budget("regular:firefox-default", now);
    return { remainingMs:Math.max(0, settings.youtubeDailySeconds*1000-state.usedMs),
      fullDeadline:state.deadline, dailyMs:settings.youtubeDailySeconds*1000 };
  } });
  globalThis.AntiScrollYouTubeAuthorization = { remaining: async tab => { await loaded; return snapshot(key(tab), tab.id, clockNow()).remainingMs; } };
})();
