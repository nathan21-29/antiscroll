(() => {
  "use strict";

  const inboxSelector = 'a[href="/direct/inbox/"]';
  let stopCurrent = null;

  function parseBadge(anchor) {
    if (!anchor || typeof anchor.querySelectorAll !== "function") return null;
    for (const span of anchor.querySelectorAll("span")) {
      const text = span.textContent?.trim();
      if (!text || !/^\d+\+?$/.test(text)) continue;
      const count = Number.parseInt(text, 10);
      if (Number.isSafeInteger(count)) return count;
    }
    return null;
  }

  function parseTitle(title) {
    const match = /^\s*\((\d+)\+?\)(?:\s|$)/.exec(String(title ?? ""));
    if (!match) return null;
    const count = Number.parseInt(match[1], 10);
    return Number.isSafeInteger(count) ? count : null;
  }

  function start(onResult) {
    if (typeof onResult !== "function") {
      throw new TypeError("AntiScrollDetection.start requires a callback");
    }
    stopCurrent?.();

    const doc = globalThis.document;
    const Observer = globalThis.MutationObserver;
    if (!doc || !Observer) throw new Error("DOM mutation observers are unavailable");

    let stopped = false;
    let root = doc.documentElement;
    let anchor = null;
    let anchorPath = [];
    let initializedAnchor = null;
    let badgeKind = "unknown";
    let badgeCount = null;
    let lastSignature = null;
    let observedTitle = null;
    let observedHead = null;
    let routePathname = currentPathname();
    let badgeObserver = null;
    let ancestorObserver = null;
    let discoveryObserver = null;
    let titleObserver = null;
    let headObserver = null;
    let documentObserver = null;
    let rootObserver = null;

    function currentPathname() {
      return doc.location?.pathname ?? globalThis.location?.pathname ?? "";
    }

    function emit(kind, count) {
      const titleCount = parseTitle(doc.title);
      const signature = `${kind}|${count ?? ""}|${titleCount ?? ""}`;
      if (signature === lastSignature) return;
      lastSignature = signature;
      onResult({
        kind,
        count: count ?? null,
        source: "badge",
        observedAt: globalThis.performance.now(),
        titleCount,
      });
    }

    function setBadgeResult(kind, count = null) {
      badgeKind = kind;
      badgeCount = count;
      emit(kind, count);
    }

    function pathFromAnchor(node) {
      const path = [];
      let parent = node?.parentElement;
      while (parent) {
        path.push(parent);
        if (parent === root) break;
        parent = parent.parentElement;
      }
      return path;
    }

    function samePath(left, right) {
      return left.length === right.length && left.every((node, index) => node === right[index]);
    }

    function resetForRouteChange() {
      const nextPathname = currentPathname();
      if (nextPathname === routePathname) return false;
      routePathname = nextPathname;
      initializedAnchor = null;
      setBadgeResult("unknown");
      if (anchor?.isConnected && anchor.matches?.(inboxSelector)) {
        const count = parseBadge(anchor);
        if (count !== null && count > 0) {
          initializedAnchor = anchor;
          setBadgeResult("positive", count);
        }
      }
      return true;
    }

    function disconnectAncestorObserver() {
      ancestorObserver?.disconnect();
      ancestorObserver = null;
      anchorPath = [];
    }

    function watchAnchorStructure() {
      disconnectAncestorObserver();
      if (!anchor || !root) return;
      anchorPath = pathFromAnchor(anchor);
      ancestorObserver = new Observer(() => {
        if (stopped) return;
        resetForRouteChange();
        reconcileCurrentAnchor();
      });
      for (const parent of anchorPath) {
        ancestorObserver.observe(parent, { childList: true });
      }
    }

    function stopSearching() {
      discoveryObserver?.disconnect();
      discoveryObserver = null;
    }

    function detachAnchor() {
      if (!anchor) return;
      badgeObserver?.disconnect();
      badgeObserver = null;
      disconnectAncestorObserver();
      anchor = null;
      initializedAnchor = null;
      setBadgeResult("unknown");
      searchForAnchor();
    }

    function attachAnchor(nextAnchor, reset = true) {
      if (stopped || !nextAnchor) return;
      if (anchor !== nextAnchor || reset) {
        badgeObserver?.disconnect();
        disconnectAncestorObserver();
        anchor = nextAnchor;
        initializedAnchor = null;
        stopSearching();
        setBadgeResult("unknown");
      }
      watchAnchorStructure();
      badgeObserver?.disconnect();
      badgeObserver = new Observer(() => {
        if (stopped || !anchor) return;
        resetForRouteChange();
        if (!anchor.isConnected || !anchor.matches?.(inboxSelector)) {
          detachAnchor();
          return;
        }
        const count = parseBadge(anchor);
        if (count !== null && count > 0) {
          initializedAnchor = anchor;
          setBadgeResult("positive", count);
        } else if (initializedAnchor === anchor) {
          setBadgeResult("zero", 0);
        } else {
          setBadgeResult("unknown");
        }
      });
      badgeObserver.observe(anchor, {
        childList: true,
        characterData: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["href"],
      });

      const count = parseBadge(anchor);
      if (count !== null && count > 0) {
        initializedAnchor = anchor;
        setBadgeResult("positive", count);
      } else {
        setBadgeResult("unknown");
      }
    }

    function candidateFromNode(node) {
      if (!node || node.nodeType !== 1 || !node.isConnected) return null;
      if (node.matches?.(inboxSelector)) return node;
      return node.querySelector?.(inboxSelector) ?? null;
    }

    function searchForAnchor() {
      if (stopped || anchor) return;
      const initial = doc.querySelector(inboxSelector);
      if (initial) {
        attachAnchor(initial);
        return;
      }
      if (!discoveryObserver && root) {
        discoveryObserver = new Observer((records) => {
          resetForRouteChange();
          for (const record of records) {
            let found = null;
            if (record.type === "attributes") {
              found = candidateFromNode(record.target);
            } else {
              for (const node of record.addedNodes) {
                found = candidateFromNode(node);
                if (found) break;
              }
            }
            if (found) {
              attachAnchor(found);
              return;
            }
          }
        });
        discoveryObserver.observe(root, {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ["href"],
        });
      }
    }

    function reconcileCurrentAnchor() {
      if (!anchor) {
        searchForAnchor();
        return;
      }
      if (!anchor.isConnected || !anchor.matches?.(inboxSelector)) {
        detachAnchor();
        return;
      }
      const nextPath = pathFromAnchor(anchor);
      if (!samePath(nextPath, anchorPath)) attachAnchor(anchor, true);
    }

    function syncTitleTarget() {
      const title = doc.querySelector("title");
      if (observedTitle === title) return;
      titleObserver?.disconnect();
      titleObserver = null;
      observedTitle = title;
      if (title) {
        titleObserver = new Observer(() => {
          resetForRouteChange();
          emit(badgeKind, badgeCount);
        });
        titleObserver.observe(title, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
      emit(badgeKind, badgeCount);
    }

    function syncHeadTarget() {
      const head = doc.head;
      if (observedHead === head) return;
      headObserver?.disconnect();
      headObserver = null;
      observedHead = head;
      if (head) {
        headObserver = new Observer(syncTitleTarget);
        headObserver.observe(head, { childList: true });
      }
      syncTitleTarget();
    }

    function reconcileRoot() {
      if (doc.documentElement === root) return;
      root = doc.documentElement;
      rootObserver.disconnect();
      if (root) rootObserver.observe(root, { childList: true });
      badgeObserver?.disconnect();
      badgeObserver = null;
      disconnectAncestorObserver();
      anchor = null;
      initializedAnchor = null;
      stopSearching();
      setBadgeResult("unknown");
      syncHeadTarget();
      searchForAnchor();
    }

    function onStructureChange() {
      if (stopped) return;
      resetForRouteChange();
      reconcileRoot();
      syncHeadTarget();
      syncTitleTarget();
      if (!anchor) {
        // The discovery observer filters candidate nodes; this direct query is
        // only used for document/head/root changes, not page subtree churn.
        const found = doc.querySelector(inboxSelector);
        if (found) attachAnchor(found);
        else searchForAnchor();
      } else {
        reconcileCurrentAnchor();
      }
    }

    documentObserver = new Observer(onStructureChange);
    documentObserver.observe(doc, { childList: true });
    rootObserver = new Observer(onStructureChange);
    if (root) rootObserver.observe(root, { childList: true });
    emit("unknown");
    syncHeadTarget();
    const initialAnchor = doc.querySelector(inboxSelector);
    if (initialAnchor) attachAnchor(initialAnchor);
    else searchForAnchor();

    const onPopState = () => {
      resetForRouteChange();
      reconcileCurrentAnchor();
    };
    globalThis.addEventListener?.("popstate", onPopState);

    const stop = () => {
      if (stopped) return;
      stopped = true;
      badgeObserver?.disconnect();
      ancestorObserver?.disconnect();
      discoveryObserver?.disconnect();
      titleObserver?.disconnect();
      headObserver?.disconnect();
      documentObserver?.disconnect();
      rootObserver?.disconnect();
      globalThis.removeEventListener?.("popstate", onPopState);
      if (stopCurrent === stop) stopCurrent = null;
    };
    stopCurrent = stop;
    return stop;
  }

  globalThis.AntiScrollDetection = Object.freeze({ parseBadge, parseTitle, start });
})();
