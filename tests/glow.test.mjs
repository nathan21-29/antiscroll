import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../content/glow.js", import.meta.url), "utf8");

function harness({ webgl = true, shaderFailure = false, captureAllPoints = false, reducedMotion = false } = {}) {
  const modal = new EventTarget();
  modal.open = true;
  const document = new EventTarget();
  document.hidden = false;
  const window = new EventTarget();
  Object.assign(window, { innerWidth: 1000, innerHeight: 600, devicePixelRatio: 2 });
  const preference = new EventTarget();
  preference.matches = reducedMotion;
  window.matchMedia = () => preference;
  const frames = new Map(), idles = new Map(), writes = [], canvases = [], draws = [], drawTimes = [], uploads = [], shaders = [];
  const interactions = [];
  let time = 0, id = 0;
  const children = [];
  const glow = {
    style: { set transform(value) { writes.push(value); } },
    getBoundingClientRect: () => ({ width: Math.min(window.innerWidth, window.innerHeight) * 0.9 }),
    append(canvas) { children.push(canvas); },
  };

  function fakeGL() {
    const uniforms = new Map();
    return {
      COMPILE_STATUS: 1, LINK_STATUS: 2, ARRAY_BUFFER: 3, STATIC_DRAW: 4, FLOAT: 5,
      BLEND: 6, SRC_ALPHA: 7, ONE_MINUS_SRC_ALPHA: 8, ONE: 9, POINTS: 10, COLOR_BUFFER_BIT: 11,
      VERTEX_SHADER: 12, FRAGMENT_SHADER: 13,
      createShader: () => ({}),
      shaderSource: (_, text) => shaders.push(text),
      compileShader() {},
      getShaderParameter: () => !shaderFailure,
      deleteShader() {},
      createProgram: () => ({}), attachShader() {}, linkProgram() {},
      getProgramParameter: () => true, deleteProgram() {}, useProgram() {},
      createBuffer: () => ({}), bindBuffer() {},
      bufferData: (_, points) => uploads.push(new Float32Array(points)),
      getAttribLocation: (_, name) => name === "position" ? 0 : 1,
      enableVertexAttribArray() {}, vertexAttribPointer() {},
      getUniformLocation: (_, name) => name,
      enable() {}, blendFuncSeparate() {}, clearColor() {}, viewport() {},
      uniform1f() {}, clear() {},
      uniform4f(name, a, b, c, d) {
        if (name === "rotation") draws.push([Math.atan2(b, a), Math.atan2(d, c)]);
        else uniforms.set(name, [a, b, c, d]);
      },
      uniform4fv(name, values) { uniforms.set(name, Array.from(values)); },
      uniform3f(name, a, b, c) { uniforms.set(name, [a, b, c]); },
      uniform3fv(name, values) { uniforms.set(name, Array.from(values)); },
      drawArrays: (_, start, count) => {
        assert.deepEqual([start, count], [0, 12000]);
        drawTimes.push(time);
        interactions.push(Object.fromEntries(uniforms));
      },
      deleteBuffer() {},
    };
  }

  document.createElement = tag => {
    assert.equal(tag, "canvas");
    const canvas = new EventTarget();
    const gl = fakeGL();
    const points = [];
    const context = {
      clearRect() { points.length = 0; drawTimes.push(time); },
      beginPath() {},
      moveTo() {},
      rect(x, y, w, h) {
        if (captureAllPoints || points.length < 50) points.push([x + w / 2, y + h / 2, w, h]);
      },
      arc(x, y, radius) {
        if (captureAllPoints || points.length < 50) points.push([x, y, radius * 2, radius * 2]);
      },
      fill() {},
    };
    canvas.getContext = type => type === "webgl" ? (webgl ? gl : null) : context;
    canvas.remove = () => { const i = children.indexOf(canvas); if (i >= 0) children.splice(i, 1); };
    canvas.projected = points;
    canvases.push(canvas);
    return canvas;
  };
  const context = vm.createContext({
    document, window, Float32Array, Math,
    performance: { now: () => time },
    requestAnimationFrame(fn) { const key = ++id; frames.set(key, fn); return key; },
    cancelAnimationFrame(key) { frames.delete(key); },
    requestIdleCallback(fn) { const key = ++id; idles.set(key, fn); return key; },
    cancelIdleCallback(key) { idles.delete(key); },
  });
  vm.runInContext(source, context);
  const { activate, reset, setPalette } = context.AntiScrollGlow.mount(modal, glow);
  return {
    modal, document, window, preference, frames, idles, writes, canvases, children, draws, drawTimes, uploads, shaders, interactions, activate, reset, setPalette,
    idle() { const list = [...idles.values()]; idles.clear(); for (const fn of list) fn(); },
    step(ms) { time += ms; const list = [...frames.values()]; frames.clear(); for (const fn of list) fn(time); },
    move(x, y, pointerType = "mouse") {
      modal.dispatchEvent(Object.assign(new Event("pointermove"), { clientX: x, clientY: y, pointerType }));
    },
    position() {
      const match = /translate3d\(([\d.e+-]+)px, ([\d.e+-]+)px, 0\)/.exec(writes.at(-1));
      assert.ok(match, "centered transform was written");
      return match.slice(1).map(Number);
    },
  };
}

