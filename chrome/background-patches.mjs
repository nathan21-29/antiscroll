// Adapt the shared Firefox sources while staging the Chrome build. Each edit
// checks its anchor so changes to the shared controller cannot silently drift.
function replaceOnce(source, anchor, replacement) {
  const index = source.indexOf(anchor);
  if (index < 0 || source.indexOf(anchor, index + anchor.length) >= 0) {
    throw new Error(`Expected one background patch anchor: ${anchor.slice(0, 100)}`);
  }
  return source.slice(0, index) + replacement + source.slice(index + anchor.length);
}

const sessionHelper = `// Session-only state survives a Chrome service worker restart. Content scripts
// cannot access this storage area under Chrome's default access policy.
globalThis.AntiScrollWorkerSession = (() => {
  "use strict";
  const cache = new Map();
  let pending = Promise.resolve();
  function unavailable() {
    // Existing documents may still hold a grant from the previous worker.
    // Ask them to cover immediately and retry when session storage fails.
    browser.tabs.query({ url: ["https://www.instagram.com/*", "https://instagram.com/*",
      "https://www.youtube.com/*", "https://youtube.com/*", "https://m.youtube.com/*"] }).then(tabs => {
      for (const tab of tabs) browser.tabs.sendMessage(tab.id, { type: "antiscroll:worker-unavailable" },
        { frameId: 0 }).catch(() => {});
    }).catch(() => {});
  }
  const ready = (async () => {
    let delay = 250, notified = false;
    for (;;) {
      try {
        const values = await browser.storage.session.get(["instagramChallenges", "instagramDocuments", "youtubeTransient"]);
        for (const [key, value] of Object.entries(values)) cache.set(key, JSON.stringify(value));
        return values;
      } catch {
        if (!notified) { unavailable(); notified = true; }
        await new Promise(resolve => setTimeout(resolve, delay));
        delay = Math.min(10000, delay * 2);
      }
    }
  })();
  function set(key, value) {
    const serialized = JSON.stringify(value);
    const task = pending.then(async () => {
      await ready;
      if (cache.get(key) === serialized) return;
      try { await browser.storage.session.set({ [key]: JSON.parse(serialized) }); }
      catch (error) { unavailable(); throw error; }
      cache.set(key, serialized);
    });
    pending = task.catch(() => {});
    return task;
  }
  return Object.freeze({ ready, set });
})();
`;

