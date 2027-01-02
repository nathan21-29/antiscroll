(() => {
  "use strict";

  const alarmPrefix = "antiscroll:deadline:";
  const instagram = { url: [{ schemes: ["https"], hostEquals: "www.instagram.com" },
    { schemes: ["https"], hostEquals: "instagram.com" }] };
  const authority = AntiScrollState;
  const documents = new Map();
  const committed = new Map();
  const retired = new Map();
  const retiredLimit = 64;
  const activeTabs = new Map();
  const challenges = new Map();
  const contexts = new Map();
  const ephemeralTabs = new Map();
  const instance = crypto.randomUUID();
  const nativeLeaseMs = 3000;
  // Firefox can round or jitter high-resolution clocks independently in
  // content and extension contexts. Allow two 100 ms buckets of skew, then
  // clamp to the background clock before using the timestamp for ordering.
  const observationClockSkewMs = 200;
  let settings = AntiScrollSettings.defaults;
  let storageReadable = true;
  let queue = Promise.resolve();
  let recreationLedger = null;
  let privateLedger = null;
  let cooldownLedger = null, privateCooldown = null;
  const cooldownAlarm = "antiscroll:cooldown";
  let cooldownTimer = null;

  function isInstagram(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && ["www.instagram.com", "instagram.com"].includes(url.hostname);
    } catch { return false; }
  }

  function contextKey(tab) {
    // Firefox exposes cookieStoreId on the trusted MessageSender tab object.
    // Private sessions are deliberately memory-only. Missing metadata is
    // isolated per tab rather than guessed to be the default cookie store.
    if (typeof tab.cookieStoreId === "string" && tab.cookieStoreId.length > 0 && tab.cookieStoreId.length <= 128) {
      return { key: `${tab.incognito === true ? "private" : "regular"}:${tab.cookieStoreId}`, persistent: tab.incognito !== true };
    }
    return { key: `unknown-tab:${tab.id}`, persistent: false };
  }

  function send(tabId, document, message) {
    const options = document.nativeId ? { documentId: document.nativeId } : { frameId: 0 };
    browser.tabs.sendMessage(tabId, { ...message, documentId: document.id }, options).catch(() => {});
  }

  function enqueue(work) {
    const task = queue.then(work);
    queue = task.catch(() => {});
    return task;
  }

  function alarmName(ctx) { return `${alarmPrefix}${encodeURIComponent(ctx.key)}`; }

  function createContext(key, persistent, saved) {
    const now = Date.now();
    let state;
    let latestReliableAt = -Infinity;
    let nativeLeaseBoundary = null;
    if (saved) {
      state = authority.restore(saved, now, settings);
      if (saved.version === state.version && Number.isSafeInteger(saved.updatedAt) && saved.updatedAt >= 0 && saved.updatedAt <= now) {
        if (Number.isFinite(saved.reliableObservationAt) && saved.reliableObservationAt >= 0 && saved.reliableObservationAt <= now) {
          latestReliableAt = saved.reliableObservationAt;
        }
        if (Number.isSafeInteger(saved.nativeLeaseBoundary) && saved.nativeLeaseBoundary >= 0 &&
            saved.nativeLeaseBoundary <= saved.updatedAt + nativeLeaseMs) nativeLeaseBoundary = saved.nativeLeaseBoundary;
      }
    } else state = authority.create(now);
    return { key, persistent, state, sessionId: null, sourceTab: null, latestReliableAt, nativeLeaseDeadline: null,
      nativeLeaseBoundary, revision: 0, currentSnapshot: null, lastSaved: null, deadlineTimer: null, retryTimer: null,
      storageHealthy: storageReadable };
  }

  function contextFor(tab) {
    const spec = contextKey(tab);
    let ctx = contexts.get(spec.key);
    if (!ctx) {
      ctx = createContext(spec.key, spec.persistent, spec.persistent ? loadedContexts[spec.key] : null);
      contexts.set(spec.key, ctx);
    }
    return ctx;
  }

  function releaseEphemeralContext(key) {
    const ctx = contexts.get(key);
    if (!ctx || ctx.persistent || [...ephemeralTabs.values()].includes(key) ||
        [...documents.values()].some(document => document.partitionKey === key)) return;
    clearTimeout(ctx.deadlineTimer);
    clearTimeout(ctx.retryTimer);
    browser.alarms.clear(alarmName(ctx)).catch(() => {});
    contexts.delete(key);
  }

  function trackEphemeralTab(tabId, ctx) {
    const previous = ephemeralTabs.get(tabId);
    if (ctx.persistent) ephemeralTabs.delete(tabId);
    else ephemeralTabs.set(tabId, ctx.key);
    if (previous && previous !== ctx.key) releaseEphemeralContext(previous);
  }

  function releaseEphemeralTab(tabId) {
    const key = ephemeralTabs.get(tabId);
    if (!key) return;
    ephemeralTabs.delete(tabId);
    releaseEphemeralContext(key);
  }

  let loadedContexts = {};
  function loadStorage() {
    return browser.storage.local.get(["settings", "authorization", "authorizationContexts", "recreationLedger", "cooldownLedger"]).then(stored => {
      storageReadable = true;
      settings = AntiScrollSettings.normalize(stored.settings);
      recreationLedger = stored.recreationLedger ?? null;
      cooldownLedger = stored.cooldownLedger ?? null;
      loadedContexts = stored.authorizationContexts && typeof stored.authorizationContexts === "object"
        ? stored.authorizationContexts : {};
      loadedContexts = Object.fromEntries(Object.entries(loadedContexts)
        .filter(([key, value]) => key.startsWith("regular:") && key.length > 8 && key.length <= 136 &&
          value && typeof value === "object"));
      // Old authorization had no cookie-store identity. Revoke it rather than
      // attributing a possibly cross-container grant to the default store.
      if (stored.authorization && !loadedContexts["regular:firefox-default"]) {
        const legacy = createContext("regular:firefox-default", true);
        legacy.state = authority.transition(legacy.state, { type: "observation", kind: "zero" }, Date.now(), settings);
        loadedContexts[legacy.key] = legacy.state;
      }
      for (const [key, saved] of Object.entries(loadedContexts)) {
        const ctx = createContext(key, true, saved);
        contexts.set(key, ctx);
        updateAlarm(ctx, Date.now());
      }
    }).catch(() => { storageReadable = false; });
  }
  const loaded = loadStorage();

  function recreationPolicy({ private: ephemeral = false, now = Date.now(), mode = null } = {}) {
    const ledger = AntiScrollFriction.ledgerFor(ephemeral ? privateLedger : recreationLedger, now);
    return AntiScrollFriction.policy(settings, ledger.count, ledger.day, mode);
  }

  function cooldownState(ephemeral, now) {
    return AntiScrollCooldown.reconcile(ephemeral ? privateCooldown : cooldownLedger, now, settings);
  }
  function cooldownPolicy({ private: ephemeral = false, now = Date.now() } = {}) {
    return AntiScrollCooldown.policy(ephemeral ? privateCooldown : cooldownLedger, now, settings);
  }
  function scheduleCooldown() {
    clearTimeout(cooldownTimer);
    const now = Date.now();
    const deadlines = [cooldownLedger, privateCooldown].filter(Boolean)
      .flatMap(s => [...Object.values(s.active || {}), s.cooldownUntil]).filter(t => Number.isSafeInteger(t) && t > now);
    if (deadlines.length) {
      const when = Math.min(...deadlines);
      browser.alarms.create(cooldownAlarm, { when });
      cooldownTimer = setTimeout(() => enqueue(() => settleCooldown()).catch(() => {}), Math.max(0, when - now));
    }
    else browser.alarms.clear(cooldownAlarm).catch(() => {});
  }
  async function settleCooldown(now = Date.now()) {
    for (const ephemeral of [false, true]) {
      const old = ephemeral ? privateCooldown : cooldownLedger;
      if (!old) continue;
      let next = cooldownState(ephemeral, now);
      if (!settings.youtubeEnabled) {
        const active = Object.fromEntries(Object.entries(next.active).filter(([key]) => !key.startsWith("youtube:")));
        next = { ...next, active };
      }
      const changed = JSON.stringify([old.streak, old.cooldownUntil, old.active]) !==
        JSON.stringify([next.streak, next.cooldownUntil, next.active]);
      const crossed = Number.isSafeInteger(old.cooldownUntil) &&
        old.updatedAt < old.cooldownUntil && now >= old.cooldownUntil;
      if (changed && !ephemeral) {
        try { await browser.storage.local.set({ cooldownLedger: next }); } catch {
          setTimeout(() => enqueue(() => settleCooldown()).catch(() => {}), 1000);
          return false;
        }
      }
      if (ephemeral) privateCooldown = next; else cooldownLedger = next;
      if (changed || crossed) notifyCooldown();
    }
    scheduleCooldown(); return true;
  }
  function notifyCooldown() {
    for (const ctx of contexts.values()) tick(ctx.key);
    globalThis.AntiScrollYouTube?.cooldownChanged?.();
  }
  // Called inside the shared queue. Grant and cooldown changes share one write.
  async function finishCooldown({ private: ephemeral = false, now, site, scope, deadline, writes }) {
    const next = AntiScrollCooldown.finish(ephemeral ? privateCooldown : cooldownLedger, Date.now(), settings,
      `${site}:${scope}`, deadline);
    if (!ephemeral) {
      try { await browser.storage.local.set({ ...writes, cooldownLedger: next }); }
      catch { return false; }
      cooldownLedger = next;
    } else privateCooldown = next;
    scheduleCooldown(); notifyCooldown(); return true;
  }

  async function adjustCooldown({ site, changes, writes }) {
    const now = Date.now();
    let regular = cooldownState(false, now), privateState = cooldownState(true, now);
    for (const change of changes) {
      const ephemeral = change.scope.startsWith("private:");
      const state = ephemeral ? privateState : regular;
      const next = AntiScrollCooldown.adjust(state, now, settings, `${site}:${change.scope}`,
        change.previous, change.deadline, change.cancel === true);
      if (ephemeral) privateState = next; else regular = next;
    }
    try { await browser.storage.local.set({ ...writes, cooldownLedger: regular }); }
    catch { return false; }
    cooldownLedger = regular; privateCooldown = privateState;
    scheduleCooldown(); notifyCooldown(); return true;
  }

  // Call inside run(). The same storage write contains both the site's grant
  // and the daily count. Nothing is changed in memory when the write fails.
  async function commitRecreation({ private: ephemeral = false, now = Date.now(), challenge, writes, site, scope, deadline }) {
    if (!storageReadable || !["instagram", "youtube"].includes(site) || !challenge?.policy ||
        !Number.isSafeInteger(now) || !writes || typeof writes !== "object") return { ok: false, reason: "invalid" };
    const policy = recreationPolicy({ private: ephemeral, now, mode: challenge.policy.mode });
    if (AntiScrollFriction.stricter(policy, challenge.policy)) return { ok: false, reason: "stricter", policy };
    const cooldownNow = Date.now();
    const cooldown = cooldownPolicy({ private: ephemeral, now: cooldownNow });
    if (cooldown.cooldownUntil) return { ok: false, reason: "cooldown", policy };
    const oldCooldown = cooldownState(ephemeral, cooldownNow);
    const nextCooldown = AntiScrollCooldown.start(oldCooldown, cooldownNow, settings, `${site}:${scope}`, deadline);
    if (settings.cooldownEnabled && nextCooldown.active[`${site}:${scope}`] !== deadline)
      return { ok: false, reason: "cooldown", policy };
    const ledger = AntiScrollFriction.ledgerFor(ephemeral ? privateLedger : recreationLedger, now);
    const next = { ...ledger, count: Math.min(Number.MAX_SAFE_INTEGER, ledger.count + 1) };
    if (!ephemeral) {
      try { await browser.storage.local.set({ ...writes, recreationLedger: next, cooldownLedger: nextCooldown }); }
      catch { return { ok: false, reason: "storage", policy }; }
      recreationLedger = next;
      cooldownLedger = nextCooldown;
    } else { privateLedger = next; privateCooldown = nextCooldown; }
    scheduleCooldown(); notifyCooldown();
    if (globalThis.AntiScrollUsageService && challenge.id) {
      Promise.resolve(AntiScrollUsageService.outcome(site, "override", challenge.id, ephemeral)).catch(() => {});
    }
    return { ok: true, policy };
  }

  globalThis.AntiScrollRecreation = Object.freeze({
    ready: loaded,
    run: enqueue,
    policy: recreationPolicy,
    cooldown: cooldownPolicy,
    finishCooldown,
    adjustCooldown,
    commit: commitRecreation,
    clearPrivate() { privateLedger = null; privateCooldown = null; },
  });

  async function ensureContext(ctx) {
    await loaded;
    if (ctx.state === null) ctx.state = authority.create(Date.now());
  }

  function snapshotMessage(ctx) {
    return { type: "antiscroll:access", instance, revision: ctx.revision, snapshot: ctx.currentSnapshot };
  }

  function habit(site, event, id, ephemeral, selectedMs) {
    if (id) Promise.resolve(globalThis.AntiScrollUsageService?.habit?.(site, event, id,
      { private: ephemeral, selectedMs })).catch(() => {});
  }

  function updateUsage(tabId, ctx, snapshot) {
    if (!globalThis.AntiScrollUsageService) return;
    const mode = snapshot.mode === "FULL" ? "recreational" :
      ["DM_UNREAD", "DM_GRACE", "DM_SEND", "TEMP_DM"].includes(snapshot.mode) ? "messaging" : "blocked";
    AntiScrollUsageService.setTab(tabId, { site: "instagram", mode, private: !ctx.persistent,
      sessionId: mode === "recreational" ? ctx.sessionId : null,
      allowedModes: mode === "recreational" ? ["blocked"] : mode === "messaging" ? ["shared-media", "blocked"] : [],
      deadline: snapshot.nativeLeaseUntil ?? snapshot.deadline });
  }

  function expireNativeLease(ctx, now) {
    if (ctx.nativeLeaseDeadline === null || now < ctx.nativeLeaseDeadline) return;
    ctx.state = authority.transition(ctx.state, { type: "observation", kind: "unknown" }, ctx.nativeLeaseDeadline, settings);
    ctx.nativeLeaseDeadline = null;
    ctx.sourceTab = null;
  }

  function persistedState(ctx) {
    const durable = { ...ctx.state };
    if (ctx.nativeLeaseDeadline !== null && ctx.state.dmMode === "DM_UNREAD") {
      durable.unread = "unknown";
      durable.dmMode = "CHECKING";
      durable.checkingDeadline = ctx.nativeLeaseDeadline;
      durable.dmDeadline = null;
      durable.dmDurationMs = null;
    }
    if (Number.isFinite(ctx.latestReliableAt)) durable.reliableObservationAt = ctx.latestReliableAt;
    if (ctx.nativeLeaseBoundary !== null) durable.nativeLeaseBoundary = ctx.nativeLeaseBoundary;
    return durable;
  }

  async function saveContexts(ctx, durable) {
    if (!ctx.persistent) return;
    // Retain every regular cookie store's deadline and exhausted fallback.
    // Evicting a record would silently restart access on the next launch.
    const staged = { ...loadedContexts, [ctx.key]: durable };
    await browser.storage.local.set({ authorizationContexts: staged });
    loadedContexts = staged;
  }

  function updateAlarm(ctx, now) {
    clearTimeout(ctx.deadlineTimer);
    const deadlines = [authority.nextDeadline(ctx.state, now), ctx.nativeLeaseDeadline].filter(Number.isFinite);
    const name = alarmName(ctx);
    if (!deadlines.length) {
      browser.alarms.clear(name).catch(() => {});
      return;
    }
    const deadline = Math.min(...deadlines);
    browser.alarms.create(name, { when: deadline });
    ctx.deadlineTimer = setTimeout(() => tick(ctx.key), Math.max(0, deadline - now));
  }

  async function transition(ctx, event, observation) {
    await ensureContext(ctx);
    const now = Date.now();
    if (now < ctx.state.updatedAt || now < ctx.latestReliableAt) {
      ctx.sourceTab = null;
      ctx.latestReliableAt = -Infinity;
      ctx.nativeLeaseDeadline = null;
      ctx.nativeLeaseBoundary = null;
      ctx.state = authority.transition(ctx.state, { type: "clock-rollback" }, now, settings);
      ctx.sessionId = null;
    }
    expireNativeLease(ctx, now);
    if (ctx.sessionId && ctx.state.fullDeadline !== null && now >= ctx.state.fullDeadline) {
      habit("instagram", "expire", ctx.sessionId, !ctx.persistent);
      ctx.sessionId = null;
    }
    const previous = ctx.state;
    ctx.state = authority.transition(previous, event, now, settings);
    clearTimeout(ctx.retryTimer);
    const durable = persistedState(ctx);
    const serialized = JSON.stringify(durable);
    if (!ctx.persistent) {
      ctx.lastSaved = serialized;
    } else if (serialized !== ctx.lastSaved || !ctx.storageHealthy) {
      try {
        await saveContexts(ctx, durable);
        ctx.lastSaved = serialized;
        ctx.storageHealthy = true;
      } catch {
        ctx.storageHealthy = false;
        ctx.lastSaved = null;
        if (["start-full", "start-send", "message-sent"].includes(event.type)) ctx.state = previous;
        for (const tabId of challenges.keys()) invalidateChallenge(tabId);
        if ([...documents.values()].some(document => document.partitionKey === ctx.key)) {
          ctx.retryTimer = setTimeout(() => tick(ctx.key), 1000);
        }
      }
    }
    const afterWrite = Date.now();
    if (ctx.nativeLeaseDeadline !== null && afterWrite >= ctx.nativeLeaseDeadline) return transition(ctx, { type: "tick" });
    const snapshot = authority.snapshot(ctx.storageHealthy ? ctx.state : authority.restore({}, afterWrite, settings), afterWrite);
    const decorated = { ...snapshot, ...cooldownPolicy({ private: !ctx.persistent, now: afterWrite }),
      durationOptionsMs: AntiScrollFriction.durationOptions(settings.browseSeconds * 1000) };
    const next = snapshot.mode === "DM_UNREAD" && ctx.nativeLeaseDeadline !== null
      ? { ...decorated, nativeLeaseUntil: ctx.nativeLeaseDeadline } : decorated;
    for (const [tabId, document] of documents) if (document.partitionKey === ctx.key) updateUsage(tabId, ctx, next);
    if (JSON.stringify(next) !== JSON.stringify(ctx.currentSnapshot)) {
      ctx.currentSnapshot = next;
      ctx.revision += 1;
      for (const [tabId, document] of documents) if (document.partitionKey === ctx.key) {
        send(tabId, document, snapshotMessage(ctx));
      }
    }
    updateAlarm(ctx, afterWrite);
    if (settings.diagnostics && observation) console.info("AntiScroll unread", observation.kind, observation.source,
      { mode: next.mode, decisionMs: Math.max(0, performance.timeOrigin + performance.now() - observation.reliableAt) });
    return snapshotMessage(ctx);
  }

  function tick(key) {
    enqueue(async () => {
      await loaded;
      const ctx = contexts.get(key);
      await settleCooldown();
      if (ctx) await transition(ctx, { type: "tick" });
    }).catch(() => {});
  }

  function invalidateChallenge(tabId) {
    const challenge = challenges.get(tabId);
    if (!challenge || !challenges.delete(tabId)) return;
    const document = documents.get(tabId);
    if (document) send(tabId, document, { type: "antiscroll:challenge-invalidated", id: challenge.id });
  }

  function invalidateContextChallenges(ctx, exceptTabId = null) {
    for (const tabId of challenges.keys()) {
      if (tabId !== exceptTabId && documents.get(tabId)?.partitionKey === ctx.key) invalidateChallenge(tabId);
    }
  }

  function challengeFor(document, ephemeral, now, durationMs, policy = recreationPolicy({ private: ephemeral, now }), episodeId = null) {
    const challenge = AntiScrollChallenge.createChallenge({ wordCount: policy.wordCount,
      waitMs: policy.waitSeconds * 1000, now, monotonicNow: performance.now(), mode: policy.mode });
    return Object.freeze({ ...challenge, policy, durationMs,
      durationOptionsMs: AntiScrollFriction.durationOptions(settings.browseSeconds * 1000),
      episodeId: episodeId ?? challenge.id, site: "instagram", documentId: document.id });
  }

  function usageOutcome(site, kind, id, ephemeral) {
    if (globalThis.AntiScrollUsageService) {
      Promise.resolve(AntiScrollUsageService.outcome(site, kind, id, ephemeral)).catch(() => {});
    }
  }

  async function forget(tabId, sequence, releaseEphemeral = false) {
    const document = documents.get(tabId);
    if (!document) return;
    const ctx = contexts.get(document.partitionKey);
    if (Number.isSafeInteger(sequence)) {
      if (!retired.has(tabId)) retired.set(tabId, new Map());
      const history = retired.get(tabId);
      history.delete(document.id);
      history.set(document.id, { nativeId: document.nativeId, sequence });
      if (history.size > retiredLimit) history.delete(history.keys().next().value);
    }
    invalidateChallenge(tabId);
    documents.delete(tabId);
    globalThis.AntiScrollUsageService?.removeTab(tabId, "instagram");
    if (ctx?.sourceTab === tabId) {
      expireNativeLease(ctx, Date.now());
      ctx.sourceTab = null;
      ctx.nativeLeaseDeadline = null;
      await transition(ctx, { type: "observation", kind: "unknown" });
    }
    if (releaseEphemeral && ctx && !ctx.persistent) releaseEphemeralContext(ctx.key);
  }

  function validObservation(message) {
    return Number.isSafeInteger(message.sequence) && message.sequence > 0 &&
      ["positive", "zero", "unknown"].includes(message.kind) && ["badge", "graphql"].includes(message.source) &&
      (message.kind !== "zero" || message.source === "badge") &&
      (message.count === undefined || (message.kind === "unknown" && message.count === null) ||
        (message.kind === "zero" && message.count === 0) ||
        (message.kind === "positive" && Number.isSafeInteger(message.count) && message.count > 0)) &&
      Number.isFinite(message.reliableAt) && message.reliableAt >= 0 &&
      message.reliableAt <= Date.now() + observationClockSkewMs;
  }

  async function observe(ctx, tabId, document, message) {
    if (!validObservation(message) || message.sequence <= document.sequence) return transition(ctx, { type: "tick" });
    document.sequence = message.sequence;
    const count = message.kind === "positive" && message.source === "badge" ? message.count ?? null : null;
    if (message.kind === document.kind && message.source === document.source && count === document.count) return transition(ctx, { type: "tick" });
    document.kind = message.kind; document.source = message.source; document.count = count;
    if (message.kind === "unknown") {
      if (ctx.sourceTab !== null && ctx.sourceTab !== tabId) return transition(ctx, { type: "tick" });
      ctx.sourceTab = null;
      ctx.nativeLeaseDeadline = null;
    } else {
      // Rounded or jittered clocks must never create a future ordering boundary.
      const reliableAt = Math.min(message.reliableAt, Date.now());
      if (reliableAt < ctx.latestReliableAt) return transition(ctx, { type: "tick" });
      if (message.source === "graphql") {
        if (ctx.sourceTab !== null && ctx.nativeLeaseDeadline === null && ctx.state?.unread === "positive") return transition(ctx, { type: "tick" });
        const now = Date.now();
        const previousBoundary = ctx.nativeLeaseBoundary !== null && reliableAt < ctx.nativeLeaseBoundary ? ctx.nativeLeaseBoundary : Infinity;
        const proposed = Math.floor(Math.min(reliableAt + nativeLeaseMs, now + nativeLeaseMs,
          Number.isFinite(message.nativeLeaseUntil) ? message.nativeLeaseUntil : Infinity, previousBoundary));
        if (proposed <= now) return transition(ctx, { type: "tick" });
        ctx.nativeLeaseDeadline = Math.min(ctx.nativeLeaseDeadline ?? Infinity, proposed);
        ctx.nativeLeaseBoundary = ctx.nativeLeaseDeadline;
      } else { ctx.nativeLeaseDeadline = null; ctx.nativeLeaseBoundary = null; }
      ctx.latestReliableAt = reliableAt;
      ctx.sourceTab = tabId;
    }
    return transition(ctx, { type: "observation", kind: message.kind }, message);
  }

  function validSender(message, sender) {
    return sender.id === browser.runtime.id && sender.frameId === 0 && Number.isInteger(sender.tab?.id) &&
      sender.tab.id >= 0 && isInstagram(sender.url) && typeof message.documentId === "string" &&
      message.documentId.length > 0 && message.documentId.length <= 80;
  }

  function eligibleTab(sender, message, document) {
    const activeTab = activeTabs.get(sender.tab.windowId);
    return sender.tab.active !== false && (activeTab === undefined || activeTab === sender.tab.id) &&
      Number.isSafeInteger(message.sequence) && message.sequence >= document.sequence;
  }

  async function handle(message, sender) {
    await loaded;
    if (!storageReadable) {
      // A failed read does not mean stored authorization is empty. Do not
      // create or save a new context until the durable records are known.
      await loadStorage();
      if (!storageReadable) return null;
      for (const ctx of contexts.values()) tick(ctx.key);
    }
    await settleCooldown();
    const tabId = sender.tab.id;
    const spec = contextKey(sender.tab);
    const ctx = contextFor(sender.tab);
    await ensureContext(ctx);
    if ((ctx.nativeLeaseDeadline !== null && Date.now() >= ctx.nativeLeaseDeadline) ||
        Date.now() < ctx.state.updatedAt || Date.now() < ctx.latestReliableAt) await transition(ctx, { type: "tick" });
    const nativeId = sender.documentId;
    const latestNative = committed.get(tabId);
    if (nativeId && latestNative && nativeId !== latestNative) return null;
    let document = documents.get(tabId);
    if (message.type === "antiscroll:hello") {
      const old = retired.get(tabId)?.get(message.documentId);
      if (old && old.nativeId === nativeId && message.sequence <= old.sequence) return null;
      if (!validObservation(message)) return null;
      if (document && (document.id !== message.documentId || document.nativeId !== nativeId || document.partitionKey !== spec.key)) {
        await forget(tabId, document.sequence);
        document = null;
      }
      trackEphemeralTab(tabId, ctx);
      if (!document) {
        document = { id: message.documentId, nativeId, sequence: 0, kind: null, source: null, count: null, partitionKey: spec.key };
        documents.set(tabId, document);
      }
      return observe(ctx, tabId, document, message);
    }
    if (!document || document.partitionKey !== spec.key || document.id !== message.documentId || document.nativeId !== nativeId) return null;
    switch (message.type) {
      case "antiscroll:observation": return observe(ctx, tabId, document, message);
      case "antiscroll:sync": return transition(ctx, { type: "tick" });
      case "antiscroll:start-send": {
        if (!eligibleTab(sender, message, document)) return null;
        await transition(ctx, { type: "tick" });
        if (!ctx.storageHealthy || ["CHECKING", "FULL"].includes(ctx.currentSnapshot?.mode)) return null;
        invalidateChallenge(tabId);
        const result = await transition(ctx, { type: "start-send" });
        if (ctx.storageHealthy && result?.snapshot?.sendDeadline > Date.now()) invalidateContextChallenges(ctx);
        return result;
      }
      case "antiscroll:finish-full": {
        if (!eligibleTab(sender, message, document)) return false;
        await transition(ctx, { type: "tick" });
        if (!ctx.storageHealthy || ctx.state.fullDeadline === null ||
            !Number.isSafeInteger(message.deadline) || message.deadline !== ctx.state.fullDeadline) return false;
        const sessionId = ctx.sessionId;
        const now = Date.now(), next = authority.transition(ctx.state, { type: "finish-full" }, now, settings);
        const durable = persistedState({ ...ctx, state: next });
        const staged = { ...loadedContexts, [ctx.key]: durable };
        const ok = await finishCooldown({ private: !ctx.persistent, now, site: "instagram", scope: ctx.key,
          deadline: message.deadline, writes: { authorizationContexts: staged } });
        if (!ok) return false;
        if (ctx.persistent) loadedContexts = staged;
        ctx.state = next;
        ctx.sessionId = null;
        habit("instagram", "early-finish", sessionId, !ctx.persistent);
        await transition(ctx, { type: "tick" });
        return true;
      }
      case "antiscroll:message-sent": {
        // A send confirmed by the original document may settle after the
        // user switches tabs. Still reject retired documents and stale reports.
        if (!Number.isSafeInteger(message.sequence) || message.sequence < document.sequence ||
            !/^\/direct\/t\/[A-Za-z0-9_-]+\/?$/.test(new URL(sender.url).pathname)) return null;
        if (!ctx.storageHealthy) return null;
        return transition(ctx, { type: "message-sent" });
      }
      case "antiscroll:pagehide":
        if (Number.isSafeInteger(message.sequence) && message.sequence >= document.sequence) await forget(tabId, message.sequence);
        return null;
      case "antiscroll:challenge-start": {
        if (!eligibleTab(sender, message, document)) return null;
        await transition(ctx, { type: "tick" });
        if (!ctx.storageHealthy || ["CHECKING", "FULL"].includes(ctx.currentSnapshot?.mode)) return null;
        if (cooldownPolicy({ private: !ctx.persistent }).cooldownUntil) return null;
        // A fresh explicit start always gets a fresh prompt and wait. A lost
        // cancellation or response must not revive an older completed wait.
        const durationMs = AntiScrollFriction.selectedDuration(message.durationMs,
          AntiScrollFriction.durationOptions(settings.browseSeconds * 1000));
        if (durationMs === null) return null;
        const challenge = challengeFor(document, !ctx.persistent, Date.now(), durationMs);
        habit("instagram", "attempt", challenge.episodeId, !ctx.persistent, durationMs);
        challenges.set(tabId, challenge); return challenge;
      }
      case "antiscroll:challenge-cancel": {
        if (challenges.get(tabId)?.id === message.id) {
          const challenge = challenges.get(tabId);
          challenges.delete(tabId);
          if (message.explicit === true) {
            usageOutcome("instagram", "cancel", message.id, !ctx.persistent);
            habit("instagram", "abandon", challenge.episodeId, !ctx.persistent);
          }
        }
        return null;
      }
      case "antiscroll:usage-leave":
        if (eligibleTab(sender, message, document) && ctx.currentSnapshot?.mode !== "FULL") {
          usageOutcome("instagram", "leave", document.id, !ctx.persistent);
          const challenge = challenges.get(tabId);
          if (challenge) {
            habit("instagram", "abandon", challenge.episodeId, !ctx.persistent);
            invalidateChallenge(tabId);
          }
        }
        return null;
      case "antiscroll:challenge-submit": {
        if (!eligibleTab(sender, message, document)) return false;
        const challenge = challenges.get(tabId);
        if (!challenge || challenge.id !== message.id || typeof message.input !== "string" || message.input.length > 2000 ||
            !AntiScrollChallenge.isComplete(challenge, message.input, Date.now(), performance.now())) return false;
        if (AntiScrollFriction.selectedDuration(challenge.durationMs,
          AntiScrollFriction.durationOptions(settings.browseSeconds * 1000)) === null) {
          invalidateChallenge(tabId);
          return false;
        }
        await transition(ctx, { type: "tick" });
        if (!ctx.storageHealthy || ["CHECKING", "FULL"].includes(ctx.currentSnapshot?.mode)) return false;
        const now = Date.now();
        if (cooldownPolicy({ private: !ctx.persistent, now }).cooldownUntil) return false;
        const next = authority.transition(ctx.state, { type: "start-full", durationMs: challenge.durationMs }, now, settings);
        if (next.fullDeadline === null || next.fullDeadline === ctx.state.fullDeadline) return false;
        const durable = persistedState({ ...ctx, state: next });
        const staged = { ...loadedContexts, [ctx.key]: durable };
        const result = await commitRecreation({ private: !ctx.persistent, now, challenge, site: "instagram",
          scope: ctx.key, deadline: next.fullDeadline,
          writes: { authorizationContexts: staged } });
        if (!result.ok) {
          if (result.reason === "stricter") {
            const replacement = challengeFor(document, !ctx.persistent, Date.now(), challenge.durationMs, result.policy, challenge.episodeId);
            challenges.set(tabId, replacement);
            return { replacement };
          }
          return false;
        }
        if (ctx.persistent) loadedContexts = staged;
        ctx.state = next;
        ctx.sessionId = challenge.episodeId;
        habit("instagram", "start", ctx.sessionId, !ctx.persistent, challenge.durationMs);
        ctx.lastSaved = JSON.stringify(durable);
        ctx.storageHealthy = true;
        challenges.delete(tabId);
        invalidateContextChallenges(ctx);
        await transition(ctx, { type: "tick" });
        return ctx.currentSnapshot?.mode === "FULL";
      }
      default: return null;
    }
  }

  const requestTypes = new Set(["antiscroll:hello", "antiscroll:observation", "antiscroll:sync", "antiscroll:pagehide",
    "antiscroll:challenge-start", "antiscroll:challenge-cancel", "antiscroll:challenge-submit",
    "antiscroll:start-send", "antiscroll:message-sent", "antiscroll:usage-leave", "antiscroll:finish-full"]);
  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type === "antiscroll:friction-preview" && sender.id === browser.runtime.id &&
        typeof browser.runtime.getURL === "function" && sender.url === browser.runtime.getURL("options/index.html")) {
      return enqueue(async () => {
        await loaded;
        if (!storageReadable) return null;
        return recreationPolicy({ private: sender.tab?.incognito === true, now: Date.now() });
      });
    }
    if (!requestTypes.has(message?.type) || !validSender(message, sender)) return;
    return enqueue(() => handle(message, sender));
  });

  browser.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === cooldownAlarm) {
      enqueue(() => settleCooldown()).catch(() => {});
      return;
    }
    if (typeof alarm.name !== "string" || !alarm.name.startsWith(alarmPrefix)) return;
    const key = decodeURIComponent(alarm.name.slice(alarmPrefix.length));
    tick(key);
  });
  browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
    activeTabs.set(windowId, tabId);
    enqueue(async () => {
      for (const id of challenges.keys()) if (id !== tabId) invalidateChallenge(id);
      const document = documents.get(tabId);
      const ctx = document && contexts.get(document.partitionKey);
      if (ctx) await transition(ctx, { type: "tick" });
    }).catch(() => {});
  });
  browser.tabs.onRemoved.addListener(tabId => {
    committed.delete(tabId); retired.delete(tabId);
    for (const [windowId, activeTab] of activeTabs) if (activeTab === tabId) activeTabs.delete(windowId);
    enqueue(async () => {
      await forget(tabId, undefined, true);
      releaseEphemeralTab(tabId);
    }).catch(() => {});
  });
  if (browser.windows?.onRemoved && browser.windows?.getAll) {
    browser.windows.onRemoved.addListener(() => {
      enqueue(async () => {
        const windows = await browser.windows.getAll();
        if (!windows.some(window => window.incognito)) { privateLedger = null; privateCooldown = null; scheduleCooldown(); }
      }).catch(() => {});
    });
  }
  browser.tabs.onUpdated.addListener((tabId, change) => {
    const document = documents.get(tabId);
    if (!document || !(change.status === "loading" || (change.url && !isInstagram(change.url)))) return;
    // A same-document history update can carry status "loading" when it
    // happens before the initial load finishes. Do not retire the registered
    // native document on an Instagram URL update that still has its commit.
    // Actual replacement is handled by pagehide/onCommitted; a loading event
    // without an exposed Instagram URL still invalidates an off-site source.
    if (change.url && isInstagram(change.url) && document.nativeId && committed.get(tabId) === document.nativeId) return;
    enqueue(async () => { if (documents.get(tabId) === document) await forget(tabId, document.sequence); }).catch(() => {});
  });
  browser.webNavigation.onCommitted.addListener(details => {
    if (details.frameId !== 0) return;
    if (details.documentId) committed.set(details.tabId, details.documentId);
    enqueue(async () => {
      const document = documents.get(details.tabId);
      if (document && details.documentId && committed.get(details.tabId) === details.documentId && document.nativeId !== details.documentId) {
        await forget(details.tabId, document.sequence);
      }
    }).catch(() => {});
  }, instagram);
  browser.webNavigation.onHistoryStateUpdated.addListener(details => {
    if (details.frameId !== 0) return;
    const document = documents.get(details.tabId);
    if (document && (!details.documentId || details.documentId === document.nativeId)) send(details.tabId, document, { type: "antiscroll:route-changed" });
  }, instagram);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    enqueue(async () => {
      await loaded; settings = AntiScrollSettings.normalize(changes.settings.newValue);
      await settleCooldown();
      for (const ctx of contexts.values()) await transition(ctx, { type: "tick" });
    }).catch(() => {});
  });
  loaded.then(() => {
    enqueue(async () => { await settleCooldown(); for (const ctx of contexts.values()) tick(ctx.key); }).catch(() => {});
  }).catch(() => {});
})();