test("pointer parallax has a center dead zone, bounded travel and a stable center anchor", () => {
  const h = harness();
  h.activate();
  h.move(500, 300);
  h.move(506, 305);
  assert.equal(h.frames.size, 0);
  h.move(1000, 300);
  assert.equal(h.frames.size, 1);
  h.step(1000);
  const [x, y] = h.position();
  assert.ok(x > 30 && x <= 36);
  assert.equal(y, 0);
  h.move(-1000, -1000);
  h.step(1000);
  const [left, up] = h.position();
  assert.ok(left < 0 && up < 0 && Math.hypot(left, up) <= 36);
  h.move(500, 300);
  h.step(1000);
  assert.deepEqual(h.position(), [0, 0]);
  assert.equal(h.frames.size, 0);
});

test("time-based smoothing is independent of refresh rate and high-rate bursts coalesce", () => {
  let expected;
  for (const hz of [60, 120, 240, 500, 1000]) {
    const h = harness();
    h.activate();
    h.move(999, 100);
    if (hz === 1000) {
      for (let i = 0; i < 999; i++) h.move(999, 100);
    }
    assert.equal(h.frames.size, 1);
    for (let i = 0; i < hz / 10; i++) h.step(1000 / hz);
    const position = h.position();
    if (!expected) expected = position;
    assert.ok(Math.abs(position[0] - expected[0]) < 1e-8, String(hz));
    assert.ok(Math.abs(position[1] - expected[1]) < 1e-8, String(hz));
    for (let i = 0; i < hz; i++) h.step(1000 / hz);
    assert.equal(h.frames.size, 0);
  }
});

test("one frame scheduler serves cursor and projected WebGL rotation", () => {
  const h = harness();
  h.activate();
  h.idle();
  assert.equal(h.uploads.length, 1);
  assert.equal(h.uploads[0].length, 12000 * 5);
  assert.equal(h.children.length, 1);
  assert.equal(h.children[0].width, 810, "DPR capped at 1.5");
  h.move(950, 100);
  h.move(50, 500);
  assert.equal(h.frames.size, 1);
  h.step(16);
  h.step(16);
  assert.equal(h.frames.size, 1);
  assert.ok(h.draws[1][0] > h.draws[0][0], "rotation changes independently of pointer");
  assert.match(h.shaders[0], /1\.0 - p\.z \* 0\.12/);
  assert.match(h.shaders[0], /smoothstep/);
  assert.match(h.shaders[1], /gl_FragCoord\.xy - pointCenter/);
  assert.match(h.shaders[0], /gl_PointSize = pointRadius \* 2\.0 \+ 2\.0/);
});

test("idle rotation varies gently in speed without stopping or reversing", () => {
  const h = harness();
  h.activate(); h.idle();
  for (let i = 0; i <= 200; i++) h.step(100);
  let distance = 0;
  const speeds = h.draws.slice(1).map(([yaw], i) => {
    const angle = yaw - h.draws[i][0];
    const step = Math.atan2(Math.sin(angle), Math.cos(angle));
    distance += step;
    return step / (h.drawTimes[i + 1] - h.drawTimes[i]);
  });
  assert.ok(speeds.every(speed => speed >= 0.00015 && speed <= 0.00021));
  assert.ok(Math.max(...speeds) - Math.min(...speeds) > 0.00004, "rotation should ease through a range of speeds");
  const average = distance / (h.drawTimes.at(-1) - h.drawTimes[0]);
  assert.ok(Math.abs(average - 0.00018) < 0.000004, "the average speed should stay consistent");
});