export function patchBackground(file, original) {
  if (!["authorization.js", "youtube-authorization.js", "content/controller.js", "content/youtube-controller.js"].includes(file)) return original;
  let source = original.replace(/\r\n/g, "\n");
  if (file === "authorization.js") {
    source = replaceOnce(source, '  const instance = crypto.randomUUID();', `  const instance = crypto.randomUUID();
  const restoredChallenges = AntiScrollWorkerSession.ready.then(saved => {
    for (const entry of Array.isArray(saved.instagramChallenges) ? saved.instagramChallenges : []) {
      if (Array.isArray(entry) && Number.isInteger(entry[0]) && AntiScrollChallenge.isValidChallenge(entry[1])) {
        challenges.set(entry[0], entry[1]);
      }
    }
  });
  const saveChallenges = () => AntiScrollWorkerSession.set("instagramChallenges", [...challenges]);
  const navigationEpoch = new Map();
  const advanceNavigation = tabId => navigationEpoch.set(tabId, (navigationEpoch.get(tabId) ?? 0) + 1);
  const saveDocuments = () => AntiScrollWorkerSession.set("instagramDocuments", {
    documents: [...documents],
    sources: [...contexts.values()].filter(ctx => ctx.sourceTab !== null && ctx.nativeLeaseDeadline === null)
      .map(ctx => [ctx.key, ctx.sourceTab]),
    sessions: [...contexts.values()].filter(ctx => ctx.sessionId && ctx.state.fullDeadline !== null)
      .map(ctx => [ctx.key, ctx.sessionId]),
  });
  const restoredDocuments = AntiScrollWorkerSession.ready.then(async saved => {
    await loaded;
    if (!storageReadable) return;
    const registry = saved.instagramDocuments;
    const sources = new Map(Array.isArray(registry?.sources) ? registry.sources : []);
    for (const entry of Array.isArray(registry?.sessions) ? registry.sessions : []) {
      const ctx = Array.isArray(entry) && contexts.get(entry[0]);
      if (ctx?.state.fullDeadline > Date.now() && typeof entry[1] === "string" && entry[1].length <= 128) ctx.sessionId = entry[1];
    }
    const resync = [];
    for (const entry of Array.isArray(registry?.documents) ? registry.documents : []) {
      if (!Array.isArray(entry) || !Number.isInteger(entry[0]) || !entry[1] || typeof entry[1].nativeId !== "string") continue;
      const [tabId, doc] = entry;
      const epoch = navigationEpoch.get(tabId) ?? 0;
      let frame;
      try { frame = await browser.webNavigation.getFrame({ tabId, frameId: 0 }); } catch { continue; }
      if (!frame || frame.documentId !== doc.nativeId || !isInstagram(frame.url) ||
          (navigationEpoch.get(tabId) ?? 0) !== epoch ||
          (frame.documentLifecycle && frame.documentLifecycle !== "active") ||
          (committed.has(tabId) && committed.get(tabId) !== doc.nativeId) ||
          !contexts.has(doc.partitionKey) || doc.partitionKey !== "regular:chrome-default") continue;
      committed.set(tabId, doc.nativeId);
      documents.set(tabId, { ...doc, kind: null, source: null, count: null });
      const ctx = contexts.get(doc.partitionKey);
      if (sources.get(doc.partitionKey) === tabId && doc.kind === "positive" && doc.source === "badge" &&
          loadedContexts[doc.partitionKey]?.dmMode === "DM_UNREAD" && ctx.state.dmMode === "CHECKING") {
        // This was the active native document's durable badge evidence. Restore
        // its provenance so a read arriving during wake starts grace correctly.
        ctx.state = authority.transition(ctx.state, { type: "observation", kind: "positive" }, Date.now(), settings);
        ctx.sourceTab = tabId;
      }
      resync.push([tabId, doc]);
    }
    for (const [tabId, doc] of resync) send(tabId, doc, { type: "antiscroll:resync-request" });
  });`);
    source = replaceOnce(source, '    const task = queue.then(work);', `    const task = queue.then(async () => {
      await restoredChallenges;
      await restoredDocuments;
      try { return await work(); }
      finally { await saveChallenges(); await saveDocuments(); }
    });`);
    const start = source.indexOf('  function contextKey(tab) {');
    const end = source.indexOf('\n  function send(', start);
    if (start < 0 || end < 0) throw new Error("Missing contextKey patch anchors");
    source = source.slice(0, start) + `  function contextKey(tab) {
    // Chrome has one ordinary profile partition. Incognito is disabled in
    // the Chrome manifest, and is never assigned the ordinary profile key.
    if (tab.incognito === true) return { key: \`private:tab:\${tab.id}\`, persistent: false };
    return { key: "regular:chrome-default", persistent: true };
  }
` + source.slice(end);
    // A challenge must use a clock that remains comparable after the worker
    // gets a new performance time origin.
    source = replaceOnce(source, 'monotonicNow: performance.now(), mode: policy.mode',
      'monotonicNow: performance.timeOrigin + performance.now(), mode: policy.mode');
    source = replaceOnce(source, 'message.sequence <= document.sequence) return transition(ctx, { type: "tick" });',
      'message.sequence < document.sequence ||\n        (message.sequence === document.sequence && document.kind !== null)) return transition(ctx, { type: "tick" });');
    source = replaceOnce(source, '    if (!document || document.partitionKey !== spec.key || document.id !== message.documentId || document.nativeId !== nativeId) return null;',
      `    if (!document) return { type: "antiscroll:needs-hello" };
    if (document.partitionKey !== spec.key || document.id !== message.documentId || document.nativeId !== nativeId) return null;`);
    source = replaceOnce(source, 'return sender.id === browser.runtime.id && sender.frameId === 0 && Number.isInteger(sender.tab?.id) &&',
      'return sender.id === browser.runtime.id && sender.frameId === 0 && typeof sender.documentId === "string" &&\n      Number.isInteger(sender.tab?.id) &&');
    source = replaceOnce(source, `    const nativeId = sender.documentId;
    const latestNative = committed.get(tabId);
    if (nativeId && latestNative && nativeId !== latestNative) return null;`, `    const nativeId = sender.documentId;
    const latestNative = committed.get(tabId);
    if (latestNative !== nativeId || !documents.has(tabId)) {
      if (message.type !== "antiscroll:hello") return null;
      // The Instagram-only commit listener may have missed an off-site
      // navigation. Verify the current top frame before accepting a new hello.
      const epoch = navigationEpoch.get(tabId) ?? 0;
      let frame;
      try { frame = await browser.webNavigation.getFrame({ tabId, frameId: 0 }); } catch { return null; }
      if (!frame || frame.documentId !== nativeId || !isInstagram(frame.url) ||
          (frame.documentLifecycle && frame.documentLifecycle !== "active") ||
          (navigationEpoch.get(tabId) ?? 0) !== epoch) return null;
      committed.set(tabId, nativeId);
    }`);
    const updateStart = source.indexOf('  browser.tabs.onUpdated.addListener((tabId, change) => {');
    const updateEnd = source.indexOf('  browser.webNavigation.onCommitted.addListener', updateStart);
    if (updateStart < 0 || updateEnd < 0) throw new Error("Missing Instagram tab update anchors");
    source = source.slice(0, updateStart) + `  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.status !== "loading" && !change.url) return;
    if (!change.url || !isInstagram(change.url)) {
      advanceNavigation(tabId);
      committed.delete(tabId);
    }
    // Look up the document after restoring the session registry. An off-site
    // navigation can occur while getFrame is still validating other tabs.
    enqueue(async () => {
      const document = documents.get(tabId);
      if (!document) return;
      if (change.url && isInstagram(change.url) && document.nativeId && committed.get(tabId) === document.nativeId) return;
      await forget(tabId, document.sequence);
    }).catch(() => {});
  });
` + source.slice(updateEnd);
    source = replaceOnce(source, '    if (details.documentId) committed.set(details.tabId, details.documentId);',
      '    advanceNavigation(details.tabId);\n    if (details.documentId) committed.set(details.tabId, details.documentId);');
    source = replaceOnce(source, '  browser.tabs.onRemoved.addListener(tabId => {\n    committed.delete(tabId);',
      '  browser.tabs.onRemoved.addListener(tabId => {\n    advanceNavigation(tabId);\n    committed.delete(tabId);');
    source = replaceOnce(source, '      releaseEphemeralTab(tabId);\n    }).catch(() => {});',
      '      releaseEphemeralTab(tabId);\n      navigationEpoch.delete(tabId);\n    }).catch(() => {});');
    source = replaceOnce(source, '!AntiScrollChallenge.isComplete(challenge, message.input, Date.now(), performance.now())) return false;',
      `challenge.documentId !== document.id ||
            !AntiScrollChallenge.isComplete(challenge, message.input, Date.now(), performance.timeOrigin + performance.now())) return false;`);
    source = replaceOnce(source, '        const result = await commitRecreation({ private: !ctx.persistent, now, challenge, site: "instagram",',
      `        // Consume the session copy before granting access, so a worker
        // restart cannot replay a challenge after a successful durable write.
        challenges.delete(tabId);
        try { await saveChallenges(); } catch { return false; }
        const result = await commitRecreation({ private: !ctx.persistent, now, challenge, site: "instagram",`);
    return sessionHelper + source;
  }
  if (file === "content/controller.js") {
    source = replaceOnce(source, `    return browser.runtime.sendMessage({ type: \`antiscroll:\${type}\`, documentId: current.documentId,
      sequence: current.sequence, ...fields });`, `    const request = { type: \`antiscroll:\${type}\`, documentId: current.documentId,
      sequence: current.sequence, ...fields };
    let result = await browser.runtime.sendMessage(request);
    // Retry only an explicit missing-registration response.
    if (result?.type === "antiscroll:needs-hello" && type !== "hello" && type !== "pagehide" && current) {
      const { sequence, kind, count, source, nativeLeaseUntil } = current;
      await browser.runtime.sendMessage({ type: "antiscroll:hello", documentId: current.documentId,
        sequence, kind, count, source, reliableAt,
        ...(nativeLeaseUntil !== undefined ? { nativeLeaseUntil } : {}) });
      result = await browser.runtime.sendMessage(request);
    }
    return result;`);
    source = replaceOnce(source, '    if (message.type === "antiscroll:access") acceptBroadcast(message);',
      `    if (message.type === "antiscroll:resync-request") { sync(); return; }
    if (message.type === "antiscroll:access") acceptBroadcast(message);`);
    source = replaceOnce(source, '  browser.runtime.onMessage.addListener((message, sender) => {',
      `  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id === browser.runtime.id && message?.type === "antiscroll:worker-unavailable" && active) {
      beginRevalidation(); scheduleRetry(); return;
    }`);
    return source;
  }
  if (file === "content/youtube-controller.js") {
    return replaceOnce(source, '  browser.runtime.onMessage.addListener((m, sender) => {',
      `  browser.runtime.onMessage.addListener((m, sender) => {
    if (sender.id === browser.runtime.id && m?.type === "antiscroll:worker-unavailable") {
      ++revision; grant = null; dismissChallenge(); render(); return;
    }`);
  }
  return patchYouTube(source);
}

