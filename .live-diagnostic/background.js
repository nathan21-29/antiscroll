(() => {
  "use strict";
  const events = [];
  const controlMarkers = new Set([
    "cold-home", "unread-reload", "positive-arrival", "read-last",
    "non-dm-notification", "account-switch-a-to-b", "account-switch-b-to-a", "account-reload-a",
  ]);
  const started = performance.now();
  const documents = new Map();
  const timingEpisodes = new Map();
  const controls = [];
  let generation = 0;
  let clearedAt = -Infinity;
  let serial = 0;
  const knownKeys = new Set([
    "data", "errors", "extensions", "viewer", "get_slide_mailbox_for_iris_subscription",
    "threads_by_folder", "edges", "node", "as_ig_direct_thread", "page_info", "has_next_page",
    "marked_as_unread", "last_activity_timestamp_ms", "slide_read_receipts", "is_muted",
    "participant_fbid", "watermark_timestamp_ms", "interop_messaging_user_fbid",
    "folder", "folders", "thread", "threads", "inbox", "primary", "general", "requests",
    "count", "unread", "unread_count", "unread_thread_count", "unread_threads_count",
    "unread_message_count", "unread_messages_count", "total_unread_count",
    "system_folder", "system_folders", "system_folder_unread_thread_count",
    "get_system_folder_unread_thread_count", "get_slide_system_folder_unread_thread_count",
    "unread_thread_counts", "folder_unread_thread_count", "ig_direct_system_folder_unread_thread_count"
  ]);
  const countKeys = new Set([...knownKeys].filter(key => key.includes("count")));
  function record(event) {
    events.push({sequence: ++serial, elapsedMs: Math.round(performance.now() - started), ...event});
    if (events.length > 100) events.shift();
    return serial;
  }
  function controlAt(requestStartedAt) {
    return controls.findLast(control => control.at < requestStartedAt) ?? null;
  }
  function timingKey(documentId, episode) {
    return `${documentId ?? "unavailable"}:${episode}`;
  }
  function trustedStoreKey(tab) {
    if (!tab || typeof tab.cookieStoreId !== "string" || !tab.cookieStoreId ||
        tab.cookieStoreId.length > 160 || typeof tab.incognito !== "boolean") return null;
    return `${tab.incognito ? "private" : "regular"}:${tab.cookieStoreId}`;
  }
  function isInstagramPage(url) {
    try {
      const parsed = new URL(url);
      return parsed.protocol === "https:" &&
        (parsed.hostname === "www.instagram.com" || parsed.hostname === "instagram.com");
    } catch { return false; }
  }
  function registerAccountDocument(document) {
    if (!document?.storeKey || !Number.isInteger(document.tabId) ||
        typeof document.nativeId !== "string" || !document.nativeId ||
        !Number.isSafeInteger(document.logicalEpisode)) return false;
    return AntiScrollAccountContinuity.registerDocument(document.storeKey, document.tabId,
      document.nativeId, document.logicalEpisode);
  }
  function beginAccountObservation({ tabId, documentId, requestStartedAt }) {
    const document = documents.get(tabId);
    if (!document?.accountReady || !document.storeKey || !Number.isInteger(document.logicalEpisode) ||
        document.nativeId !== documentId || !Number.isFinite(requestStartedAt) ||
        requestStartedAt < document.episodeStartedAt) return null;
    return AntiScrollAccountContinuity.begin(document.storeKey, tabId, documentId,
      document.logicalEpisode, requestStartedAt);
  }
  function updateTimingPair(documentId, episode, patch) {
    const key = timingKey(documentId, episode);
    const prior = timingEpisodes.get(key) ?? {};
    const state = { ...prior, ...patch };
    if (patch.kind === "zero" || patch.kind === "unknown") {
      state.positiveAt = null;
      state.lastPair = null;
      state.pairResolved = false;
    }
    if (patch.kind === "positive") {
      // Title-only signal updates must not move the original detector time.
      state.positiveAt = Number.isFinite(prior.positiveAt) ? prior.positiveAt : patch.positiveAt;
    }
    if (patch.nativeRevealed === true && !Number.isFinite(state.revealedSince)) {
      state.revealedSince = patch.visibleAt;
    } else if (patch.nativeRevealed === false) {
      state.revealedSince = null;
    }
    timingEpisodes.set(key, state);
    while (timingEpisodes.size > 40) timingEpisodes.delete(timingEpisodes.keys().next().value);
    if (state.kind === "positive" && Number.isFinite(state.positiveAt) && !state.pairResolved) {
      let status;
      let signalToVisibleMs = null;
      if (Number.isFinite(state.revealedSince)) {
        if (state.revealedSince <= state.positiveAt) status = "already-visible-before-signal";
        else {
          status = "revealed-after-signal";
          signalToVisibleMs = Math.round((state.revealedSince - state.positiveAt) * 100) / 100;
        }
      } else status = "waiting-for-reveal";
      // Only the first reveal (or visibility already established when the
      // positive signal arrived) belongs to this observation. Later covers
      // and re-reveals might be unrelated to unread detection.
      state.pairResolved = status !== "waiting-for-reveal";
      const pairSignature = `${status}:${signalToVisibleMs ?? ""}`;
      if (state.lastPair !== pairSignature) {
        state.lastPair = pairSignature;
        record({event: "timing-pair", status, route: state.route, signalToVisibleMs});
      }
    } else if (patch.kind === "unknown") {
      record({event: "timing-pair", status: "unknown-signal", route: state.route});
    }
  }
  function classify(operation, payload) {
    const result = AntiScrollUnread.classifyGraphQL(operation, payload);
    // Inspect only field structure for the candidate aggregate operation.
    // Unknown object keys are never emitted, even if they look like fields.
    if (operation !== "useIGDSystemFolderUnreadThreadCountQuery") return result;
    const fields = new Set();
    const candidates = new Map();
    let visited = 0;
    function inspect(value, path, depth, key) {
      if (++visited > 350 || depth > 10) return;
      const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
      fields.add(path + ": " + kind);
      if (countKeys.has(key) && Number.isSafeInteger(value) && value >= 0 && value <= 1000000) {
        const counts = candidates.get(path) ?? new Set();
        if (counts.size < 10) counts.add(value);
        candidates.set(path, counts);
      }
      if (Array.isArray(value)) {
        for (const child of value.slice(0, 5)) inspect(child, path + "[]", depth + 1, null);
      } else if (value !== null && typeof value === "object") {
        for (const [childKey, child] of Object.entries(value).slice(0, 40)) {
          inspect(child, path + "." + (knownKeys.has(childKey) ? childKey : "<key>"), depth + 1, childKey);
        }
      }
    }
    inspect(payload, "response", 0, null);
    return {...result, fields: [...fields].slice(0, 100), countCandidates: [...candidates].map(([field, counts]) => ({field, counts: [...counts]}))};
  }
  AntiScrollGraphQL.observe(browser.webRequest, classify, ({tabId, documentId, requestStartedAt, operation, result, token, payload}) => {
    if (requestStartedAt <= clearedAt) return;
    const now = Date.now();
    const control = controlAt(requestStartedAt);
    const attribution = {control: control?.mark ?? null, controlSequence: control?.id ?? null};
    const resultGeneration = generation;
    const document = documents.get(tabId);
    const navMs = document?.nativeId === documentId ? Math.round(now - document.timeOrigin) : null;
    record({event: "native", operation, navMs, responseMs: Math.max(0, Math.round(now - requestStartedAt)), ...result, ...attribution});
    if (operation === "IGDChatTabsJewelOffMsysQuery") {
      if (token) {
        // observe() validates and starts hashing synchronously. Drop our only
        // reference to the parsed response before awaiting WebCrypto.
        const pending = AntiScrollAccountContinuity.observe(token, operation, payload, now);
        payload = null;
        Promise.resolve(pending).then(continuity => {
          if (resultGeneration !== generation) return;
          record({event: "account-continuity", category: continuity.category,
            navMs,
            responseMs: continuity.responseLatencyMs === null ? null : Math.round(continuity.responseLatencyMs), ...attribution});
        }, () => {
          if (resultGeneration !== generation) return;
          record({event: "account-continuity", category: "missing", navMs,
            responseMs: Math.max(0, Math.round(now - requestStartedAt)), ...attribution});
        });
      } else {
        payload = null;
        record({event: "account-continuity", category: "missing", navMs,
          responseMs: Math.max(0, Math.round(now - requestStartedAt)), ...attribution});
      }
    }
  }, beginAccountObservation);
  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return;
    const fromEventsPage = sender.url === browser.runtime.getURL("events.html") && sender.frameId === 0;
    if (message?.type === "read-events" && fromEventsPage) {
      return Promise.resolve(events.slice());
    }
    if (message?.type === "clear-events" && fromEventsPage) {
      events.length = 0;
      timingEpisodes.clear();
      controls.length = 0;
      generation += 1;
      clearedAt = Date.now();
      AntiScrollAccountContinuity.clear();
      return Promise.resolve(true);
    }
    if (message?.type === "mark-control" && fromEventsPage && controlMarkers.has(message.marker)) {
      const at = Date.now();
      const id = record({ event: "control", marker: message.marker });
      controls.push({at, id, mark: message.marker});
      if (controls.length > 100) controls.shift();
      return Promise.resolve(true);
    }
    if (message?.type !== "timing" || sender.frameId !== 0 || !Number.isSafeInteger(sender.tab?.id) ||
        sender.tab.id < 0 || !isInstagramPage(sender.url)) return;
    if (!Number.isFinite(message.timeOrigin) || !Number.isFinite(message.navMs) ||
        !Number.isSafeInteger(message.episode) || message.episode < 0 ||
        !["start", "first-frame", "visibility", "signal", "episode"].includes(message.event)) return;
    const route = ["home", "inbox", "thread", "other"].includes(message.route) ? message.route : "other";
    const priorDocument = documents.get(sender.tab.id);
    const nativeId = typeof sender.documentId === "string" && sender.documentId ? sender.documentId : null;
    const persistedRestore = message.event === "episode" && message.persisted === true;
    // timeOrigin increases on navigation. Only an explicit trusted bfcache
    // pageshow may reactivate an older document; ordinary delayed messages
    // from a retired document must not roll timing or account state back.
    const maxTimeOrigin = priorDocument?.maxTimeOrigin ?? priorDocument?.timeOrigin ?? -Infinity;
    const isCurrentRestoredDocument = priorDocument && nativeId === priorDocument.nativeId &&
      message.timeOrigin === priorDocument.timeOrigin;
    if (priorDocument && !persistedRestore && message.timeOrigin < maxTimeOrigin && !isCurrentRestoredDocument) return;
    if (priorDocument && !persistedRestore && message.timeOrigin === maxTimeOrigin &&
        priorDocument.nativeId && nativeId && priorDocument.nativeId !== nativeId) return;
    const storeKey = trustedStoreKey(sender.tab);
    const newDocument = !priorDocument || (priorDocument.timeOrigin !== message.timeOrigin && !persistedRestore) ||
      priorDocument.nativeId !== nativeId;
    const newContentEpisode = !newDocument && message.episode > priorDocument.contentEpisode;
    if (!newDocument && message.episode < priorDocument.contentEpisode) return;
    if (!newDocument && message.episode === priorDocument.contentEpisode &&
        priorDocument.storeKey && storeKey && priorDocument.storeKey !== storeKey) {
      AntiScrollAccountContinuity.forgetTab(priorDocument.storeKey, sender.tab.id);
      priorDocument.accountReady = false;
      priorDocument.accountBlocked = true;
      priorDocument.storeKey = null;
      return;
    }
    if (priorDocument?.storeKey && priorDocument.storeKey !== storeKey) {
      AntiScrollAccountContinuity.forgetTab(priorDocument.storeKey, sender.tab.id);
    }
    const logicalEpisode = newDocument ? (priorDocument ? priorDocument.logicalEpisode + 1 : 1) :
      newContentEpisode ? priorDocument.logicalEpisode + 1 : priorDocument.logicalEpisode;
    const episodeStartedAt = newDocument || newContentEpisode ? message.timeOrigin + message.navMs :
      priorDocument.episodeStartedAt;
    const accountDocument = {
      tabId: sender.tab.id,
      nativeId,
      timeOrigin: message.timeOrigin,
      maxTimeOrigin: Math.max(maxTimeOrigin, message.timeOrigin),
      storeKey,
      logicalEpisode,
      contentEpisode: message.episode,
      episodeStartedAt,
      accountBlocked: !newDocument && priorDocument?.accountBlocked === true,
      accountReady: Boolean(storeKey && nativeId && !(priorDocument?.accountBlocked && !newDocument)),
    };
    if (accountDocument.accountReady) accountDocument.accountReady = registerAccountDocument(accountDocument);
    if (priorDocument && priorDocument.timeOrigin !== message.timeOrigin && !persistedRestore) {
      record({event: "timing-pair", status: "other-document", route});
    }
    documents.set(sender.tab.id, accountDocument);
    const docKey = `${sender.documentId ?? "unavailable"}:${message.timeOrigin}`;
    if (message.event === "first-frame") {
      record({event: "first-frame", route, navMs: Math.round(message.navMs),
        nativeRevealed: message.nativeRevealed === true, bodyPresent: message.bodyPresent === true,
        bodyVisible: typeof message.bodyVisible === "boolean" ? message.bodyVisible : null,
        gateHostPresent: message.gateHostPresent === true});
      updateTimingPair(docKey, message.episode,
        {route, nativeRevealed: message.nativeRevealed === true, visibleAt: message.navMs});
      return;
    }
    if (message.event === "visibility") {
      record({event: "visibility", route, navMs: Math.round(message.navMs),
        nativeRevealed: message.nativeRevealed === true, bodyPresent: message.bodyPresent === true,
        bodyVisible: typeof message.bodyVisible === "boolean" ? message.bodyVisible : null,
        gateHostPresent: message.gateHostPresent === true});
      updateTimingPair(docKey, message.episode,
        {route, nativeRevealed: message.nativeRevealed === true, visibleAt: message.navMs});
      return;
    }
    if (message.event === "signal" && ["positive", "zero", "unknown"].includes(message.kind)) {
      record({event: "signal", route, navMs: Math.round(message.navMs), kind: message.kind,
        count: Number.isSafeInteger(message.count) && message.count >= 0 ? message.count : null,
        titleCount: Number.isSafeInteger(message.titleCount) && message.titleCount >= 0 ? message.titleCount : null});
      updateTimingPair(docKey, message.episode, {route, kind: message.kind,
        positiveAt: message.kind === "positive" ? message.navMs : null});
      return;
    }
    if (message.event === "episode") record({event: "episode", route, navMs: Math.round(message.navMs)});
    if (message.event === "start") record({event: "start", route, navMs: Math.round(message.navMs)});
  });
  browser.tabs.onRemoved.addListener(tabId => {
    const document = documents.get(tabId);
    if (document?.storeKey) AntiScrollAccountContinuity.forgetTab(document.storeKey, tabId);
    documents.delete(tabId);
  });
  browser.browserAction.onClicked.addListener(tab => {
    const options = { url: browser.runtime.getURL("events.html"), active: true };
    if (Number.isInteger(tab?.windowId)) options.windowId = tab.windowId;
    return browser.tabs.create(options);
  });
})();