test("the shell has a minimum angular coverage, dense filaments and a sparse outer cloud", () => {
  const h = harness();
  h.activate(); h.idle();
  const points = h.uploads[0];
  const cells = new Uint16Array(12 * 24);
  let haloCount = 0;
  for (let i = 0; i < points.length; i += 5) {
    const [x, y, z, brightness, size] = points.subarray(i, i + 5);
    const radius = Math.hypot(x, y, z);
    assert.ok(Number.isFinite(radius) && radius <= 1.181);
    if (radius > 1.06) {
      haloCount++;
      assert.ok(brightness >= 0.119 && brightness <= 0.361);
      continue;
    }
    assert.ok(brightness >= 0.239 && size >= 1.229, 'base dots remain visible and are larger');
    const latitude = Math.min(11, Math.floor((y / radius + 1) * 6));
    const longitude = Math.floor((Math.atan2(z, x) + Math.PI) * 24 / (2 * Math.PI)) % 24;
    cells[latitude * 24 + longitude]++;
  }
  assert.equal(haloCount, 800);
  assert.ok(Math.min(...cells) >= 12, 'equal-area shell cells have a baseline population');
  assert.ok(Math.max(...cells) >= Math.min(...cells) * 2, 'filaments retain distinctly denser regions');
});

test("WebGL draws on an even display divisor up to 90 FPS, with independent pointer frames", () => {
  for (const [hz, expected] of [[60, 60], [75, 75], [90, 90], [100, 50], [120, 60], [144, 72], [165, 82.5], [180, 90], [240, 80]]) {
    const h = harness();
    h.activate(); h.idle();
    for (let i = 0; i < hz * 2; i++) h.step(1000 / hz);
    const intervals = h.drawTimes.slice(1).map((time, i) => time - h.drawTimes[i]);
    for (const interval of intervals.slice(12)) assert.ok(Math.abs(interval - 1000 / expected) < 1e-8, `${hz} Hz: ${interval} ms`);
    assert.ok(Math.abs(h.drawTimes.length / 2 - expected) <= 1, `${hz} Hz`);
    const prior = h.writes.length;
    h.move(999, 100);
    for (let i = 0; i < 5; i++) h.step(1000 / hz);
    assert.equal(h.writes.length - prior, 5, `${hz} Hz cursor follows every callback`);
  }
});

test("the 2D fallback uses evenly spaced 30 FPS draws on common displays", () => {
  for (const hz of [60, 90, 120]) {
    const h = harness({ webgl: false });
    h.activate(); h.idle();
    // Half a second covers startup calibration and steady draws at each rate.
    for (let i = 0; i < hz / 2; i++) h.step(1000 / hz);
    assert.equal(h.drawTimes.length, 15, `${hz} Hz`);
    for (let i = 1; i < h.drawTimes.length; i++) {
      assert.ok(Math.abs(h.drawTimes[i] - h.drawTimes[i - 1] - 1000 / 30) < 1e-8);
    }
  }
});

test("normal 90 Hz jitter and a single missed callback do not trigger quality changes or bursts", () => {
  const h = harness();
  h.activate(); h.idle();
  for (let i = 0; i < 270; i++) h.step(1000 / 90 + (i % 2 ? 0.6 : -0.6));
  assert.equal(h.children[0].width, 810);
  assert.equal(h.drawTimes.length, 270, "ordinary jitter should not skip a draw, even during calibration");
  const count = h.drawTimes.length;
  h.step(1000 / 90 * 3);
  assert.equal(h.drawTimes.length, count + 1);
  for (let i = 0; i < 180; i++) h.step(1000 / 90);
  assert.equal(h.children[0].width, 810);
});

