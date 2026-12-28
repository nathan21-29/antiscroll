(() => {
  "use strict";

  const alarmName = "antiscroll:deadline";
  const instagram = { url: [{ schemes: ["https"], hostEquals: "www.instagram.com" },
    { schemes: ["https"], hostEquals: "instagram.com" }] };
  const authority = AntiScrollState;
  const documents = new Map();
  const committed = new Map();
  const retired = new Map();
  const activeTabs = new Map();
  const challenges = new Map();
  const instance = crypto.randomUUID();
  let revision = 0;
  let state = null;
  let settings = AntiScrollSettings.defaults;
  let currentSnapshot = null;
  let sourceTab = null;
  let latestReliableAt = -Infinity;
  let nativeLeaseDeadline = null;
  const nativeLeaseMs = 3000;
  let lastSaved = null;
  let storageHealthy = true;
  let deadlineTimer;
  let retryTimer;
  let queue = Promise.resolve();

  function isInstagram(value) {
    try {
      const url = new URL(value);
      return url.protocol === "https:" && ["www.instagram.com", "instagram.com"].includes(url.hostname);
    } catch {
      return false;
    }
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

  const loaded = browser.storage.local.get(["settings", "authorization"]).then(stored => {
    settings = AntiScrollSettings.normalize(stored.settings);
    lastSaved = JSON.stringify(stored.authorization ?? null);
    if (stored.authorization !== undefined && stored.authorization !== null) {
      state = authority.restore(stored.authorization, Date.now(), settings);
    }
  }).catch(() => {
    // No grant can be restored without reading the durable state.
    storageHealthy = false;
    state = authority.restore({}, Date.now(), settings);
  });

  function updateAlarm(now) {
    clearTimeout(deadlineTimer);
    const deadlines = [state && authority.nextDeadline(state, now), nativeLeaseDeadline].filter(Number.isFinite);
    if (!deadlines.length) {
      browser.alarms.clear(alarmName).catch(() => {});
      return;
    }
    const deadline = Math.min(...deadlines);
    // The alarm wakes the background after suspension. The timer also gives
    // prompt foreground enforcement while this background page is running.
    browser.alarms.create(alarmName, { when: deadline });
    deadlineTimer = setTimeout(tick, Math.max(0, deadline - now));
  }

  function snapshotMessage() {
    return { type: "antiscroll:access", instance, revision, snapshot: currentSnapshot };
  }

  function expireNativeLease(now) {
    if (nativeLeaseDeadline === null || now < nativeLeaseDeadline) return;
    // A passive startup result may indicate unread before the DOM initializes,
    // but must not retain indefinite access when the badge never corroborates.
    // Anchor the fallback to the actual expiry even if the browser slept.
    state = authority.transition(state, { type: "observation", kind: "unknown" }, nativeLeaseDeadline, settings);
    nativeLeaseDeadline = null;
    sourceTab = null;
  }

  async function transition(event, observation) {
    await loaded;
    const now = Date.now();
    expireNativeLease(now);
    const previous = state ?? authority.create(now);
    state = authority.transition(previous, event, now, settings);
    clearTimeout(retryTimer);
    const serialized = JSON.stringify(state);
    if (serialized !== lastSaved || !storageHealthy) {
      try {
        await browser.storage.local.set({ authorization: state });
        lastSaved = serialized;
        storageHealthy = true;
      } catch {
        storageHealthy = false;
        // Persisted state is unknown after a failed write. In particular, a
        // failed explicit challenge submission must not grant FULL on retry.
        lastSaved = null;
        if (event.type === "start-full") state = previous;
        for (const tabId of challenges.keys()) invalidateChallenge(tabId);
        if (documents.size) retryTimer = setTimeout(tick, 1000);
      }
    }
    const afterWrite = Date.now();
    const next = authority.snapshot(storageHealthy ? state : authority.restore({}, afterWrite, settings), afterWrite);
    const changed = JSON.stringify(next) !== JSON.stringify(currentSnapshot);
    if (changed) {
      currentSnapshot = next;
      revision += 1;
      for (const [tabId, document] of documents) send(tabId, document, snapshotMessage());
    }
    updateAlarm(afterWrite);
    if (settings.diagnostics && observation) {
      console.info("AntiScroll unread", observation.kind, observation.source,
        { mode: next.mode, decisionMs: Math.max(0, Date.now() - observation.reliableAt) });
    }
    return snapshotMessage();
  }

  function tick() {
    enqueue(async () => {
      await loaded;
      if (state) await transition({ type: "tick" });
    }).catch(() => {});
  }

  function invalidateChallenge(tabId) {
    if (!challenges.delete(tabId)) return;
    const document = documents.get(tabId);
    if (document) send(tabId, document, { type: "antiscroll:challenge-invalidated" });
  }

  async function forget(tabId, sequence) {
    const document = documents.get(tabId);
    if (document && Number.isSafeInteger(sequence)) retired.set(tabId, { ...document, sequence });
    invalidateChallenge(tabId);
    documents.delete(tabId);
    if (sourceTab === tabId) {
      expireNativeLease(Date.now());
      sourceTab = null;
      nativeLeaseDeadline = null;
      await transition({ type: "observation", kind: "unknown" });
    }
  }

  function validObservation(message) {
    return Number.isSafeInteger(message.sequence) && message.sequence > 0 &&
      ["positive", "zero", "unknown"].includes(message.kind) &&
      ["badge", "graphql"].includes(message.source) &&
      (message.kind !== "zero" || message.source === "badge") &&
      Number.isFinite(message.reliableAt) && message.reliableAt >= 0;
  }

  async function observe(tabId, document, message) {
    if (!validObservation(message) || message.sequence <= document.sequence) {
      return transition({ type: "tick" });
    }
    document.sequence = message.sequence;
    if (message.kind === document.kind && message.source === document.source) return transition({ type: "tick" });
    document.kind = message.kind;
    document.source = message.source;
    if (message.kind === "unknown") {
      // A new/loading tab cannot erase reliable evidence from another tab.
      if (sourceTab !== null && sourceTab !== tabId) return transition({ type: "tick" });
      sourceTab = null;
      nativeLeaseDeadline = null;
    } else {
      // Delayed reports from another tab cannot undo newer reliable evidence.
      if (message.reliableAt < latestReliableAt) return transition({ type: "tick" });
      if (message.source === "graphql") {
        // A current initialized badge is stronger ongoing evidence than a
        // sampled startup query requesting another tab's initial state.
        if (sourceTab !== null && nativeLeaseDeadline === null && state?.unread === "positive") {
          return transition({ type: "tick" });
        }
        const now = Date.now();
        const proposed = Math.floor(Math.min(message.reliableAt + nativeLeaseMs, now + nativeLeaseMs,
          Number.isFinite(message.nativeLeaseUntil) ? message.nativeLeaseUntil : Infinity));
        if (proposed <= now) return transition({ type: "tick" });
        nativeLeaseDeadline = Math.min(nativeLeaseDeadline ?? Infinity, proposed);
      } else {
        nativeLeaseDeadline = null;
      }
      latestReliableAt = message.reliableAt;
      sourceTab = tabId;
    }
    return transition({ type: "observation", kind: message.kind }, message);
  }

  function validSender(message, sender) {
    return sender.id === browser.runtime.id && sender.frameId === 0 &&
      Number.isInteger(sender.tab?.id) && sender.tab.id >= 0 && isInstagram(sender.url) &&
      typeof message.documentId === "string" && message.documentId.length > 0 && message.documentId.length <= 80;
  }

  function eligibleTab(sender, message, document) {
    const activeTab = activeTabs.get(sender.tab.windowId);
    return sender.tab.active !== false && (activeTab === undefined || activeTab === sender.tab.id) &&
      Number.isSafeInteger(message.sequence) && message.sequence >= document.sequence;
  }

  async function handle(message, sender) {
    await loaded;
    if (nativeLeaseDeadline !== null && Date.now() >= nativeLeaseDeadline) await transition({ type: "tick" });
    const tabId = sender.tab.id;
    const nativeId = sender.documentId;
    const latestNative = committed.get(tabId);
    if (nativeId && latestNative && nativeId !== latestNative) return null;
    let document = documents.get(tabId);
    if (message.type === "antiscroll:hello") {
      const old = retired.get(tabId);
      if (old?.id === message.documentId && old.nativeId === nativeId && message.sequence <= old.sequence) return null;
      if (!validObservation(message)) return null;
      if (document && (document.id !== message.documentId || document.nativeId !== nativeId)) {
        await forget(tabId, document.sequence);
        document = null;
      }
      if (!document) {
        document = { id: message.documentId, nativeId, sequence: 0, kind: null, source: null };
        documents.set(tabId, document);
      }
      return observe(tabId, document, message);
    }
    if (!document || document.id !== message.documentId || document.nativeId !== nativeId) return null;
    switch (message.type) {
      case "antiscroll:observation":
        return observe(tabId, document, message);
      case "antiscroll:sync":
        return transition({ type: "tick" });
      case "antiscroll:pagehide":
        if (Number.isSafeInteger(message.sequence) && message.sequence >= document.sequence) {
          await forget(tabId, message.sequence);
        }
        return null;
      case "antiscroll:challenge-start": {
        if (!eligibleTab(sender, message, document)) return null;
        await transition({ type: "tick" });
        if (!storageHealthy || ["CHECKING", "FULL"].includes(currentSnapshot.mode)) return null;
        const pending = challenges.get(tabId);
        if (pending) return pending;
        const challenge = AntiScrollChallenge.createChallenge({ wordCount: settings.wordCount,
          waitMs: settings.waitSeconds * 1000, now: Date.now() });
        challenges.set(tabId, challenge);
        return challenge;
      }
      case "antiscroll:challenge-cancel":
        if (challenges.get(tabId)?.id === message.id) challenges.delete(tabId);
        return null;
      case "antiscroll:challenge-submit": {
        if (!eligibleTab(sender, message, document)) return false;
        const challenge = challenges.get(tabId);
        if (!challenge || challenge.id !== message.id || typeof message.input !== "string" ||
            message.input.length > 2000 || !AntiScrollChallenge.isComplete(challenge, message.input, Date.now())) return false;
        await transition({ type: "tick" });
        if (!storageHealthy || ["CHECKING", "FULL"].includes(currentSnapshot.mode)) return false;
        challenges.clear();
        await transition({ type: "start-full" });
        return currentSnapshot.mode === "FULL";
      }
      default:
        return null;
    }
  }

  const requestTypes = new Set(["antiscroll:hello", "antiscroll:observation", "antiscroll:sync",
    "antiscroll:pagehide", "antiscroll:challenge-start", "antiscroll:challenge-cancel", "antiscroll:challenge-submit"]);
  browser.runtime.onMessage.addListener((message, sender) => {
    if (!requestTypes.has(message?.type) || !validSender(message, sender)) return;
    return enqueue(() => handle(message, sender));
  });

  browser.alarms.onAlarm.addListener(alarm => { if (alarm.name === alarmName) tick(); });
  browser.tabs.onActivated.addListener(({ tabId, windowId }) => {
    activeTabs.set(windowId, tabId);
    enqueue(async () => {
      for (const id of challenges.keys()) if (id !== tabId) invalidateChallenge(id);
      await loaded;
      if (state) await transition({ type: "tick" });
    }).catch(() => {});
  });
  browser.tabs.onRemoved.addListener(tabId => {
    committed.delete(tabId);
    retired.delete(tabId);
    for (const [windowId, activeTab] of activeTabs) if (activeTab === tabId) activeTabs.delete(windowId);
    enqueue(() => forget(tabId)).catch(() => {});
  });
  browser.tabs.onUpdated.addListener((tabId, change) => {
    const document = documents.get(tabId);
    if (!document || !(change.status === "loading" || (change.url && !isInstagram(change.url)))) return;
    // Cross-origin URLs may be absent under scoped host permissions. Native
    // loading status still invalidates a tracked document when it leaves.
    enqueue(async () => {
      if (documents.get(tabId) === document) await forget(tabId, document.sequence);
    }).catch(() => {});
  });
  browser.webNavigation.onCommitted.addListener(details => {
    if (details.frameId !== 0) return;
    if (details.documentId) committed.set(details.tabId, details.documentId);
    enqueue(async () => {
      const document = documents.get(details.tabId);
      if (document && details.documentId && committed.get(details.tabId) === details.documentId &&
          document.nativeId !== details.documentId) await forget(details.tabId, document.sequence);
    }).catch(() => {});
  }, instagram);
  browser.webNavigation.onHistoryStateUpdated.addListener(details => {
    if (details.frameId !== 0) return;
    const document = documents.get(details.tabId);
    if (document && (!details.documentId || details.documentId === document.nativeId)) {
      send(details.tabId, document, { type: "antiscroll:route-changed" });
    }
  }, instagram);
  browser.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.settings) return;
    enqueue(async () => {
      await loaded;
      settings = AntiScrollSettings.normalize(changes.settings.newValue);
      if (state) await transition({ type: "tick" });
    }).catch(() => {});
  });
  loaded.then(() => { if (state) tick(); }).catch(() => {});
})();
