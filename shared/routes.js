(() => {
  "use strict";

  const instagramOrigins = new Set([
    "https://www.instagram.com",
    "https://instagram.com",
  ]);
  const openingWindowMs = 15_000;

  function classifyRoute(value) {
    let url;
    try {
      url = new URL(value);
    } catch {
      return { kind: "external", path: null, origin: null };
    }
    if (!instagramOrigins.has(url.origin) || url.username || url.password) {
      return { kind: "external", path: null, origin: null };
    }

    const path = url.pathname;
    const origin = url.origin;
    if (path === "/") return { kind: "home", path, origin };
    if (/^\/direct\/inbox\/?$/.test(path)) {
      return { kind: "inbox", path: "/direct/inbox/", origin };
    }

    const thread = /^\/direct\/t\/([A-Za-z0-9_-]+)\/?$/.exec(path);
    if (thread) {
      return { kind: "thread", threadId: thread[1], path: `/direct/t/${thread[1]}/`, origin };
    }

    const media = /^\/(p|reel)\/([A-Za-z0-9_-]+)\/?$/.exec(path);
    if (media) {
      return {
        kind: media[1] === "p" ? "post" : "reel",
        mediaId: media[2],
        path: `/${media[1]}/${media[2]}/`,
        origin,
      };
    }
    if (/^\/explore(?:\/|$)/.test(path)) return { kind: "explore", path, origin };
    if (/^\/reels(?:\/|$)/.test(path) || /^\/[^/]+\/reels\/?$/.test(path)) {
      return { kind: "reels", path, origin };
    }
    return { kind: "other", path, origin };
  }

  function isDmRoute(route) {
    return route?.kind === "inbox" || route?.kind === "thread";
  }

  function isMediaRoute(route) {
    return route?.kind === "post" || route?.kind === "reel";
  }

  // The caller is responsible for confirming an active DM authorization and
  // a genuine same-tab click on a verified conversation message link or its
  // confirmed native media preview. A route change alone is never evidence of
  // shared-media provenance.
  function createMediaGrant({ origin, destination, now, deadline = null, trusted = false }) {
    if (trusted !== true || !Number.isFinite(now) ||
        (deadline !== null && (!Number.isFinite(deadline) || deadline <= now))) return null;

    const thread = classifyRoute(origin);
    const media = classifyRoute(destination);
    if (thread.kind !== "thread" || !isMediaRoute(media) || thread.origin !== media.origin) return null;

    return Object.freeze({
      origin: thread.origin,
      returnTo: thread.path,
      mediaPath: media.path,
      openBy: now + openingWindowMs,
      deadline,
      opened: false,
    });
  }

  // Reconcile only while the caller has current, shared DM authorization.
  // Retain the grant in that tab's isolated memory. Never infer an overlay's
  // identity from its containing DM URL or transfer the grant to a new tab.
  function reconcileMediaGrant(grant, route, now, deadline = grant?.deadline ?? null) {
    const dmRoute = isDmRoute(route);
    if (!grant || !Number.isFinite(now) ||
        (grant.deadline !== null && now >= grant.deadline) ||
        (deadline !== null && (!Number.isFinite(deadline) || now >= deadline)) ||
        (!grant.opened && now >= grant.openBy)) {
      return { allowed: dmRoute, grant: null, returnTo: null };
    }
    if (route?.origin !== grant.origin) {
      return { allowed: dmRoute, grant: null, returnTo: null };
    }

    // A parent DM session may extend or drop its deadline while continuously
    // authorized. Accept the new deadline only before the old one expires.
    if (grant.deadline !== deadline) grant = Object.freeze({ ...grant, deadline });
    if (dmRoute) {
      const pendingOnOrigin = !grant.opened && route.path === grant.returnTo;
      return { allowed: true, grant: pendingOnOrigin ? grant : null, returnTo: null };
    }
    if (isMediaRoute(route) && route.path === grant.mediaPath) {
      const openedGrant = grant.opened ? grant : Object.freeze({ ...grant, opened: true });
      return { allowed: true, grant: openedGrant, returnTo: null };
    }

    // Cover before navigating to this canonical thread path. An unrelated
    // route consumes the grant, so it cannot be reused by browser history.
    return { allowed: false, grant: null, returnTo: grant.returnTo };
  }

  globalThis.AntiScrollRoutes = Object.freeze({
    classifyRoute,
    isDmRoute,
    isMediaRoute,
    createMediaGrant,
    reconcileMediaGrant,
  });
})();