test("sustained variable refresh uses the 60 FPS ceiling until three stable windows return", () => {
  const h = harness();
  h.activate(); h.idle();
  for (let i = 0; i < 180; i++) h.step(1000 / 90);
  const vary = count => {
    for (let i = 0; i < count; i++) h.step(i % 2 ? 14 : 10.2);
  };
  vary(300);
  const before = h.drawTimes.length;
  vary(100);
  const draws = h.drawTimes.slice(before);
  assert.ok(draws.length > 0 && draws.length <= 73, "unstable refresh is capped at 60 FPS");
  for (let i = 1; i < draws.length; i++) {
    assert.ok(draws[i] - draws[i - 1] >= 1000 / 60 - 0.35, "no short catch-up interval");
  }
  assert.equal(h.children[0].width, 810, "variable refresh alone keeps full render resolution");

  let count = h.drawTimes.length;
  for (let i = 0; i < 90; i++) h.step(1000 / 90);
  assert.ok(h.drawTimes.length - count <= 46, "one quiet window does not restore the 90 FPS ceiling");
  for (let i = 0; i < 360; i++) h.step(1000 / 90);
  count = h.drawTimes.length;
  for (let i = 0; i < 90; i++) h.step(1000 / 90);
  assert.equal(h.drawTimes.length - count, 90, "steady cadence restores 90 FPS");
});

test("a confirmed change between stable refresh rates keeps the high draw ceiling", () => {
  const h = harness();
  h.activate(); h.idle();
  for (let i = 0; i < 180; i++) h.step(1000 / 90);
  for (let i = 0; i < 540; i++) h.step(1000 / 180);
  const before = h.drawTimes.length;
  for (let i = 0; i < 180; i++) h.step(1000 / 180);
  assert.equal(h.drawTimes.length - before, 90, "a steady 180 Hz mode uses the 90 FPS divisor");
  assert.equal(h.children[0].width, 810);
});

test("sustained missed callbacks lower resolution first, then select the lower draw ceiling", () => {
  const h = harness();
  h.activate(); h.idle();
  const stress = iterations => {
    for (let i = 0; i < iterations; i++) h.step(1000 / 90 * (i % 5 === 0 ? 2 : 1));
  };
  stress(85);
  assert.equal(h.children[0].width, 810, "one pressure window is insufficient");
  stress(90);
  assert.equal(h.children[0].width, 648, "resolution drops before cadence");
  stress(160);
  assert.equal(h.children[0].width, 527, "second resolution tier");
  stress(160);
  const before = h.drawTimes.length;
  for (let i = 0; i < 90; i++) h.step(1000 / 90);
  assert.ok(Math.abs(h.drawTimes.length - before - 45) <= 1, "lower ceiling uses the even 45 Hz divisor on 90 Hz");
  assert.equal(h.children[0].width, 527, "quality does not oscillate in the same visible episode");
  h.reset(); h.activate();
  assert.equal(h.children[0].width, 810, "new visible episode restores full resolution");
});

test("shell generation is deterministic with varied radii, brightness and depth", () => {
  const a = harness(), b = harness();
  a.activate(); a.idle(); b.activate(); b.idle();
  assert.deepEqual(a.uploads[0], b.uploads[0]);
  const p = a.uploads[0];
  let minR = Infinity, maxR = 0, minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < p.length; i += 5) {
    const radius = Math.hypot(p[i], p[i + 1], p[i + 2]);
    minR = Math.min(minR, radius); maxR = Math.max(maxR, radius);
    minZ = Math.min(minZ, p[i + 2]); maxZ = Math.max(maxZ, p[i + 2]);
  }
  assert.ok(minR > 0.70 && maxR < 1.19 && maxR - minR > 0.3);
  assert.ok(minZ < -0.8 && maxZ > 0.8);
});

test("shader failure uses the rotating and rate-limited 2D fallback", () => {
  const h = harness({ shaderFailure: true });
  h.activate(); h.idle();
  assert.equal(h.children.length, 1);
  h.step(16);
  const first = structuredClone(h.children[0].projected);
  assert.ok(first.length > 0);
  h.step(8);
  assert.deepEqual(h.children[0].projected, first);
  h.step(40);
  assert.notDeepEqual(h.children[0].projected, first);
});

test("lost WebGL context switches to the projected fallback", () => {
  const h = harness();
  h.activate(); h.idle();
  const old = h.children[0];
  const event = new Event("webglcontextlost", { cancelable: true });
  old.dispatchEvent(event);
  assert.equal(event.defaultPrevented, true);
  assert.notEqual(h.children[0], old);
  assert.equal(h.children.length, 1);
  h.step(16);
  assert.ok(h.children[0].projected.length > 0);
});

