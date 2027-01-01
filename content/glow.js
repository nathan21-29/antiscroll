(() => {
  "use strict";

  const smoothingMs = 85;
  const settlePixels = 0.25;
  const maxTravel = 36;
  const deadZone = 12;
  const particleCount = 12000;
  const baselineCount = 6000;
  const haloStart = 11200;
  const minPointRadius = 0.78;
  const maxPixelRatio = 1.5;
  const maxCanvasSize = 1024;
  const maxDrawRate = 90;
  const fallbackDrawRate = 30;
  const pressureDrawRate = 60;
  const stride = 5;
  const strokeLifetime = 650;
  const strokeRadius = 0.32;
  const strokeTravel = 0.14;
  const strokeCount = 3;
  const strokeMergeMs = 90;
  const pointerTimeout = 120;

  // Use whole display callbacks for even spacing. Measure the delivered
  // cadence periodically, and only reduce quality after sustained misses.
  function createDrawBudget(fallback) {
    const intervals = new Float64Array(256);
    let count = 0, sampleTime = 0, pressureWindows = 0;
    let period = 0, drawEvery = 0, ticks = 0, lastDraw = null;
    let candidatePeriod = 0, unstableWindows = 0, stableWindows = 0;
    let unstableCadence = false, pressureLimited = false;
    let rate = fallback ? fallbackDrawRate : maxDrawRate;
    let minimumGap = 1000 / rate - 1;
    let scale = 1;

    function measurePeriod(samples) {
      const normalLimit = samples[Math.floor(samples.length / 4)] * 1.35;
      let sum = 0, normalCount = 0;
      for (let i = 0; i < samples.length; i++) {
        const interval = samples[i];
        if (interval > normalLimit) break;
        sum += interval;
        normalCount++;
      }
      return sum / normalCount;
    }

    function similarPeriod(a, b) {
      return Math.abs(a - b) <= Math.max(0.7, b * 0.08);
    }

    function updateCadence(samples, measured) {
      let irregular = 0, late = 0;
      const irregularTolerance = Math.max(1, measured * 0.12);
      const lateThreshold = measured * 1.5;
      for (let i = 0; i < samples.length; i++) {
        const interval = samples[i];
        const slots = Math.max(1, Math.round(interval / measured));
        if (Math.abs(interval - slots * measured) > irregularTolerance) irregular++;
        if (interval > lateThreshold) late++;
      }
      const varied = irregular / samples.length >= 0.15;
      const lateFraction = late / samples.length;
      const unstable = varied || lateFraction >= 0.35;

      // A new steady cadence must persist for two windows. A return to the
      // old cadence after an unconfirmed change is itself an instability.
      let changed = false;
      if (!period || similarPeriod(measured, period)) {
        changed = candidatePeriod !== 0;
        candidatePeriod = 0;
        if (!varied) period = measured;
      } else if (!varied && candidatePeriod && similarPeriod(measured, candidatePeriod)) {
        period = measured;
        candidatePeriod = 0;
      } else {
        changed = true;
        candidatePeriod = measured;
      }

      if (!fallback && samples.length >= 12) {
        const badWindow = unstable || changed;
        unstableWindows = badWindow ? unstableWindows + 1 : 0;
        stableWindows = badWindow ? 0 : stableWindows + 1;
        if (unstableWindows >= 2) unstableCadence = true;
        if (stableWindows >= 3) unstableCadence = false;
      }
      // Irregular refresh intervals alone do not establish render pressure.
      pressureWindows = samples.length >= 12 && !varied && lateFraction >= 0.10
        ? pressureWindows + 1 : 0;
    }

    return {
      get scale() { return scale; },
      observe(delta) {
        if (delta <= 0) return false;
        // Count missed refresh opportunities, without trying to render them.
        ticks += period && delta >= period * 1.5 ? Math.round(delta / period) : 1;
        intervals[count++] = delta;
        sampleTime += Math.min(delta, 100);
        if (!period && count === 8) {
          period = measurePeriod(intervals.subarray(0, count).sort());
          drawEvery = Math.max(1, Math.ceil((1000 / rate - 0.35) / period));
        }
        if (sampleTime < 1000 && count < intervals.length) return false;

        const samples = intervals.subarray(0, count).sort();
        // Average the normal cluster, excluding missed callbacks. This
        // avoids changing divisors due to minor refresh timestamp jitter.
        updateCadence(samples, measurePeriod(samples));
        count = sampleTime = 0;

        let resized = false;
        if (!fallback && pressureWindows >= 2) {
          if (scale > 0.65) {
            scale = scale === 1 ? 0.8 : 0.65;
            resized = true;
          } else {
            pressureLimited = true;
          }
          // Hold a lower tier for the visible episode to avoid oscillation.
          pressureWindows = 0;
        }
        rate = fallback ? fallbackDrawRate : unstableCadence || pressureLimited ? pressureDrawRate : maxDrawRate;
        minimumGap = 1000 / rate - (unstableCadence ? 0.35 : 1);
        // A fixed refresh divisor is unreliable with a changing cadence.
        // Use a minimum real-time gap until refresh timing settles again.
        drawEvery = unstableCadence ? 0 : Math.max(1, Math.ceil((1000 / rate - 0.35) / period));
        return resized;
      },
      ready(timestamp) {
        if (lastDraw === null) return true;
        // Allow minor timestamp jitter at an exact refresh-rate boundary.
        // No accumulated draw debt: a missed frame never triggers a burst.
        return ticks >= drawEvery && timestamp - lastDraw >= minimumGap;
      },
      didDraw(timestamp) {
        lastDraw = timestamp;
        ticks = 0;
      },
    };
  }

  function filamentAt(latitude, angle) {
    const wave = 0.5 + 0.5 * Math.sin(angle * 2 + latitude * 9.5 + 1.8 * Math.sin(latitude * 5.2));
    const fine = 0.5 + 0.5 * Math.sin(angle * 5 - latitude * 12 + 2.3);
    const wave2 = wave * wave, fine2 = fine * fine;
    return wave2 * wave2 * wave * 0.8 + fine2 * fine2 * fine2 * fine * 0.2;
  }

  // An evenly distributed base shell guarantees coverage. Additional points
  // concentrate along winding filaments, with a sparse cloud beyond the rim.
  function makeParticles() {
    const points = new Float32Array(particleCount * stride);
    let seed = 0x68bc21eb;
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }
    const goldenAngle = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < particleCount; i++) {
      const halo = i >= haloStart;
      let latitude, angle, filament;
      if (i < baselineCount) {
        latitude = (i + random()) * 2 / baselineCount - 1;
        angle = i * goldenAngle + (random() - 0.5) * 0.055;
        filament = filamentAt(latitude, angle);
      } else {
        for (let attempt = 0; attempt < 10; attempt++) {
          latitude = random() * 2 - 1;
          angle = random() * Math.PI * 2;
          filament = filamentAt(latitude, angle);
          if (halo || random() < 0.12 + 0.88 * filament) break;
        }
      }
      const radius = halo ? 1.07 + 0.11 * random() :
        0.89 + (random() - 0.5) * (0.08 + 0.24 * (1 - filament));
      const ring = Math.sqrt(1 - latitude * latitude) * radius;
      const offset = i * stride;
      points[offset] = ring * Math.cos(angle);
      points[offset + 1] = latitude * radius;
      points[offset + 2] = ring * Math.sin(angle);
      points[offset + 3] = halo ? 0.12 + 0.24 * ((1.18 - radius) / 0.11) :
        (0.30 + filament * 0.62) * (0.8 + random() * 0.2);
      points[offset + 4] = halo ? 0.95 + random() * 0.50 : 1.23 + random() * 0.62;
    }
    return points;
  }

  // A bounded displacement relative to the stable viewport center. The
  // softened radial response has a small dead zone and approaches maxTravel.
  function pointerScale(dx, dy) {
    const distance = Math.hypot(dx, dy);
    if (distance <= deadZone) return 0;
    return maxTravel * (1 - Math.exp(-(distance - deadZone) / 180)) / distance;
  }

  const vertexSource = `
    attribute vec3 position;
    attribute vec2 appearance;
    uniform vec4 rotation;
    uniform float pixelRatio;
    uniform float canvasHalfSize;
    uniform vec4 stroke0;
    uniform vec4 stroke1;
    uniform vec4 stroke2;
    uniform vec3 strokeWeights;
    varying float opacity;
    varying float halo;
    varying highp vec2 pointCenter;
    varying highp float pointRadius;
    vec2 scatter(vec2 point, vec4 stroke, float weight) {
      vec2 path = stroke.zw - stroke.xy;
      float along = clamp(dot(point - stroke.xy, path) / max(dot(path, path), 0.000001), 0.0, 1.0);
      vec2 away = point - (stroke.xy + path * along);
      float distance = length(away);
      return away / max(distance, 0.025) * (1.0 - smoothstep(0.02, 0.32, distance)) * weight;
    }
    void main() {
      float cy = rotation.x, sy = rotation.y;
      float cx = rotation.z, sx = rotation.w;
      vec3 p = vec3(position.x * cy + position.z * sy, position.y,
                    -position.x * sy + position.z * cy);
      p = vec3(p.x, p.y * cx - p.z * sx, p.y * sx + p.z * cx);
      // The rasterizer performs the perspective divide using clip-space w.
      gl_Position = vec4(p.xy * 0.80, 0.0, 1.0 - p.z * 0.12);
      vec2 screen = gl_Position.xy / gl_Position.w;
      if (dot(abs(strokeWeights), vec3(1.0)) > 0.0) {
        vec2 push = vec2(0.0);
        if (strokeWeights.x != 0.0) push += scatter(screen, stroke0, strokeWeights.x);
        if (strokeWeights.y != 0.0) push += scatter(screen, stroke1, strokeWeights.y);
        if (strokeWeights.z != 0.0) push += scatter(screen, stroke2, strokeWeights.z);
        push *= 0.14 / max(1.0, length(push));
        gl_Position.xy += push * gl_Position.w;
        screen += push;
      }
      // Keep the continuous projected center and pad the sprite so coverage
      // varies smoothly as the point moves between physical pixel centers.
      pointCenter = (screen + vec2(1.0)) * canvasHalfSize;
      pointRadius = max(${minPointRadius}, pixelRatio * appearance.y * (1.0 + (p.z + 1.0) * 0.28) * 0.5);
      gl_PointSize = pointRadius * 2.0 + 2.0;
      opacity = appearance.x * (0.26 + 0.74 * smoothstep(-0.85, 0.8, p.z));
      halo = step(1.06, length(position));
    }`;
  const fragmentSource = `
    precision highp float;
    uniform vec3 particleColor;
    uniform vec3 ambientColor;
    varying float opacity;
    varying float halo;
    varying highp vec2 pointCenter;
    varying highp float pointRadius;
    void main() {
      float d = length(gl_FragCoord.xy - pointCenter);
      float alpha = (1.0 - smoothstep(pointRadius - 0.55, pointRadius + 0.55, d)) * opacity;
      gl_FragColor = vec4(mix(particleColor, ambientColor, halo), alpha);
    }`;

  function createWebGL(canvas, points, strokeViews) {
    let gl;
    try {
      gl = canvas.getContext("webgl", { alpha: true, antialias: false, depth: false, premultipliedAlpha: true });
      if (!gl) return null;
      function compile(type, source) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        return shader;
      }
      const vertex = compile(gl.VERTEX_SHADER, vertexSource);
      const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
      const program = gl.createProgram();
      gl.attachShader(program, vertex);
      gl.attachShader(program, fragment);
      gl.linkProgram(program);
      // Submit both shaders and the link before querying any status, so the
      // graphics driver can overlap compilation work during initialization.
      const ready = gl.getProgramParameter(program, gl.LINK_STATUS) &&
        gl.getShaderParameter(vertex, gl.COMPILE_STATUS) &&
        gl.getShaderParameter(fragment, gl.COMPILE_STATUS);
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      if (!ready) {
        gl.deleteProgram(program);
        return null;
      }
      gl.useProgram(program);
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
      const position = gl.getAttribLocation(program, "position");
      const appearance = gl.getAttribLocation(program, "appearance");
      gl.enableVertexAttribArray(position);
      gl.enableVertexAttribArray(appearance);
      gl.vertexAttribPointer(position, 3, gl.FLOAT, false, stride * 4, 0);
      gl.vertexAttribPointer(appearance, 2, gl.FLOAT, false, stride * 4, 12);
      const rotation = gl.getUniformLocation(program, "rotation");
      const ratio = gl.getUniformLocation(program, "pixelRatio");
      const canvasHalfSize = gl.getUniformLocation(program, "canvasHalfSize");
      const strokes = ["stroke0", "stroke1", "stroke2"].map(name => gl.getUniformLocation(program, name));
      const weights = gl.getUniformLocation(program, "strokeWeights");
      const particleColor = gl.getUniformLocation(program, "particleColor");
      const ambientColor = gl.getUniformLocation(program, "ambientColor");
      let hadStrokes = false;
      let uploadedRevision = -1;
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      return {
        setPalette(rgb, ambient) {
          gl.uniform3f(particleColor, rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
          gl.uniform3f(ambientColor, ambient[0] / 255, ambient[1] / 255, ambient[2] / 255);
        },
        resize(size, pixelRatio) {
          canvas.width = canvas.height = size;
          gl.viewport(0, 0, size, size);
          gl.uniform1f(ratio, pixelRatio);
          gl.uniform1f(canvasHalfSize, size * 0.5);
        },
        draw(yaw, pitch, paths, strength, revision) {
          gl.clear(gl.COLOR_BUFFER_BIT);
          // Calculate the shared rotation once instead of per vertex.
          gl.uniform4f(rotation, Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
          const hasStrokes = strength[0] !== 0 || strength[1] !== 0 || strength[2] !== 0;
          if (hasStrokes) {
            if (uploadedRevision !== revision) {
              for (let i = 0; i < strokeCount; i++) gl.uniform4fv(strokes[i], strokeViews[i]);
              uploadedRevision = revision;
            }
            gl.uniform3f(weights, strength[0], strength[1], strength[2]);
          } else if (hadStrokes) {
            gl.uniform3f(weights, 0, 0, 0);
          }
          hadStrokes = hasStrokes;
          gl.drawArrays(gl.POINTS, 0, particleCount);
        },
        dispose() {
          gl.deleteBuffer(buffer);
          gl.deleteProgram(program);
        },
      };
    } catch {
      return null;
    }
  }

  // Project the same shell on the CPU when WebGL is unavailable or lost.
  // Batch paths by brightness to avoid changing Canvas state for every dot.
  function createCanvas2D(canvas, points) {
    const context = canvas.getContext("2d");
    if (!context) return null;
    const projected = new Float32Array(particleCount * 3);
    const bins = 8;
    const heads = new Int32Array(bins * 2);
    const next = new Int32Array(particleCount);
    const segmentX = new Float64Array(strokeCount);
    const segmentY = new Float64Array(strokeCount);
    const inverseLength = new Float64Array(strokeCount);
    const bounds = new Float64Array(strokeCount * 4);
    const activeSegments = new Int32Array(strokeCount);
    let colors;
    let size = 0;
    let ratio = 1;
    return {
      setPalette(rgb, ambient) {
        colors = Array.from({ length: bins * 2 }, (_, bin) =>
          `rgba(${(bin < bins ? rgb : ambient).join(",")},${0.04 + (bin % bins) * 0.105})`);
      },
      resize(nextSize, nextRatio) {
        size = canvas.width = canvas.height = nextSize;
        ratio = nextRatio;
      },
      draw(yaw, pitch, paths, strength) {
        const cy = Math.cos(yaw), sy = Math.sin(yaw);
        const cx = Math.cos(pitch), sx = Math.sin(pitch);
        const half = size / 2;
        context.clearRect(0, 0, size, size);
        heads.fill(-1);
        // Prepare swept bounds once per draw before projecting individual points.
        let segmentCount = 0;
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (let s = 0; s < strokeCount; s++) {
          if (strength[s] === 0) continue;
          const k = s * 4;
          const dx = paths[k + 2] - paths[k], dy = paths[k + 3] - paths[k + 1];
          segmentX[s] = dx;
          segmentY[s] = dy;
          inverseLength[s] = 1 / Math.max(dx * dx + dy * dy, 0.000001);
          bounds[k] = Math.min(paths[k], paths[k + 2]) - strokeRadius;
          bounds[k + 1] = Math.min(paths[k + 1], paths[k + 3]) - strokeRadius;
          bounds[k + 2] = Math.max(paths[k], paths[k + 2]) + strokeRadius;
          bounds[k + 3] = Math.max(paths[k + 1], paths[k + 3]) + strokeRadius;
          minX = Math.min(minX, bounds[k]);
          minY = Math.min(minY, bounds[k + 1]);
          maxX = Math.max(maxX, bounds[k + 2]);
          maxY = Math.max(maxY, bounds[k + 3]);
          activeSegments[segmentCount++] = s;
        }
        for (let p = particleCount - 1; p >= 0; p--) {
          const i = p * stride, j = p * 3;
          const x = points[i] * cy + points[i + 2] * sy;
          const z = -points[i] * sy + points[i + 2] * cy;
          const y = points[i + 1] * cx - z * sx;
          const depth = points[i + 1] * sx + z * cx;
          const perspective = 0.80 / (1 - depth * 0.12);
          let screenX = x * perspective, screenY = y * perspective;
          if (segmentCount && screenX >= minX && screenX <= maxX && screenY >= minY && screenY <= maxY) {
            let pushX = 0, pushY = 0;
            for (let segment = 0; segment < segmentCount; segment++) {
              const s = activeSegments[segment];
              const weight = strength[s];
              const k = s * 4;
              if (screenX < bounds[k] || screenY < bounds[k + 1] ||
                  screenX > bounds[k + 2] || screenY > bounds[k + 3]) continue;
              const dx = segmentX[s], dy = segmentY[s];
              const projection = ((screenX - paths[k]) * dx + (screenY - paths[k + 1]) * dy) * inverseLength[s];
              const along = projection < 0 ? 0 : projection > 1 ? 1 : projection;
              const awayX = screenX - paths[k] - dx * along;
              const awayY = screenY - paths[k + 1] - dy * along;
              const distanceSquared = awayX * awayX + awayY * awayY;
              if (distanceSquared >= strokeRadius * strokeRadius) continue;
              const distance = Math.sqrt(distanceSquared);
              const t = distance > 0.02 ? (distance - 0.02) / (strokeRadius - 0.02) : 0;
              const force = (1 - t * t * (3 - 2 * t)) * weight / Math.max(distance, 0.025);
              pushX += awayX * force;
              pushY += awayY * force;
            }
            if (pushX !== 0 || pushY !== 0) {
              const magnitudeSquared = pushX * pushX + pushY * pushY;
              const limit = magnitudeSquared > 1 ? strokeTravel / Math.sqrt(magnitudeSquared) : strokeTravel;
              screenX += pushX * limit;
              screenY += pushY * limit;
            }
          }
          projected[j] = half + screenX * half;
          projected[j + 1] = half - screenY * half;
          projected[j + 2] = Math.max(minPointRadius, ratio * points[i + 4] * (1 + (depth + 1) * 0.28) * 0.5);
          const level = (depth + 0.85) / 1.65;
          const clampedLevel = level < 0 ? 0 : level > 1 ? 1 : level;
          const brightness = points[i + 3] * (0.26 + 0.74 * clampedLevel * clampedLevel * (3 - 2 * clampedLevel));
          const bin = Math.min(bins - 1, Math.floor(brightness * bins)) + (p >= haloStart ? bins : 0);
          next[p] = heads[bin];
          heads[bin] = p;
        }
        for (let bin = 0; bin < bins * 2; bin++) {
          context.fillStyle = colors[bin];
          context.beginPath();
          for (let p = heads[bin]; p !== -1; p = next[p]) {
            const j = p * 3, x = projected[j], y = projected[j + 1];
            const radius = projected[j + 2];
            // At tiny sizes a centered fractional rectangle is antialiased by
            // the Canvas rasterizer with far less path tessellation. Larger
            // particles use round edges where their silhouette is visible.
            if (radius < 1.65) {
              const half = Math.max(0.8, radius * 0.886);
              context.rect(x - half, y - half, half * 2, half * 2);
            } else {
              context.moveTo(x + radius, y);
              context.arc(x, y, radius, 0, Math.PI * 2);
            }
          }
          context.fill();
        }
      },
      dispose() {},
      fallback: true,
    };
  }

  function mount(modal, glow, isOpen = () => modal.open) {
    const glowStyle = glow.style;
    let x = 0, y = 0, targetX = 0, targetY = 0;
    let frame = null, idle = null, previousTime = null, budget = null;
    let elapsedRotation = 0, renderer = null, canvas = null, points = null;
    let fallbackRequired = false;
    let particleRGB = [240, 211, 201];
    let ambientRGB = [240, 211, 201];
    let canvasSize = 0, canvasRatio = 0;
    let globeWidth = 0;
    const paths = new Float32Array(strokeCount * 4);
    const strokeViews = Array.from({ length: strokeCount }, (_, i) => paths.subarray(i * 4, i * 4 + 4));
    const weights = new Float32Array(strokeCount);
    const strengths = new Float32Array(strokeCount);
    const strokeTimes = new Float64Array(strokeCount);
    let revision = 0, strokeLength = 0;
    let pointerKnown = false, pending = false;
    let pointerX = 0, pointerY = 0, pointerTime = 0;
    let startX = 0, startY = 0, startTime = 0;
    let strokeStartX = 0, strokeStartY = 0, strokeStartTime = 0;
    let active = false, positioned = false, needsDraw = true;

    function visible() {
      return active && isOpen() && !document.hidden;
    }

    function writePosition() {
      glowStyle.transform = `translate3d(${x}px, ${y}px, 0)`;
      positioned = true;
    }

    function clearStrokes() {
      pointerKnown = pending = false;
      strokeLength = 0;
      weights.fill(0);
    }

    // Store swept paths in projected globe coordinates, using the same
    // smoothed center that was last painted. Pointer events do no layout work.
    function updateStrokes(timestamp) {
      if (pending && globeWidth > 0) {
        const scale = 2 / globeWidth;
        const centerX = window.innerWidth / 2 + x, centerY = window.innerHeight / 2 + y;
        const dx = pointerX - startX, dy = pointerY - startY;
        const distance = Math.hypot(dx, dy);
        const speed = distance / Math.max(8, pointerTime - startTime);
        // Approach zero smoothly for very slow motion instead of injecting a
        // fixed-strength pulse each time the pointer moves by a single pixel.
        const force = -Math.expm1(-speed * 0.85);
        const forward = dx * (startX - strokeStartX) + dy * (startY - strokeStartY);
        const gentle = force < 0.3 && strengths[0] < 0.3;
        const sameDirection = forward >= 0 || (gentle && distance <= 6);
        const merge = strokeLength > 0 && pointerTime - strokeStartTime < strokeMergeMs &&
          pointerTime - strokeTimes[0] < 45 && sameDirection;
        if (!merge) {
          paths.copyWithin(4, 0, (strokeCount - 1) * 4);
          for (let i = strokeCount - 1; i > 0; i--) {
            strengths[i] = strengths[i - 1];
            strokeTimes[i] = strokeTimes[i - 1];
          }
          strokeStartX = startX;
          strokeStartY = startY;
          strokeStartTime = pointerTime;
          strokeLength = Math.min(strokeCount, strokeLength + 1);
        }
        // Reproject both ends together while cursor parallax moves the globe.
        paths[0] = (strokeStartX - centerX) * scale;
        paths[1] = (centerY - strokeStartY) * scale;
        paths[2] = (pointerX - centerX) * scale;
        paths[3] = (centerY - pointerY) * scale;
        if (merge) {
          const delta = pointerTime - strokeTimes[0];
          if (gentle) strengths[0] += (force - strengths[0]) * -Math.expm1(-delta / 40);
          else strengths[0] = Math.max(force, strengths[0] * Math.exp(-delta / 80));
        } else strengths[0] = force;
        strokeTimes[0] = pointerTime;
        revision++;
        pending = false;
      }
      for (let i = 0; i < strokeLength; i++) {
        const age = Math.max(0, timestamp - strokeTimes[i]);
        if (age >= strokeLifetime) {
          weights[i] = 0;
        } else {
          const remaining = 1 - age / strokeLifetime;
          weights[i] = strengths[i] * Math.exp(-age / 170) * Math.cos(age * 0.009) * remaining * remaining;
        }
      }
      if (strokeLength && timestamp - strokeTimes[0] >= strokeLifetime) strokeLength = 0;
    }

    function resizeCanvas() {
      if (!canvas || !renderer) return;
      const width = glow.getBoundingClientRect().width;
      globeWidth = width;
      const requestedRatio = Math.min(maxPixelRatio, window.devicePixelRatio || 1) * budget.scale;
      const size = Math.max(1, Math.min(maxCanvasSize, Math.round(width * requestedRatio)));
      const ratio = width > 0 ? size / width : requestedRatio;
      if (size !== canvasSize || ratio !== canvasRatio) {
        renderer.resize(size, ratio);
        canvasSize = size;
        canvasRatio = ratio;
      }
      needsDraw = true;
    }

    function addCanvas(forceFallback) {
      const next = document.createElement("canvas");
      next.className = "particle-globe-layer";
      let nextRenderer = forceFallback ? null : createWebGL(next, points, strokeViews);
      if (!nextRenderer) {
        // A canvas that acquired WebGL cannot also acquire a 2D context.
        const fallback = document.createElement("canvas");
        fallback.className = "particle-globe-layer";
        nextRenderer = createCanvas2D(fallback, points);
        if (!nextRenderer) return;
        installCanvas(fallback, nextRenderer);
      } else {
        next.addEventListener("webglcontextlost", event => {
          event.preventDefault();
          if (canvas !== next) return;
          renderer?.dispose();
          renderer = null;
          fallbackRequired = true;
          // Context loss can arrive after the gate was hidden or revealed.
          // Defer allocating and sizing the CPU fallback until it is visible.
          if (visible()) {
            addCanvas(true);
            scheduleFrame();
          }
        });
        installCanvas(next, nextRenderer);
      }
    }

    function installCanvas(next, nextRenderer) {
      if (canvas) canvas.remove();
      canvas = next;
      renderer = nextRenderer;
      renderer.setPalette(particleRGB, ambientRGB);
      canvasSize = canvasRatio = 0;
      budget = createDrawBudget(renderer.fallback);
      glow.append(canvas);
      resizeCanvas();
    }

    function scheduleFrame() {
      if (frame === null && visible()) frame = requestAnimationFrame(render);
    }

    function render(timestamp) {
      frame = null;
      if (!active) return;
      const delta = previousTime === null ? 0 : Math.max(0, timestamp - previousTime);
      previousTime = timestamp;
      elapsedRotation += delta;
      if (x !== targetX || y !== targetY) {
        const blend = -Math.expm1(-delta / smoothingMs);
        x += (targetX - x) * blend;
        y += (targetY - y) * blend;
        if (Math.abs(targetX - x) <= settlePixels && Math.abs(targetY - y) <= settlePixels) {
          x = targetX;
          y = targetY;
        }
        writePosition();
      }
      if (renderer && budget.observe(delta)) resizeCanvas();
      if (renderer && (needsDraw || budget.ready(timestamp))) {
        if (pending || strokeLength) updateStrokes(timestamp);
        // Ease the rotation speed gently without changing its average rate.
        // The pitch changes slowly as the shell turns, revealing new angles.
        const yaw = 0.45 + 0.00018 * elapsedRotation + 0.08 * Math.sin(elapsedRotation * 0.00032);
        renderer.draw(yaw, 0.35 + 0.30 * Math.sin(elapsedRotation * 0.00007),
          paths, weights, revision);
        budget.didDraw(timestamp);
        needsDraw = false;
      }
      // This callback has already checked visibility. Avoid repeating the
      // scheduling and DOM checks on every frame.
      if (renderer || x !== targetX || y !== targetY) frame = requestAnimationFrame(render);
      else previousTime = null;
    }

    function activate() {
      if (!isOpen() || document.hidden) return;
      active = true;
      if (renderer) {
        resizeCanvas();
        scheduleFrame();
      } else if (idle === null) {
        idle = requestIdleCallback(() => {
          idle = null;
          if (!visible()) return;
          if (!points) points = makeParticles();
          addCanvas(fallbackRequired);
          scheduleFrame();
        }, { timeout: 350 });
      }
    }

    function reset() {
      if (!active) return;
      active = false;
      if (frame !== null) cancelAnimationFrame(frame);
      if (idle !== null) cancelIdleCallback(idle);
      frame = idle = previousTime = null;
      clearStrokes();
      if (renderer) budget = createDrawBudget(renderer.fallback);
      if (positioned) glowStyle.transform = "";
      positioned = false;
      x = y = targetX = targetY = 0;
    }

    modal.addEventListener("pointermove", event => {
      if (!visible() || event.pointerType === "touch") return;
      if (renderer && globeWidth > 0) {
        const now = performance.now();
        if (!pointerKnown || now - pointerTime >= pointerTimeout) {
          pointerX = event.clientX;
          pointerY = event.clientY;
          pointerTime = now;
          pointerKnown = true;
          pending = false;
        } else if (event.clientX !== pointerX || event.clientY !== pointerY) {
          if (!pending) {
            startX = pointerX;
            startY = pointerY;
            startTime = pointerTime;
          }
          pointerX = event.clientX;
          pointerY = event.clientY;
          pointerTime = now;
          pointerKnown = pending = true;
        }
      }
      const width = Math.max(0, window.innerWidth);
      const height = Math.max(0, window.innerHeight);
      const dx = Math.min(width, Math.max(0, event.clientX)) - width / 2;
      const dy = Math.min(height, Math.max(0, event.clientY)) - height / 2;
      const scale = pointerScale(dx, dy);
      targetX = dx * scale;
      targetY = dy * scale;
      if (x === targetX && y === targetY) return;
      if (frame === null) previousTime = performance.now();
      scheduleFrame();
    }, { passive: true });
    modal.addEventListener("pointerleave", () => {
      pointerKnown = pending = false;
    });

    // The gate resets explicitly before reveal. Also handle a native close
    // while allowing a dialog that has already been reopened to keep running.
    modal.addEventListener("close", () => {
      if (!isOpen()) reset();
    });

    document.addEventListener("visibilitychange", () => {
      reset();
      activate();
    });
    window.addEventListener("pagehide", reset);
    window.addEventListener("pageshow", activate);
    window.addEventListener("resize", () => {
      // Offsets remain relative to the new center and cannot exceed maxTravel.
      clearStrokes();
      if (visible()) {
        resizeCanvas();
        if (renderer) scheduleFrame();
      }
    }, { passive: true });
    function setPalette(color, ambient = color) {
      const valid = value => typeof value === "string" && /^#[\da-f]{6}$/i.test(value);
      if (!valid(color) || !valid(ambient)) return;
      const parse = value => [1, 3, 5].map(index => parseInt(value.slice(index, index + 2), 16));
      const next = parse(color), nextAmbient = parse(ambient);
      if (next.every((value, index) => value === particleRGB[index]) &&
          nextAmbient.every((value, index) => value === ambientRGB[index])) return;
      particleRGB = next;
      ambientRGB = nextAmbient;
      renderer?.setPalette(particleRGB, ambientRGB);
      needsDraw = true;
      if (visible()) scheduleFrame();
    }
    return { activate, reset, setPalette };
  }

  globalThis.AntiScrollGlow = Object.freeze({ mount });
})();
