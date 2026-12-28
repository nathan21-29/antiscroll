(() => {
  "use strict";

  const {
    classifyRoute, isDmRoute, isMediaRoute, createMediaGrant, reconcileMediaGrant,
  } = AntiScrollRoutes;
  const dmModes = new Set(["DM_UNREAD", "DM_GRACE", "TEMP_DM"]);
  const distractionRoutes = new Set(["home", "explore", "reels", "post", "reel"]);
  const dmMessage = "DM-only access. Continue anyway to browse Instagram.";
  const mediaMessage = "This shared media viewer needs browsing access.";

  function accessMode(snapshot, now) {
    if (snapshot?.mode === "DM_UNREAD" && snapshot.deadline === null) return "DM_UNREAD";
    if (Number.isFinite(snapshot?.deadline) && snapshot.deadline > now) return snapshot.mode;
    return "BLOCKED";
  }

  function create({ cover, navigate, onRouteChange, isConversationMediaLink = () => false }) {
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
      return reconcileMediaGrant(mediaGrant, route, now).allowed;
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

      const routeIdentity = route.origin + route.path;
      if (heldMediaOrigin !== routeIdentity) heldMediaOrigin = null;
      const result = reconcileMediaGrant(mediaGrant, route, now);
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
      } else if (!mayReveal(currentRoute(), Date.now())) {
        cover(dmMessage);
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
      const anchor = event.composedPath().find(node => node?.matches?.("a[href]"));
      if (!anchor || anchor.hasAttribute("download")) return;
      const target = anchor.target || document.querySelector("base[target]")?.target;
      if (target && target.toLowerCase() !== "_self") return;

      const destination = classifyRoute(anchor.href);
      if (destination.kind === "external") return;
      const source = currentRoute();
      if (isMediaRoute(destination) && isDmRoute(source)) {
        // Require a separately verified conversation-message predicate. Keep
        // the gate over the originating route while the viewer opens; URL
        // identity alone cannot authorize a same-URL overlay.
        let trusted = false;
        try {
          trusted = source.kind === "thread" && isConversationMediaLink(anchor, event);
        } catch {
          // A missing or changed conversation layout cannot prove ownership.
        }
        mediaGrant = createMediaGrant({
          origin: location.href,
          destination: anchor.href,
          trusted,
          now,
          deadline: snapshot.deadline,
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