function patchYouTube(source) {
  source = replaceOnce(source, '  const alarm = "antiscroll:youtube-deadline";', `  const alarm = "antiscroll:youtube-deadline";
  const restored = AntiScrollWorkerSession.ready.then(saved => {
    const state = saved.youtubeTransient;
    if (!state || typeof state !== "object") return;
    for (const [name, target] of [["videos", videos], ["challenges", challenges], ["episodes", episodes], ["sessions", sessions]]) {
      for (const entry of Array.isArray(state[name]) ? state[name] : []) {
        if (Array.isArray(entry) && (name === "sessions" ? entry[0] === "regular:chrome-default" : Number.isInteger(entry[0])) &&
            entry[1] && typeof entry[1] === "object") {
          if (name !== "challenges" || AntiScrollChallenge.isValidChallenge(entry[1])) target.set(entry[0], entry[1]);
        }
      }
    }
    for (const tab of Array.isArray(state.tabs) ? state.tabs : []) if (Number.isInteger(tab)) tabs.add(tab);
  });
  const saveTransient = () => AntiScrollWorkerSession.set("youtubeTransient", {
    videos: [...videos], challenges: [...challenges], episodes: [...episodes], sessions: [...sessions], tabs: [...tabs],
  });
  const runChrome = work => AntiScrollRecreation.run(async () => {
    await restored;
    try { return await work(); }
    finally { await saveTransient(); }
  });`);
  // Route changes and tab events must join the same queue as messages. The
  // worker may receive them before session restoration has completed.
  source = source.replaceAll('AntiScrollRecreation.run(async () =>', 'runChrome(async () =>');
  source = replaceOnce(source, '  const runChrome = work => runChrome(async () => {',
    '  const runChrome = work => AntiScrollRecreation.run(async () => {');
  const monoAnchor = 'monotonicNow:performance.now(), mode: policy.mode';
  if (source.split(monoAnchor).length !== 3) throw new Error("Expected two YouTube challenge clock anchors");
  source = source.replaceAll(monoAnchor, 'monotonicNow:performance.timeOrigin + performance.now(), mode: policy.mode');
  source = replaceOnce(source, 'AntiScrollChallenge.isComplete(entry, m.input, Date.now(), performance.now())',
    'AntiScrollChallenge.isComplete(entry, m.input, Date.now(), performance.timeOrigin + performance.now())');
  source = replaceOnce(source, '        const result = await AntiScrollRecreation.commit({ private: !k.startsWith("regular:"), now, challenge: entry, writes, site: "youtube",',
    `        // Consume the session copy before writing a durable grant.
        challenges.delete(tab);
        try { await saveTransient(); } catch { return false; }
        const result = await AntiScrollRecreation.commit({ private: !k.startsWith("regular:"), now, challenge: entry, writes, site: "youtube",`);
  const committedStart = source.indexOf('  browser.webNavigation.onCommitted.addListener(d => {');
  const committedEnd = source.indexOf('  browser.webNavigation.onHistoryStateUpdated.addListener', committedStart);
  if (committedStart < 0 || committedEnd < 0) throw new Error("Missing YouTube navigation anchors");
  let committed = source.slice(committedStart, committedEnd);
  committed = replaceOnce(committed, '    if (d.frameId !== 0) return;',
    '    if (d.frameId !== 0) return;\n    runChrome(async () => {');
  committed = replaceOnce(committed, '    challenges.delete(d.tabId);\n  });',
    '    challenges.delete(d.tabId);\n    }).catch(() => {});\n  });');
  source = source.slice(0, committedStart) + committed + source.slice(committedEnd);
  const historyStart = source.indexOf('  browser.webNavigation.onHistoryStateUpdated.addListener(d => {');
  const historyEnd = source.indexOf('  browser.windows.onRemoved.addListener', historyStart);
  if (historyStart < 0 || historyEnd < 0) throw new Error("Missing YouTube history anchors");
  let history = source.slice(historyStart, historyEnd);
  history = replaceOnce(history, '    if (d.frameId !== 0 || !tabs.has(d.tabId)) return;',
    '    if (d.frameId !== 0) return;\n    runChrome(async () => {\n    if (!tabs.has(d.tabId)) return;');
  history = replaceOnce(history, '  });\n', '    }).catch(() => {});\n  });\n');
  source = source.slice(0, historyStart) + history + source.slice(historyEnd);
  source = replaceOnce(source, 'const key = tab => typeof tab.cookieStoreId === "string" && tab.cookieStoreId.length > 0 && tab.cookieStoreId.length <= 128 ? (tab.incognito ? "private:" : "regular:") + tab.cookieStoreId : "private:tab:" + tab.id;',
    'const key = tab => tab.incognito === true ? "private:tab:" + tab.id : "regular:chrome-default";');
  source = replaceOnce(source, 'sender.frameId !== 0 || !sender.tab || R.classify(sender.url)',
    'sender.frameId !== 0 || typeof sender.documentId !== "string" || !sender.tab || R.classify(sender.url)');
  source = replaceOnce(source, 'budget("regular:firefox-default", now)', 'budget("regular:chrome-default", now)');
  return source;
}
