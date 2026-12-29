(() => {
  "use strict";

  const operations = new Set(["IGDBadgeCountOffMsysQuery", "IGDChatTabsJewelOffMsysQuery", "useIGDSystemFolderUnreadThreadCountQuery"]);
  const originPatterns = ["https://www.instagram.com/api/graphql*", "https://instagram.com/api/graphql*"];
  const requestLimit = 128 * 1024;
  const responseLimit = 512 * 1024;
  const concurrentLimit = 8;

  function allowedOrigin(url) {
    try {
      const { origin } = new URL(url);
      return origin === "https://www.instagram.com" || origin === "https://instagram.com";
    } catch {
      return false;
    }
  }

  function extractOperation(body) {
    if (!body || body.error) return null;
    let values = body.formData?.fb_api_req_friendly_name;
    if (Array.isArray(body.raw) && !body.formData) {
      try {
        let size = 0;
        const decoder = new TextDecoder("utf-8", { fatal: true });
        let form = "";
        for (const part of body.raw) {
          if (!(part.bytes instanceof ArrayBuffer)) return null;
          size += part.bytes.byteLength;
          if (size > requestLimit) return null;
          form += decoder.decode(part.bytes, { stream: true });
        }
        form += decoder.decode();
        values = new URLSearchParams(form).getAll("fb_api_req_friendly_name");
      } catch {
        return null;
      }
    }
    return Array.isArray(values) && values.length === 1 && operations.has(values[0]) ? values[0] : null;
  }

  function unknown() {
    return { kind: "unknown", count: null, source: "graphql", sampledCount: 0, coverage: "unknown" };
  }

  // Attach only to an Instagram-native, top-level, allowlisted operation.
  // The caller owns document/route sequencing and consumes only summaries.
  function observe(api, classify, onResult, onRequestStart = () => null) {
    let active = 0;

    function onRequest(details) {
      if (active >= concurrentLimit || !Number.isInteger(details.tabId) || details.tabId < 0 || details.frameId !== 0 ||
          details.method !== "POST" || typeof details.documentId !== "string" || !details.documentId ||
          !Number.isFinite(details.timeStamp) || !allowedOrigin(details.documentUrl) ||
          !allowedOrigin(details.url)) return;
      const { pathname } = new URL(details.url);
      if (pathname !== "/api/graphql" && pathname !== "/api/graphql/") return;
      const operation = extractOperation(details.requestBody);
      if (!operation) return;

      // Capture routing metadata only. Never retain the request details/body.
      const { requestId, tabId, documentId, timeStamp } = details;
      let filter;
      try {
        filter = api.filterResponseData(requestId);
      } catch {
        return;
      }
      let token = null;
      if (operation === "IGDChatTabsJewelOffMsysQuery") {
        try { token = onRequestStart({ tabId, documentId, requestStartedAt: timeStamp, operation }); }
        catch { token = null; }
      }
      active += 1;
      let chunks = [];
      let size = 0;
      let finished = false;
      let inspectionDisabled = false;

      function complete(result, disconnect = true, payload = null) {
        if (finished) return;
        finished = true;
        chunks = [];
        active -= 1;
        if (disconnect) {
          try { filter.disconnect(); } catch { /* Browser already stopped the stream. */ }
        }
        onResult({ tabId, documentId, requestStartedAt: timeStamp, operation, result,
          token, payload: operation === "IGDChatTabsJewelOffMsysQuery" ? payload : null });
      }

      filter.ondata = event => {
        // Copy at most the bounded inspection budget, but forward the exact
        // original buffer even when the copy or inspection fails.
        let chunk;
        try {
          size = Math.min(responseLimit + 1, size + event.data.byteLength);
          if (!inspectionDisabled && size <= responseLimit) chunk = event.data.slice(0);
          else if (!inspectionDisabled) {
            inspectionDisabled = true;
            chunks = [];
          }
        } catch { /* Inspection failure does not affect forwarding. */ }
        try {
          filter.write(event.data);
        } catch {
          complete(unknown());
          return;
        }
        if (inspectionDisabled) return;
        if (!chunk) {
          // Stop inspecting but keep the native response flowing unchanged.
          inspectionDisabled = true;
          chunks = [];
          return;
        }
        chunks.push(chunk);
      };

      filter.onstop = () => {
        if (finished) return;
        // All bytes have already been written. Release the filter before
        // decoding or classifying so the native app need not wait for parsing.
        try { filter.disconnect(); } catch { /* Stream already ended. */ }
        let result = unknown();
        let payload = null;
        if (!inspectionDisabled) {
          try {
            const decoder = new TextDecoder("utf-8", { fatal: true });
            let text = "";
            for (const chunk of chunks) text += decoder.decode(chunk, { stream: true });
            text += decoder.decode();
            payload = JSON.parse(text);
            result = classify(operation, payload);
          } catch { /* Unsupported or malformed responses remain unknown. */ }
        }
        complete(result, false, payload);
      };

      filter.onerror = () => complete(unknown());
    }

    api.onBeforeRequest.addListener(onRequest, { urls: originPatterns }, ["blocking", "requestBody"]);
    return () => api.onBeforeRequest.removeListener(onRequest);
  }

  globalThis.AntiScrollGraphQL = Object.freeze({ extractOperation, observe });
})();
