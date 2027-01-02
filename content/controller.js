(() => {
  "use strict";

  const gate = AntiScrollGate;
  const unread = AntiScrollUnreadSession;
  const modes = new Set(["CHECKING", "BLOCKED", "DM_UNREAD", "DM_GRACE", "TEMP_DM", "DM_SEND", "FULL"]);
  const timedModes = new Set(["DM_GRACE", "TEMP_DM", "DM_SEND", "FULL"]);
  let access = null;
  let instance = null;
  let revision = -1;
  let active = true;
  let awaiting = true;
  let deadlineTimer;
  let retryTimer;
  let retryCount = 0;
  let requestSerial = 0;
  const buffered = new Map();
  let localDeadline = null;
  let monotonicDeadline = null;
  let deadlineExpired = false;
  let root = document.documentElement;
  let pathname = location.pathname;
  let current = unread.getCurrent();
  let reliableAt = null;
  let countdown = null;
  let inboxHandoff = false;
  let browsingEnded = false;

  async function send(type, fields = {}) {
    if (!current) return Promise.resolve(null);
    return browser.runtime.sendMessage({ type: `antiscroll:${type}`, documentId: current.documentId,
      sequence: current.sequence, ...fields });
  }

  const challenge = gate.mountChallenge({
    start: durationMs => send("challenge-start", { durationMs }),
    cancel: (id, explicit = false) => send("challenge-cancel", { id, ...(explicit ? { explicit: true } : {}) }),
    submit: (id, input) => send("challenge-submit", { id, input }),
    startSend,
    leave: () => send("usage-leave"),
  });

  async function finishFull(grant) {
    if (!active || awaiting || access?.mode !== "FULL" || access.deadline !== grant.deadline) return false;
    const result = await send("finish-full", { deadline: grant.deadline });
    if (!result) return false;
    if (access?.mode !== "FULL" || access.deadline === grant.deadline) browsingEnded = true;
    if (validAccess(result)) acceptBroadcast(result);
    else if (access?.mode === "FULL" && access.deadline === grant.deadline) {
      beginRevalidation();
      sync();
    }
    return true;
  }

  async function startSend() {
    if (!active || awaiting || !gate.isCovered() || !access ||
        ["CHECKING", "FULL"].includes(access.mode)) return false;
    const documentId = current?.documentId;
    const requestedRoot = document.documentElement;
    const requestedPath = location.pathname;
    const requestedInstance = instance;
    const message = await send("start-send");
    if (!validAccess(message) || !(message.snapshot.sendDeadline > Date.now())) return false;
    if (!active || awaiting || current?.documentId !== documentId ||
        document.documentElement !== requestedRoot || location.pathname !== requestedPath ||
        (instance !== requestedInstance && message.instance !== instance)) return true;
    acceptBroadcast(message);
    if (!awaiting && access.mode !== "FULL" && access.sendDeadline > Date.now() && !inboxHandoff &&
        !AntiScrollRoutes.isDmRoute(AntiScrollRoutes.classifyRoute(location.href))) {
      inboxHandoff = true;
      location.replace("/direct/inbox/");
    }
    return true;
  }

  const sendActivity = AntiScrollSendActivity.start({
    eligible: () => {
      if (!active || awaiting || gate.isCovered() || !access ||
          (localDeadline !== null && (deadlineExpired || remainingTime() <= 0))) return false;
      const now = Date.now();
      return access.sendDeadline > now || (access.dmMode === "DM_GRACE" &&
        access.unread === "zero" && access.dmDeadline > now);
    },
    onSent: () => { send("message-sent").then(message => {
      if (active && validAccess(message)) acceptBroadcast(message);
    }).catch(() => {}); },
  });

  function cover(message, phase = "paused") {
    countdown?.update(null);
    gate.cover(message, phase);
    if (phase === "paused" && active && !awaiting && access?.mode !== "CHECKING" && access?.mode !== "FULL") {
      globalThis.AntiScrollUsageView?.update("instagram", "blocked", true);
    } else globalThis.AntiScrollUsageView?.clear();
  }

  const navigation = AntiScrollNavigation.create({
    cover: () => {
      if (awaiting) showCheckStatus();
      else cover("This page is outside your DM access.");
    },
    navigate: path => {
      if (path === "/direct/inbox/") inboxHandoff = true;
      location.replace(path);
    },
    onRouteChange: () => {
      if (!revalidateDocument()) reconcile();
    },
  });

  function showCheckStatus() {
    if (current?.kind === "positive") cover("Preparing your DM access.", "found");
    else cover("Waiting for Instagram to report unread messages.", "checking");
  }

  function checking() {
    challenge.setAvailable(false);
    gate.setRecovery(null);
    showCheckStatus();
  }

  function beginRevalidation() {
    awaiting = true;
    sendActivity.reset();
    inboxHandoff = false;
    requestSerial += 1;
    buffered.clear();
    clearTimeout(deadlineTimer);
    clearTimeout(retryTimer);
    retryCount = 0;
    checking();
  }

  function revalidateDocument() {
    if (!active) return false;
    const rootChanged = root !== document.documentElement;
    if (!rootChanged && pathname === location.pathname) return false;
    root = document.documentElement;
    if (rootChanged) {
      countdown?.destroy();
      countdown = null;
    }
    pathname = location.pathname;
    beginRevalidation();
    if (rootChanged) navigation.reset();
    const before = requestSerial;
    unread.reconcile();
    current = unread.getCurrent();
    if (requestSerial === before) sync();
    return true;
  }

  function remainingTime() {
    return Math.min(localDeadline - Date.now(), monotonicDeadline - performance.now());
  }

  function reconcile() {
    clearTimeout(deadlineTimer);
    if (revalidateDocument()) return;
    if (!active || awaiting || !access) {
      checking();
      return;
    }
    if (localDeadline !== null && (deadlineExpired || remainingTime() <= 0)) {
      inboxHandoff = false;
      // A challenge already visible on a disallowed route is independent of
      // the expiring DM grant. Preserve its draft while revalidating access.
      if (!gate.isCovered()) challenge.setAvailable(false);
      gate.setRecovery(null);
      navigation.reconcile({ ...access, mode: "BLOCKED", deadline: null });
      if (access.mode === "FULL") browsingEnded = true;
      cover(browsingEnded ? "Your browsing session has ended." : "Your access window has ended.");
      if (!deadlineExpired) {
        deadlineExpired = true;
        sync();
      }
      return;
    }
    if (localDeadline !== null) {
      deadlineTimer = setTimeout(reconcile, Math.max(0, remainingTime()));
    }
    if (access.mode === "CHECKING") {
      inboxHandoff = false;
      navigation.reconcile(access);
      checking();
    } else if (access.mode === "BLOCKED") {
      inboxHandoff = false;
      navigation.reconcile(access);
      gate.setRecovery(null);
      cover(browsingEnded ? "Your browsing session has ended." : "Take a moment before choosing to browse Instagram.");
      challenge.setAvailable(true);
    } else if (navigation.reconcile(access)) {
      inboxHandoff = false;
      challenge.setAvailable(false);
      gate.setRecovery(null);
      gate.reveal();
      const route = AntiScrollRoutes.classifyRoute(location.href);
      const usageMode = access.mode === "FULL" ? "recreational" :
        AntiScrollRoutes.isMediaRoute?.(route) ? "shared-media" : "messaging";
      globalThis.AntiScrollUsageView?.update("instagram", usageMode, true);
      const durationMs = access.mode === "FULL" ? access.fullDurationMs : access.dmDurationMs;
      if (root && timedModes.has(access.mode) && Number.isFinite(durationMs) && durationMs > 0) {
        if (!countdown) countdown = AntiScrollCountdown.mount(root, { onFinish: finishFull });
        countdown.update({ mode: access.mode, deadline: access.deadline, durationMs });
      } else countdown?.update(null);
    } else if (inboxHandoff) {
      challenge.setAvailable(true);
      gate.setRecovery(null);
      if (access.mode === "DM_UNREAD") cover("Opening your messages.", "found");
      else if (access.mode === "TEMP_DM") cover("Message status is unavailable. Opening temporary DM access.", "checking");
      else cover("Opening your DM-only access.");
    } else {
      cover("This page is outside your DM access.");
      challenge.setAvailable(true);
      gate.setRecovery(navigation.heldMediaRecoveryPath() ? recoverHeldMedia : null);
    }
  }

  function recoverHeldMedia() {
    if (!active || awaiting || !access ||
        (localDeadline !== null && (deadlineExpired || remainingTime() <= 0))) return;
    const path = navigation.heldMediaRecoveryPath();
    if (!path) return;
    if (location.pathname === path && !location.search) location.reload();
    else location.replace(path);
  }

  function validAccess(message) {
    const snapshot = message?.snapshot;
    return message?.type === "antiscroll:access" && typeof message.instance === "string" &&
      Number.isSafeInteger(message.revision) && message.revision >= 0 && modes.has(snapshot?.mode) &&
      (timedModes.has(snapshot.mode) ? Number.isFinite(snapshot.deadline) : snapshot.deadline === null) &&
      (snapshot.sendDeadline == null || Number.isFinite(snapshot.sendDeadline)) &&
      (snapshot.mode !== "DM_SEND" || snapshot.deadline === snapshot.sendDeadline) &&
      (snapshot.nativeLeaseUntil === undefined ||
        (snapshot.mode === "DM_UNREAD" && Number.isFinite(snapshot.nativeLeaseUntil)));
  }

  function applyAccess(message) {
    if (instance === message.instance && message.revision < revision) return;
    if (access?.mode === "FULL" && message.snapshot.mode !== "FULL") browsingEnded = true;
    if (message.snapshot.mode === "FULL") browsingEnded = false;
    const deadline = message.snapshot.deadline ?? message.snapshot.nativeLeaseUntil ?? null;
    if (deadline !== localDeadline) {
      localDeadline = deadline;
      monotonicDeadline = deadline === null ? null : performance.now() + Math.max(0, deadline - Date.now());
      deadlineExpired = false;
    }
    instance = message.instance;
    revision = message.revision;
    access = message.snapshot;
    if (Array.isArray(access.durationOptionsMs)) challenge.setDurations?.(access.durationOptionsMs);
    challenge.setCooldown?.(access.cooldownUntil ?? null);
    awaiting = false;
    reconcile();
  }

  function acceptBroadcast(message) {
    if (!validAccess(message)) return;
    if (awaiting) {
      const previous = buffered.get(message.instance);
      if (!previous || message.revision >= previous.revision) buffered.set(message.instance, message);
      return;
    }
    if (message.instance !== instance) {
      // A restarted background has its own revision sequence. Obtain a fresh
      // handshake before accepting a different instance's access decision.
      beginRevalidation();
      sync();
      return;
    }
    applyAccess(message);
  }

  function scheduleRetry() {
    clearTimeout(retryTimer);
    if (!active || retryCount >= 3) return;
    retryTimer = setTimeout(sync, 250 * 2 ** retryCount++);
  }

  function syncFailed(attempt) {
    if (!active || attempt !== requestSerial) return;
    if (!awaiting) beginRevalidation();
    scheduleRetry();
  }

  function sync() {
    if (!active || !current) return;
    // A throttled timer may not yet have downgraded an expired native-only
    // result. Reconcile before every handshake, not only on visibilitychange.
    const before = requestSerial;
    unread.reconcile();
    if (requestSerial !== before) return;
    clearTimeout(retryTimer);
    const attempt = ++requestSerial;
    const { sequence, kind, count, source, nativeLeaseUntil } = current;
    // Include the current ordered observation in each handshake so a newly
    // restarted background can safely register the document again.
    send("hello", { sequence, kind, count, source, ...(nativeLeaseUntil !== undefined ? { nativeLeaseUntil } : {}),
      reliableAt })
      .then(message => {
        if (!active || attempt !== requestSerial || revalidateDocument()) return;
        if (!validAccess(message)) {
          syncFailed(attempt);
          return;
        }
        // A newer broadcast may arrive while the hello is being processed.
        // It belongs to this validation only after the hello confirms the
        // same background instance and an equal or later state revision.
        const newer = buffered.get(message.instance);
        const accepted = newer && newer.revision >= message.revision ? newer : message;
        buffered.clear();
        if (accepted.instance === instance && accepted.revision < revision) {
          syncFailed(attempt);
          return;
        }
        retryCount = 0;
        applyAccess(accepted);
      }, () => syncFailed(attempt));
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id || message?.documentId !== current?.documentId || !active) return;
    if (revalidateDocument()) return;
    if (message.type === "antiscroll:access") acceptBroadcast(message);
    if (message.type === "antiscroll:route-changed") reconcile();
    if (message.type === "antiscroll:challenge-invalidated") challenge.invalidate(message.id);
  });

  unread.subscribe(result => {
    const wasPositive = current?.kind === "positive";
    const lostPositive = wasPositive && result.kind === "unknown";
    // Title-only changes can advance the observation sequence without making
    // an unchanged badge newly reliable. Preserve its original signal time,
    // including when a background restart loses its per-document history.
    if (reliableAt === null || result.kind !== current?.kind || result.source !== current?.source ||
        result.count !== current?.count) {
      reliableAt = performance.timeOrigin + result.observedAt -
        (result.source === "graphql" ? result.decisionLatencyMs : 0);
    }
    current = result;
    if (revalidateDocument()) return;
    if (active && gate.isCovered()) {
      // Expose reliable positive evidence immediately while the background
      // confirms authorization, without holding back an allowed reveal.
      if (awaiting || access?.mode === "CHECKING" || (access?.mode === "BLOCKED" && result.kind === "positive")) {
        showCheckStatus();
      } else if (access?.mode === "BLOCKED" && wasPositive) {
        cover("Take a moment before choosing to browse Instagram.");
      }
    }
    // An indefinite DM grant based on this document's evidence must be
    // revalidated when that evidence disappears. The background may still
    // authorize DM access from another document or an active fallback.
    if (active && !awaiting && lostPositive && access?.mode === "DM_UNREAD") beginRevalidation();
    sync();
  });

  const rootObserver = new MutationObserver(() => {
    revalidateDocument();
  });
  rootObserver.observe(document, { childList: true });

  window.addEventListener("pagehide", () => {
    active = false;
    beginRevalidation();
    navigation.reset();
    send("pagehide").catch(() => {});
  });
  window.addEventListener("pageshow", () => {
    if (active) return;
    active = true;
    beginRevalidation();
    if (!revalidateDocument()) sync();
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) challenge.reset();
    else if (active) {
      unread.reconcile();
      reconcile();
      sync();
    }
  });
})();
