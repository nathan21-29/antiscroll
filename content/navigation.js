(() => {
  "use strict";

  const {
    classifyRoute, isDmRoute, isMediaRoute, createMediaGrant, reconcileMediaGrant,
  } = AntiScrollRoutes;
  const dmModes = new Set(["DM_UNREAD", "DM_GRACE", "TEMP_DM"]);
  const distractionRoutes = new Set(["home", "explore", "reels", "post", "reel"]);
  const conversationArticle = "[role='article'][aria-labelledby][tabindex]";
  const dialog = "[role='dialog'],[role='alertdialog'],dialog,[aria-modal='true']";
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
    // structure. Require the actual link to be contained in the clicked row.
    // Generic preview buttons and links in a dialog cannot prove ownership.
    const article = path.find(node => node?.matches?.(conversationArticle));
    return anchor.isConnected && article?.contains(anchor) &&
      document.documentElement?.contains(article) && !path.some(node => node?.matches?.(dialog));
  }

  function create({ cover, navigate, onRouteChange }) {
    let snapshot = null;
    let mediaGrant = null;
    let heldMediaOrigin = null;
    let lastPath = location.origin + location.pathname;
    let lastRoot = document.documentElement;
    let lastMode = "CHECKING";
    let watchingSubtree = false;
    const nativeNavigation = window.navigation;

    function currentRoute() {
      return classifyRoute(location.href);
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
        mediaGrant = null;
        heldMediaOrigin = null;
        if (mode === "FULL" && route.kind !== "external") return true;
        cover();
        return false;
      }

      return reconcileDMRoute(route, now, enteredDM);
    }

    function reconcileDMRoute(route, now, enteredDM = false) {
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
      if (!force && path === lastPath && !rootChanged) return;
      lastPath = path;
      lastRoot = root;
      if (rootChanged) {
        mediaGrant = null;
        heldMediaOrigin = null;
        cover();
      } else {
        const route = currentRoute();
        const now = Date.now();
        // Consume provenance on each committed route, before the controller's
        // asynchronous authorization revalidation. Rapid history changes
        // must not make an intervening unrelated route invisible to the guard.
        if (dmModes.has(accessMode(snapshot, now))) {
          reconcileDMRoute(route, now);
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
      const destination = classifyRoute(event.destination.url);
      if (destination.kind !== "external" && !mayReveal(destination, Date.now())) {
        cover(dmMessage);
      }
    });
    nativeNavigation?.addEventListener("currententrychange", () => routeChanged());
    nativeNavigation?.addEventListener("navigateerror", () => routeChanged(true));
    window.addEventListener("popstate", () => routeChanged());

    // Observe the native subtree only while DM content may be visible. This
    // also covers browsers where page-world history changes do not notify
    // the isolated-world Navigation API. Compare URL/root identity once
    // per mutation batch without traversing the page.
    const observer = new MutationObserver(() => routeChanged());
    function watchDocument(dmAccess) {
      const needSubtree = dmAccess;
      if (needSubtree === watchingSubtree) return;
      watchingSubtree = needSubtree;
      observer.disconnect();
      observer.observe(document, { childList: true, subtree: needSubtree });
    }
    observer.observe(document, { childList: true });

    document.addEventListener("click", event => {
      const now = Date.now();
      if (!dmModes.has(accessMode(snapshot, now)) || !event.isTrusted || event.defaultPrevented ||
          event.button !== 0 || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
      const path = event.composedPath();
      const anchor = path.find(node => node?.matches?.("a[href]"));
      if (!anchor || anchor.hasAttribute("download")) return;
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
