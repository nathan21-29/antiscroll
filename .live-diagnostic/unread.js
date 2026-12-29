(() => {
  "use strict";

  const source = "graphql";
  const rootPath = ["data", "get_slide_mailbox_for_iris_subscription", "threads_by_folder"];
  const supportedOperations = new Set([
    "IGDBadgeCountOffMsysQuery",
    "IGDChatTabsJewelOffMsysQuery",
  ]);

  function result(kind, count, sampledCount, coverage) {
    return { kind, count, source, sampledCount, coverage };
  }

  function unknown(sampledCount = 0, coverage = "unknown") {
    return result("unknown", null, sampledCount, coverage);
  }

  function atPath(value, path) {
    let current = value;
    for (const key of path) {
      if (!current || typeof current !== "object" || Array.isArray(current)) return undefined;
      current = current[key];
    }
    return current;
  }

  function normalizeId(value) {
    if (typeof value === "string") {
      const normalized = value.trim();
      return normalized.length > 0 ? normalized : null;
    }
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
      return String(value);
    }
    return null;
  }

  function timestamp(value) {
    if (typeof value === "number") {
      return Number.isFinite(value) && value >= 0 ? value : null;
    }
    if (typeof value === "string" && /^\d+(?:\.\d+)?$/.test(value.trim())) {
      const parsed = Number(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  function classifyGraphQL(operation, payload) {
    if (!supportedOperations.has(operation) || !payload || typeof payload !== "object" || Array.isArray(payload) ||
        (payload.errors !== undefined && (!Array.isArray(payload.errors) || payload.errors.length > 0))) {
      return unknown();
    }

    const folder = atPath(payload, rootPath);
    const edges = folder?.edges;
    const hasNextPage = folder?.page_info?.has_next_page;
    const coverage = typeof hasNextPage === "boolean"
      ? (hasNextPage ? "partial" : "complete")
      : "unknown";
    if (!Array.isArray(edges)) return unknown(0, coverage);

    const sampledCount = edges.length;
    let unreadCount = 0;
    let observedViewer = null;
    const countedThreads = new Set();

    for (const edge of edges) {
      const thread = atPath(edge, ["node", "as_ig_direct_thread"]);
      if (!thread || typeof thread !== "object" || Array.isArray(thread)) {
        continue;
      }

      const threadId = normalizeId(thread.id);
      const viewerId = normalizeId(thread.viewer?.interop_messaging_user_fbid);
      if (viewerId !== null) {
        // Rows in one mailbox sample must belong to the same viewer. Do not
        // report a candidate from an inconsistent account/session response.
        if (observedViewer !== null && observedViewer !== viewerId) return unknown(sampledCount, coverage);
        observedViewer = viewerId;
      }
      const activity = timestamp(thread.last_activity_timestamp_ms);
      const unreadFlag = thread.marked_as_unread;
      const receipts = thread.slide_read_receipts;
      if (threadId === null || viewerId === null || activity === null ||
          typeof unreadFlag !== "boolean" || !Array.isArray(receipts) ||
          typeof thread.is_muted !== "boolean") {
        continue;
      }

      // Muted-folder semantics were not validated. A muted row cannot prove
      // either unread or zero for the sampled folder.
      if (thread.is_muted) {
        continue;
      }

      const ownReceipts = receipts.filter(receipt =>
        receipt && typeof receipt === "object" && !Array.isArray(receipt) &&
        normalizeId(receipt.participant_fbid) === viewerId);
      if (ownReceipts.length !== 1) {
        continue;
      }

      const watermark = timestamp(ownReceipts[0].watermark_timestamp_ms);
      if (watermark === null) {
        continue;
      }

      if ((unreadFlag || activity > watermark) && !countedThreads.has(threadId)) {
        countedThreads.add(threadId);
        unreadCount += 1;
      }
    }

    // A validated positive candidate is actionable even when the sample is
    // incomplete. The count is the number established in this sample only.
    if (unreadCount > 0) return result("positive", unreadCount, sampledCount, coverage);

    // Neither a partial page nor a complete sampled folder has been proven to
    // cover all global unread DMs. Never turn this evidence into confirmed zero.
    return unknown(sampledCount, coverage);
  }

  globalThis.AntiScrollUnread = Object.freeze({ classifyGraphQL });
})();
