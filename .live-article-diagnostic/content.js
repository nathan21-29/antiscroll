(() => {
  "use strict";
  const {classifyRoute, isMediaRoute} = AntiScrollRoutes;
  const allowedTags = new Set(["a", "div", "span", "img", "video", "button", "svg", "path", "main",
    "section", "article", "header", "nav", "li", "ul", "input", "textarea", "form", "dialog"]);
  const allowedRoles = new Set(["main", "log", "list", "listitem", "grid", "row", "gridcell", "group", "button",
    "link", "dialog", "alertdialog", "region", "article", "presentation", "none", "textbox", "status", "navigation"]);
  const allowedMarkers = ["href", "role", "aria-label", "aria-labelledby", "aria-modal", "aria-live", "aria-busy",
    "aria-hidden", "data-testid", "data-message-id", "data-item-id", "data-row-key", "data-message-status",
    "data-status", "data-pending", "contenteditable", "tabindex", "target", "type"];
  const articleSelector = "[role='article'][aria-labelledby][tabindex]";
  const rowSelectors = [articleSelector, "[data-message-id]", "[role='row']", "[role='listitem']", "[data-row-key]"];
  const keyAttributes = ["data-message-id", "data-row-key", "data-item-id", "aria-labelledby"];
  const statusAttributes = ["aria-busy", "data-status", "data-message-status", "data-pending"];
  const statusSelector = statusAttributes.map(name => `[${name}]`).join(",");
  const markerSelector = "[role='main'],main,[role='log'],[role='grid'],[role='list']";
  const dialogSelector = "[role='dialog'],[role='alertdialog'],dialog[open],[aria-modal='true']";
  const mediaSelector = "a[href*='/p/'],a[href*='/reel/']";
  const maxRows = 120;
  const maxAnchors = 30;
  const submitIntentWindowMs = 10000;
  let current = classifyRoute(location.href);
  let threadPath = current.kind === "thread" ? current.path : null;
  let mediaClick = null;
  let lastViewer = null;
  let rowScope = null;
  let rowSelector = null;
  let rowsBefore = [];
  let rowKeysBefore = new Set();
  let knownKeys = new Set();
  let lastRowSignature = null;
  let lastLayoutSignature = null;
  let observer = null;
  let discoveryObserver = null;
  let pending = false;
  let lastScan = 0;
  let threadDiscoveryUntil = performance.now() + 10000;
  let episode = 0;
  let baselineReason = "document";
  let lastBadge = {kind: "unknown", count: null};
  let rowsAtLastSample = new Map();
  let mutations = null;
  let submitIntent = null;
  let submitIntentSequence = 0;
  const documentTag = crypto.getRandomValues(new Uint32Array(1))[0];

  function emit(event) {
    browser.runtime.sendMessage({type: "observation", occurredAt: performance.timeOrigin + performance.now(), event: {...event, documentTag, episode,
      navMs: Math.round(performance.now())}}).catch(() => {});
  }

  function shape(node) {
    const tag = node.localName;
    const role = node.getAttribute?.("role");
    return {tag: allowedTags.has(tag) ? tag : "other", role: !role ? null : allowedRoles.has(role) ? role : "other",
      markers: allowedMarkers.filter(name => node.hasAttribute?.(name))};
  }

  function visible(node) {
    return node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
  }

  function fromAnchor(node) {
    if (node?.localName !== "a" || !node.hasAttribute("href")) return null;
    const route = classifyRoute(node.href);
    return isMediaRoute(route) ? route : null;
  }

  function sameMedia(a, b) {
    return !!a && !!b && a.origin === b.origin && a.kind === b.kind && a.mediaId === b.mediaId;
  }

  function mediaCandidates(scope, reference) {
    if (!scope) return {count: 0, kinds: [], matching: null, different: null};
    const identities = [...scope.querySelectorAll(mediaSelector)].slice(0, maxAnchors)
      .map(fromAnchor).filter(Boolean);
    const matching = reference ? identities.filter(identity => sameMedia(reference, identity)).length : null;
    return {count: identities.length, kinds: [...new Set(identities.map(identity => identity.kind))],
      matching, different: matching === null ? null : identities.length - matching};
  }

  function previewShape(scope, reference) {
    if (!scope) return null;
    const media = scope.querySelectorAll("img,video");
    const buttons = scope.querySelectorAll("[role='button'],button");
    const groups = scope.querySelectorAll("[role='group']");
    return {shape: shape(scope), images: Math.min(scope.querySelectorAll("img").length, 30),
      videos: Math.min(scope.querySelectorAll("video").length, 30), mediaSamples: [...media].slice(0, 4).map(shape),
      buttons: Math.min(buttons.length, 30), groups: Math.min(groups.length, 30),
      mediaLinks: mediaCandidates(scope, reference)};
  }

  function viewerSignature() {
    const route = classifyRoute(location.href);
    const dialogs = [...document.querySelectorAll(dialogSelector)].slice(0, 8).filter(visible);
    const identities = [];
    for (const dialog of dialogs) {
      for (const anchor of [...dialog.querySelectorAll(mediaSelector)].slice(0, maxAnchors)) {
        const identity = fromAnchor(anchor);
        if (identity && visible(anchor)) identities.push(identity);
      }
    }
    // Never expose a link, path, shortcode, selector attribute value or message text.
    const same = mediaClick?.identity ? identities.filter(identity => sameMedia(mediaClick.identity, identity)).length : null;
    const candidateMatch = mediaClick?.candidateReference && isMediaRoute(route)
      ? sameMedia(mediaClick.candidateReference, route) : null;
    return {route: route.kind, routeMedia: !mediaClick?.identity || !isMediaRoute(route) ? "absent" : sameMedia(mediaClick.identity, route) ? "same" : "different",
      uniquePreviewLinkMatchesRoute: candidateMatch,
      sameThread: threadPath === null || route.kind !== "thread" ? null : route.path === threadPath,
      visibleDialogs: dialogs.length, dialogShapes: dialogs.slice(0, 3).map(shape), candidateAnchors: identities.length,
      matchingAnchors: same, differentAnchors: mediaClick?.identity ? identities.length - same : null,
      sinceClickMs: mediaClick ? Math.round(performance.now() - mediaClick.started) : null};
  }

  function sampleViewer() {
    if (!mediaClick) return;
    const summary = viewerSignature();
    const {sinceClickMs, ...comparison} = summary;
    const key = JSON.stringify(comparison);
    if (key !== lastViewer) {
      lastViewer = key;
      emit({event: "viewer", ...summary});
    }
  }

  function rowKey(row) {
    for (const name of keyAttributes) {
      const value = row.getAttribute(name);
      if (value && value.length <= 256) return name + ":" + value;
    }
    return null;
  }

  function keySource(row) {
    return keyAttributes.find(name => {
      const value = row.getAttribute(name);
      return value && value.length <= 256;
    }) ?? null;
  }

  function keySummary(rows) {
    return Object.fromEntries(keyAttributes.map(name => {
      const values = rows.map(row => row.getAttribute(name)).filter(value => value && value.length <= 256);
      return [name, {present: values.length, distinct: new Set(values).size}];
    }));
  }

  function labelReferenceSummary(rows) {
    const candidates = rows.map(row => row.getAttribute("aria-labelledby")).filter(Boolean);
    return {
      labelledRows: candidates.length,
      distinctLabels: new Set(candidates).size,
      allReferencesPresent: rows.filter(row => {
        const references = row.getAttribute("aria-labelledby")?.trim().split(/\s+/).filter(Boolean) ?? [];
        return references.length > 0 && references.every(reference => Boolean(document.getElementById(reference)));
      }).length
    };
  }

  function rowStatus(row) {
    const summary = {pending: false, failed: false, acknowledged: false, other: false, markers: 0};
    const nodes = [row, ...[...row.querySelectorAll(statusSelector)].slice(0, 30)];
    for (const node of nodes) {
      for (const name of statusAttributes) {
        if (!node.hasAttribute(name)) continue;
        summary.markers++;
        const value = node.getAttribute(name);
        if (name === "aria-busy" || name === "data-pending") {
          if (value === "true" || value === "") summary.pending = true;
          else if (value !== "false") summary.other = true;
        } else if (["pending", "sending", "queued"].includes(value)) summary.pending = true;
        else if (["failed", "error"].includes(value)) summary.failed = true;
        else if (["sent", "delivered", "read", "success", "succeeded"].includes(value)) summary.acknowledged = true;
        else summary.other = true;
      }
    }
    return summary;
  }

  function isEditor(node) {
    return node?.nodeType === 1 && node.matches?.("textarea,[contenteditable='true'],[role='textbox']");
  }

  function editorSummary(editor, button = null) {
    const editorTag = allowedTags.has(editor?.localName) ? editor.localName : "other";
    const editorRole = editor?.getAttribute("role") === "textbox" ? "textbox" :
      editor?.hasAttribute("contenteditable") ? "contenteditable" : editorTag;
    let region = button?.parentElement ?? editor?.parentElement ?? null;
    for (let depth = 0; region && depth < 5; depth++, region = region.parentElement) {
      if (region.matches?.("form") || (button && region.contains(editor))) {
        const buttons = [...region.querySelectorAll("button,[role='button']")].slice(0, 12);
        return {editorTag, editorRole,
          form: region.matches?.("form") ?? false, nearbyButtons: buttons.length,
          disabledButtons: buttons.filter(item => item.disabled || item.getAttribute("aria-disabled") === "true").length,
          busy: region.getAttribute("aria-busy") === "true"};
      }
    }
    return {editorTag, editorRole,
      form: false, nearbyButtons: 0, disabledButtons: 0, busy: false};
  }

  function recordSubmitIntent(kind, editor, button = null) {
    if (!editor || current.kind !== "thread") return;
    const now = performance.now();
    const intent = {id: ++submitIntentSequence, kind, at: now, episode, reported: new Set()};
    submitIntent = intent;
    emit({event: "submit-intent", intentId: intent.id, intentKind: kind, composer: editorSummary(editor, button)});
    setTimeout(schedule, submitIntentWindowMs + 1);
  }

  function resetRows(reason) {
    rowScope = null;
    rowSelector = null;
    rowsBefore = [];
    rowKeysBefore = new Set();
    knownKeys = new Set();
    rowsAtLastSample = new Map();
    lastRowSignature = null;
    lastLayoutSignature = null;
    baselineReason = reason;
    mutations = null;
    submitIntent = null;
    threadDiscoveryUntil = performance.now() + 10000;
  }

  function listRows(scope, selector) {
    if (!scope || !selector) return [];
    return [...scope.querySelectorAll(selector)].slice(-maxRows);
  }

  function chooseRowScope() {
    const candidates = new Set([...document.querySelectorAll(markerSelector)].slice(0, 20));
    const articles = [...document.querySelectorAll(articleSelector)].slice(-maxRows);
    // The observed Instagram conversation uses articles nested in group wrappers.
    // Find the nearest common container; never inspect label or message content.
    if (articles.length) {
      let common = articles[0].parentElement;
      while (common && !articles.every(article => common.contains(article))) common = common.parentElement;
      if (articles.length === 1) {
        const group = articles[0].closest("[role='group']");
        common = group?.parentElement ?? common?.parentElement ?? common;
      }
      if (common && common !== document.body && common !== document.documentElement) candidates.add(common);
    }
    const found = [];
    for (const scope of candidates) {
      for (const selector of rowSelectors) {
        const rows = listRows(scope, selector);
        if (rows.length) found.push({scope, selector, rows});
      }
    }
    // Favor explicit message keys, then the innermost recognized grid/log scope.
    found.sort((a, b) => rowSelectors.indexOf(a.selector) - rowSelectors.indexOf(b.selector) ||
      (a.scope.contains(b.scope) ? 1 : b.scope.contains(a.scope) ? -1 : 0));
    const layout = found.slice(0, 8).map(candidate => ({scope: shape(candidate.scope), marker: candidate.selector,
      count: candidate.rows.length, stableKeyCount: candidate.rows.filter(row => rowKey(row) !== null).length,
      labels: labelReferenceSummary(candidate.rows),
      tail: shape(candidate.rows.at(-1))}));
    const signature = JSON.stringify(layout);
    if (signature !== lastLayoutSignature) {
      lastLayoutSignature = signature;
      emit({event: "layout", candidates: layout});
    }
    return found[0] ?? null;
  }

  function sampleRows() {
    if (current.kind !== "thread") return;
    let baseline = false;
    if (!rowScope?.isConnected) {
      if (rowScope) resetRows("scope-replaced");
      const chosen = chooseRowScope();
      rowScope = chosen?.scope ?? null;
      rowSelector = chosen?.selector ?? null;
      rowsBefore = [];
      rowKeysBefore = new Set();
      knownKeys = new Set();
      baseline = true;
    }
    const rows = listRows(rowScope, rowSelector);
    const keys = rows.map(rowKey).filter(Boolean);
    const previous = new Set(rowsBefore);
    const fresh = rows.filter(row => !previous.has(row));
    const freshKeys = keys.filter(key => !rowKeysBefore.has(key));
    const genuinelyNewKeys = freshKeys.filter(key => !knownKeys.has(key));
    const tail = rows.at(-1) ?? null;
    const tailKey = tail ? rowKey(tail) : null;
    const statuses = new Map(rows.map(row => [row, rowStatus(row)]));
    const retained = rows.filter(row => previous.has(row));
    const statusChanges = retained.filter(row => JSON.stringify(statuses.get(row)) !== JSON.stringify(rowsAtLastSample.get(row)?.status));
    const pendingToAcknowledged = statusChanges.filter(row => rowsAtLastSample.get(row)?.status.pending && statuses.get(row).acknowledged).length;
    const freshFailed = fresh.filter(row => statuses.get(row)?.failed).length;
    const firstRetained = rows.findIndex(row => previous.has(row));
    const lastRetained = rows.findLastIndex(row => previous.has(row));
    const acted = mediaClick?.articleKey ? rows.some(row => rowKey(row) === mediaClick.articleKey) : null;
    const summary = {event: "rows", evidence: rowScope ? "structural-candidate" : "no-semantic-row-marker",
      scope: rowScope ? shape(rowScope) : null, rowMarker: rowSelector, rows: rows.length, capped: rows.length >= maxRows,
      rowShape: tail ? shape(tail) : null, stableKeyCount: keys.length, duplicateKeyCount: keys.length - new Set(keys).size,
      keySources: keySummary(rows), tailKeySource: tail ? keySource(tail) : null,
      statusCounts: {pending: rows.filter(row => statuses.get(row).pending).length,
        failed: rows.filter(row => statuses.get(row).failed).length,
        acknowledged: rows.filter(row => statuses.get(row).acknowledged).length,
        marked: rows.filter(row => statuses.get(row).markers > 0).length},
      baseline, baselineReason: baseline ? baselineReason : null, badge: lastBadge,
      labels: labelReferenceSummary(rows), clickedArticleStillPresent: acted,
      addedNodes: baseline ? null : fresh.length, removedNodes: baseline ? null : rowsBefore.filter(row => !rows.includes(row)).length,
      retainedNodesWithChangedKey: baseline ? null : retained.filter(row => rowsAtLastSample.get(row)?.key !== rowKey(row)).length,
      retainedNodesWithChangedStatus: baseline ? null : statusChanges.length,
      retainedPendingToAcknowledged: baseline ? null : statusChanges.filter(row => rowsAtLastSample.get(row)?.status.pending && statuses.get(row).acknowledged).length,
      retainedPendingToUnmarked: baseline ? null : statusChanges.filter(row => rowsAtLastSample.get(row)?.status.pending && !statuses.get(row).markers).length,
      additionsAtHead: baseline || firstRetained === -1 ? null : firstRetained,
      additionsAtTail: baseline || lastRetained === -1 ? null : rows.length - 1 - lastRetained,
      additionsBetweenRetained: baseline || firstRetained === -1 ? null : fresh.length - firstRetained - (rows.length - 1 - lastRetained),
      freshKeyCount: baseline ? null : freshKeys.length, previouslyUnseenKeyCount: baseline ? null : genuinelyNewKeys.length,
      freshTailNode: baseline ? null : !!tail && !previous.has(tail), freshTailKey: baseline ? null : !!tailKey && genuinelyNewKeys.includes(tailKey),
      tailStatus: tail ? statuses.get(tail) : null,
      freshHeadNode: baseline ? null : !!rows[0] && !previous.has(rows[0]),
      freshHeadKey: baseline ? null : !!rows[0] && genuinelyNewKeys.includes(rowKey(rows[0])),
      mutations};
    if (submitIntent) {
      const {intent, candidate} = AntiScrollActivityProbe.advanceIntent(submitIntent, {
        intentKind: submitIntent.kind,
        elapsedMs: performance.now() - submitIntent.at,
        sameEpisode: submitIntent.episode === episode,
        baseline,
        failedRows: freshFailed + statusChanges.filter(row => statuses.get(row).failed).length,
        pendingToAcknowledged,
        freshTailRows: fresh.length > 0 && !!tail && fresh.includes(tail) ? 1 : 0,
        freshRows: fresh.length,
      });
      if (candidate) {
        emit({event: "activity-candidate", candidate, intentId: submitIntent.id, intentKind: submitIntent.kind,
          elapsedMs: Math.round(performance.now() - submitIntent.at), freshRows: fresh.length,
          freshTailRow: !!tail && fresh.includes(tail), pendingToAcknowledged,
          failedRows: freshFailed + statusChanges.filter(row => statuses.get(row).failed).length,
          badge: lastBadge, evidence: "candidate-only"});
      }
      submitIntent = intent;
    }
    mutations = null;
    const signature = JSON.stringify(summary);
    if (signature !== lastRowSignature) {
      lastRowSignature = signature;
      emit(summary);
    }
    rowsBefore = rows;
    rowsAtLastSample = new Map(rows.map(row => [row, {key: rowKey(row), status: statuses.get(row)}]));
    rowKeysBefore = new Set(keys);
    for (const key of keys) knownKeys.add(key);
    while (knownKeys.size > 200) knownKeys.delete(knownKeys.values().next().value);
  }

  function reconcileRoute() {
    const route = classifyRoute(location.href);
    if (route.path === current.path && route.kind === current.kind) return;
    if (threadPath || route.kind === "thread") emit({event: "route", from: current.kind, to: route.kind,
      sameThread: route.kind === "thread" && threadPath ? route.path === threadPath : null,
      clickedMedia: !mediaClick?.identity || !isMediaRoute(route) ? "absent" : sameMedia(mediaClick.identity, route) ? "same" : "different"});
    current = route;
    episode++;
    resetRows("route-changed");
    if (route.kind === "thread" && route.path !== threadPath) {
      threadPath = route.path;
      mediaClick = null;
      lastViewer = null;
    }
  }

  function sample() {
    pending = false;
    lastScan = performance.now();
    reconcileRoute();
    if (mediaClick && (lastScan - mediaClick.started > 45000 || !["thread", "post", "reel", "reels"].includes(current.kind))) {
      mediaClick = null;
      lastViewer = null;
    }
    sampleViewer();
    sampleRows();
    attachWatchers();
  }

  function schedule() {
    if (pending) return;
    pending = true;
    setTimeout(sample, Math.max(0, 100 - (performance.now() - lastScan)));
  }

  function attachWatchers() {
    observer?.disconnect();
    observer = null;
    discoveryObserver?.disconnect();
    discoveryObserver = null;
    if (rowScope && current.kind === "thread") {
      observer = new MutationObserver(records => {
        mutations ??= {childList: 0, attributes: {}, statusSamples: {pending: 0, failed: 0, acknowledged: 0}};
        let outsideInsertion = false;
        for (const record of records) {
          if (record.type === "childList") {
            mutations.childList++;
            if (!rowScope.contains(record.target)) {
              outsideInsertion ||= [...record.addedNodes].some(node => node.nodeType === 1 &&
                !rowScope.contains(node) && (node.matches(rowSelector) || node.querySelector(rowSelector)));
            }
          }
          else if ([...statusAttributes, ...keyAttributes].includes(record.attributeName)) {
            mutations.attributes[record.attributeName] = (mutations.attributes[record.attributeName] ?? 0) + 1;
            const row = record.target.closest?.(rowSelector);
            if (row && rowScope.contains(row)) {
              const status = rowStatus(row);
              for (const category of Object.keys(mutations.statusSamples)) {
                if (status[category]) mutations.statusSamples[category]++;
              }
            }
          }
        }
        if (!rowScope.isConnected || outsideInsertion) {
          episode++;
          resetRows(outsideInsertion ? "outside-scope-insertion" : "scope-replaced");
        }
        schedule();
      });
      observer.observe(rowScope, {subtree: true, childList: true, attributes: true,
        attributeFilter: [...statusAttributes, ...keyAttributes]});
      // A scope replacement or new group inserted just outside it must be re-baselined.
      for (let parent = rowScope.parentElement; parent; parent = parent.parentElement) {
        observer.observe(parent, {childList: true});
      }
    }
    // Only discover lazily during thread hydration or a controlled media opening.
    if (document.body && (mediaClick || (current.kind === "thread" && !rowScope && performance.now() < threadDiscoveryUntil))) {
      discoveryObserver = new MutationObserver(schedule);
      discoveryObserver.observe(document.body, {subtree: true, childList: true});
    }
  }

  document.addEventListener("click", event => {
    if (!event.isTrusted) return;
    reconcileRoute();
    if (current.kind !== "thread" && !mediaClick) return;
    const path = event.composedPath().filter(node => node?.nodeType === 1).slice(0, 12);
    if (current.kind === "thread") {
      const button = path.find(node => node.matches?.("button,[role='button']"));
      if (button) {
        let region = button.parentElement;
        for (let depth = 0; region && depth < 5; depth++, region = region.parentElement) {
          const editor = [...region.querySelectorAll("textarea,[contenteditable='true'],[role='textbox']")]
            .find(candidate => candidate.getClientRects().length > 0);
          if (editor) {
            recordSubmitIntent("nearby-button", editor, button);
            break;
          }
          if (region.matches?.("form")) break;
        }
      }
    }
    const anchor = path.find(node => node.localName === "a" && node.hasAttribute("href"));
    const identity = fromAnchor(anchor);
    if (current.kind === "thread") {
      const article = path.find(node => node.matches?.(articleSelector));
      const button = path.find(node => node.matches?.("[role='button'],button"));
      const preview = button && article?.contains(button) ? button : null;
      const group = article?.closest("[role='group']");
      const previewIdentities = preview ? [...preview.querySelectorAll(mediaSelector)].slice(0, maxAnchors).map(fromAnchor).filter(Boolean) : [];
      const candidateReference = previewIdentities.length && previewIdentities.every(candidate => sameMedia(candidate, previewIdentities[0]))
        ? previewIdentities[0] : null;
      const anchorRoute = anchor ? classifyRoute(anchor.href).kind : null;
      emit({event: "trusted-click", route: "thread", mediaTarget: identity?.kind ?? null, anchorRoute,
        modifier: !!(event.ctrlKey || event.shiftKey || event.altKey || event.metaKey), primaryButton: event.button === 0,
        newTabTarget: anchor?.target === "_blank", ancestry: path.map(shape),
        preview: previewShape(preview, identity), article: previewShape(article, identity),
        articleInScope: !!article && !!rowScope?.contains(article),
        group: group ? shape(group) : null, uniquePreviewLink: candidateReference?.kind ?? null});
      // Generic clicks may launch same-URL overlays without semantic links. Observe them but
      // do not treat them as verified media provenance or replace an active exact-media click.
      mediaClick = {identity, candidateReference, articleKey: article ? rowKey(article) : null, started: performance.now()};
      lastViewer = null;
    } else {
      emit({event: "viewer-click", route: current.kind, clickedMedia: !identity || !mediaClick?.identity ? "absent" : sameMedia(mediaClick.identity, identity) ? "same" : "different",
        ancestry: path.slice(0, 7).map(shape)});
    }
    schedule();
    setTimeout(schedule, 300);
    setTimeout(schedule, 1000);
  }, true);

  document.addEventListener("keydown", event => {
    if (!event.isTrusted || current.kind !== "thread" || event.key !== "Enter" || event.shiftKey ||
        event.isComposing || !isEditor(event.target)) return;
    recordSubmitIntent("enter-submit", event.target);
  }, true);

  const routeChanged = () => { reconcileRoute(); schedule(); };
  window.addEventListener("popstate", routeChanged);
  window.navigation?.addEventListener("currententrychange", routeChanged);
  window.addEventListener("pageshow", event => {
    if (event.persisted) {
      episode++;
      resetRows("cached-page-restored");
    }
    routeChanged();
  });
  window.addEventListener("scroll", () => { if (mediaClick) schedule(); }, {capture: true, passive: true});
  document.addEventListener("DOMContentLoaded", routeChanged, {once: true});
  AntiScrollDetection.start(result => {
    lastBadge = {kind: result.kind, count: result.count};
    emit({event: "badge", route: classifyRoute(location.href).kind, ...lastBadge, titleCount: result.titleCount});
    schedule();
  });
  if (current.kind === "thread" && document.body) schedule();
})();
