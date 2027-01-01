(() => {
  "use strict";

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
  let fontRequested = false;
  let phase = "checking";
  let message = checkingMessage;
  let returnFocus = null;
  const ownedInert = new Set();

  function lavaElement(tag, attributes = {}) {
    const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    return element;
  }

  function createLavaDefinitions() {
    const defs = lavaElement("defs");
    // Blur and amplify alpha to join nearby opaque ellipses into liquid shapes.
    // A final Gaussian blur softens the joined silhouette. Give the filter
    // viewport-relative bounds so moving groups never clip to their old boxes.
    const filter = lavaElement("filter", {
      id: "antiscroll-lava-goo", filterUnits: "userSpaceOnUse",
      x: "-15%", y: "-20%", width: "130%", height: "140%",
      "color-interpolation-filters": "sRGB",
    });
    filter.append(
      lavaElement("feGaussianBlur", { in: "SourceGraphic", stdDeviation: "20", result: "spread" }),
      lavaElement("feColorMatrix", {
        in: "spread", type: "matrix",
        values: "1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 17 -6.5",
        result: "joined",
      }),
      lavaElement("feBlend", { in: "joined", in2: "SourceGraphic", mode: "normal", result: "liquid" }),
      lavaElement("feGaussianBlur", { in: "liquid", stdDeviation: "15" }),
    );
    defs.append(filter);
    const gradient = lavaElement("radialGradient", {
      id: "antiscroll-lava-color", cx: "37%", cy: "31%", r: "76%",
    });
    gradient.append(
      lavaElement("stop", { offset: "0%", "stop-color": "#444444" }),
      lavaElement("stop", { offset: "58%", "stop-color": "#888888" }),
      lavaElement("stop", { offset: "100%", "stop-color": "#ffffff" }),
    );
    defs.append(gradient);
    return defs;
  }

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function lavaPoint(angle, radius) {
    return { x: 50 + Math.cos(angle) * radius, y: 50 + Math.sin(angle) * radius, angle };
  }

  function randomLavaAnchor(anchors, minRadius, maxRadius) {
    // The outer part of the viewport provides negative space around the text.
    // A few retries discourage identical placements without fixing any slots.
    let anchor;
    for (let attempt = 0; attempt < 12; attempt++) {
      anchor = lavaPoint(randomBetween(0, Math.PI * 2), randomBetween(minRadius, maxRadius));
      if (anchors.every(other => Math.hypot(anchor.x - other.x, anchor.y - other.y) >= 20)) break;
    }
    return anchor;
  }

  function setLavaMotion(element, path, duration, delay) {
    const [anchor, rise, drift, returning] = path;
    const properties = {
      "--anchor-x": `${anchor.x}%`, "--anchor-y": `${anchor.y}%`,
      "--rise-x": `${rise.x - anchor.x}vw`, "--rise-y": `${rise.y - anchor.y}vh`,
      "--drift-x": `${drift.x - anchor.x}vw`, "--drift-y": `${drift.y - anchor.y}vh`,
      "--return-x": `${returning.x - anchor.x}vw`, "--return-y": `${returning.y - anchor.y}vh`,
      "--angle": `${randomBetween(-48, 48)}deg`,
      "--duration": `${duration}s`, "--delay": `${delay}s`,
    };
    for (const [property, value] of Object.entries(properties)) element.style.setProperty(property, value);
  }

  function createLavaBlob(path, width, height, duration, delay, satellite) {
    const [anchor] = path;
    const blob = lavaElement("ellipse", {
      class: `lava-blob ${satellite ? "lava-satellite" : "lava-main"}`,
      cx: `${anchor.x}%`, cy: `${anchor.y}%`,
      rx: `${width / 2}%`, ry: `${height / 2}%`,
      fill: "url(#antiscroll-lava-color)",
    });
    blob.style.setProperty("--blob-width", `${width}%`);
    blob.style.setProperty("--blob-height", `${height}%`);
    setLavaMotion(blob, path, duration, delay);
    return blob;
  }

  function createLavaField() {
    const field = document.createElement("div");
    field.className = "lava-field";
    const liquid = lavaElement("svg", { class: "lava-liquid", "aria-hidden": "true" });
    const plasma = lavaElement("g", { class: "lava-plasma", filter: "url(#antiscroll-lava-goo)" });
    liquid.append(createLavaDefinitions(), plasma);
    field.append(liquid);
    const count = Math.floor(randomBetween(2, 5));
    const anchors = [];
    for (let index = 0; index < count; index++) {
      const cluster = lavaElement("g", { class: "lava-cluster" });
      plasma.append(cluster);
      const minRadius = 29;
      const maxRadius = 43;
      const anchor = randomLavaAnchor(anchors, minRadius, maxRadius);
      anchors.push(anchor);
      const direction = Math.random() < .5 ? -1 : 1;
      const arc = direction * randomBetween(.55, 1.25);
      const path = [anchor, ...[.3, 1, .65].map(fraction =>
        lavaPoint(anchor.angle + arc * fraction, randomBetween(minRadius, maxRadius)))];
      const width = randomBetween(30, 40) - count * 3;
      const height = randomBetween(35, 51) - count * 3;
      const duration = randomBetween(24, 38);
      const delay = -randomBetween(0, duration);
      setLavaMotion(cluster, path, duration, delay);
      const localPath = path.map(() => anchor);
      cluster.append(createLavaBlob(localPath, width, height, duration, delay, false));

      // Smaller drops travel alongside the main body, moving through its edge
      // and out again so the alpha filter continuously changes the silhouette.
      const companions = Math.floor(randomBetween(1, 3));
      for (let drop = 0; drop < companions; drop++) {
        const side = Math.random() < .5 ? -1 : 1;
        const angle = anchor.angle + side * randomBetween(1, 2.1);
        const swing = randomBetween(-.9, .9);
        const distances = [randomBetween(.14, .30), randomBetween(.90, 1.22),
          randomBetween(.12, .35), randomBetween(.47, .84)];
        const dropPath = localPath.map((point, step) => ({
          x: point.x + Math.cos(angle + swing * step) * width * distances[step],
          y: point.y + Math.sin(angle + swing * step) * height * distances[step],
        }));
        const size = randomBetween(.30, .55);
        cluster.append(createLavaBlob(dropPath, width * size, height * size, duration, delay, true));
      }
    }
    return field;
  }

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
        user-select: none;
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
      /* The liquid filter joins drifting drops. The entire result is
         softened behind the separately rendered particle globe. */
      .lava-field {
        position: absolute;
        inset: 0;
        z-index: 0;
        overflow: clip;
        pointer-events: none;
        background: #000;
        --lava-reading-shade: radial-gradient(ellipse 58% 48% at 50% 51%,
          rgb(0 0 0 / 86%), rgb(0 0 0 / 70%) 42%, transparent 100%);
        --lava-top-shade: linear-gradient(to bottom, rgb(0 0 0 / 50%), transparent 18%);
      }
      .lava-field::after {
        content: "";
        position: absolute;
        inset: 0;
        background: var(--lava-reading-shade), var(--lava-top-shade);
      }
      dialog:has(.challenge-active) .lava-field::after {
        background:
          radial-gradient(ellipse 55% 47% at 7% 30%, rgb(0 0 0 / 78%), rgb(0 0 0 / 62%) 43%, transparent 100%),
          var(--lava-reading-shade), var(--lava-top-shade);
      }
      .lava-liquid {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        overflow: visible;
      }
      .lava-plasma {
        opacity: .28;
      }
      .lava-blob {
        rx: calc(var(--blob-width) * .5);
        ry: calc(var(--blob-height) * .5);
        transform-box: fill-box;
        transform-origin: center;
      }
      dialog[open] .lava-blob {
        animation: lava-drift var(--duration) var(--delay) ease-in-out infinite;
      }
      dialog[open] .lava-cluster {
        animation: lava-travel var(--duration) var(--delay) ease-in-out infinite;
      }
      @keyframes lava-travel {
        0%, 100% { transform: translate(0, 0); }
        27% { transform: translate(var(--rise-x), var(--rise-y)); }
        54% { transform: translate(var(--drift-x), var(--drift-y)); }
        80% { transform: translate(var(--return-x), var(--return-y)); }
      }
      @keyframes lava-drift {
        0%, 100% {
          transform: translate(0, 0) rotate(var(--angle)) scale(.90, 1.10);
        }
        27% {
          transform: translate(var(--rise-x), var(--rise-y))
            rotate(calc(var(--angle) + 24deg)) scale(1.14, .86);
        }
        54% {
          transform: translate(var(--drift-x), var(--drift-y))
            rotate(calc(var(--angle) + 49deg)) scale(.96, 1.16);
        }
        80% {
          transform: translate(var(--return-x), var(--return-y))
            rotate(calc(var(--angle) + 16deg)) scale(1.06, .96);
        }
      }
      @media (max-aspect-ratio: 1/1) {
        .lava-field {
          --lava-reading-shade: radial-gradient(ellipse 115% 36% at 50% 52%,
            rgb(0 0 0 / 87%), rgb(0 0 0 / 70%) 43%, transparent 100%);
        }
        .lava-blob { rx: calc(var(--blob-width) * .75); ry: calc(var(--blob-height) * .4); }
      }
      .cursor-glow {
        position: absolute;
        z-index: 1;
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
        text-shadow: 0 2px 12px #000;
      }
      p { margin: 0 0 1.75rem; }
      #gate-status { color: var(--muted); line-height: 1.55; text-shadow: 0 1px 8px #000, 0 0 4px #000; }
      button {
        --rim-x: calc(100% - var(--page-x, 50%));
        --rim-y: calc(100% - var(--page-y, 100%));
        --glass-tint: rgb(104 72 70 / 40%);
        --glass-hover: rgb(133 87 83 / 54%);
        --glass-pressed: rgb(126 81 78 / 68%);
        --glass-edge: rgb(240 211 201 / 42%);
        --glass-hover-edge: rgb(240 211 201 / 65%);
        --glass-pressed-edge: rgb(240 211 201 / 82%);
        max-width: 100%;
        position: relative;
        padding: .7rem 1.1rem;
        border: 1px solid var(--glass-edge);
        border-radius: .9rem;
        corner-shape: squircle;
        background-color: var(--glass-tint);
        background-image: linear-gradient(180deg, rgb(255 255 255 / 18%),
          rgb(255 255 255 / 4%) 48%, transparent 56%, rgb(255 255 255 / 6%));
        background-clip: padding-box;
        -webkit-backdrop-filter: blur(8px) saturate(1.2);
        backdrop-filter: blur(8px) saturate(1.2);
        box-shadow: inset 0 1px 0 rgb(255 255 255 / 24%),
          inset 0 -1px 0 rgb(255 255 255 / 8%), 0 4px 12px rgb(0 0 0 / 24%);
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
          rgb(255 248 243 / 90%), rgb(255 228 215 / 48%) 30%,
          rgb(255 219 204 / 14%) 60%, transparent 85%);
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
        --glass-tint: rgb(240 211 201 / 72%);
        --glass-hover: rgb(248 227 221 / 84%);
        --glass-pressed: rgb(225 183 170 / 80%);
        --glass-edge: rgb(255 231 224 / 66%);
        --glass-hover-edge: rgb(255 239 235 / 85%);
        --glass-pressed-edge: rgb(240 211 201 / 90%);
        color: #1e100e;
        font-weight: 600;
      }
      button:disabled {
        background-color: rgb(100 72 68 / 30%);
        border-color: rgb(240 211 201 / 23%);
        color: #ae9992;
        cursor: default;
      }
      button[hidden] { display: none !important; }
      :focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; }
      h1:focus-visible { outline: none; }
      /* The opaque host stays in place while its contents enter. These
         animations follow the portfolio's screen lift, menu stagger and
         logo heartbeat without changing the gate's layout or access timing. */
      @media (prefers-reduced-motion: no-preference) {
        dialog[open] .glow-viewport {
          animation: gate-backdrop-in .28s ease-out backwards;
        }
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
        dialog[open] .particle-globe-layer {
          animation: gate-heartbeat 1s linear infinite;
        }
        button {
          transition: background-color .18s ease-out, border-color .18s ease-out,
            color .18s ease-out;
        }
      }
      @keyframes gate-backdrop-in {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      @keyframes gate-enter {
        from { opacity: 0; translate: 0 var(--gate-lift, .625rem); }
        to { opacity: 1; translate: none; }
      }
      @keyframes gate-action-enter {
        from { opacity: 0; translate: -.75rem 0; }
        to { opacity: 1; translate: none; }
      }
      @keyframes gate-heartbeat {
        0%, 100% { transform: scale(1); }
        72% { transform: scale(1.021); }
        82% { transform: scale(.9952); }
        91% { transform: scale(1.0048); }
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
    `);
    shadow.adoptedStyleSheets = [sheet];

    const glowViewport = document.createElement("div");
    glowViewport.className = "glow-viewport";
    glowViewport.setAttribute("aria-hidden", "true");
    const lavaField = createLavaField();
    const glow = document.createElement("div");
    glow.className = "cursor-glow";
    glowViewport.append(lavaField, glow);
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
    heading.textContent = headings[phase];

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
