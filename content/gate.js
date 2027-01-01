(() => {
  "use strict";

  const appearance = AntiScrollPauseAppearance;
  const visibleAttribute = "data-antiscroll-visible";
  const checkingMessage = "Waiting for Instagram to report unread messages.";
  const headings = Object.freeze({
    checking: "Checking DMs…",
    found: "Unread DMs found.",
    paused: "Instagram is paused.",
  });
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
  let phase = "checking";
  let message = checkingMessage;
  let returnFocus = null;
  let leaveAction = null;
  let leaving = false;
  const ownedInert = new Set();

  function createGate() {
    host = document.createElement("div");
    host.id = "antiscroll-gate";
    const shadow = host.attachShadow({ mode: "open" });
    // Entering the native modal top layer also lets the gate receive input
    // when an already-open Instagram dialog has made the document inert.
    modal = document.createElement("dialog");
    modal.addEventListener("cancel", event => event.preventDefault());
    let rimFrame = null;
    let rimX = 50;
    let rimY = 100;
    function resetRim() {
      if (rimFrame !== null) cancelAnimationFrame(rimFrame);
      rimFrame = null;
      modal.style.removeProperty("--page-x");
      modal.style.removeProperty("--page-y");
    }
    modal.addEventListener("pointermove", event => {
      if (!modal.open || event.pointerType === "touch") return;
      rimX = 100 * Math.max(0, Math.min(1, event.clientX / Math.max(1, window.innerWidth)));
      rimY = 100 * Math.max(0, Math.min(1, event.clientY / Math.max(1, window.innerHeight)));
      if (rimFrame !== null) return;
      rimFrame = requestAnimationFrame(() => {
        rimFrame = null;
        modal.style.setProperty("--page-x", `${rimX}%`);
        modal.style.setProperty("--page-y", `${rimY}%`);
      });
    }, { passive: true });
    modal.addEventListener("pointerleave", resetRim);
    modal.addEventListener("close", () => {
      if (!modal.open) resetRim();
    });

    // A constructed stylesheet keeps the gate self-contained in the shadow tree.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      dialog {
        --accent: var(--as-accent, #f0d3c9);
        --muted: var(--as-muted-text, #b9aaa6);
        --surface: var(--as-raised, #332f2e);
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
        background: var(--as-bg, #000);
        color: var(--as-text, #f8f5f4);
        color-scheme: var(--as-color-scheme, dark);
        font: 400 1rem/1.5 ${appearance.fontFamily};
        -moz-osx-font-smoothing: grayscale;
        user-select: none;
      }
      dialog[open] {
        display: grid;
        grid-template-rows: auto 1fr;
        place-items: center;
      }
      dialog::backdrop { background: transparent; }
      ${appearance.backgroundStyles("dialog[open]", "dialog:has(.challenge-active)")}
      section {
        position: relative;
        z-index: 1;
        box-sizing: border-box;
        width: min(100%, 44rem);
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
        text-shadow: 0 2px 12px var(--as-shadow, #000);
      }
      p { margin: 0 0 1.75rem; }
      #gate-status { color: var(--muted); line-height: 1.55; text-shadow: 0 1px 8px var(--as-shadow, #000), 0 0 4px var(--as-shadow, #000); }
      button {
        --rim-x: calc(100% - var(--page-x, 50%));
        --rim-y: calc(100% - var(--page-y, 100%));
        --glass-tint: color-mix(in srgb, var(--as-glass-secondary, #684846) 40%, transparent);
        --glass-hover: color-mix(in srgb, var(--as-glass-hover, #855753) 54%, transparent);
        --glass-pressed: color-mix(in srgb, var(--as-glass-pressed, #7e514e) 68%, transparent);
        --glass-edge: color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 42%, transparent);
        --glass-hover-edge: color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 65%, transparent);
        --glass-pressed-edge: color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 82%, transparent);
        max-width: 100%;
        position: relative;
        padding: .7rem 1.1rem;
        border: 1px solid var(--glass-edge);
        border-radius: .9rem;
        corner-shape: squircle;
        background-color: var(--glass-tint);
        background-image: linear-gradient(180deg, color-mix(in srgb, var(--as-glass-highlight, #fff) 18%, transparent),
          color-mix(in srgb, var(--as-glass-highlight, #fff) 4%, transparent) 48%, transparent 56%, color-mix(in srgb, var(--as-glass-highlight, #fff) 6%, transparent));
        background-clip: padding-box;
        -webkit-backdrop-filter: blur(8px) saturate(1.2);
        backdrop-filter: blur(8px) saturate(1.2);
        box-shadow: inset 0 1px 0 color-mix(in srgb, var(--as-glass-highlight, #fff) 24%, transparent),
          inset 0 -1px 0 color-mix(in srgb, var(--as-glass-highlight, #fff) 8%, transparent), 0 4px 12px color-mix(in srgb, var(--as-shadow, #000) 24%, transparent);
        color: var(--accent);
        font: inherit;
        cursor: pointer;
      }
      /* The right action catches light opposite the pointer. The left action
         mirrors both axes, keeping the two rims balanced. */
      section:not(:has(.challenge-active)) button.gate-primary, .challenge-actions button:first-child {
        --rim-x: var(--page-x, 50%);
        --rim-y: var(--page-y, 0%);
      }
      button::after {
        content: "";
        position: absolute;
        inset: -1px;
        padding: 1px;
        border-radius: inherit;
        corner-shape: inherit;
        background: radial-gradient(ellipse 75% 115% at var(--rim-x) var(--rim-y),
          color-mix(in srgb, var(--as-glass-highlight, #fff) 90%, transparent), color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 48%, transparent) 30%,
          color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 14%, transparent) 60%, transparent 85%);
        mask: linear-gradient(#fff 0 0) content-box, linear-gradient(#fff 0 0);
        mask-composite: exclude;
        pointer-events: none;
      }
      button:disabled::after { opacity: .35; }
      button:hover:not(:disabled) {
        background-color: var(--glass-hover);
        border-color: var(--glass-hover-edge);
      }
      button:active:not(:disabled) {
        background-color: var(--glass-pressed);
        border-color: var(--glass-pressed-edge);
      }
      button.gate-primary, button.challenge-primary {
        --glass-tint: color-mix(in srgb, var(--as-glass-primary, #f0d3c9) 72%, transparent);
        --glass-hover: color-mix(in srgb, var(--as-hover, #f8e3dd) 84%, transparent);
        --glass-pressed: color-mix(in srgb, var(--as-pressed, #e1b7aa) 80%, transparent);
        --glass-edge: color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 66%, transparent);
        --glass-hover-edge: color-mix(in srgb, var(--as-glass-highlight, #fff) 85%, transparent);
        --glass-pressed-edge: color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 90%, transparent);
        color: var(--as-on-accent, #1e100e);
        font-weight: 600;
      }
      button:disabled {
        background-color: color-mix(in srgb, var(--as-glass-secondary, #684846) 30%, transparent);
        border-color: color-mix(in srgb, var(--as-glass-rim, #f0d3c9) 23%, transparent);
        color: var(--as-disabled, #ae9992);
        cursor: default;
      }
      button[hidden] { display: none !important; }
      :focus-visible { outline: 2px solid var(--as-focus, var(--accent)); outline-offset: 4px; }
      h1:focus-visible { outline: none; }
      /* The opaque host stays in place while its contents enter. These
         animations follow the portfolio's screen lift, menu stagger and
         logo heartbeat without changing the gate's layout or access timing. */
      @media (prefers-reduced-motion: no-preference) {
        dialog[open] .brand, dialog[open] .gate-intro {
          animation: gate-enter .3s ease-out backwards;
        }
        .brand { --gate-lift: 0px; }
        /* Release the opacity animation's backdrop root once the controls
           have entered, so their glass can sample the layers behind them. */
        dialog[open] .gate-actions {
          animation: gate-action-enter .3s cubic-bezier(.16, 1, .3, 1) .06s backwards;
        }
        dialog[open] .antiscroll-challenge:not(.challenge-active) {
          animation: gate-action-enter .3s cubic-bezier(.16, 1, .3, 1) .12s backwards;
        }
        button {
          transition: background-color .18s ease-out, border-color .18s ease-out,
            color .18s ease-out;
        }
      }
      @keyframes gate-enter {
        from { opacity: 0; translate: 0 var(--gate-lift, .625rem); }
        to { opacity: 1; translate: none; }
      }
      @keyframes gate-action-enter {
        from { opacity: 0; translate: -.75rem 0; }
        to { opacity: 1; translate: none; }
      }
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
      @media (forced-colors: active) {
        dialog { background: Canvas; color: CanvasText; }
        h1, #gate-status { text-shadow: none; }
        button, button.gate-primary, button.challenge-primary {
          background: ButtonFace;
          color: ButtonText;
          border: 1px solid ButtonText;
          box-shadow: none;
        }
        button::after { display: none; }
        :focus-visible { outline: 2px solid Highlight; }
        .antiscroll-challenge .challenge-error,
        .antiscroll-challenge .challenge-extra { text-decoration: underline wavy !important; }
        .antiscroll-challenge .challenge-caret {
          forced-color-adjust: none;
          background: Highlight;
        }
      }
    `);
    shadow.adoptedStyleSheets = [sheet];

    const { viewport: glowViewport, effect } = appearance.mountBackground(modal);
    glowEffect = effect;
    globalThis.AntiScrollThemes?.subscribe(theme => {
      globalThis.AntiScrollThemes.apply(host, theme);
      glowEffect.setPalette(theme.colors.globe, theme.colors.ambient);
    });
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
    heading.textContent = headings[phase];

    status = document.createElement("p");
    status.id = "gate-status";
    status.setAttribute("role", "status");
    status.textContent = message;

    const leave = document.createElement("button");
    leave.type = "button";
    leave.className = "gate-primary";
    leave.textContent = "Leave Instagram";
    leave.addEventListener("click", async event => {
      if (!event.isTrusted || leaving) return;
      leaving = true;
      try {
        if (leaveAction) await Promise.race([
          Promise.resolve().then(leaveAction),
          new Promise(resolve => setTimeout(resolve, 500)),
        ]);
      } catch {
        // Leaving must remain available if the background is unavailable.
      }
      location.replace("about:blank");
    });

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
    void appearance.loadFont().then(() => {
      panel?.querySelector(".antiscroll-challenge")?.dispatchEvent(new Event("antiscroll-font-ready"));
    });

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
        phase = "checking";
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
    if (heading.textContent !== headings[phase]) heading.textContent = headings[phase];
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

  function cover(nextMessage, nextPhase = typeof nextMessage === "string" ? "paused" : "checking") {
    if (!covered) returnFocus = document.activeElement;
    covered = true;
    phase = Object.hasOwn(headings, nextPhase) ? nextPhase : "checking";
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

  // Shared only with subsequent content scripts in the extension's isolated
  // world. The authorization and route controller decides when to call reveal.
  function mountChallenge(callbacks) {
    if (!host) createGate();
    leaveAction = typeof callbacks.leave === "function" ? callbacks.leave : null;
    // Font loading may finish before or after the challenge mounts.
    // Its normal measurement path also handles the system-font fallback.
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