test("context loss after hiding defers fallback allocation until the gate is visible", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  const old = h.children[0];
  h.document.hidden = true;
  h.document.dispatchEvent(new Event("visibilitychange"));
  old.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
  assert.equal(h.canvases.length, 1, "hidden gate does not allocate a fallback canvas");
  assert.equal(h.frames.size, 0);
  assert.equal(h.idles.size, 0);
  h.document.hidden = false;
  h.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(h.idles.size, 1, "fallback initialization is deferred to idle");
  h.idle(); h.step(16);
  assert.notEqual(h.children[0], old);
  assert.ok(h.children[0].projected.length > 0);
  assert.equal(h.uploads.length, 1, "lost WebGL context is not retried");
});

test("visibility, reveal, pagehide, and pending initialization are stopped and resumed", () => {
  const h = harness();
  h.activate();
  assert.equal(h.idles.size, 1);
  h.reset();
  assert.equal(h.idles.size, 0);
  h.activate(); h.idle(); h.move(900, 50); h.step(16);
  h.document.hidden = true;
  h.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(h.frames.size, 0);
  assert.equal(h.writes.at(-1), "");
  h.move(800, 500);
  assert.equal(h.frames.size, 0);
  h.document.hidden = false;
  h.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(h.frames.size, 1);
  h.window.dispatchEvent(new Event("pagehide"));
  assert.equal(h.frames.size, 0);
  h.modal.open = false;
  h.window.dispatchEvent(new Event("pageshow"));
  assert.equal(h.frames.size, 0);
  h.modal.open = true;
  h.window.dispatchEvent(new Event("pageshow"));
  assert.equal(h.frames.size, 1);
  assert.equal(h.uploads.length, 1, "resources reused");
});

test("split resizing bounds canvas resolution and keeps the offset centered", () => {
  const h = harness();
  h.activate(); h.idle(); h.move(900, 500); h.step(1000);
  h.window.innerWidth = 1200;
  h.window.innerHeight = 360;
  h.window.dispatchEvent(new Event("resize"));
  assert.equal(h.children[0].width, 486);
  h.window.innerWidth = 4000;
  h.window.innerHeight = 4000;
  h.window.dispatchEvent(new Event("resize"));
  assert.equal(h.children[0].width, 1024);
  h.reset();
  assert.equal(h.frames.size, 0);
});

test("touch input does not move the globe", () => {
  const h = harness();
  h.activate();
  h.move(10, 10, "touch");
  assert.equal(h.frames.size, 0);
  assert.equal(h.writes.length, 0);
});

test("rotation and pointer smoothing continue when reduced motion starts enabled or changes", () => {
  for (const reducedMotion of [false, true]) {
    const h = harness({ reducedMotion });
    h.activate(); h.idle(); h.step(16); h.step(16);
    assert.ok(h.draws[1][0] > h.draws[0][0], "rotation advances");
    h.move(1000, 300); h.step(16);
    const first = h.position()[0];
    assert.ok(first > 0 && first < 10, "pointer displacement eases rather than snapping");
    h.preference.matches = !reducedMotion;
    h.preference.dispatchEvent(new Event("change"));
    h.step(16);
    assert.ok(h.position()[0] > first && h.position()[0] < 20, "preference changes preserve smoothing");
    const angle = h.draws.at(-1)[0];
    h.step(16);
    assert.ok(h.draws.at(-1)[0] > angle, "rotation continues after preference changes");
    assert.equal(h.frames.size, 1);
    h.reset();
    assert.equal(h.frames.size, 0);
    assert.equal(h.writes.at(-1), "");
  }
});

function lastWeights(h) {
  return h.interactions.at(-1)?.strokeWeights ?? [0, 0, 0];
}

test("palette changes update globe and ambient uniforms without rebuilding particles", () => {
  const h = harness();
  h.activate();
  h.idle();
  h.step(16);
  const canvasCount = h.canvases.length;
  const uploads = h.uploads.length;
  h.setPalette("#123456", "#abcdef");
  h.step(16);
  const uniforms = h.interactions.at(-1);
  assert.deepEqual(uniforms.particleColor, [0x12 / 255, 0x34 / 255, 0x56 / 255]);
  assert.deepEqual(uniforms.ambientColor, [0xab / 255, 0xcd / 255, 0xef / 255]);
  assert.equal(h.canvases.length, canvasCount);
  assert.equal(h.uploads.length, uploads);
  h.setPalette("url(bad)", "#ffffff");
  h.step(16);
  assert.deepEqual(h.interactions.at(-1).particleColor, uniforms.particleColor);
});

