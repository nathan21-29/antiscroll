(() => {
  "use strict";

  // Time constant in milliseconds. The same response curve applies regardless
  // of how often the browser delivers animation frames.
  const smoothingMs = 85;
  const settlePixels = 0.25;
  const textureSize = 640;
  const particleLayers = 2;

  // Rasterize a projected, depth-shaded particle shell once. Neighboring
  // filaments have different densities, so independently rotating the two
  // textures produces a changing, softly scattered globe.
  function paintParticles(canvas, layer) {
    canvas.width = canvas.height = textureSize;
    const context = canvas.getContext("2d");
    if (!context) return false;
    const image = context.createImageData(textureSize, textureSize);
    const pixels = image.data;
    const center = textureSize / 2;
    const radius = center * 0.87;
    const phase = layer * 2.3;
    const tilt = 0.35 + layer * 0.48;
    const cosTilt = Math.cos(tilt);
    const sinTilt = Math.sin(tilt);
    let seed = 0x68bc21eb + layer * 0x193a53;

    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    function lightPixel(index, amount) {
      pixels[index] = 240;
      pixels[index + 1] = 211;
      pixels[index + 2] = 201;
      pixels[index + 3] += (255 - pixels[index + 3]) * Math.min(1, amount);
    }

    for (let i = 0; i < 14500; i++) {
      const latitude = random() * 2 - 1;
      const angle = random() * Math.PI * 2;
      const ring = Math.sqrt(1 - latitude * latitude);
      const x = ring * Math.cos(angle);
      const z = ring * Math.sin(angle);
      const wave = 0.5 + 0.5 * Math.sin(angle * 2.0 + latitude * 9.5 + 1.8 * Math.sin(latitude * 5.2 + phase) + phase);
      const fineWave = 0.5 + 0.5 * Math.sin(angle * 5.0 - latitude * 12.0 + phase);
      const filament = Math.pow(wave, 6) * 0.8 + Math.pow(fineWave, 9) * 0.2;
      if (random() > 0.36 + filament * 0.64) continue;

      // The denser strands hug the shell while faint specks diffuse inward
      // and outward. Project a tilted sphere for front/back depth shading.
      const spread = 0.92 + (random() - 0.5) * (0.08 + 0.38 * (1 - filament));
      const y = latitude * cosTilt - z * sinTilt;
      const depth = latitude * sinTilt + z * cosTilt;
      const projection = spread / (1 - depth * 0.11);
      const px = center + x * radius * projection;
      const py = center + y * radius * projection;
      const energy = (0.12 + filament * 2.40) * (0.58 + 0.42 * (depth + 1) / 2) * (0.65 + random() * 0.35);
      const ix = Math.floor(px);
      const iy = Math.floor(py);
      if (ix < 0 || ix >= textureSize - 1 || iy < 0 || iy >= textureSize - 1) continue;
      const fx = px - ix;
      const fy = py - iy;
      const index = (iy * textureSize + ix) * 4;
      // Bilinear splatting creates fine, smooth particles at subpixel positions.
      lightPixel(index, energy * (1 - fx) * (1 - fy));
      lightPixel(index + 4, energy * fx * (1 - fy));
      lightPixel(index + textureSize * 4, energy * (1 - fx) * fy);
      lightPixel(index + (textureSize + 1) * 4, energy * fx * fy);
    }

    context.putImageData(image, 0, 0);
    return true;
  }

  function mount(modal, glow) {
    let x = null;
    let y = null;
    let targetX;
    let targetY;
    let previousTime;
    let frame = null;
    let builtLayers = 0;
    let idle = null;

    function resetPosition() {
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      if (x !== null) glow.style.transform = "";
      x = y = null;
    }

    function writePosition() {
      glow.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
    }

    function resizePosition() {
      if (x === null) return;
      // Pointer coordinates and the fixed glow viewport both use CSS pixels.
      // Keep the last position inside a shrinking split pane without resetting
      // the globe to its center or interrupting its CSS rotation.
      const width = Math.max(0, window.innerWidth);
      const height = Math.max(0, window.innerHeight);
      x = Math.min(width, Math.max(0, x));
      y = Math.min(height, Math.max(0, y));
      targetX = Math.min(width, Math.max(0, targetX));
      targetY = Math.min(height, Math.max(0, targetY));
      writePosition();
    }

    function scheduleLayer() {
      if (builtLayers >= particleLayers || idle !== null) return;
      idle = requestIdleCallback(() => {
        idle = null;
        if (!modal.open || document.hidden) return;
        const canvas = document.createElement("canvas");
        canvas.className = "particle-globe-layer";
        if (!paintParticles(canvas, builtLayers)) {
          builtLayers = particleLayers;
          return;
        }
        glow.append(canvas);
        builtLayers++;
        scheduleLayer();
      }, { timeout: 350 });
    }

    function activate() {
      if (!modal.open || document.hidden) return;
      glow.classList.add("particle-running");
      scheduleLayer();
    }

    function reset() {
      resetPosition();
      glow.classList.remove("particle-running");
      if (idle !== null) cancelIdleCallback(idle);
      idle = null;
    }

    function render(timestamp) {
      frame = null;
      if (!modal.open || document.hidden) {
        resetPosition();
        return;
      }

      const elapsed = Math.max(0, timestamp - previousTime);
      previousTime = timestamp;
      const blend = -Math.expm1(-elapsed / smoothingMs);
      x += (targetX - x) * blend;
      y += (targetY - y) * blend;

      if (Math.abs(targetX - x) <= settlePixels && Math.abs(targetY - y) <= settlePixels) {
        x = targetX;
        y = targetY;
      } else {
        frame = requestAnimationFrame(render);
      }

      // Both particle textures rotate on their own CSS animation layers.
      // The pointer follower only translates their enclosing layer.
      writePosition();
    }

    modal.addEventListener("pointermove", event => {
      if (!modal.open || document.hidden || event.pointerType === "touch") return;

      // High-rate input only replaces two coordinates. A single outstanding
      // frame consumes the latest target, even if many events arrive first.
      targetX = event.clientX;
      targetY = event.clientY;
      if (frame !== null) return;
      if (x === null) {
        x = window.innerWidth / 2;
        y = window.innerHeight / 2;
      }
      if (x === targetX && y === targetY) return;
      previousTime = performance.now();
      frame = requestAnimationFrame(render);
    }, { passive: true });

    document.addEventListener("visibilitychange", () => {
      reset();
      activate();
    });
    window.addEventListener("pagehide", reset);
    window.addEventListener("pageshow", activate);
    window.addEventListener("resize", resizePosition, { passive: true });
    return { activate, reset };
  }

  globalThis.AntiScrollGlow = Object.freeze({ mount });
})();
