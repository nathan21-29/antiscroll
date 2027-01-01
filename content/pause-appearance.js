(() => {
  "use strict";

  const fontFamily = "'AntiScroll Montserrat', Montserrat, system-ui, sans-serif";
  let fontPromise;

  function loadFont() {
    if (!fontPromise) fontPromise = (async () => {
      try {
        // Use the packaged bytes so native pages' font-src policies do not
        // block the shared font or require a network font provider.
        const response = await fetch(browser.runtime.getURL("assets/montserrat-latin.woff2"));
        if (!response.ok) return;
        const face = new FontFace("AntiScroll Montserrat", await response.arrayBuffer(), {
          style: "normal", weight: "400 600", display: "swap",
        });
        document.fonts.add(await face.load());
      } catch {
        // The UI remains usable with the sans-serif fallback.
      }
    })();
    return fontPromise;
  }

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
      lavaElement("stop", { offset: "0%", "stop-color": "var(--as-lava-shadow, #444444)" }),
      lavaElement("stop", { offset: "58%", "stop-color": "var(--as-lava-mid, #888888)" }),
      lavaElement("stop", { offset: "100%", "stop-color": "var(--as-lava-highlight, #ffffff)" }),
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

  function backgroundStyles(activeSelector, challengeSelector) {
    return `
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
        background: var(--as-backdrop, #000);
        --lava-reading-shade: radial-gradient(ellipse 58% 48% at 50% 51%,
          color-mix(in srgb, var(--as-scrim, #000) 86%, transparent), color-mix(in srgb, var(--as-scrim, #000) 70%, transparent) 42%, transparent 100%);
        --lava-top-shade: linear-gradient(to bottom, color-mix(in srgb, var(--as-scrim, #000) 50%, transparent), transparent 18%);
      }
      .lava-field::after {
        content: "";
        position: absolute;
        inset: 0;
        background: var(--lava-reading-shade), var(--lava-top-shade);
      }
      ${challengeSelector} .lava-field::after {
        background:
          radial-gradient(ellipse 55% 47% at 7% 30%, color-mix(in srgb, var(--as-scrim, #000) 78%, transparent), color-mix(in srgb, var(--as-scrim, #000) 62%, transparent) 43%, transparent 100%),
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
      ${activeSelector} .lava-blob {
        animation: lava-drift var(--duration) var(--delay) ease-in-out infinite;
      }
      ${activeSelector} .lava-cluster {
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
            color-mix(in srgb, var(--as-scrim, #000) 87%, transparent), color-mix(in srgb, var(--as-scrim, #000) 70%, transparent) 43%, transparent 100%);
        }
        .lava-blob { rx: calc(var(--blob-width) * .75); ry: calc(var(--blob-height) * .4); }
      }
      .cursor-glow {
        position: absolute;
        z-index: 1;
        top: 50%;
        left: 50%;
        width: min(90vmin, 52em);
        aspect-ratio: 1;
        translate: -50% -50%;
        background: radial-gradient(circle closest-side,
          color-mix(in srgb, var(--as-ambient, #f0d3c9) 8%, transparent), color-mix(in srgb, var(--as-ambient, #f0d3c9) 3%, transparent) 52%,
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
      @media (prefers-reduced-motion: no-preference) {
        ${activeSelector} .glow-viewport {
          animation: gate-backdrop-in .28s ease-out backwards;
        }
        ${activeSelector} .particle-globe-layer {
          animation: gate-heartbeat 1s linear infinite;
        }
      }
      @keyframes gate-backdrop-in {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      @keyframes gate-heartbeat {
        0%, 100% { transform: scale(1); }
        72% { transform: scale(1.021); }
        82% { transform: scale(.9952); }
        91% { transform: scale(1.0048); }
      }
      @media (forced-colors: active) {
        .glow-viewport { display: none; }
      }
    `;
  }

  function mountBackground(surface, isOpen) {
    const viewport = document.createElement("div");
    viewport.className = "glow-viewport";
    viewport.setAttribute("aria-hidden", "true");
    const glow = document.createElement("div");
    glow.className = "cursor-glow";
    viewport.append(createLavaField(), glow);
    return { viewport, effect: AntiScrollGlow.mount(surface, glow, isOpen) };
  }

  globalThis.AntiScrollPauseAppearance = Object.freeze({
    fontFamily, loadFont, backgroundStyles, mountBackground,
  });
})();