function strongestStroke(h) {
  return Math.max(...lastWeights(h).map(Math.abs));
}

test("fast cursor sweeps produce bounded local strokes and stronger scatter than slow moves", () => {
  function sweep(duration) {
    const h = harness();
    h.activate(); h.idle(); h.step(16);
    h.move(470, 300);
    h.step(16);
    h.step(duration);
    h.move(530, 300);
    h.step(16);
    return h;
  }
  const fast = sweep(8), slow = sweep(80);
  assert.ok(strongestStroke(fast) > strongestStroke(slow), "speed increases strength");
  for (const weight of lastWeights(fast)) assert.ok(Math.abs(weight) <= 1);
  const stroke = fast.interactions.at(-1).stroke0;
  assert.ok(stroke, "the latest sweep is uploaded");
  assert.ok(Math.min(stroke[0], stroke[2]) < 0 && Math.max(stroke[0], stroke[2]) > 0,
    "the sweep spans the center even when samples skip over it");
  assert.ok(Math.abs(stroke[1]) < 0.01 && Math.abs(stroke[3]) < 0.01, "screen Y is centered");
  assert.match(fast.shaders[0], /point - \(stroke\.xy \+ path \* along\)/,
    "the vertex shader measures distance to the swept segment");
});

test("a slow sweep with small pointer jitter stays gentle and changes smoothly", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  h.move(450, 300); h.step(16);
  const totals = [];
  for (let i = 1; i <= 60; i++) {
    h.move(450 + i * 0.8, 300 + (i % 2 ? 0.5 : -0.5));
    h.step(16);
    totals.push(lastWeights(h).reduce((sum, weight) => sum + Math.abs(weight), 0));
  }
  assert.ok(Math.max(...totals) > 0.02, 'slow movement still displaces nearby particles');
  assert.ok(Math.max(...totals) < 0.22, 'small movements never inject fixed-strength flick pulses');
  assert.ok(totals.every((total, index) => index === 0 || Math.abs(total - totals[index - 1]) < 0.12),
    'small motion and direction jitter do not create abrupt strength changes');
  h.step(700);
  assert.equal(strongestStroke(h), 0);
});

test("scatter decays completely, uses bounded history, and never reallocates the particle buffer", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  for (let i = 0; i < 10; i++) {
    h.move(i % 2 ? 650 : 350, 300 + i * 3);
    h.step(16);
  }
  assert.equal(lastWeights(h).length, 3, "history is capped at three strokes");
  assert.ok(strongestStroke(h) > 0);
  for (const weight of lastWeights(h)) assert.ok(Math.abs(weight) <= 1);
  h.step(120);
  assert.ok(strongestStroke(h) < 1, "the impulse decays over time");
  h.step(700);
  assert.equal(strongestStroke(h), 0, "all strokes settle back into the shell");
  assert.equal(h.uploads.length, 1, "the static particle buffer is uploaded once");
});

test("preference changes preserve scatter while hidden or revealed gates clear it", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  h.move(400, 300); h.step(16);
  h.move(600, 300); h.step(16);
  assert.ok(strongestStroke(h) > 0);
  h.preference.matches = true;
  h.preference.dispatchEvent(new Event("change"));
  h.step(16);
  assert.ok(strongestStroke(h) > 0, "preference changes preserve active impulses");
  h.move(400, 300); h.step(16);
  h.move(600, 300); h.step(16);
  assert.ok(strongestStroke(h) > 0, "pointer movement still creates scatter");
  h.preference.matches = false;
  h.preference.dispatchEvent(new Event("change"));
  h.step(16);
  assert.ok(strongestStroke(h) > 0, "changing the preference preserves the current gesture");
  h.move(400, 300); h.step(16);
  h.move(600, 300); h.step(16);
  h.document.hidden = true;
  h.document.dispatchEvent(new Event("visibilitychange"));
  h.document.hidden = false;
  h.document.dispatchEvent(new Event("visibilitychange"));
  h.step(16);
  assert.equal(strongestStroke(h), 0, "hidden-gate impulses do not survive resume");
  h.move(400, 300); h.step(16);
  h.move(600, 300); h.step(16);
  h.reset(); h.activate(); h.step(16);
  assert.equal(strongestStroke(h), 0, "revealing and covering clears the old gesture");
});

