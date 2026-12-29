import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../content/glow.js", import.meta.url), "utf8");

function harness({ webgl = true, shaderFailure = false } = {}) {
  const modal = new EventTarget();
  modal.open = true;
  const document = new EventTarget();
  document.hidden = false;
  const window = new EventTarget();
  Object.assign(window, { innerWidth: 1000, innerHeight: 600, devicePixelRatio: 2 });
  const preference = new EventTarget();
  preference.matches = false;
  window.matchMedia = () => preference;
  const frames = new Map(), idles = new Map(), writes = [], canvases = [], draws = [], drawTimes = [], uploads = [], shaders = [];
  let time = 0, id = 0;
  const children = [];
  const glow = {
    style: { set transform(value) { writes.push(value); } },
    getBoundingClientRect: () => ({ width: Math.min(window.innerWidth, window.innerHeight) * 0.9 }),
    append(canvas) { children.push(canvas); },
  };

  function fakeGL() {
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
      uniform4f: (_, cy, sy, cx, sx) => draws.push([Math.atan2(sy, cy), Math.atan2(sx, cx)]),
      drawArrays: (_, start, count) => {
        assert.deepEqual([start, count], [0, 12000]);
        drawTimes.push(time);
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
      rect(x, y, w, h) { if (points.length < 50) points.push([x, y, w, h]); },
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
  const { activate, reset } = context.AntiScrollGlow.mount(modal, glow);
  return {
    modal, document, window, preference, frames, idles, writes, canvases, children, draws, drawTimes, uploads, shaders, activate, reset,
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
    for (let i = 0; i < 1000; i++) h.move(999, 100);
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
  assert.match(h.shaders[1], /gl_PointCoord/);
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
    for (let i = 0; i < hz; i++) h.step(1000 / hz);
    assert.equal(h.drawTimes.length, 30, `${hz} Hz`);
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
  assert.ok(minR > 0.63 && maxR < 1.13 && maxR - minR > 0.3);
  assert.ok(minZ < -0.8 && maxZ > 0.8);
});

test("2D fallback projects the shell at changing angles and limits draw frequency", () => {
  for (const options of [{ webgl: false }, { shaderFailure: true }]) {
    const h = harness(options);
    h.activate(); h.idle();
    assert.equal(h.children.length, 1);
    h.step(16);
    const first = structuredClone(h.children[0].projected);
    assert.ok(first.length > 0);
    h.step(8);
    assert.deepEqual(h.children[0].projected, first);
    h.step(40);
    assert.notDeepEqual(h.children[0].projected, first);
  }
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

test("reduced motion freezes autonomous rotation and responds to pointer without easing", () => {
  const h = harness();
  h.preference.matches = true;
  h.preference.dispatchEvent(new Event("change"));
  h.activate(); h.idle(); h.step(16);
  assert.equal(h.draws.length, 1);
  assert.equal(h.frames.size, 0);
  h.move(1000, 300); h.step(16);
  assert.ok(h.position()[0] > 30);
  assert.equal(h.frames.size, 0);
  assert.equal(h.draws.length, 1);
  h.window.innerWidth = 600;
  h.window.dispatchEvent(new Event("resize"));
  h.step(16);
  assert.equal(h.draws.length, 2);
  assert.deepEqual(h.draws[0], h.draws[1], "resize preserves the static angle");
  h.preference.matches = false;
  h.preference.dispatchEvent(new Event("change"));
  h.step(16); h.step(16);
  assert.equal(h.frames.size, 1);
  assert.ok(h.draws.at(-1)[0] > h.draws[0][0]);
  h.preference.matches = true;
  h.preference.dispatchEvent(new Event("change"));
  h.step(16);
  assert.equal(h.frames.size, 0);
});
