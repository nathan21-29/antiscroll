(() => {
  "use strict";

  const operationName = "IGDChatTabsJewelOffMsysQuery";
  const contexts = new Map();
  const documents = new Map();
  const maxContexts = 16;
  const maxDocuments = 64;
  let sessionSalt = new Uint8Array(32);
  crypto.getRandomValues(sessionSalt);
  let requestSerial = 0;

  function validKey(value, maxLength = 160) {
    return typeof value === "string" && value.length > 0 && value.length <= maxLength;
  }

  function documentKey(store, tabId) { return `${store}\u0000${tabId}`; }

  function normalizeIdentifier(value) {
    if (typeof value === "string") {
      const normalized = value.trim();
      return normalized.length > 0 && normalized.length <= 128 ? normalized : null;
    }
    return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
  }

  function storeContext(store) {
    let context = contexts.get(store);
    if (!context) {
      context = { digest: null, latestSerial: 0 };
      contexts.set(store, context);
      while (contexts.size > maxContexts) contexts.delete(contexts.keys().next().value);
    }
    return context;
  }

  function registerDocument(store, tabId, documentId, episode) {
    if (!validKey(store) || !Number.isSafeInteger(tabId) || tabId < 0 || !validKey(documentId, 128) ||
        !Number.isSafeInteger(episode) || episode < 0) return false;
    const key = documentKey(store, tabId);
    const prior = documents.get(key);
    if (prior && (episode < prior.episode || (episode === prior.episode && prior.documentId !== documentId))) return false;
    if (prior && prior.episode === episode && prior.documentId === documentId) return true;
    documents.set(key, { store, tabId, documentId, episode, latestSerial: 0 });
    while (documents.size > maxDocuments) documents.delete(documents.keys().next().value);
    storeContext(store);
    return true;
  }

  function forgetTab(store, tabId) {
    if (!validKey(store) || !Number.isSafeInteger(tabId) || tabId < 0) return false;
    return documents.delete(documentKey(store, tabId));
  }

  function clear() {
    contexts.clear();
    documents.clear();
    sessionSalt.fill(0);
    sessionSalt = new Uint8Array(32);
    crypto.getRandomValues(sessionSalt);
  }

  // Call at request start, with the native document and episode captured by the
  // response observer. The token prevents a slower older response from
  // overwriting a newer request result in the same cookie store.
  function begin(store, tabId, documentId, episode, startedAt) {
    if (!Number.isFinite(startedAt) || !registerDocument(store, tabId, documentId, episode)) return null;
    const context = storeContext(store);
    const serial = ++requestSerial;
    context.latestSerial = serial;
    const document = documents.get(documentKey(store, tabId));
    document.latestSerial = serial;
    return Object.freeze({ store, tabId, documentId, episode, serial, startedAt });
  }

  function identityFrom(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
        (payload.errors !== undefined && (!Array.isArray(payload.errors) || payload.errors.length > 0))) return null;
    const folder = payload.data?.get_slide_mailbox_for_iris_subscription?.threads_by_folder;
    if (!folder || !Array.isArray(folder.edges) || folder.edges.length === 0) return null;
    let viewer = null;
    let matchedRows = 0;
    for (const edge of folder.edges) {
      const thread = edge?.node?.as_ig_direct_thread;
      const candidate = thread?.viewer?.interop_messaging_user_fbid;
      const id = normalizeIdentifier(candidate);
      if (!thread || id === null || !Array.isArray(thread.slide_read_receipts)) return null;
      if (viewer !== null && viewer !== id) return null;
      viewer = id;
      const own = thread.slide_read_receipts.filter(receipt => receipt && typeof receipt === "object" &&
        normalizeIdentifier(receipt.participant_fbid) === id);
      if (own.length !== 1) return null;
      const watermark = own[0].watermark_timestamp_ms;
      const validWatermark = (typeof watermark === "number" && Number.isFinite(watermark) && watermark >= 0) ||
        (typeof watermark === "string" && /^\d+(?:\.\d+)?$/.test(watermark.trim()) && Number.isFinite(Number(watermark)));
      if (!validWatermark) return null;
      matchedRows += 1;
    }
    return matchedRows > 0 ? viewer : null;
  }

  function digest(store, identifier) {
    const encoder = new TextEncoder();
    const storeBytes = encoder.encode(store);
    const idBytes = encoder.encode(identifier);
    const input = new Uint8Array(sessionSalt.length + storeBytes.length + 1 + idBytes.length);
    input.set(sessionSalt, 0);
    input.set(storeBytes, sessionSalt.length);
    input[sessionSalt.length + storeBytes.length] = 0;
    input.set(idBytes, sessionSalt.length + storeBytes.length + 1);
    let operation;
    try {
      operation = crypto.subtle.digest("SHA-256", input);
    } finally {
      // WebCrypto copies BufferSource input synchronously. Zero every encoded
      // identifier byte before waiting on its asynchronous digest result.
      input.fill(0);
      storeBytes.fill(0);
      idBytes.fill(0);
    }
    return operation.then(result =>
      Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, "0")).join("")
    );
  }

  function missing(token, observedAt) {
    return { category: "missing",
      responseLatencyMs: token && Number.isFinite(observedAt) ? Math.max(0, observedAt - token.startedAt) : null };
  }

  function observe(token, operation, payload, observedAt) {
    if (!token || !validKey(token.store) || !Number.isSafeInteger(token.tabId) || token.tabId < 0 || !validKey(token.documentId, 128) ||
        !Number.isSafeInteger(token.episode) || !Number.isSafeInteger(token.serial) ||
        !Number.isFinite(token.startedAt) || !Number.isFinite(observedAt)) return Promise.resolve(missing(null, observedAt));
    const context = contexts.get(token.store);
    const document = documents.get(documentKey(token.store, token.tabId));
    if (!context || !document || document.documentId !== token.documentId || document.episode !== token.episode || document.latestSerial !== token.serial ||
        context.latestSerial !== token.serial) return Promise.resolve({ category: "stale",
      responseLatencyMs: Math.max(0, observedAt - token.startedAt) });
    if (operation !== operationName) return Promise.resolve(missing(token, observedAt));
    // Parse and start hashing synchronously. No deferred closure retains the
    // response payload while WebCrypto is pending; only a digest promise and
    // trusted routing metadata survive this call.
    let identifier;
    try { identifier = identityFrom(payload); }
    catch { identifier = null; }
    payload = null;
    if (identifier === null) return Promise.resolve(missing(token, observedAt));
    let pendingDigest;
    try { pendingDigest = digest(token.store, identifier); }
    catch { identifier = null; return Promise.resolve(missing(token, observedAt)); }
    identifier = null;
    return pendingDigest.then(current => {
      // Recheck after WebCrypto: navigation, a new episode, or a newer
      // request can make this completion stale before it resolves.
      if (contexts.get(token.store) !== context || documents.get(documentKey(token.store, token.tabId)) !== document ||
          document.documentId !== token.documentId || document.episode !== token.episode ||
          document.latestSerial !== token.serial || context.latestSerial !== token.serial) {
        return { category: "stale", responseLatencyMs: Math.max(0, observedAt - token.startedAt) };
      }
      const category = context.digest === null ? "baseline" : context.digest === current ? "same" : "different";
      context.digest = current;
      return { category, responseLatencyMs: Math.max(0, observedAt - token.startedAt) };
    }).catch(() => missing(token, observedAt));
  }

  globalThis.AntiScrollAccountContinuity = Object.freeze({ registerDocument, begin, observe, forgetTab, clear });
})();
