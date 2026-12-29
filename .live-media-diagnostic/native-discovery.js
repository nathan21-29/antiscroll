(() => {
  "use strict";

  const requestLimit = 128 * 1024;
  const partLimit = 128;
  const summaryLimit = 80;
  const documentLimit = 64;
  const origins = new Set(["https://www.instagram.com", "https://instagram.com"]);
  const operationPattern = /^(?:IGD|useIGD)[A-Z][A-Za-z]{0,75}(?:Query|Mutation|Subscription)$/;

  function operationCategory(body) {
    if (!body || body.error) return "unavailable";
    let values = body.formData?.fb_api_req_friendly_name;
    if (!body.formData && Array.isArray(body.raw)) {
      if (body.raw.length > partLimit) return "unavailable";
      try {
        let size = 0;
        let form = "";
        const decoder = new TextDecoder("utf-8", { fatal: true });
        for (const part of body.raw) {
          if (!(part.bytes instanceof ArrayBuffer)) return "unavailable";
          size += part.bytes.byteLength;
          if (size > requestLimit) return "unavailable";
          form += decoder.decode(part.bytes, { stream: true });
        }
        form += decoder.decode();
        values = new URLSearchParams(form).getAll("fb_api_req_friendly_name");
      } catch {
        return "unavailable";
      }
    }
    if (!Array.isArray(values) || values.length !== 1 || typeof values[0] !== "string") return "unavailable";
    const name = values[0];
    if (name.length > 96 || !operationPattern.test(name)) return "other";
    return name;
  }

  function instagramUrl(value) {
    try {
      const url = new URL(value);
      return origins.has(url.origin) && !url.username && !url.password ? url : null;
    } catch {
      return null;
    }
  }

  function eligible(details) {
    if (!details || details.method !== "POST" || details.type !== "xmlhttprequest" ||
        details.frameId !== 0 || !Number.isInteger(details.tabId) || details.tabId < 0 ||
        typeof details.documentId !== "string" || !details.documentId ||
        !Number.isFinite(details.timeStamp)) return null;
    const target = instagramUrl(details.url);
    const document = instagramUrl(details.documentUrl);
    const initiator = details.originUrl === undefined ? document : instagramUrl(details.originUrl);
    if (!target || !document || !initiator || target.origin !== document.origin ||
        initiator.origin !== document.origin ||
        !/^\/api\/graphql\/?$/.test(target.pathname)) return null;
    const route = /^\/direct\/inbox\/?$/.test(document.pathname) ? "inbox" :
      /^\/direct\/t\/[A-Za-z0-9_-]+\/?$/.test(document.pathname) ? "thread" : null;
    if (!route) return null;
    return { route };
  }

  function createCollector(now) {
    const started = now();
    const documents = new Map();
    const summaries = new Map();
    let dropped = 0;

    function observe(details) {
      const match = eligible(details);
      if (!match) return;
      const previous = documents.get(details.tabId);
      const phase = !previous || previous.id !== details.documentId ? "first-seen-document" :
        previous.route !== match.route ? "same-document-route-kind-change" : "same-document";
      documents.delete(details.tabId);
      documents.set(details.tabId, { id: details.documentId, route: match.route });
      if (documents.size > documentLimit) documents.delete(documents.keys().next().value);

      const operation = operationCategory(details.requestBody);
      const key = JSON.stringify([operation, match.route, phase]);
      const elapsedMs = Math.max(0, Math.round(now() - started));
      const summary = summaries.get(key);
      if (summary) {
        summary.count = Math.min(9999, summary.count + 1);
        summary.lastMs = elapsedMs;
      } else if (summaries.size < summaryLimit) {
        summaries.set(key, { operation, route: match.route, phase, count: 1,
          firstMs: elapsedMs, lastMs: elapsedMs });
      } else {
        dropped = Math.min(9999, dropped + 1);
      }
    }

    function read() {
      return { summaries: [...summaries.values()].map(item => ({ ...item })), dropped };
    }
    return { observe, read };
  }

  function install(api, collector) {
    const listener = details => { collector.observe(details); };
    api.onBeforeRequest.addListener(listener, {
      urls: ["https://www.instagram.com/api/graphql*", "https://instagram.com/api/graphql*"],
    }, ["requestBody"]);
    return () => api.onBeforeRequest.removeListener(listener);
  }

  globalThis.AntiScrollNativeDiscovery = Object.freeze({ operationCategory, eligible, createCollector, install });
})();
