(() => {
  "use strict";

  const {
    classifyRoute, isDmRoute, isMediaRoute, createMediaGrant, reconcileMediaGrant,
  } = AntiScrollRoutes;
  const dmModes = new Set(["DM_UNREAD", "DM_GRACE", "TEMP_DM", "DM_SEND"]);
  const distractionRoutes = new Set(["home", "explore", "reels", "post", "reel"]);
  const conversationArticle = "[role='article'][aria-labelledby][tabindex]";
  const dialog = "[role='dialog'],[role='alertdialog'],dialog,[aria-modal='true']";
  const viewerDialog = "[role='dialog'],dialog[open],[aria-modal='true']";
  const mediaElement = "img,video";
  const previewButton = "button,[role='button']";
  const previewWindowMs = 1200;
  const dmMessage = "DM-only access. Continue anyway to browse Instagram.";
  const mediaMessage = "This shared media viewer needs browsing access.";

  function accessDeadline(snapshot) {
    return snapshot?.deadline ?? snapshot?.nativeLeaseUntil ?? null;
  }

  function accessMode(snapshot, now) {
    const deadline = accessDeadline(snapshot);
    if (snapshot?.mode === "DM_UNREAD" && deadline === null) return "DM_UNREAD";
    if (Number.isFinite(deadline) && deadline > now) return snapshot.mode;
    return "BLOCKED";
  }

  function isConversationMediaLink(anchor, path) {
    // Native conversation rows were observed with this semantic article
    // structure. Require the actual link to be contained in the clicked row
    // rather than a link in a separate viewer or dialog.
    const article = path.find(node => node?.matches?.(conversationArticle));
    return anchor.isConnected && article?.contains(anchor) &&
      document.documentElement?.contains(article) && !path.some(node => node?.matches?.(dialog));
  }

  function activeViewerDialog(node) {
    return node.isConnected && node.getAttribute("role") !== "alertdialog" &&
      (node.localName !== "dialog" || node.hasAttribute("open")) &&
      !node.closest("[hidden],[aria-hidden='true']");
  }

  function create({ cover, navigate, onRouteChange }) {
    let snapshot = null;
    let mediaGrant = null;
    let heldMediaOrigin = null;
    let preview = null;
    let lastPath = location.origin + location.pathname;
    let lastRoot = document.documentElement;
    let lastMode = "CHECKING";
    let watchingSubtree = false;
    const nativeNavigation = window.navigation;

    function currentRoute() {
      return classifyRoute(location.href);
    }

    function clearPreview() {
      if (!preview) return;
      clearTimeout(preview.timer);
      preview = null;
      observeDocument();
    }

    function newPreviewViewer() {
      return [...document.querySelectorAll(viewerDialog)].some(node =>
        !preview.dialogs.has(node) && activeViewerDialog(node) && node.querySelector(mediaElement));
    }

    // A native preview button has no href. Its first committed route and a
    // newly opened media dialog must both agree before issuing a one-item grant.
    function inspectPreview(route, now) {
      if (!preview) return { blocked: false, changed: false };
      const intent = preview;
      const mode = accessMode(snapshot, now);
      if (!dmModes.has(mode) || intent.expired || performance.now() >= intent.until ||
          (intent.deadline !== null && now >= intent.deadline)) {
        const viewer = newPreviewViewer();
        clearPreview();
        if (!dmModes.has(mode)) return { blocked: false, changed: true };
        if (viewer && route.origin + route.path === intent.origin) {
          heldMediaOrigin = intent.origin;
          cover(mediaMessage);
          return { blocked: true, changed: true };
        }
        if (!isDmRoute(route)) {
          cover(mediaMessage);
          navigate(intent.returnTo);
          return { blocked: true, changed: true };
        }
        heldMediaOrigin = null;
        return { blocked: false, changed: true };
      }
      intent.deadline = accessDeadline(snapshot);

      const identity = route.origin + route.path;
      if (isDmRoute(route) && (identity !== intent.origin || intent.destination)) {
        clearPreview();
        heldMediaOrigin = null;
        return { blocked: false, changed: true };
      }
      if (identity !== intent.origin) {
        if (!isMediaRoute(route) || route.origin !== intent.routeOrigin ||
            (intent.destination && intent.destination !== identity)) {
          clearPreview();
          cover(mediaMessage);
          navigate(intent.returnTo);
          return { blocked: true, changed: true };
        }
        intent.destination = identity;
      }

      intent.viewer = newPreviewViewer();
      if (intent.destination && intent.viewer) {
        mediaGrant = createMediaGrant({ origin: intent.origin, destination: location.href,
          trusted: true, now, deadline: accessDeadline(snapshot) });
        clearPreview();
        heldMediaOrigin = null;
        return { blocked: !mediaGrant, changed: true };
      }
      if ((intent.destination || intent.viewer) && !intent.covered) {
        if (intent.viewer && !intent.destination) heldMediaOrigin = intent.origin;
        intent.covered = true;
        cover(mediaMessage);
        return { blocked: true, changed: true };
      }
      return { blocked: intent.covered, changed: false };
    }

    function armPreview(source) {
      clearPreview();
      mediaGrant = null;
      heldMediaOrigin = null;
      const intent = {
        origin: source.origin + source.path,
        routeOrigin: source.origin,
        returnTo: source.path,
        until: performance.now() + previewWindowMs,
        deadline: accessDeadline(snapshot),
        dialogs: new Set([...document.querySelectorAll(viewerDialog)].filter(activeViewerDialog)),
        destination: null, viewer: false, covered: false, expired: false, timer: null,
      };
      preview = intent;
      intent.timer = setTimeout(() => {
        if (preview !== intent) return;
        intent.expired = true;
        routeChanged(true);
      }, previewWindowMs);
      observeDocument();
    }

    function mayReveal(route, now) {
      const mode = accessMode(snapshot, now);
      if (mode === "FULL") return route.kind !== "external";
      if (!dmModes.has(mode)) return false;
      if (isDmRoute(route)) return heldMediaOrigin !== route.origin + route.path;
      return reconcileMediaGrant(mediaGrant, route, now, accessDeadline(snapshot)).allowed;
    }

    function reconcile(nextSnapshot) {
      snapshot = nextSnapshot;
      const now = Date.now();
      const mode = accessMode(snapshot, now);
      const dmAccess = dmModes.has(mode);
      const enteredDM = dmAccess && !dmModes.has(lastMode) && lastMode !== "FULL";
      lastMode = mode;
      watchDocument(dmAccess);

      const route = currentRoute();
      if (!dmAccess) {
        clearPreview();
        mediaGrant = null;
        heldMediaOrigin = null;
        if (mode === "FULL" && route.kind !== "external") return true;
        cover();
        return false;
      }

      return reconcileDMRoute(route, now, enteredDM);
    }

    function reconcileDMRoute(route, now, enteredDM = false, previewResult = inspectPreview(route, now)) {
      if (previewResult.blocked) return false;
      const routeIdentity = route.origin + route.path;
      if (heldMediaOrigin !== routeIdentity) heldMediaOrigin = null;
      const result = reconcileMediaGrant(mediaGrant, route, now, accessDeadline(snapshot));
      mediaGrant = result.grant;
      if (heldMediaOrigin) {
        cover(mediaMessage);
        return false;
      }
      if (result.allowed) return true;

      cover(dmMessage);
      if (result.returnTo) {
        navigate(result.returnTo);
      } else if (enteredDM && distractionRoutes.has(route.kind)) {
        navigate("/direct/inbox/");
      }
      return false;
    }

    function routeChanged(force = false) {
      const path = location.origin + location.pathname;
      const root = document.documentElement;
      const rootChanged = lastRoot !== root;
      if (!force && path === lastPath && !rootChanged && !preview) return;
      const route = currentRoute();
      const now = Date.now();
      const previewResult = !rootChanged && preview
        ? inspectPreview(route, now) : { blocked: false, changed: false };
      if (!force && path === lastPath && !rootChanged && !previewResult.changed) return;
      lastPath = path;
      lastRoot = root;
      if (rootChanged) {
        clearPreview();
        mediaGrant = null;
        heldMediaOrigin = null;
        cover();
      } else {
        // Consume provenance on each committed route, before the controller's
        // asynchronous authorization revalidation. Rapid history changes
        // must not make an intervening unrelated route invisible to the guard.
        if (dmModes.has(accessMode(snapshot, now))) {
          reconcileDMRoute(route, now, false, previewResult);
        } else if (!mayReveal(route, now)) {
          cover(dmMessage);
        }
      }
      onRouteChange();
    }

    // The Navigation API can cover a forbidden destination before a native
    // same-document navigation commits. The background history notification,
    // popstate, and mutation callback also reconcile the actual current URL.
    nativeNavigation?.addEventListener("navigate", event => {
      if (event.navigationType === "traverse" || event.destination.sameDocument === false) {
        clearPreview();
      }
      const destination = classifyRoute(event.destination.url);
      if (destination.kind !== "external" && !mayReveal(destination, Date.now())) {
        cover(dmMessage);
      }
    });
    nativeNavigation?.addEventListener("currententrychange", () => routeChanged());
    nativeNavigation?.addEventListener("navigateerror", () => routeChanged(true));
    window.addEventListener("popstate", event => {
      if (event?.isTrusted) clearPreview();
      routeChanged();
    });

    // Observe the native subtree only while DM content may be visible. This
    // also covers browsers where page-world history changes do not notify
    // the isolated-world Navigation API. Compare URL/root identity once
    // per mutation batch without traversing the page.
    const observer = new MutationObserver(() => routeChanged());
    function observeDocument() {
      observer.disconnect();
      const options = { childList: true, subtree: watchingSubtree };
      if (preview && watchingSubtree) {
        options.attributes = true;
        options.attributeFilter = ["role", "aria-modal", "open", "aria-hidden", "hidden"];
      }
      observer.observe(document, options);
    }
    function watchDocument(dmAccess) {
      const needSubtree = dmAccess;
      if (needSubtree === watchingSubtree) return;
      watchingSubtree = needSubtree;
      observeDocument();
    }
    observeDocument();

    document.addEventListener("click", event => {
      const now = Date.now();
      if (event.isTrusted && preview) {
        const intent = preview;
        clearPreview();
        if (intent.covered) {
          if (currentRoute().origin + currentRoute().path !== intent.origin) {
            cover(mediaMessage);
            navigate(intent.returnTo);
          } else if (intent.viewer) {
            heldMediaOrigin = intent.origin;
          }
          onRouteChange();
        }
      }
      if (!dmModes.has(accessMode(snapshot, now)) || !event.isTrusted || event.defaultPrevented ||
          event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const path = event.composedPath();
      const anchor = path.find(node => node?.matches?.("a[href]"));
      if (!anchor) {
        const source = currentRoute();
        const article = path.find(node => node?.matches?.(conversationArticle));
        const button = path.find(node => node?.matches?.(previewButton));
        // The preview itself may receive a keyboard activation or a click on a
        // play icon over the image, rather than on the image element itself.
        const hasMedia = button?.matches(mediaElement) || button?.querySelector(mediaElement);
        const target = button?.getAttribute?.("formtarget") || button?.getAttribute?.("target") ||
          button?.form?.target || document.querySelector("base[target]")?.target;
        if ((!target || target.toLowerCase() === "_self") && source.kind === "thread" && article?.isConnected && hasMedia &&
            document.documentElement?.contains(article) && article !== button && article.contains(button) &&
            !path.some(node => node?.matches?.(dialog))) {
          armPreview(source);
        }
        return;
      }
      if (anchor.hasAttribute("download")) return;
      const target = anchor.target || document.querySelector("base[target]")?.target;
      if (target && target.toLowerCase() !== "_self") return;

      const destination = classifyRoute(anchor.href);
      if (destination.kind === "external") return;
      const source = currentRoute();
      if (isMediaRoute(destination) && isDmRoute(source)) {
        // Keep the gate over the originating route while the viewer opens;
        // URL identity alone cannot authorize a same-URL overlay.
        const trusted = source.kind === "thread" && isConversationMediaLink(anchor, path);
        mediaGrant = createMediaGrant({
          origin: location.href,
          destination: anchor.href,
          trusted,
          now,
          deadline: accessDeadline(snapshot),
        });
        heldMediaOrigin = source.origin + source.path;
        cover(mediaMessage);
        onRouteChange();
      } else if (!mayReveal(destination, now)) {
        cover(dmMessage);
        queueMicrotask(() => routeChanged(true));
      }
    }, true);

    function reset() {
      clearPreview();
      snapshot = null;
      mediaGrant = null;
      heldMediaOrigin = null;
      lastMode = "CHECKING";
      lastPath = location.origin + location.pathname;
      lastRoot = document.documentElement;
      watchDocument(false);
      cover();
    }

    function heldMediaRecoveryPath() {
      const route = currentRoute();
      if (!dmModes.has(accessMode(snapshot, Date.now())) || !isDmRoute(route) ||
          heldMediaOrigin !== route.origin + route.path) return null;
      return route.path;
    }

    return Object.freeze({ reconcile, reset, heldMediaRecoveryPath });
  }

  globalThis.AntiScrollNavigation = Object.freeze({ create });
})();
