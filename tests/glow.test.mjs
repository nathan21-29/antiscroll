import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../content/glow.js', import.meta.url), 'utf8');

function createGlowHarness() {
  const modal = new EventTarget();
  modal.open = true;
  const document = new EventTarget();
  document.hidden = false;
  const window = new EventTarget();
  window.innerWidth = 1000;
  window.innerHeight = 600;
  const preference = new EventTarget();
  preference.matches = false;
  const frames = new Map();
  const idleCallbacks = new Map();
  const writes = [];
  const classes = new Set();
  const layers = [];
  const glow = {
    style: { set transform(value) { writes.push(value); } },
    classList: { add: value => classes.add(value), remove: value => classes.delete(value) },
    append: layer => layers.push(layer),
  };
  document.createElement = tag => {
    assert.equal(tag, 'canvas');
    const canvas = {};
    canvas.getContext = () => ({
      createImageData: (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
      putImageData: image => { canvas.image = image; },
    });
    return canvas;
  };
  let time = 0;
  let nextId = 0;
  const context = vm.createContext({
    document, window,
    matchMedia: () => preference,
    performance: { now: () => time },
    requestAnimationFrame(callback) {
      const id = ++nextId;
      frames.set(id, callback);
      return id;
    },
    cancelAnimationFrame(id) { frames.delete(id); },
    requestIdleCallback(callback) {
      const id = ++nextId;
      idleCallbacks.set(id, callback);
      return id;
    },
    cancelIdleCallback(id) { idleCallbacks.delete(id); },
  });
  vm.runInContext(source, context);
  const { activate, reset } = context.AntiScrollGlow.mount(modal, glow);

  return {
    modal, document, window, preference, frames, writes, classes, layers, idleCallbacks, activate, reset,
    runIdle() {
      const scheduled = [...idleCallbacks.values()];
      idleCallbacks.clear();
      for (const callback of scheduled) callback();
    },
    move(x, y, pointerType = 'mouse') {
      modal.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: x, clientY: y, pointerType }));
    },
    step(milliseconds) {
      time += milliseconds;
      const scheduled = [...frames.values()];
      frames.clear();
      for (const callback of scheduled) callback(time);
    },
    position() {
      const match = /^translate3d\(([\d.e+-]+)px, ([\d.e+-]+)px, 0\)/.exec(writes.at(-1));
      assert.ok(match, 'a transform has been rendered');
      return match.slice(1).map(Number);
    },
  };
}

test('the smoothing curve is consistent across real-time frame intervals through 1000 Hz', () => {
  for (const refreshRate of [60, 120, 240, 500, 1000]) {
    const glow = createGlowHarness();
    glow.move(900, 100);
    for (let frame = 0; frame < refreshRate / 10; frame++) glow.step(1000 / refreshRate);
    const [x, y] = glow.position();
    const blend = 1 - Math.exp(-100 / 85);
    assert.ok(Math.abs(x - (500 + 400 * blend)) < 1e-8, `${refreshRate} Hz x`);
    assert.ok(Math.abs(y - (300 - 200 * blend)) < 1e-8, `${refreshRate} Hz y`);
    assert.equal(glow.writes.length, refreshRate / 10);
  }
});

test('the globe rasterizes two distinct peach particle textures once and reuses them', () => {
  const glow = createGlowHarness();
  glow.activate();
  assert.equal(glow.classes.has('particle-running'), true);
  assert.equal(glow.idleCallbacks.size, 1);
  glow.runIdle();
  assert.equal(glow.layers.length, 1);
  glow.runIdle();
  assert.equal(glow.layers.length, 2);
  assert.equal(glow.idleCallbacks.size, 0);
  assert.equal(glow.frames.size, 0, 'rotation is entirely CSS-driven');

  for (const { image } of glow.layers) {
    assert.equal(image.width, 640);
    assert.equal(image.height, 640);
    let lit = 0;
    let bright = 0;
    for (let i = 0; i < image.data.length; i += 4) {
      if (image.data[i + 3] === 0) continue;
      lit++;
      if (image.data[i + 3] >= 100) bright++;
      assert.equal(image.data[i], 240);
      assert.equal(image.data[i + 1], 211);
      assert.equal(image.data[i + 2], 201);
    }
    assert.ok(lit > 10000 && lit < 60000, 'particles have ample negative space');
    assert.ok(bright > 100, 'the filament includes bright particles');
  }
  assert.notDeepEqual(glow.layers[0].image.data, glow.layers[1].image.data);

  glow.reset();
  assert.equal(glow.classes.has('particle-running'), false);
  glow.activate();
  assert.equal(glow.idleCallbacks.size, 0);
  assert.equal(glow.layers.length, 2);
});

