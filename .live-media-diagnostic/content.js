(() => {
  "use strict";

  const { classifyRoute, isMediaRoute } = AntiScrollRoutes;
  const articleSelector = "[role='article'][aria-labelledby][tabindex]";
  const dialogSelector = "[role='dialog'],[role='alertdialog'],dialog[open],[aria-modal='true']";
  const mediaLinkSelector = "a[href*='/p/'],a[href*='/reel/']";
  const mediaNodeSelector = "img,video";
  const permalinkMarkers = ["data-permalink", "data-href", "data-url"];
  const shortcodeMarkers = ["data-media-shortcode", "data-shortcode"];
  const markerSelector = [...permalinkMarkers, ...shortcodeMarkers].map(name => `[${name}]`).join(",");
  const allowedTags = new Set(["a", "div", "span", "img", "video", "button", "svg", "path", "main",
    "section", "article", "header", "nav", "li", "ul", "input", "textarea", "form", "dialog"]);
  const allowedRoles = new Set(["main", "log", "list", "listitem", "grid", "row", "gridcell", "group", "button",
    "link", "dialog", "alertdialog", "region", "article", "presentation", "none", "textbox", "status", "navigation"]);
  const markerNames = ["href", "role", "aria-label", "aria-labelledby", "aria-modal", "aria-live", "aria-busy",
    "aria-hidden", "contenteditable", "tabindex", "target", "type", "data-testid",
    "data-media-id", "data-media-shortcode", "data-shortcode", "data-permalink", "data-href", "data-url"];
  const navigationTypes = new Set(["push", "replace", "reload", "traverse"]);
  const maxNodes = 30;
  const observationMs = 90_000;
  let session = null;
  let observer = null;
  let expirationTimer = null;
  let sampleTimer = null;
  let lastSample = 0;
  let sequence = 0;

  function emit(event) {
    browser.runtime.sendMessage({
      type: "observation",
      event: { session: session?.sequence ?? null, ...event, navMs: Math.round(performance.now()) },
    }).catch(() => {});
  }

  function shape(node) {
    const tag = node?.localName;
    const role = node?.getAttribute?.("role");
    return {
      tag: allowedTags.has(tag) ? tag : "other",
      role: !role ? null : allowedRoles.has(role) ? role : "other",
      markers: markerNames.filter(name => node?.hasAttribute?.(name)),
    };
  }

  function sameMedia(a, b) {
    return isMediaRoute(a) && isMediaRoute(b) && a.origin === b.origin && a.path === b.path;
  }

  function routeOfAnchor(anchor) {
    if (!anchor?.matches?.("a[href]")) return null;
    const route = classifyRoute(anchor.href);
    return isMediaRoute(route) ? route : null;
  }

  function mediaLinks(scope) {
    if (!scope) return [];
    return [...scope.querySelectorAll(mediaLinkSelector)].slice(0, maxNodes).map(routeOfAnchor).filter(Boolean);
  }

  function markerEvidence(nodes, complete) {
    const routes = [];
    const shortcodes = new Set();
    for (const node of nodes) {
      for (const name of permalinkMarkers) {
        const value = node.getAttribute(name);
        if (!value) continue;
        try {
          const route = classifyRoute(new URL(value, location.href).href);
          if (isMediaRoute(route)) routes.push(route);
        } catch {}
      }
      for (const name of shortcodeMarkers) {
        const value = node.getAttribute(name);
        if (value && /^[A-Za-z0-9_-]{1,64}$/.test(value)) shortcodes.add(value);
      }
    }
    return { routes, shortcodes, complete };
  }

  function scopedMarkerEvidence(scope) {
    if (!scope) return markerEvidence([], false);
    const matches = scope.querySelectorAll(markerSelector);
    const nodes = [scope];
    for (let index = 0; index < Math.min(matches.length, maxNodes); index++) nodes.push(matches[index]);
    // A truncated scope might hide conflicting media identities. Report the
    // observed counts, but do not report an exact match for that scope.
    return markerEvidence(nodes, matches.length <= maxNodes);
  }

  function markerRelation(evidence, route) {
    if (!evidence.complete || !isMediaRoute(route)) {
      return { route: null, shortcode: null, matches: null };
    }
    const sameOrigin = route.origin === session.origin.origin;
    const markerRoute = evidence.routes.length
      ? sameOrigin && evidence.routes.every(candidate => sameMedia(candidate, route)) : null;
    const shortcode = evidence.shortcodes.size
      ? sameOrigin && evidence.shortcodes.size === 1 && evidence.shortcodes.has(route.mediaId) : null;
    const matches = markerRoute === null && shortcode === null ? null : markerRoute !== false && shortcode !== false;
    return { route: markerRoute, shortcode, matches };
  }

  function mediaNodes(scope) {
    if (!scope) return [];
    return [
      ...(scope.matches?.(mediaNodeSelector) ? [scope] : []),
      ...[...scope.querySelectorAll(mediaNodeSelector)].slice(0, maxNodes),
    ];
  }

  function resourcePath(value) {
    // Compare only normalized resource paths in this content script's memory.
    // Never emit URL values, query parameters, identifiers, labels, or text.
    if (typeof value !== "string" || !value) return null;
    try {
      const url = new URL(value, location.href);
      if (url.protocol === "https:" || url.protocol === "http:") return url.origin + url.pathname;
    } catch {}
    return null;
  }

  function resourcePaths(nodes) {
    const paths = new Set();
    for (const node of nodes) {
      for (const candidate of [node.currentSrc, node.src, node.poster]) {
        const path = resourcePath(candidate);
        if (path) paths.add(path);
      }
    }
    return paths;
  }

  function overlap(left, right) {
    return [...left].filter(value => right.has(value)).length;
  }

  function visible(node) {
    return node.getClientRects().length > 0 && getComputedStyle(node).visibility !== "hidden";
  }

  function visibleDialogs() {
    return [...document.querySelectorAll(dialogSelector)].slice(0, 8).filter(visible);
  }

  function routeRelation(route) {
    const preview = markerRelation(session.previewMarkers, route);
    const article = markerRelation(session.articleMarkers, route);
    const clickedAncestry = markerRelation(session.clickedAncestryMarkers, route);
    return {
      kind: route.kind,
      sameOrigin: route.origin === session.origin.origin,
      sameThread: route.kind === "thread" ? route.path === session.origin.path : null,
      matchesCandidate: session.candidate && isMediaRoute(route) ? sameMedia(session.candidate, route) : null,
      matchesPreviewMarkerRoute: preview.route,
      matchesPreviewShortcode: preview.shortcode,
      matchesPreviewMarkers: preview.matches,
      matchesArticleMarkerRoute: article.route,
      matchesArticleShortcode: article.shortcode,
      matchesArticleMarkers: article.matches,
      matchesClickedAncestryMarkerRoute: clickedAncestry.route,
      matchesClickedAncestryShortcode: clickedAncestry.shortcode,
      matchesClickedAncestryMarkers: clickedAncestry.matches,
      matchesUniqueArticleLink: session.articleLinks.length === 1 && isMediaRoute(route)
        ? sameMedia(session.articleLinks[0], route) : null,
      matchesFirstMediaRoute: session.firstMediaRoute && isMediaRoute(route)
        ? sameMedia(session.firstMediaRoute, route) : null,
    };
  }

  function elapsed() {
    return Math.round(performance.now() - session.started);
  }

  function reset() {
    observer?.disconnect();
    observer = null;
    clearTimeout(expirationTimer);
    clearTimeout(sampleTimer);
    expirationTimer = null;
    sampleTimer = null;
    session = null;
  }

  function sample() {
    sampleTimer = null;
    if (!session) return;
    lastSample = performance.now();
    const route = classifyRoute(location.href);
    const wasMedia = isMediaRoute(session.previousRoute);
    if (route.path !== session.previousRoute.path || route.origin !== session.previousRoute.origin) {
      if (!session.firstMediaRoute && isMediaRoute(route)) session.firstMediaRoute = route;
      emit({ event: "route", from: session.previousRoute.kind, to: routeRelation(route), sinceClickMs: elapsed() });
      session.previousRoute = route;
    }
    const dialogs = visibleDialogs();
    const relevantDialogs = dialogs.filter(dialog => !session.initialDialogs.has(dialog));
    const activeDialogs = relevantDialogs.length ? relevantDialogs : dialogs;
    // Reels may use a dedicated route without a modal. Inspect that route's
    // semantic main region only, and report its broader scope explicitly.
    const main = !activeDialogs.length && isMediaRoute(route) ? document.querySelector("main,[role='main']") : null;
    const scopes = activeDialogs.length ? activeDialogs : main ? [main] : [];
    const links = scopes.flatMap(mediaLinks).slice(0, maxNodes);
    const nodes = scopes.flatMap(mediaNodes).slice(0, maxNodes);
    const resources = resourcePaths(nodes);
    const visibleMedia = nodes.filter(visible);
    const visibleResources = resourcePaths(visibleMedia);
    const summary = {
      route: routeRelation(route),
      visibleDialogs: dialogs.length,
      newDialogs: relevantDialogs.length,
      dialogShapes: activeDialogs.slice(0, 3).map(shape),
      viewerScope: activeDialogs.length ? "dialog" : main ? "main" : "none",
      mediaElements: nodes.length,
      visiblyRenderedMediaElements: visibleMedia.length,
      mediaLinks: links.length,
      matchingCandidateLinks: session.candidate ? links.filter(route => sameMedia(session.candidate, route)).length : null,
      matchingFirstRouteLinks: session.firstMediaRoute ? links.filter(route => sameMedia(session.firstMediaRoute, route)).length : null,
      articleMediaLinks: session.articleLinks.length,
      matchingArticleMediaLinks: session.articleLinks.length && isMediaRoute(route)
        ? session.articleLinks.filter(candidate => sameMedia(candidate, route)).length : null,
      previewResourceCount: session.previewResources.size,
      clickedResourceCount: session.clickedResources.size,
      matchingPreviewResources: overlap(session.previewResources, resources),
      matchingClickedResources: overlap(session.clickedResources, resources),
      visiblyMatchingClickedResources: overlap(session.clickedResources, visibleResources),
      viewerResources: resources.size,
      resourceSetChanged: session.previousResources ? resources.size !== session.previousResources.size ||
        overlap(resources, session.previousResources) !== resources.size : null,
    };
    const signature = JSON.stringify(summary);
    if (signature !== session.previousSummary) {
      session.previousSummary = signature;
      emit({ event: "viewer", ...summary, sinceClickMs: elapsed() });
    }
    session.previousResources = resources;
    if ((wasMedia && route.kind === "thread" && route.path === session.origin.path && !relevantDialogs.length) ||
        route.origin !== session.origin.origin) reset();
  }

  function schedule() {
    if (!session || sampleTimer !== null) return;
    sampleTimer = setTimeout(sample, Math.max(0, 100 - (performance.now() - lastSample)));
  }

  function inspectNavigation(event) {
    if (!session) return;
    const route = classifyRoute(event.destination.url);
    const source = event.sourceElement;
    emit({
      event: "navigate",
      destination: routeRelation(route),
      sameDocument: typeof event.destination.sameDocument === "boolean" ? event.destination.sameDocument : null,
      userInitiated: typeof event.userInitiated === "boolean" ? event.userInitiated : null,
      navigationType: navigationTypes.has(event.navigationType) ? event.navigationType : null,
      sourceShape: source ? shape(source) : null,
      sourceInClickedPreview: source && session.preview ? session.preview.contains(source) : null,
      sourceInClickedArticle: source && session.article ? session.article.contains(source) : null,
      sinceClickMs: elapsed(),
    });
  }

  function click(event) {
    if (!event.isTrusted) return;
    const route = classifyRoute(location.href);
    const path = event.composedPath().filter(node => node?.nodeType === 1).slice(0, 16);
    const anchor = path.find(node => node.matches?.("a[href]"));
    const article = path.find(node => node.matches?.(articleSelector));
    const button = path.find(node => node.matches?.("[role='button'],button"));
    const preview = article && button && article.contains(button) ? button : null;
    const clickedNode = path.find(node => node.matches?.(mediaNodeSelector));
    // A native viewer may keep the thread URL and lack a semantic dialog.
    // Preserve the originating article evidence on follow-up clicks outside
    // articles so carousel/next-media controls cannot silently replace it.
    const outsideArticle = Boolean(session?.article && !article);
    const insideDialog = session && visibleDialogs().some(dialog => path.some(node => node === dialog));
    if (route.kind !== "thread" || outsideArticle || insideDialog) {
      if (session) {
        emit({ event: route.kind !== "thread" || insideDialog ? "viewer-click" : "follow-up-click",
          route: route.kind, outsideArticle,
          ancestry: path.slice(0, 8).map(shape), sinceClickMs: elapsed() });
        schedule();
      }
      return;
    }

    reset();
    const previewNodes = mediaNodes(preview);
    const identity = routeOfAnchor(anchor);
    const candidates = [...mediaLinks(preview), ...(identity ? [identity] : [])];
    const previewMarkers = scopedMarkerEvidence(preview);
    const articleMarkers = scopedMarkerEvidence(article);
    // Inspect the clicked path only up through its initiating article. A
    // marker on a shared navigation/layout ancestor is not message evidence.
    const articleIndex = path.indexOf(article);
    const clickedAncestryMarkers = markerEvidence(path.slice(0, articleIndex + 1), articleIndex !== -1);
    // Keep the containing message's exact routes in memory so later route
    // observations can report only whether a unique article link matched.
    // Never send the route or shortcode to the diagnostic page.
    const articleLinks = mediaLinks(article);
    const candidate = candidates.length && candidates.every(route => sameMedia(route, candidates[0]))
      ? candidates[0] : null;
    session = {
      sequence: ++sequence,
      started: performance.now(),
      origin: route,
      previousRoute: route,
      article,
      preview,
      candidate,
      previewMarkers,
      articleMarkers,
      clickedAncestryMarkers,
      articleLinks: articleLinks.length === 1 ? articleLinks : [],
      firstMediaRoute: null,
      initialDialogs: new Set(visibleDialogs()),
      clickedResources: resourcePaths(clickedNode ? [clickedNode] : []),
      previewResources: resourcePaths(previewNodes),
      previousResources: null,
      previousSummary: null,
    };
    emit({
      event: "trusted-click",
      primaryButton: event.button === 0,
      modifier: Boolean(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey),
      anchorRoute: anchor ? classifyRoute(anchor.href).kind : null,
      newTabTarget: anchor?.target === "_blank",
      ancestry: path.map(shape),
      article: article ? shape(article) : null,
      preview: preview ? shape(preview) : null,
      previewMedia: previewNodes.length,
      previewMediaShapes: previewNodes.slice(0, 4).map(shape),
      previewMediaLinks: candidates.length,
      uniqueCandidate: candidate?.kind ?? null,
      articleMediaLinks: articleLinks.length,
      uniqueArticleMediaLink: articleLinks.length === 1,
      previewMarkerRouteCount: previewMarkers.routes.length,
      previewShortcodeCount: previewMarkers.shortcodes.size,
      previewMarkerCoverageComplete: previewMarkers.complete,
      articleMarkerRouteCount: articleMarkers.routes.length,
      articleShortcodeCount: articleMarkers.shortcodes.size,
      articleMarkerCoverageComplete: articleMarkers.complete,
      clickedAncestryMarkerRouteCount: clickedAncestryMarkers.routes.length,
      clickedAncestryShortcodeCount: clickedAncestryMarkers.shortcodes.size,
      clickedAncestryMarkerCoverageComplete: clickedAncestryMarkers.complete,
      clickedResourceCount: session.clickedResources.size,
      existingDialogs: session.initialDialogs.size,
    });
    if (document.body) {
      observer = new MutationObserver(schedule);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["role", "aria-modal", "aria-hidden", "src", "srcset", "poster", "href", "open"],
      });
    }
    expirationTimer = setTimeout(reset, observationMs);
    schedule();
  }

  document.addEventListener("click", click, true);
  document.addEventListener("load", schedule, true);
  window.navigation?.addEventListener("navigate", inspectNavigation);
  window.navigation?.addEventListener("currententrychange", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("scroll", schedule, { passive: true, capture: true });
  window.addEventListener("pagehide", reset);
})();