test("stroke coordinates follow the projected globe center after a split resize", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  h.window.innerWidth = 1200;
  h.window.innerHeight = 360;
  h.window.dispatchEvent(new Event("resize"));
  h.step(16);
  h.move(570, 160); h.step(16);
  h.move(630, 200); h.step(16);
  const [offsetX, offsetY] = h.position();
  const stroke = h.interactions.at(-1).stroke0;
  const globeWidth = 360 * 0.9;
  assert.ok(Math.abs(stroke[2] - (630 - 600 - offsetX) * 2 / globeWidth) < 1e-6);
  assert.ok(Math.abs(stroke[3] - (180 + offsetY - 200) * 2 / globeWidth) < 1e-6,
    "the projected Y coordinate is upward");
});

test("2D fallback scatters nearby points within bounds and returns to the rotating shell", () => {
  const moving = harness({ webgl: false, captureAllPoints: true });
  const resting = harness({ webgl: false, captureAllPoints: true });
  for (const h of [moving, resting]) { h.activate(); h.idle(); h.step(40); }
  moving.move(450, 280);
  for (const h of [moving, resting]) h.step(40);
  moving.move(550, 280);
  for (const h of [moving, resting]) h.step(40);
  const actual = moving.children[0].projected;
  const baseline = resting.children[0].projected;
  assert.equal(actual.length, 12000);
  assert.ok(actual.every(point => point[2] >= 1.6), 'fallback dots keep a visible subpixel footprint');
  assert.ok(actual.some(([x, y]) => x % 1 !== 0 && y % 1 !== 0), 'fallback geometry retains fractional positions for antialiasing');
  let changed = 0, maximum = 0;
  for (let i = 0; i < actual.length; i++) {
    const distance = Math.hypot(actual[i][0] - baseline[i][0], actual[i][1] - baseline[i][1]);
    if (distance > 0.01) changed++;
    maximum = Math.max(maximum, distance);
  }
  assert.ok(changed > 0 && changed < actual.length, "scatter is spatially local");
  assert.ok(maximum <= moving.children[0].width * 0.07 + 0.01, "displacement is bounded");
  for (const h of [moving, resting]) h.step(700);
  assert.deepEqual(moving.children[0].projected, resting.children[0].projected,
    "the original rotating projection is restored after recovery");
});

test("first and stale pointer samples seed a gesture without creating scatter", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  h.move(450, 280); h.step(16);
  assert.equal(strongestStroke(h), 0, "entering the gate does not create an impulse");
  h.step(150);
  h.move(550, 280); h.step(16);
  assert.equal(strongestStroke(h), 0, "a stale sample cannot sweep across the globe");
  h.move(580, 280); h.step(16);
  assert.ok(strongestStroke(h) > 0, "a fresh movement creates an impulse");
});

test("a rapid continuous flick retains its early path through several frames", () => {
  const h = harness();
  h.activate(); h.idle(); h.step(16);
  h.move(400, 300); h.step(12);
  for (const x of [440, 480, 520, 560]) {
    h.move(x, 300); h.step(12);
  }
  const uniforms = h.interactions.at(-1);
  const paths = [uniforms.stroke0, uniforms.stroke1, uniforms.stroke2];
  assert.ok(paths.some((path, index) => path && Math.abs(lastWeights(h)[index]) > 0 &&
    Math.min(path[0], path[2]) < -0.30), "the initial path survives beyond three drawn frames");
  assert.ok(strongestStroke(h) > 0.4, "the continuing flick stays strong");
});

test("2D distance filtering preserves long swept paths and skips distant strokes", () => {
  function compare(start, end) {
    const moving = harness({ webgl: false, captureAllPoints: true });
    const resting = harness({ webgl: false, captureAllPoints: true });
    for (const h of [moving, resting]) { h.activate(); h.idle(); h.step(40); }
    moving.move(...start);
    for (const h of [moving, resting]) h.step(40);
    moving.move(...end);
    for (const h of [moving, resting]) h.step(40);
    const actual = moving.children[0].projected, baseline = resting.children[0].projected;
    return actual.some((point, index) => Math.hypot(point[0] - baseline[index][0], point[1] - baseline[index][1]) > 0.01);
  }
  assert.equal(compare([250, 300], [750, 300]), true, "a path crossing the sphere scatters points");
  assert.equal(compare([900, 40], [950, 40]), false, "a distant path leaves the shell unchanged");
});
