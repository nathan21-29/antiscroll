(() => {
  "use strict";

  const visibleAttribute = "data-antiscroll-visible";
  const checkingMessage = "Waiting for the unread-message check.";
  let covered = true;
  let root = null;
  let host;
  let panel;
  let heading;
  let status;
  let recovery;
  let recoveryAction = null;
  let message = checkingMessage;
  let returnFocus = null;
  const ownedInert = new Set();

  function createGate() {
    host = document.createElement("div");
    host.id = "antiscroll-gate";
    const shadow = host.attachShadow({ mode: "open" });

    // A constructed stylesheet keeps the gate self-contained in the shadow tree.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      section {
        box-sizing: border-box;
        width: min(100%, 32rem);
        align-self: safe center;
        padding: clamp(1rem, 6vh, 2.5rem) clamp(1rem, 5vw, 1.75rem);
      }
      .brand {
        margin: 0 0 1.25rem;
        font-size: .8rem;
        font-weight: 650;
        letter-spacing: .1em;
        text-transform: uppercase;
        opacity: .65;
      }
      h1 {
        margin: 0 0 .65rem;
        font-size: clamp(1.8rem, 6vw, 2.6rem);
        line-height: 1.2;
        font-weight: 600;
        letter-spacing: -.035em;
      }
      p { margin: 0 0 1.75rem; }
      button {
        padding: .7rem 1.1rem;
        border: 1px solid currentColor;
        border-radius: 6px;
        background: transparent;
        color: inherit;
        font: inherit;
        cursor: pointer;
      }
      button:hover { background: light-dark(#e9e7e2, #343a34); }
      button[hidden] { display: none !important; }
      .recovery { margin: .5rem 0 0 .5rem; }
      :focus-visible { outline: 2px solid currentColor; outline-offset: 4px; }
    `);
    shadow.adoptedStyleSheets = [sheet];

    panel = document.createElement("section");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-modal", "true");
    panel.setAttribute("aria-labelledby", "gate-heading");
    panel.setAttribute("aria-describedby", "gate-status");

    const brand = document.createElement("p");
    brand.className = "brand";
    brand.textContent = "AntiScroll";

    heading = document.createElement("h1");
    heading.id = "gate-heading";
    heading.tabIndex = -1;
    heading.textContent = "Instagram is paused.";

    status = document.createElement("p");
    status.id = "gate-status";
    status.setAttribute("role", "status");
    status.textContent = message;

    const leave = document.createElement("button");
    leave.type = "button";
    leave.textContent = "Leave Instagram";
    leave.addEventListener("click", () => location.replace("about:blank"));

    recovery = document.createElement("button");
    recovery.type = "button";
    recovery.className = "recovery";
    recovery.textContent = "Return to messages";
    recovery.hidden = !recoveryAction;
    recovery.addEventListener("click", event => {
      if (event.isTrusted && covered) recoveryAction?.();
    });

    panel.append(brand, heading, status, leave, recovery);
    shadow.append(panel);

    // Native controls retain their default actions while events from the gate
    // stay out of Instagram's delegated event handlers.
    for (const type of ["click", "keydown", "keyup", "keypress"]) {
      shadow.addEventListener(type, event => event.stopPropagation());
    }
  }

  function releaseInert() {
    for (const element of ownedInert) {
      element.removeAttribute("inert");
    }
    ownedInert.clear();
  }

  function makePageInert() {
    for (const element of ownedInert) {
      if (element.parentElement !== root) {
        element.removeAttribute("inert");
        ownedInert.delete(element);
      }
    }
    for (const element of root.children) {
      if (element === host || element.localName === "head") continue;
      if (!element.hasAttribute("inert")) {
        element.setAttribute("inert", "");
        ownedInert.add(element);
      }
    }
  }

  function reconcile() {
    if (document.documentElement !== root) {
      // A replaced root is covered until the controller revalidates the page.
      if (root) {
        covered = true;
        message = checkingMessage;
        returnFocus = null;
        setRecovery(null);
      }
      releaseInert();
      rootObserver.disconnect();
      root = document.documentElement;
      if (root) {
        rootObserver.observe(root, {
          childList: true,
          attributes: true,
          attributeFilter: [visibleAttribute],
        });
      }
    }
    if (!root) return;

    if (!covered) {
      releaseInert();
      if (root.getAttribute(visibleAttribute) !== "true") {
        root.setAttribute(visibleAttribute, "true");
      }
      return;
    }

    root.removeAttribute(visibleAttribute);
    if (!host) createGate();
    const needsMount = host.parentElement !== root;
    if (needsMount) root.append(host);
    if (status.textContent !== message) status.textContent = message;
    makePageInert();
    if (needsMount || document.activeElement !== host) {
      heading.focus();
    }
  }

  function cover(nextMessage) {
    if (!covered) returnFocus = document.activeElement;
    covered = true;
    message = typeof nextMessage === "string" ? nextMessage : checkingMessage;
    reconcile();
  }

  function reveal() {
    covered = false;
    setRecovery(null);
    reconcile();
    if (!covered && returnFocus?.isConnected) {
      returnFocus.focus({ preventScroll: true });
    }
    returnFocus = null;
  }

  const rootObserver = new MutationObserver(reconcile);
  const documentObserver = new MutationObserver(reconcile);
  documentObserver.observe(document, { childList: true });

  document.addEventListener("focusin", event => {
    if (covered && host?.isConnected && event.target !== host) {
      heading.focus({ preventScroll: true });
    }
  }, true);

  // The back-forward cache may restore this exact document later. Its next
  // authorization must be reconciled before it becomes visible again.
  window.addEventListener("pagehide", () => cover());

  // Shared only with subsequent content scripts in the extension's isolated
  // world. The authorization and route controller decides when to call reveal.
  function mountChallenge(callbacks) {
    if (!host) createGate();
    return AntiScrollChallengeUI.mount(panel, callbacks);
  }

  function setRecovery(action) {
    recoveryAction = typeof action === "function" ? action : null;
    if (recovery) recovery.hidden = !recoveryAction;
  }

  globalThis.AntiScrollGate = Object.freeze({ cover, reveal, mountChallenge, setRecovery,
    isCovered: () => covered });
  reconcile();
})();