test('particle rasterization waits for the visible gate and resumes after interruption', () => {
  const glow = createGlowHarness();
  glow.activate();
  glow.runIdle();
  assert.equal(glow.layers.length, 1);
  glow.document.hidden = true;
  glow.document.dispatchEvent(new Event('visibilitychange'));
  assert.equal(glow.classes.has('particle-running'), false);
  assert.equal(glow.idleCallbacks.size, 0);
  glow.document.hidden = false;
  glow.document.dispatchEvent(new Event('visibilitychange'));
  glow.runIdle();
  assert.equal(glow.layers.length, 2);
  glow.window.dispatchEvent(new Event('pagehide'));
  assert.equal(glow.classes.has('particle-running'), false);
});

test('high-rate pointer bursts use the latest position, one outstanding frame and no idle loop', () => {
  const glow = createGlowHarness();
  for (let i = 0; i < 1000; i++) glow.move(i, 25);
  assert.equal(glow.writes.length, 0);
  assert.equal(glow.frames.size, 1);
  glow.step(1);
  assert.equal(glow.writes.length, 1);
  assert.ok(glow.position()[0] > 500 && glow.position()[0] < 999);
  for (let i = 0; i < 1000; i++) glow.step(1);
  assert.deepEqual(glow.position(), [999, 25]);
  assert.equal(glow.frames.size, 0);
  const writes = glow.writes.length;
  glow.move(999, 25);
  glow.step(200);
  assert.equal(glow.writes.length, writes);
  glow.move(10, 20);
  assert.equal(glow.frames.size, 1, 'motion resumes after settling');
});

test('reveal, hidden documents and pagehide cancel pending frames', () => {
  const glow = createGlowHarness();
  glow.move(50, 60);
  glow.step(16);
  glow.reset();
  assert.equal(glow.frames.size, 0);
  assert.equal(glow.writes.at(-1), '');

  glow.modal.open = false;
  glow.move(80, 90);
  assert.equal(glow.frames.size, 0);
  glow.modal.open = true;
  glow.move(80, 90, 'touch');
  assert.equal(glow.frames.size, 0);

  glow.move(80, 90);
  glow.document.hidden = true;
  glow.document.dispatchEvent(new Event('visibilitychange'));
  glow.move(80, 90);
  assert.equal(glow.frames.size, 0);
  glow.document.hidden = false;

  glow.move(80, 90);
  assert.equal(glow.frames.size, 1);
  glow.window.dispatchEvent(new Event('pagehide'));
  assert.equal(glow.frames.size, 0);
  assert.equal(glow.writes.at(-1), '');
});

test('split-pane resize preserves and bounds the cursor without stopping CSS rotation', () => {
  const glow = createGlowHarness();
  glow.activate();
  glow.move(900, 500);
  for (let i = 0; i < 1000 && glow.frames.size; i++) glow.step(16);
  assert.deepEqual(glow.position(), [900, 500]);
  glow.window.innerWidth = 500;
  glow.window.dispatchEvent(new Event('resize'));
  assert.deepEqual(glow.position(), [500, 500]);
  glow.window.innerHeight = 300;
  glow.window.dispatchEvent(new Event('resize'));
  assert.deepEqual(glow.position(), [500, 300]);
  assert.equal(glow.classes.has('particle-running'), true);
  assert.equal(glow.frames.size, 0);
  glow.move(100, 70);
  glow.window.innerWidth = 400;
  glow.window.dispatchEvent(new Event('resize'));
  assert.equal(glow.frames.size, 1, 'ongoing smoothing survives resize');
  for (let i = 0; i < 1000 && glow.frames.size; i++) glow.step(16);
  assert.deepEqual(glow.position(), [100, 70]);
});

test('the requested cursor tracking works when the browser prefers reduced motion', () => {
  const glow = createGlowHarness();
  glow.preference.matches = true;
  glow.move(80, 90);
  assert.equal(glow.frames.size, 1);
  glow.step(16);
  assert.ok(glow.position()[0] < 500);
  glow.preference.dispatchEvent(new Event('change'));
  assert.equal(glow.frames.size, 1);
  for (let frame = 0; frame < 100 && glow.frames.size; frame++) glow.step(16);
  assert.equal(glow.frames.size, 0);
  assert.deepEqual(glow.position(), [80, 90]);
});
