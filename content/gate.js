(() => {
  "use strict";

  const visibleAttribute = "data-antiscroll-visible";
  const checkingMessage = "Waiting for the unread-message check.";
  let covered = true;
  let root = null;
  let host;
  let modal;
  let glowEffect;
  let panel;
  let heading;
  let status;
  let recovery;
  let recoveryAction = null;
  let fontRequested = false;
  let message = checkingMessage;
  let returnFocus = null;
  const ownedInert = new Set();

  function createGate() {
    host = document.createElement("div");
    host.id = "antiscroll-gate";
    const shadow = host.attachShadow({ mode: "open" });
    // Entering the native modal top layer also lets the gate receive input
    // when an already-open Instagram dialog has made the document inert.
    modal = document.createElement("dialog");
    modal.addEventListener("cancel", event => event.preventDefault());

    // A constructed stylesheet keeps the gate self-contained in the shadow tree.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      dialog {
        --accent: #f0d3c9;
        --muted: #b9aaa6;
        --surface: #332f2e;
        position: fixed;
        inset: 0;
        width: auto;
        height: auto;
        max-width: none;
        max-height: none;
        margin: 0;
        padding: 0;
        border: 0;
        overflow: auto;
        overflow-x: clip;
        overscroll-behavior: contain;
        background: inherit;
        color: inherit;
        font: 400 1rem/1.5 'AntiScroll Montserrat', Montserrat, system-ui, sans-serif;
        -moz-osx-font-smoothing: grayscale;
      }
      dialog[open] {
        display: grid;
        grid-template-rows: auto 1fr;
        place-items: center;
      }
      dialog::backdrop { background: transparent; }
      .glow-viewport {
        position: fixed;
        inset: 0;
        z-index: 0;
        overflow: clip;
        pointer-events: none;
      }
      .cursor-glow {
        position: absolute;
        top: 50%;
        left: 50%;
        width: min(90vmin, 52rem);
        aspect-ratio: 1;
        translate: -50% -50%;
        background: radial-gradient(circle closest-side,
          rgb(240 211 201 / 8%), rgb(240 211 201 / 3%) 52%,
          transparent 100%);
        will-change: transform;
      }
      .particle-globe-layer {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        pointer-events: none;
      }
      section {
        position: relative;
        z-index: 1;
        box-sizing: border-box;
        width: min(100%, 36rem);
        min-width: 0;
        align-self: safe center;
        padding: clamp(1rem, 6vh, 2.5rem) clamp(1rem, 5vw, 2rem);
      }
      .gate-actions {
        display: inline-flex;
        flex-wrap: wrap;
        align-items: center;
        vertical-align: middle;
        max-width: 100%;
        gap: .5rem;
      }
      .brand {
        position: relative;
        z-index: 1;
        justify-self: start;
        align-self: start;
        margin: clamp(.5rem, 2vh, 1.25rem) clamp(1rem, 2vw, 1.5rem) 0;
        color: var(--muted);
        font-size: .75rem;
        font-weight: 400;
        letter-spacing: .025em;
      }
      h1 {
        margin: 0 0 .65rem;
        font-size: clamp(1.75rem, 6vw, 3.25rem);
        line-height: 1.12;
        font-weight: 600;
        letter-spacing: -.045em;
        text-shadow: 0 2px 12px #000;
      }
      p { margin: 0 0 1.75rem; }
      #gate-status { color: var(--muted); line-height: 1.55; text-shadow: 0 1px 8px #000; }
      button {
        max-width: 100%;
        padding: .7rem 1.1rem;
        border: 1px solid #806e68;
        border-radius: 10px;
        background: #252120;
        color: var(--accent);
        font: inherit;
        cursor: pointer;
      }
      button:hover:not(:disabled) { background: #48403d; border-color: #b9aaa6; }
      button:active:not(:disabled) { background: #534640; }
      button.gate-primary {
        background: var(--accent);
        border-color: transparent;
        color: #000;
        font-weight: 600;
      }
      button.gate-primary:hover { background: #f8e3dd; border-color: transparent; }
      button.gate-primary:active { background: #dec0b6; }
      button:disabled { cursor: default; }
      button[hidden] { display: none !important; }
      :focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
      h1:focus-visible { outline: none; }
      @media (max-width: 420px) {
        section { padding-inline: 1rem; }
        .gate-actions { display: flex; }
      }
      /* Give the typing tape the full available width. Keep the introduction
         and leave action together above it, including in short split panes. */
      section:has(.challenge-active) {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        width: min(100%, 100rem);
        padding: clamp(.5rem, 2.5vh, 2rem) clamp(1rem, 3vw, 3rem);
        column-gap: 1rem;
        row-gap: clamp(.35rem, 1.5vh, 1rem);
      }
      section:has(.challenge-active) .gate-intro { min-width: 0; }
      section:has(.challenge-active) h1 {
        margin: 0 0 .15rem;
        font-size: clamp(1.4rem, 3.5vh, 2.25rem);
        line-height: 1.12;
      }
      section:has(.challenge-active) #gate-status {
        margin: 0;
        font-size: .9rem;
        line-height: 1.3;
      }
      section:has(.challenge-active) .gate-actions { justify-self: end; }
      section:has(.challenge-active) .challenge-active {
        grid-column: 1 / -1;
        min-width: 0;
        width: 100%;
        margin-top: 0;
      }
      @media (max-height: 620px) {
        section { padding-block: clamp(.75rem, 3vh, 1.25rem); }
        h1 { font-size: clamp(1.7rem, 5.5vmin, 2.6rem); margin-bottom: .45rem; }
        #gate-status { margin-bottom: .9rem; }
        button { padding: .55rem .85rem; }
      }
      @media (max-height: 620px) {
        dialog:has(.challenge-active) .brand {
          margin-top: .2rem;
          line-height: 1;
        }
        section:has(.challenge-active) {
          padding-block: .2rem;
          row-gap: .25rem;
        }
        section:has(.challenge-active) h1 { font-size: 1.35rem; }
        section:has(.challenge-active) #gate-status { font-size: .8rem; }
        section:has(.challenge-active) .gate-actions button { padding: .4rem .65rem; }
      }
      @media (max-height: 480px) and (min-width: 720px) {
        dialog[open]:has(.challenge-active) { grid-template-rows: 1fr; }
        dialog:has(.challenge-active) .brand {
          position: absolute;
          top: .5rem;
          left: clamp(1rem, 2vw, 1.5rem);
          margin: 0;
        }
        section:has(.challenge-active) .gate-intro {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: .2rem .7rem;
          padding-left: 5.25rem;
        }
        section:has(.challenge-active) h1 { margin: 0; }
      }
      @media (max-width: 420px) {
        section:has(.challenge-active) { column-gap: .4rem; }
        section:has(.challenge-active) .gate-actions { display: flex; }
        section:has(.challenge-active) .gate-actions button { padding: .4rem .55rem; }
      }
    `);
    shadow.adoptedStyleSheets = [sheet];

    const glowViewport = document.createElement("div");
    glowViewport.className = "glow-viewport";
    glowViewport.setAttribute("aria-hidden", "true");
    const glow = document.createElement("div");
    glow.className = "cursor-glow";
    glowViewport.append(glow);
    glowEffect = AntiScrollGlow.mount(modal, glow);
    // Removing the open attribute directly does not dispatch a close event.
    // Observe just this dialog so animation can stop without polling the DOM.
    new MutationObserver(() => {
      if (!modal.open) glowEffect.reset();
    }).observe(modal, { attributes: true, attributeFilter: ["open"] });

    panel = document.createElement("section");
    modal.setAttribute("aria-labelledby", "gate-heading");
    modal.setAttribute("aria-describedby", "gate-status");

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
    leave.className = "gate-primary";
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

    const intro = document.createElement("div");
    intro.className = "gate-intro";
    intro.append(heading, status);
    const actions = document.createElement("div");
    actions.className = "gate-actions";
    actions.append(leave, recovery);
    panel.append(intro, actions);
    modal.append(glowViewport, brand, panel);
    shadow.append(modal);
    void loadGateFont();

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
        glowEffect?.reset();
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
      glowEffect?.reset();
      if (modal?.open) modal.close();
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
    const needsOpen = !modal.matches(":modal");
    if (needsOpen) {
      if (modal.open) modal.close();
      modal.showModal();
    }
    if (needsMount || needsOpen) glowEffect.activate();
    if (needsMount || needsOpen || document.activeElement !== host) {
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

  // Native dialogs may open after the gate is already mounted. Keep the
  // gate above the newly opened dialog without closing Instagram's dialog.
  document.addEventListener("beforetoggle", event => {
    const dialog = event.target;
    if (!covered || dialog === host || dialog === modal || dialog.localName !== "dialog" || event.newState !== "open") return;
    const focused = host?.shadowRoot.activeElement;
    queueMicrotask(() => {
      if (!covered || !host?.isConnected || !dialog.matches(":modal")) return;
      if (modal.open) modal.close();
      modal.showModal();
      (focused || heading).focus({ preventScroll: true });
    });
  }, true);

  // The back-forward cache may restore this exact document later. Its next
  // authorization must be reconciled before it becomes visible again.
  window.addEventListener("pagehide", () => cover());

  async function loadGateFont() {
    if (fontRequested) return;
    fontRequested = true;
    try {
      // Read only the packaged extension asset. Passing bytes to FontFace
      // avoids a font URL request under the Instagram document's font-src CSP.
      const response = await fetch(browser.runtime.getURL("assets/montserrat-latin.woff2"));
      if (!response.ok) return;
      const bytes = await response.arrayBuffer();
      const face = new FontFace("AntiScroll Montserrat", bytes, {
        style: "normal", weight: "400 600", display: "swap",
      });
      const loaded = await face.load();
      document.fonts.add(loaded);
      panel?.querySelector(".antiscroll-challenge")?.dispatchEvent(new Event("antiscroll-font-ready"));
    } catch {
      // The challenge remains usable with the system sans-serif fallback.
    }
  }

  // Shared only with subsequent content scripts in the extension's isolated
  // world. The authorization and route controller decides when to call reveal.
  function mountChallenge(callbacks) {
    if (!host) createGate();
    const challenge = AntiScrollChallengeUI.mount(panel, callbacks);
    // Font loading may finish before or after the challenge mounts.
    // Its normal measurement path also handles the system-font fallback.
    void loadGateFont();
    return challenge;
  }

  function setRecovery(action) {
    recoveryAction = typeof action === "function" ? action : null;
    if (recovery) recovery.hidden = !recoveryAction;
  }

  globalThis.AntiScrollGate = Object.freeze({ cover, reveal, mountChallenge, setRecovery,
    isCovered: () => covered });
  reconcile();
})();
