import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, '..');
const tempRoot = path.join(repoRoot, 'tmp');
const zenPath = process.env.ZEN_BINARY ?? 'C:\\Program Files\\Zen Browser\\zen.exe';
await mkdir(tempRoot, { recursive: true });
const profileRoot = await mkdtemp(path.join(tempRoot, 'zen-smoke-'));
const profilePath = path.join(profileRoot, 'profile');
const fixtureExtensionPath = path.join(profileRoot, 'fixture-extension');
const authorizationExtensionPath = path.join(profileRoot, 'authorization-extension');
const mediaObserverPath = path.join(profileRoot, 'media-observer');
const slowBodyMs = 1200;
const reducedMotion = process.env.ANTISCROLL_REDUCED_MOTION !== '0';
const globeOnly = process.env.ANTISCROLL_GLOBE_ONLY === '1';
const globe1440p = process.env.ANTISCROLL_GLOBE_1440P === '1';
const canvasFallback = process.env.ANTISCROLL_CANVAS_FALLBACK === '1';
const particleCanvas = "document.querySelector('#antiscroll-gate').shadowRoot.querySelector('.particle-globe-layer')";
let browserProcess;
let socket;
let server;
let stderr = '';
let nextCommandId = 1;
const pendingCommands = new Map();

// Runs only in the copied extension options page. Firefox's BiDi implementation
// cannot evaluate moz-extension pages directly, so results go through the
// disposable extension's local storage and bootstrap bridge.
function optionsFixture() {
  const byId = id => document.getElementById(id);
  const wait = async predicate => {
    const deadline = Date.now() + 5000;
    while (!predicate() && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 25));
    if (!predicate()) throw new Error('options form did not reach its expected state');
  };
  const expect = (condition, message) => { if (!condition) throw new Error(message); };
  const rect = element => {
    const { x, y, width, height } = element.getBoundingClientRect();
    return { x, y, width, height };
  };
  const contrast = element => {
    const color = value => (value.match(/[\d.]+/g) ?? []).map(Number);
    const foreground = color(getComputedStyle(element).color);
    let background;
    for (let node = element; node; node = node.parentElement) {
      const value = color(getComputedStyle(node).backgroundColor);
      if (value.length === 3 || value[3] === 1) { background = value; break; }
    }
    expect(background && foreground.length >= 3, 'contrast colors unavailable');
    const luminance = rgb => {
      const linear = rgb.slice(0, 3).map(channel => {
        const value = channel / 255;
        return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
      });
      return .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
    };
    const values = [luminance(foreground), luminance(background)].sort((a, b) => a - b);
    return (values[1] + .05) / (values[0] + .05);
  };
  const snapshot = () => {
    const sidebar = rect(document.querySelector('.sidebar'));
    const content = rect(document.querySelector('.content'));
    const links = [...document.querySelectorAll('.section-nav a')];
    expect(links.length === 10, 'expected ten section links');
    expect(links.every(link => byId(link.hash.slice(1)) && link.textContent.trim()), 'section links must target named sections');
    expect(links.filter(link => link.getAttribute('aria-current') === 'location').length === 1, 'one section must be current');
    const current = links.find(link => link.getAttribute('aria-current') === 'location');
    const activeId = current.hash.slice(1);
    expect(byId('page-title').textContent.trim() === current.textContent.trim(), 'page title must match current category');
    for (const link of links) {
      const section = byId(link.hash.slice(1));
      expect(Boolean(section.getClientRects().length) === (section.id === activeId), 'only the current category may be visible');
    }
    const fields = ['graceSeconds', 'waitSeconds', 'wordCount', 'browseSeconds', 'diagnostics'].map(id => {
      const field = byId(id);
      expect(field.labels?.length === 1 && field.labels[0].textContent.trim(), id + ' needs an accessible label');
      const bounds = rect(field);
      const visible = field.closest('section').id === activeId;
      expect((bounds.width > 0 && bounds.height > 0) === visible, id + ' visibility does not match category');
      if (visible) expect(bounds.x >= -1 && bounds.x + bounds.width <= innerWidth + 1, id + ' extends beyond the viewport');
      return { id, bounds };
    });
    if (activeId === 'browsing-override') {
      const boxes = fields.filter(field => ['waitSeconds', 'wordCount', 'browseSeconds'].includes(field.id));
      const first = boxes[0].bounds;
      for (const { id, bounds } of boxes) {
        expect(Math.abs(bounds.x - first.x) <= 1 &&
          Math.abs(bounds.width - first.width) <= 1, id + ' is not aligned with the other input boxes');
      }
    }
    expect(document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1, 'horizontal page overflow');
    const contentElement = document.querySelector('.content');
    expect(contentElement.scrollWidth <= contentElement.clientWidth + 1, 'horizontal content overflow');
    expect(document.querySelector('button[type=submit]')?.textContent.trim() === 'Save settings', 'save action missing');
    const aboutSelected = activeId === 'about-section';
    const profileSelected = activeId === 'profile-section';
    expect(Boolean(byId('settings-actions').getClientRects().length) === !(aboutSelected || profileSelected), 'save action visibility does not match category');
    if (aboutSelected) {
      expect(byId('about-version').textContent === `Version ${browser.runtime.getManifest().version}`, 'wrong installed version');
      expect(!byId('durationHelp').getClientRects().length, 'duration help is visible on About');
    }
    if (profileSelected) {
      expect(!byId('durationHelp').getClientRects().length, 'duration help is visible on Import & export');
      expect(byId('profile-file').labels?.length === 1, 'profile file input needs an accessible label');
      const pane = byId('settings-pane');
      expect(pane.scrollWidth <= pane.clientWidth + 1, 'profile pane has horizontal overflow');
      for (const id of ['profile-file', 'profile-import', 'profile-export']) {
        const bounds = rect(byId(id));
        expect(bounds.width > 0 && bounds.x >= -1 && bounds.x + bounds.width <= innerWidth + 1, id + ' extends beyond the viewport');
      }
    }
    expect(byId('status').getAttribute('role') === 'status', 'status is not announced');
    const contrasts = [...document.querySelectorAll('h1, .setting-copy p, .setting-copy label, .section-nav a, button[type=submit]')]
      .map(contrast);
    const forcedColors = matchMedia('(forced-colors: active)').matches;
    if (!forcedColors) expect(contrasts.every(value => value >= 4.5), 'text contrast below 4.5: ' + Math.min(...contrasts));
    const fontLoaded = [...document.fonts].some(face => /Montserrat/i.test(face.family) && face.status === 'loaded');
    const canvas = getComputedStyle(document.body).backgroundColor;
    const canvasChannels = (canvas.match(/[\d.]+/g) ?? []).map(Number);
    const darkCanvas = canvasChannels.length >= 3 && canvasChannels.slice(0, 3).every(channel => channel < 80);
    return { width: innerWidth, height: innerHeight, sidebar, content, fields,
      dark: matchMedia('(prefers-color-scheme: dark)').matches,
      forcedColors, fontLoaded, activeId, darkCanvas, minContrast: Math.min(...contrasts), canvas };
  };
  async function run() {
    await wait(() => !byId('controls').disabled);
    const favicon = document.querySelector('link[rel="icon"]');
    expect(favicon?.getAttribute('href') === '../assets/lock.svg', 'settings favicon is missing');
    const icon = new Image();
    icon.src = favicon.href;
    await icon.decode();
    expect(icon.naturalWidth === 64 && icon.naturalHeight === 64, 'lock icon failed to decode');
    const values = ['graceSeconds', 'waitSeconds', 'browseSeconds'].map(id => Number(byId(id).value));
    if (sessionStorage.getItem('smoke-options-stage') === 'reload') {
      expect(JSON.stringify(values) === '[12,4,4]' && byId('wordCount').value === '10' &&
        byId('diagnostics').checked, 'saved settings were not reloaded');
      byId('diagnostics').checked = false;
      byId('settings').requestSubmit();
      await wait(() => byId('status').textContent === 'Settings saved.');
      await browser.storage.local.set({ smokeOptions: { passed: true } });
      return;
    }
    expect(JSON.stringify(values) === '[180,30,300]' && byId('wordCount').value === '15' && !byId('diagnostics').checked, 'wrong default options');
    expect(JSON.stringify(Array.from(byId('wordCount').options, option => Number(option.value))) === '[10,15,25,50,100]', 'wrong word counts');
    browser.storage.onChanged.addListener(async (changes, area) => {
      if (area !== 'local' || !changes.smokeOptionsCommand) return;
      const { id, action, pane } = changes.smokeOptionsCommand.newValue;
      try {
        let result = true;
        if (action === 'snapshot') {
          await document.fonts.ready;
          result = snapshot();
        }
        if (action === 'select') {
          const link = document.querySelectorAll('.section-nav a')[pane];
          expect(link, 'unknown category');
          link.click();
          await wait(() => link.getAttribute('aria-current') === 'location' && !byId(link.hash.slice(1)).hidden);
          document.querySelector('.content').scrollTo(0, 0);
          scrollTo(0, 0);
        }
        if (action === 'navigation') {
          byId('graceSeconds').value = '23';
          for (const link of document.querySelectorAll('.section-nav a')) {
            link.click();
            await new Promise(resolve => setTimeout(resolve, 100));
            expect(location.hash === link.hash, 'section navigation did not update the fragment');
            expect(link.getAttribute('aria-current') === 'location' &&
              document.querySelectorAll('.section-nav [aria-current=location]').length === 1,
              'section navigation did not update the current section');
            expect(byId('page-title').textContent.trim() === link.textContent.trim() &&
              !byId(link.hash.slice(1)).hidden, 'section navigation did not show the matching pane');
            expect(byId('graceSeconds').value === '23', 'section navigation lost an unsaved edit');
          }
          byId('graceSeconds').value = '180';
          document.querySelector('.section-nav a').click();
          await new Promise(resolve => setTimeout(resolve, 100));
          scrollTo(0, 0);
          document.querySelector('.content').scrollTo(0, 0);
        }
        if (action === 'focus') {
          byId('diagnostics').focus();
          result = { focused: document.activeElement === byId('diagnostics'),
            outline: getComputedStyle(byId('diagnostics')).outlineStyle };
        }
        if (action === 'focus-nav') document.querySelector('.section-nav a').focus();
        if (action === 'bottom') {
          byId('settings').requestSubmit();
          await wait(() => byId('status').textContent === 'Settings saved.');
          byId('durationHelp').scrollIntoView({ block: 'nearest' });
          const button = document.querySelector('button[type=submit]');
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
          const buttonBounds = rect(button);
          const statusBounds = rect(byId('status'));
          const helpBounds = rect(byId('durationHelp'));
          const paneBounds = rect(document.querySelector('.settings-pane'));
          expect(helpBounds.y >= paneBounds.y - 1 &&
            helpBounds.y + helpBounds.height <= paneBounds.y + paneBounds.height + 1, 'duration help must be reachable');
          for (const bounds of [buttonBounds, statusBounds]) {
            expect(bounds.y >= -1 && bounds.y + bounds.height <= innerHeight + 1,
              'save action and status must be reachable together');
          }
          result = { buttonBounds, statusBounds };
        }
        if (action === 'clear-status') byId('status').textContent = '';
        if (action === 'checked') result = byId('diagnostics').checked;
        if (action === 'save') {
          const diagnosticsLink = document.querySelector('a[href="#diagnostics-section"]');
          diagnosticsLink.click();
          await wait(() => !byId('diagnostics-section').hidden);
          byId('graceSeconds').value = '0';
          byId('settings').requestSubmit();
          await wait(() => !byId('direct-messages').hidden && document.activeElement === byId('graceSeconds'));
          expect(byId('graceSeconds').getAttribute('aria-invalid') === 'true' &&
            document.activeElement === byId('graceSeconds'), 'invalid duration must be focused and identified');
          byId('graceSeconds').value = '12';
          byId('waitSeconds').value = '4';
          byId('browseSeconds').value = '4';
          byId('wordCount').value = '10';
          byId('frictionEnabled').checked = false;
          byId('diagnostics').checked = true;
          byId('settings').requestSubmit();
          await wait(() => byId('status').textContent === 'Settings saved.');
          sessionStorage.setItem('smoke-options-stage', 'reload');
          location.reload();
          return;
        }
        await browser.storage.local.set({ smokeOptionsReply: { id, result } });
      } catch (error) {
        if (action === 'save') await browser.storage.local.set({ smokeOptions: { passed: false, error: error.message } });
        else await browser.storage.local.set({ smokeOptionsReply: { id, error: error.message } });
      }
    });
    await browser.storage.local.set({ smokeOptions: { ready: true } });
  }
  run().catch(error => browser.storage.local.set({ smokeOptions: { passed: false, error: error.message } }));
}

function command(method, params = {}) {
  const id = nextCommandId++;
  const promise = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingCommands.delete(id);
      reject(new Error(`Timed out waiting for BiDi command ${method}`));
    }, 15_000);
    pendingCommands.set(id, {
      resolve: value => {
        clearTimeout(timer);
        resolve(value);
      },
      reject: error => {
        clearTimeout(timer);
        reject(new Error(`${method}: ${error.message}`));
      },
    });
  });
  socket.send(JSON.stringify({ id, method, params }));
  return promise;
}

async function connectBiDi(port) {
  const deadline = Date.now() + 15_000;
  let lastError;
  while (Date.now() < deadline) {
    const candidate = new WebSocket(`ws://127.0.0.1:${port}/session`);
    try {
      await new Promise((resolve, reject) => {
        candidate.addEventListener('open', resolve, { once: true });
        candidate.addEventListener('error', reject, { once: true });
      });
      return candidate;
    } catch (error) {
      lastError = error;
      candidate.close();
      await delay(100);
    }
  }
  throw new Error(`Zen BiDi did not open: ${lastError?.message ?? 'connection timed out'}\n${stderr.slice(-3000)}`);
}

function evaluate(context, expression) {
  return command('script.evaluate', {
    expression,
    target: { context },
    awaitPromise: false,
  }).then(result => {
    if (result.type === 'exception') {
      throw new Error(`Page evaluation failed: ${result.exceptionDetails?.text ?? 'unknown error'}`);
    }
    return result.result?.value;
  });
}

async function waitForValue(context, expression, predicate, message, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  let value;
  while (Date.now() < deadline) {
    value = await evaluate(context, expression);
    if (predicate(value)) return value;
    await delay(25);
  }
  throw new Error(`${message}: ${JSON.stringify(value)}`);
}

async function readAuthorization(context) {
  const value = await evaluate(context, `JSON.stringify({
    path: location.pathname,
    now: Date.now(),
    visible: document.documentElement?.getAttribute('data-antiscroll-visible') === 'true',
    bodyVisibility: document.body && getComputedStyle(document.body).visibility,
    bodyInert: document.body?.hasAttribute('inert') ?? false,
    firstFrame: document.documentElement?.getAttribute('data-smoke-first-frame')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-first-frame')) : null,
    stored: document.documentElement?.getAttribute('data-smoke-authorization')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-authorization')) : null,
    tabContext: document.documentElement?.getAttribute('data-smoke-tab-context')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-tab-context')) : null,
    draft: document.getElementById('draft')?.value ?? null,
    gateHeading: document.getElementById('antiscroll-gate')?.shadowRoot?.getElementById('gate-heading')?.textContent ?? null,
    gateStatus: document.getElementById('antiscroll-gate')?.shadowRoot?.getElementById('gate-status')?.textContent ?? null,
  })`);
  return JSON.parse(value);
}

async function waitForAuthorization(context, predicate, message, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  let state;
  while (Date.now() < deadline) {
    state = await readAuthorization(context);
    if (predicate(state)) return state;
    await delay(25);
  }
  throw new Error(`${message}: ${JSON.stringify(state)}`);
}

function gateControl(label) {
  return `Array.from(document.querySelector('#antiscroll-gate').shadowRoot.querySelectorAll('button')).find(button => button.textContent === ${JSON.stringify(label)})`;
}

async function clickElement(context, expression) {
  const coordinates = await evaluate(context, `(() => {
    const target = ${expression};
    target.scrollIntoView({block: 'center'});
    const rect = target.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) });
  })()`);
  const point = JSON.parse(coordinates);
  await command('input.performActions', { context, actions: [{
    type: 'pointer', id: 'smoke-mouse', parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', ...point, origin: 'viewport', duration: 0 },
      { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 },
    ],
  }] });
}

async function typeText(context, text) {
  await command('input.performActions', { context, actions: [{
    type: 'key', id: 'smoke-keyboard', actions: Array.from(text).flatMap(value => [
      { type: 'keyDown', value }, { type: 'keyUp', value },
    ]),
  }] });
}

const gateShadow = "document.getElementById('antiscroll-gate').shadowRoot";
const challengeInput = `${gateShadow}.getElementById('antiscroll-typing-input')`;

// Static geometry must be measured after finite entrances, while the globe
// heartbeat and lava continue running. Never wait for those infinite effects.
async function waitForEntrances(context) {
  await waitForValue(context, `(() => {
    const shadow = ${gateShadow};
    const names = new Set(['gate-enter', 'gate-action-enter', 'gate-backdrop-in', 'challenge-enter']);
    return !Array.from(shadow.querySelectorAll('.brand, .gate-intro, .gate-actions, .glow-viewport, .antiscroll-challenge, .challenge-details > *'))
      .some(element => element.getAnimations().some(animation => names.has(animation.animationName) &&
        (animation.pending || animation.playState === 'running')));
  })()`, Boolean, 'gate and challenge entrances did not settle', 2_000);
  const wrappers = JSON.parse(await evaluate(context, `JSON.stringify(Array.from(${gateShadow}.querySelectorAll(
    '.gate-actions, .antiscroll-challenge:not([hidden]):not(.challenge-active), .challenge-details:not([hidden]) > .challenge-actions'),
    element => ({ opacity: getComputedStyle(element).opacity,
      retained: element.getAnimations().some(animation => ['gate-action-enter', 'challenge-enter'].includes(animation.animationName)) })))`));
  assert.ok(wrappers.every(wrapper => wrapper.opacity === '1' && !wrapper.retained),
    'finished action entrances must release their animation layers');
}

async function readTape(context) {
  return JSON.parse(await evaluate(context, `(() => {
    const shadow = ${gateShadow};
    const viewport = shadow.querySelector('.challenge-prompt');
    const track = viewport?.querySelector('.challenge-track');
    const marker = viewport?.querySelector('.challenge-current');
    if (!viewport || !track || !marker) return JSON.stringify(null);
    const box = element => {
      const r = element.getBoundingClientRect();
      return { x: r.x, y: r.y, width: r.width, height: r.height, centerX: r.x + r.width / 2 };
    };
    return JSON.stringify({
      viewport: box(viewport), track: box(track), marker: box(marker),
      pageWidth: document.documentElement.scrollWidth, windowWidth: innerWidth,
      transform: getComputedStyle(track).transform,
      input: shadow.getElementById('antiscroll-typing-input').value,
      focused: shadow.activeElement?.id === 'antiscroll-typing-input',
      letters: track.children.length,
    });
  })()`));
}

async function assertTape(context, expectedText) {
  await waitForEntrances(context);
  await waitForValue(context, `(() => {
    const shadow = ${gateShadow};
    const viewport = shadow.querySelector('.challenge-prompt')?.getBoundingClientRect();
    const marker = shadow.querySelector('.challenge-current')?.getBoundingClientRect();
    return Boolean(viewport && marker &&
      Math.abs(marker.x + marker.width / 2 - viewport.x - viewport.width / 2) < 2);
  })()`, Boolean, 'current letter did not settle at the tape center');
  const tape = await readTape(context);
  assert.ok(tape, 'typing tape and current marker must exist');
  assert.equal(tape.input, expectedText, 'typing draft must survive tape updates');
  assert.equal(tape.pageWidth, tape.windowWidth, 'tape must not overflow the page');
  assert.ok(tape.marker.x >= tape.viewport.x - 1 &&
    tape.marker.x + tape.marker.width <= tape.viewport.x + tape.viewport.width + 1,
    `current letter is outside the tape: ${JSON.stringify(tape)}`);
  assert.ok(tape.marker.y >= tape.viewport.y - 1 &&
    tape.marker.y + tape.marker.height <= tape.viewport.y + tape.viewport.height + 1,
    `current letter wrapped off the tape: ${JSON.stringify(tape)}`);
  return tape;
}

async function prepareTapeMotion(context) {
  await evaluate(context, `(() => {
    const shadow = ${gateShadow};
    const input = shadow.getElementById('antiscroll-typing-input');
    const track = shadow.querySelector('.challenge-track');
    const samples = [new DOMMatrixReadOnly(getComputedStyle(track).transform).m41];
    input.addEventListener('keydown', () => {
      const keyboard = shadow.querySelector('.challenge-keyboard');
      const key = shadow.querySelector('.challenge-pressed');
      keyboard.dataset.pressed = key?.textContent ?? '';
      keyboard.dataset.wrong = String(Boolean(key?.classList.contains('challenge-wrong')));
    }, { once: true });
    input.addEventListener('input', () => {
      let frames = 0;
      function sample() {
        samples.push(new DOMMatrixReadOnly(getComputedStyle(track).transform).m41);
        if (++frames < 12) requestAnimationFrame(sample);
        else track.dataset.smokeMotion = JSON.stringify(samples);
      }
      requestAnimationFrame(sample);
    }, { once: true });
    return true;
  })()`);
}

async function assertTapeMotion(context) {
  const raw = await waitForValue(context, `${gateShadow}.querySelector('.challenge-track').dataset.smokeMotion ?? null`,
    value => typeof value === 'string', 'typing tape animation was not sampled');
  const samples = JSON.parse(raw);
  const first = samples[0], last = samples.at(-1);
  assert.ok(Math.abs(last - first) > 1, 'typing should move the track');
  assert.ok(samples.some(value => value > Math.min(first, last) + .2 && value < Math.max(first, last) - .2),
    `typing should interpolate the track transform: ${JSON.stringify(samples)}`);
  assert.equal(await evaluate(context, `${gateShadow}.querySelector('.challenge-keyboard').dataset.pressed`), 'x',
    'keyboard must show the pressed lowercase key during a trusted keydown');
  assert.equal(await evaluate(context, `${gateShadow}.querySelector('.challenge-keyboard').dataset.wrong`), 'true',
    'keyboard must mark an incorrect key');
}

async function beginTapeInputTiming(context) {
  await evaluate(context, `(() => {
    const shadow = ${gateShadow};
    const field = shadow.getElementById('antiscroll-typing-input');
    const samples = [];
    let start = 0;
    const capture = event => { if (event.target === field && event.isTrusted) start = performance.now(); };
    const bubble = event => {
      if (event.target === field && event.isTrusted) samples.push(performance.now() - start);
    };
    shadow.addEventListener('input', capture, true);
    shadow.addEventListener('input', bubble);
    field.addEventListener('antiscroll-smoke-stop-timing', () => {
      shadow.removeEventListener('input', capture, true);
      shadow.removeEventListener('input', bubble);
      field.dataset.smokeTiming = JSON.stringify(samples);
    }, { once: true });
    return true;
  })()`);
}

async function endTapeInputTiming(context) {
  const raw = await evaluate(context, `(() => {
    const field = ${challengeInput};
    field.dispatchEvent(new Event('antiscroll-smoke-stop-timing'));
    return field.dataset.smokeTiming;
  })()`);
  const samples = JSON.parse(raw).sort((a, b) => a - b);
  assert.ok(samples.length >= 200, 'expected real typing input timing samples');
  const p95 = samples[Math.ceil(samples.length * .95) - 1];
  console.log(`PASS tape input timing: ${samples.length} events, p95 ${p95.toFixed(3)} ms, max ${samples.at(-1).toFixed(3)} ms (event handler CPU)`);
}

async function setViewport(context, viewport) {
  await command('browsingContext.setViewport', { context, viewport });
  if (viewport) {
    await waitForValue(context, `innerWidth === ${viewport.width} && innerHeight === ${viewport.height}`, Boolean,
      `viewport did not reach ${viewport.width}x${viewport.height}`);
  }
}

async function readGateLayout(context) {
  return JSON.parse(await evaluate(context, `(() => {
    const shadow = ${gateShadow};
    const dialog = shadow.querySelector('dialog');
    const glow = shadow.querySelector('.cursor-glow');
    const rect = glow.getBoundingClientRect();
    const dialogRect = dialog.getBoundingClientRect();
    const lava = shadow.querySelector('.lava-field').getBoundingClientRect();
    const liquid = shadow.querySelector('.lava-liquid').getBoundingClientRect();
    const brand = shadow.querySelector('.brand').getBoundingClientRect();
    const panel = shadow.querySelector('section').getBoundingClientRect();
    const heading = shadow.querySelector('h1').getBoundingClientRect();
    const layers = Array.from(shadow.querySelectorAll('.particle-globe-layer'));
    return JSON.stringify({ width: innerWidth, height: innerHeight,
      scrollWidth: dialog.scrollWidth, clientWidth: dialog.clientWidth,
      scrollHeight: dialog.scrollHeight, clientHeight: dialog.clientHeight,
      dialog: { x: dialogRect.x, y: dialogRect.y, width: dialogRect.width, height: dialogRect.height },
      lava: { x: lava.x, y: lava.y, width: lava.width, height: lava.height },
      liquid: { x: liquid.x, y: liquid.y, right: liquid.right, bottom: liquid.bottom },
      brand: { x: brand.x, y: brand.y, bottom: brand.bottom, right: brand.right },
      panelTop: panel.top,
      headingLeft: heading.left,
      globe: { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, width: rect.width, height: rect.height },
      layers: layers.map(layer => ({ width: layer.width, height: layer.height })),
      active: layers.length === 1 && layers[0].width > 1,
      input: shadow.getElementById('antiscroll-typing-input')?.value ?? null,
    });
  })()`));
}

async function assertButtonGlass(tab, expectedCount) {
  const buttons = JSON.parse(await evaluate(tab, `JSON.stringify(Array.from(${gateShadow}.querySelectorAll('button'), button => {
    const style = getComputedStyle(button);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const context = canvas.getContext('2d');
    context.fillStyle = style.backgroundColor;
    context.fillRect(0, 0, 1, 1);
    return { label: button.textContent, disabled: button.disabled, tint: style.backgroundColor,
      alpha: context.getImageData(0, 0, 1, 1).data[3], image: style.backgroundImage,
      shadow: style.boxShadow, filter: style.getPropertyValue('backdrop-filter'),
      supportsFilter: CSS.supports('backdrop-filter', 'blur(8px) saturate(1.2)'),
      transition: style.transitionProperty, duration: style.transitionDuration,
      radius: style.borderTopLeftRadius, shape: style.getPropertyValue('corner-shape') };
  }))`));
  assert.ok(buttons.length >= expectedCount, 'pause-screen buttons must be present');
  for (const button of buttons) {
    assert.ok(parseFloat(button.radius) > 10 && ['squircle', 'superellipse(2)'].includes(button.shape),
      `${button.label} must have squircle corners`);
    assert.ok(button.alpha > 0 && button.alpha < 255, `${button.label} must have a translucent tint`);
    assert.match(button.image, /linear-gradient/, `${button.label} must have a glass highlight`);
    assert.match(button.shadow, /inset/, `${button.label} must have an inset shadow`);
    if (button.supportsFilter) {
      assert.match(button.filter, /blur\(8px\).*saturate\((?:1\.2|120%)\)/, `${button.label} must filter its backdrop`);
    }
    if (!reducedMotion) {
      assert.match(button.transition, /background-color/, `${button.label} must transition its tint`);
      assert.match(button.transition, /border-color/, `${button.label} must transition its border`);
      assert.ok(button.duration.split(',').every(value => Math.abs(parseFloat(value) - .18) < .001),
        `${button.label} must use a short transition`);
    }
  }
  if (expectedCount >= 5) {
    const primary = buttons.find(button => button.label === 'Leave Instagram');
    const secondary = buttons.find(button => button.label === 'Continue anyway');
    const disabled = buttons.find(button => button.label === 'Start browsing');
    assert.ok(primary && secondary && disabled?.disabled, 'primary, secondary and disabled controls must exist');
    assert.notEqual(primary.tint, secondary.tint, 'primary and secondary tints must differ');
    assert.notEqual(disabled.tint, primary.tint, 'disabled primary must have a distinct tint');
  }
}

// Check the rim at viewport corners with trusted mouse input. Paired actions
// occupy opposite corners of the highlight field on both axes.
async function assertButtonRim(context, name) {
  await waitForEntrances(context);
  const viewport = JSON.parse(await evaluate(context, 'JSON.stringify({ width: innerWidth, height: innerHeight })'));
  const readRims = `(() => {
    const shadow = ${gateShadow};
    return JSON.stringify(Array.from(shadow.querySelectorAll('button')).filter(button => button.getClientRects().length).map(button => {
      const style = getComputedStyle(button);
      const rim = getComputedStyle(button, '::after');
      const box = button.getBoundingClientRect();
      // Resolve percentages and calc() using a fixed-size, non-interactive probe.
      const probe = document.createElement('div');
      probe.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:100px;visibility:hidden;pointer-events:none;contain:strict';
      const point = document.createElement('div');
      point.style.cssText = 'position:absolute;left:var(--rim-x);top:var(--rim-y)';
      probe.style.setProperty('--rim-x', style.getPropertyValue('--rim-x'));
      probe.style.setProperty('--rim-y', style.getPropertyValue('--rim-y'));
      probe.append(point);
      shadow.append(probe);
      const position = getComputedStyle(point);
      const result = { label: button.textContent, x: parseFloat(position.left), y: parseFloat(position.top),
        image: rim.backgroundImage, pointer: rim.pointerEvents, content: rim.content,
        mask: rim.maskImage, composite: rim.maskComposite, transition: rim.transitionDuration,
        animation: rim.animationName,
        box: [box.x, box.y, box.width, box.height] };
      probe.remove();
      return result;
    }));
  })()`;
  const read = async () => JSON.parse(await evaluate(context, readRims));
  const corners = [
    { x: 1, y: 1, label: 'top-left' },
    { x: viewport.width - 2, y: 1, label: 'top-right' },
    { x: viewport.width - 2, y: viewport.height - 2, label: 'bottom-right' },
    { x: 1, y: viewport.height - 2, label: 'bottom-left' },
  ];
  let originalBoxes, previousImages;
  for (const corner of corners) {
    await command('input.performActions', { context, actions: [{ type: 'pointer', id: 'smoke-mouse',
      parameters: { pointerType: 'mouse' }, actions: [
        { type: 'pointerMove', x: corner.x, y: corner.y, origin: 'viewport', duration: 0 },
      ] }] });
    await waitForValue(context, `(() => {
      const dialog = ${gateShadow}.querySelector('dialog');
      return Math.abs(parseFloat(dialog.style.getPropertyValue('--page-x')) - ${100 * corner.x / viewport.width}) < .1
        && Math.abs(parseFloat(dialog.style.getPropertyValue('--page-y')) - ${100 * corner.y / viewport.height}) < .1;
    })()`, Boolean, `${name} did not update the rim at ${corner.label}`);
    const rims = await read();
    assert.ok(rims.length >= 2, `${name} needs visible glass buttons`);
    const leftLabel = name === 'gate' ? 'Leave Instagram' : 'Start browsing';
    const rightLabel = name === 'gate' ? 'Continue anyway' : 'Cancel';
    const leftRim = rims.find(rim => rim.label === leftLabel);
    const rightRim = rims.find(rim => rim.label === rightLabel);
    assert.ok(leftRim && rightRim, `${name} needs both paired actions`);
    assert.ok(Math.abs(leftRim.x + rightRim.x - 100) < 2
      && Math.abs(leftRim.y + rightRim.y - 100) < 2,
    `${name} paired highlights must oppose each other on both axes`);
    if (name === 'challenge') {
      assert.ok(rims.some(rim => rim.label === 'Leave Instagram'), 'challenge needs its standalone leave action');
    }
    const boxes = rims.map(rim => rim.box);
    if (!originalBoxes) originalBoxes = boxes;
    for (const [index, rim] of rims.entries()) {
      assert.match(rim.image, /radial-gradient/, `${rim.label} must draw a rim highlight`);
      assert.equal(rim.pointer, 'none', `${rim.label} rim must not intercept input`);
      assert.notEqual(rim.content, 'none', `${rim.label} rim must be rendered`);
      assert.match(rim.mask, /linear-gradient/, `${rim.label} rim must have a mask`);
      assert.match(rim.composite, /exclude/, `${rim.label} rim must mask its center`);
      assert.ok(rim.transition.split(',').every(value => parseFloat(value) === 0)
        && rim.animation === 'none', `${rim.label} rim must track directly without interpolation`);
      if (previousImages) assert.notEqual(rim.image, previousImages[index],
        `${rim.label} must redraw its highlight when the cursor moves`);
      const left = rim.label === leftLabel;
      const cursorX = corner.x / viewport.width * 100;
      const cursorY = corner.y / viewport.height * 100;
      const expectedX = left ? cursorX : 100 - cursorX;
      const expectedY = left ? cursorY : 100 - cursorY;
      assert.ok(Math.abs(rim.x - expectedX) < 2 && Math.abs(rim.y - expectedY) < 2,
        `${name} ${rim.label} at ${corner.label} must mirror the cursor: ${JSON.stringify(rim)}`);
      assert.ok(rim.box.every((value, axis) => Math.abs(value - originalBoxes[index][axis]) < .5),
        `${rim.label} rim must preserve button geometry`);
    }
    previousImages = rims.map(rim => rim.image);
    if (process.env.ANTISCROLL_VIEWPORT_PREVIEWS === '1' && ['top-left', 'bottom-right'].includes(corner.label)) {
      await captureViewport(context, `${name}-rim-${corner.label}`);
    }
  }
}

// CSS animation names remain available after a one-shot entrance finishes.
// Check the live animations separately when reopening the gate below.
async function readGateMotion(context) {
  return JSON.parse(await evaluate(context, `(() => {
    const shadow = ${gateShadow};
    const describe = selector => {
      const element = shadow.querySelector(selector);
      if (!element) return null;
      const style = getComputedStyle(element);
      return { name: style.animationName, duration: style.animationDuration,
        transition: style.transitionDuration, pointerEvents: style.pointerEvents };
    };
    return JSON.stringify({ backdrop: describe('.glow-viewport'),
      brand: describe('.brand'), intro: describe('.gate-intro'),
      actions: describe('.gate-actions'), globe: describe('.particle-globe-layer'),
      button: describe('.gate-actions button'), challenge: describe('.challenge-active') });
  })()`));
}

function assertGateMotion(motion) {
  for (const [part, name] of [['backdrop', 'gate-backdrop-in'],
    ['brand', 'gate-enter'], ['intro', 'gate-enter'],
    ['actions', 'gate-action-enter'], ['globe', 'gate-heartbeat']]) {
    assert.ok(motion[part], `${part} must exist`);
    assert.equal(motion[part].name, reducedMotion ? 'none' : name,
      `${part} must respect the motion preference`);
    if (!reducedMotion && part === 'globe') {
      assert.equal(motion[part].duration, '1s', 'globe heartbeat must have a one-second cycle');
    }
  }
  if (!reducedMotion) {
    assert.ok(motion.button.transition.split(',').some(value => parseFloat(value) > 0),
      'buttons must transition smoothly');
  }
  assert.equal(motion.globe.pointerEvents, 'none', 'globe must not intercept controls');
}

async function assertButtonMotion(context) {
  await waitForEntrances(context);
  const button = `${gateShadow}.querySelector('.gate-actions button')`;
  const point = JSON.parse(await evaluate(context, `(() => {
    const rect = ${button}.getBoundingClientRect();
    return JSON.stringify({ x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) });
  })()`));
  const pointer = actions => command('input.performActions', { context, actions: [{
    type: 'pointer', id: 'smoke-mouse', parameters: { pointerType: 'mouse' }, actions,
  }] });
  const state = `(() => { const button = ${button}; const style = getComputedStyle(button);
    const { x, y, width, height } = button.getBoundingClientRect();
    return JSON.stringify({ hover: button.matches(':hover'), active: button.matches(':active'),
      x, y, width, height, tint: style.backgroundColor, border: style.borderTopColor,
      transform: style.transform, translate: style.translate }); })()`;
  await pointer([{ type: 'pointerMove', x: 1, y: 1, origin: 'viewport', duration: 0 }]);
  await delay(250); // Let any previous hover tint finish before taking the baseline.
  const rest = JSON.parse(await evaluate(context, state));
  const assertFixed = current => {
    for (const property of ['x', 'y', 'width', 'height']) {
      assert.ok(Math.abs(current[property] - rest[property]) < .5, `button ${property} must remain fixed`);
    }
    assert.equal(current.transform, rest.transform, 'button transform must remain fixed');
    assert.equal(current.translate, rest.translate, 'button translation must remain fixed');
  };
  await pointer([{ type: 'pointerMove', ...point, origin: 'viewport', duration: 0 }]);
  await waitForValue(context, state, value => JSON.parse(value).hover, 'button did not receive hover');
  await delay(250);
  const hover = JSON.parse(await evaluate(context, state));
  assert.ok(hover.tint !== rest.tint && hover.border !== rest.border, 'button hover must change tint and border');
  assertFixed(hover);
  try {
    await pointer([{ type: 'pointerDown', button: 0 }]);
    await waitForValue(context, state, value => JSON.parse(value).active, 'button did not receive press');
    await delay(250);
    const active = JSON.parse(await evaluate(context, state));
    assert.ok(active.tint !== hover.tint && active.border !== hover.border, 'button press must change tint and border');
    assertFixed(active);
  } finally {
    // Release outside the button so the test does not navigate away.
    await pointer([{ type: 'pointerMove', x: 1, y: 1, origin: 'viewport', duration: 0 }, { type: 'pointerUp', button: 0 }]);
  }
}

async function assertGateLayout(context, viewport, { challenge = false, centered = false } = {}) {
  await waitForEntrances(context);
  await waitForValue(context, `Boolean(${gateShadow}.querySelector('.particle-globe-layer')?.width > 1)`, Boolean,
    'projected globe did not remain available');
  const layout = await readGateLayout(context);
  const label = `${viewport.width}x${viewport.height}${challenge ? ' challenge' : ' blocked'}`;
  assert.equal(layout.width, viewport.width, label);
  assert.equal(layout.height, viewport.height, label);
  assert.ok(layout.brand.x >= 0 && layout.brand.x <= 24 &&
    layout.brand.y >= 0 && layout.brand.y <= 20 &&
    (layout.brand.bottom <= layout.panelTop + 1 || layout.brand.right < layout.headingLeft),
  `${label}: branding should sit separately in the upper-left corner`);
  assert.ok(layout.scrollWidth <= layout.clientWidth + 1, `${label}: horizontal overflow ${JSON.stringify(layout)}`);
  assert.ok(Math.abs(layout.dialog.x) <= 1 && Math.abs(layout.dialog.y) <= 1 &&
    Math.abs(layout.dialog.width - viewport.width) <= 1 && Math.abs(layout.dialog.height - viewport.height) <= 1,
  `${label}: dialog does not fill viewport ${JSON.stringify(layout.dialog)}`);
  assert.ok(Math.abs(layout.lava.x) <= 1 && Math.abs(layout.lava.y) <= 1 &&
    Math.abs(layout.lava.width - viewport.width) <= 1 && Math.abs(layout.lava.height - viewport.height) <= 1,
  `${label}: lava field does not fill viewport ${JSON.stringify(layout.lava)}`);
  assert.ok(layout.liquid.x <= 1 && layout.liquid.y <= 1 &&
    layout.liquid.right >= viewport.width - 1 && layout.liquid.bottom >= viewport.height - 1,
  `${label}: liquid SVG does not cover the viewport ${JSON.stringify(layout.liquid)}`);
  assert.ok(layout.globe.width > 0 && layout.globe.width <= Math.min(viewport.width, viewport.height) + 1 &&
    Math.abs(layout.globe.width - layout.globe.height) <= 1, `${label}: globe size ${JSON.stringify(layout.globe)}`);
  assert.ok(layout.globe.x >= -1 && layout.globe.x <= viewport.width + 1 &&
    layout.globe.y >= -1 && layout.globe.y <= viewport.height + 1, `${label}: globe center outside viewport`);
  if (centered) assert.ok(Math.abs(layout.globe.x - viewport.width / 2) < 1 &&
    Math.abs(layout.globe.y - viewport.height / 2) < 1, `${label}: globe was not centered ${JSON.stringify(layout.globe)}`);
  assert.equal(layout.active, true, `${label}: globe inactive`);
  assert.equal(layout.layers.length, 1, `${label}: expected one projected globe`);
  assert.equal(layout.layers[0].width, layout.layers[0].height, `${label}: globe canvas must be square`);
  if (['600x720', '1200x360', '960x540'].includes(`${viewport.width}x${viewport.height}`)) {
    console.log(`LAYOUT ${label}: outer scroll ${layout.scrollWidth}x${layout.scrollHeight}, client ${layout.clientWidth}x${layout.clientHeight}`);
    assert.ok(layout.scrollHeight <= layout.clientHeight + 1, `${label}: unexpected outer vertical scrolling`);
  }
  return layout;
}

async function assertReachable(context, expression, label) {
  await waitForEntrances(context);
  const result = JSON.parse(await evaluate(context, `(() => {
    const shadow = ${gateShadow};
    const target = ${expression};
    if (!target) return JSON.stringify({ found: false });
    target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const rect = target.getBoundingClientRect();
    const x = rect.x + rect.width / 2, y = rect.y + rect.height / 2;
    const hit = shadow.elementFromPoint(x, y);
    return JSON.stringify({ found: true, visible: rect.width > 0 && rect.height > 0 &&
      x >= 0 && y >= 0 && x < innerWidth && y < innerHeight,
      hit: hit === target || target.contains(hit) });
  })()`));
  assert.deepEqual(result, { found: true, visible: true, hit: true }, `${label} is unreachable`);
}

async function assertPointerFollows(context, viewport, point = {
  x: Math.round(viewport.width * .2), y: Math.round(viewport.height * .25),
}) {
  await evaluate(context, `(() => {
    const dialog = ${gateShadow}.querySelector('dialog');
    dialog.dataset.smokePointer = '';
    dialog.addEventListener('pointermove', event => {
      dialog.dataset.smokePointer = JSON.stringify({ x: event.clientX, y: event.clientY, trusted: event.isTrusted });
    }, { once: true });
    return true;
  })()`);
  await command('input.performActions', { context, actions: [{
    type: 'pointer', id: 'smoke-mouse', parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', ...point, origin: 'viewport', duration: 0 },
    ],
  }] });
  await waitForValue(context, `(() => {
    const shadow = ${gateShadow};
    const glow = shadow.querySelector('.cursor-glow').getBoundingClientRect();
    const event = JSON.parse(shadow.querySelector('dialog').dataset.smokePointer || 'null');
    const dx = glow.x + glow.width / 2 - innerWidth / 2;
    const dy = glow.y + glow.height / 2 - innerHeight / 2;
    const expectedX = ${point.x} - innerWidth / 2, expectedY = ${point.y} - innerHeight / 2;
    const direction = expectedX === 0 && expectedY === 0 ? Math.hypot(dx, dy) < 1 :
      dx * expectedX > 0 && dy * expectedY > 0;
    return Boolean(event?.trusted && event.x === ${point.x} && event.y === ${point.y} &&
      direction && Math.hypot(dx, dy) <= 37);
  })()`, Boolean, `trusted pointer did not move globe in ${viewport.width}x${viewport.height}`);
}

async function captureViewport(context, name) {
  if (process.env.ANTISCROLL_VIEWPORT_PREVIEWS !== '1') return;
  const screenshot = await command('browsingContext.captureScreenshot', { context, origin: 'viewport' });
  const destination = path.join(tempRoot, `antiscroll-${name}.png`);
  await writeFile(destination, Buffer.from(screenshot.data, 'base64'));
  console.log(`Captured viewport preview: ${destination}`);
}

async function readFixtureState(context) {
  const value = await evaluate(context, `JSON.stringify({
    hasRoot: Boolean(document.documentElement),
    hasBody: Boolean(document.body),
    gateDirectChild: Boolean(document.documentElement?.querySelector(':scope > #antiscroll-gate')),
    bodyInert: document.body?.hasAttribute('inert') ?? false,
    bodyVisibility: document.body ? getComputedStyle(document.body).visibility : null,
    activeElement: document.activeElement?.id || document.activeElement?.localName || null,
    draft: document.getElementById('draft')?.value ?? null,
    gateHeading: document.documentElement?.querySelector('#antiscroll-gate')?.shadowRoot?.querySelector('h1')?.textContent ?? null,
    leaveLabel: document.documentElement?.querySelector('#antiscroll-gate')?.shadowRoot?.querySelector('button')?.textContent ?? null,
    gateDisplay: document.documentElement?.querySelector('#antiscroll-gate') ? getComputedStyle(document.querySelector('#antiscroll-gate')).display : null,
    firstFrame: document.documentElement?.getAttribute('data-smoke-first-frame')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-first-frame'))
      : null,
    gateCovered: document.documentElement?.getAttribute('data-smoke-covered') ?? null,
    detection: document.documentElement?.getAttribute('data-smoke-detection')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-detection'))
      : null,
    signal: document.documentElement?.getAttribute('data-smoke-signal')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-signal'))
      : null,
    nativeRequest: document.documentElement?.getAttribute('data-smoke-native-request')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-native-request'))
      : null,
    graphResponse: document.documentElement?.getAttribute('data-smoke-graph-response')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-graph-response'))
      : null,
    gateVisible: document.documentElement?.getAttribute('data-antiscroll-visible') ?? null
  })`);
  return JSON.parse(value);
}

async function waitForFixture(context, predicate, message, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs;
  let state;
  while (Date.now() < deadline) {
    state = await readFixtureState(context);
    if (predicate(state)) return state;
    await delay(25);
  }
  throw new Error(`${message}: ${JSON.stringify(state)}`);
}

try {
  await mkdir(tempRoot, { recursive: true });
  await mkdir(profilePath, { recursive: true });
  // Run again with ANTISCROLL_REDUCED_MOTION=0 to verify the other browser preference.
  const optionsScheme = process.env.ANTISCROLL_OPTIONS_COLOR_SCHEME;
  const optionsForcedColors = process.env.ANTISCROLL_OPTIONS_FORCED_COLORS === '1';
  const optionsOnly = optionsForcedColors || process.env.ANTISCROLL_OPTIONS_ONLY === '1';
  assert.ok(!optionsScheme || ['light', 'dark'].includes(optionsScheme), 'options color scheme must be light or dark');
  await writeFile(path.join(profilePath, 'user.js'), `user_pref("ui.prefersReducedMotion", ${reducedMotion ? 1 : 0});\nuser_pref("privacy.reduceTimerPrecision", false);\n${optionsScheme ? `user_pref("layout.css.prefers-color-scheme.content-override", ${optionsScheme === 'dark' ? 0 : 1});\n` : ''}${optionsForcedColors ? 'user_pref("browser.display.document_color_use", 2);\n' : ''}${canvasFallback ? 'user_pref("webgl.disabled", true);\n' : ''}`);
  await mkdir(fixtureExtensionPath, { recursive: true });

  function graphPayload(lastActivity) {
    return JSON.stringify({ data: { get_slide_mailbox_for_iris_subscription: { threads_by_folder: {
      edges: [{ node: { as_ig_direct_thread: {
        id: 'synthetic-thread', viewer: { interop_messaging_user_fbid: 'synthetic-viewer' },
        last_activity_timestamp_ms: lastActivity, marked_as_unread: false, is_muted: false,
        slide_read_receipts: [{ participant_fbid: 'synthetic-viewer', watermark_timestamp_ms: 100 }],
      } } }], page_info: { has_next_page: true },
    } } }, synthetic: 'café' });
  }
  const graphBodies = {
    zero: graphPayload(100),
    positive: graphPayload(200),
    delayedPositive: graphPayload(200),
    malformed: '{invalid JSON café',
    discovery: '{"synthetic":"café"}',
  };

  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/youtube-fixture/')) {
      const route = url.pathname.slice('/youtube-fixture'.length);
      const videoId = url.searchParams.get('v') === 'lmnopqrstuv' ? 'lmnopqrstuv' : 'abcdefghijk';
      response.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store' });
      response.end(`<!doctype html><html><head><title>YouTube synthetic fixture</title></head><body>
        <main id="native-content">${route === '/results' ? `<a id="result" href="/youtube-fixture/watch?v=abcdefghijk">Select fixture video</a><ytd-reel-shelf-renderer id="shorts">Shorts shelf</ytd-reel-shelf-renderer>` : route === '/watch' ? `<ytd-watch-flexy video-id="${videoId}"><video class="html5-main-video" controls></video><aside id="related">Recommendations</aside><a id="next-video" href="/youtube-fixture/watch?v=lmnopqrstuv">Next video</a></ytd-watch-flexy>` : 'Home feed'}</main>
        <script>requestAnimationFrame(() => { const native = document.getElementById('native-content'); document.documentElement.dataset.firstNativeVisible = String(native.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})); })</script></body></html>`);
      return;
    }
    // BiDi cannot resize or capture privileged moz-extension tabs in this Zen
    // build. Serve the same production options files on loopback for visual
    // checks, with a storage shim confined to this disposable test page.
    if (url.pathname.startsWith('/settings-preview/')) {
      const file = url.pathname.slice('/settings-preview/'.length);
      if (file === 'shim.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' }).end(`
          const listeners = [];
          const values = {};
          globalThis.smokeOptionsStorage = values;
          globalThis.browser = { runtime: { getManifest: () => ({ version: ${JSON.stringify(manifest.version)} }) }, storage: {
            local: {
              async get(key) { return { [key]: values[key] }; },
              async set(entries) {
                const changes = {};
                for (const [key, newValue] of Object.entries(entries)) {
                  changes[key] = { oldValue: values[key], newValue };
                  values[key] = newValue;
                }
                for (const listener of listeners) listener(changes, 'local');
              }
            },
            onChanged: { addListener(listener) { listeners.push(listener); } }
          } };`);
        return;
      }
      if (file === 'probe.js') {
        response.writeHead(200, { 'content-type': 'text/javascript' }).end(`(${optionsFixture.toString()})();`);
        return;
      }
      const files = {
        'options/index.html': 'text/html',
        'options/styles.css': 'text/css',
        'options/options.js': 'text/javascript',
        'shared/settings.js': 'text/javascript',
        'shared/friction.js': 'text/javascript',
        'shared/themes.js': 'text/javascript',
        'shared/profile.js': 'text/javascript',
        'options/theme.js': 'text/javascript',
        'assets/montserrat-latin.woff2': 'font/woff2',
        'assets/lock.svg': 'image/svg+xml',
      };
      if (!files[file]) {
        response.writeHead(404).end();
        return;
      }
      readFile(path.join(repoRoot, file), file.endsWith('.woff2') ? undefined : 'utf8').then(source => {
        if (file === 'options/index.html') {
          source = source.replace('</head>', '<script src="../shim.js"></script><script defer src="../probe.js"></script></head>');
        }
        response.writeHead(200, { 'content-type': files[file], 'cache-control': 'no-store' }).end(source);
      }).catch(() => response.writeHead(500).end());
      return;
    }
    if (url.pathname === '/api/graphql' && request.method === 'POST') {
      const body = graphBodies[url.searchParams.get('mode')];
      if (!body) {
        response.writeHead(404).end('unknown fixture');
        return;
      }
      // Drain the synthetic form and stream a UTF-8 character across writes.
      request.resume();
      request.on('end', () => {
        const bytes = Buffer.from(body);
        const split = bytes.indexOf(Buffer.from('é')) + 1;
        response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        response.write(bytes.subarray(0, split));
        setTimeout(() => response.end(bytes.subarray(split)), 25);
      });
      return;
    }
    if (['/', '/bootstrap', '/direct/inbox/', '/direct/t/smoke-thread/', '/direct/t/shared-reel-thread/', '/explore/', '/reels/', '/p/example/'].includes(url.pathname)) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.write('<!doctype html><html><head><title>Instagram synthetic authorization fixture</title></head>');
      setTimeout(() => {
        const sharedReelThread = url.pathname === '/direct/t/shared-reel-thread/';
        const previewImage = '<img alt="Shared Reel" width="96" height="54" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7">';
        const threadMarkup = url.pathname === '/direct/t/smoke-thread/' ? `<article role="article" aria-labelledby="shared-message-label" tabindex="0"><span id="shared-message-label">Shared post in this conversation</span><a id="shared-media" href="/p/example/">Open shared post</a></article>` : sharedReelThread ? `<article role="article" aria-labelledby="shared-reel-label" tabindex="0"><span id="shared-reel-label">Reel sent in a read conversation</span><button id="shared-reel-preview" type="button">${previewImage}</button></article>` : '';
        const composerMarkup = url.pathname === '/direct/t/smoke-thread/' ? '<div id="outgoing-rows"></div><div><textarea id="smoke-composer" aria-label="Message"></textarea><button id="smoke-send">Send</button></div>' : '';
        const inboxMarkup = url.pathname === '/direct/inbox/' ? `<a id="smoke-conversation" href="/direct/t/smoke-thread/">Open unread conversation</a>` : '';
        const inboxScript = url.pathname === '/direct/inbox/' ? `document.addEventListener('click', event => {
          const link = event.target.closest('#smoke-conversation');
          if (!link) return;
          event.preventDefault();
          document.documentElement.setAttribute('data-smoke-read-click-trusted', String(event.isTrusted));
          history.pushState({}, '', link.href);
          dispatchEvent(new PopStateEvent('popstate'));
          setTimeout(() => document.querySelector('#messages-badge')?.remove(), 20);
        });` : '';
        const threadScript = url.pathname === '/direct/t/smoke-thread/' ? `document.addEventListener('click', event => {
          const anchor = event.target.closest('#shared-media');
          if (!anchor) return;
          document.documentElement.setAttribute('data-smoke-media-click-trusted', String(event.isTrusted));
          event.preventDefault();
          history.pushState({}, '', anchor.href);
          dispatchEvent(new PopStateEvent('popstate'));
        });
        document.addEventListener('antiscroll-smoke-discovery-fetch', async () => {
          const response = await fetch('/api/graphql?mode=discovery', {
            method: 'POST', body: new URLSearchParams({ fb_api_req_friendly_name: 'IGDSmokeQuery' })
          });
          const bytes = Array.from(new Uint8Array(await response.arrayBuffer()));
          document.documentElement.setAttribute('data-smoke-discovery-response', JSON.stringify(bytes));
        });
        function sendFixtureMessage() {
          const composer = document.getElementById('smoke-composer');
          const text = composer.value;
          if (!text) return;
          composer.value = '';
          const row = document.createElement('article');
          row.setAttribute('role', 'article');
          row.setAttribute('tabindex', '0');
          row.setAttribute('aria-labelledby', 'message-' + performance.now());
          const span = document.createElement('span');
          span.textContent = text;
          row.append(span);
          row.dataset.messageStatus = 'pending';
          document.getElementById('outgoing-rows').append(row);
          setTimeout(() => { row.dataset.messageStatus = composer.dataset.result === 'failed' ? 'failed' : 'sent'; }, 80);
        }
        document.getElementById('smoke-send').addEventListener('click', sendFixtureMessage);
        document.getElementById('smoke-composer').addEventListener('keydown', event => {
          if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); sendFixtureMessage(); }
        });` : '';
        const previewScript = sharedReelThread ? `document.addEventListener('click', event => {
          if (event.target.closest('#next-unrelated-reel')) {
            history.pushState({}, '', '/reel/unrelated-fixture/');
            return;
          }
          if (!event.target.closest('#shared-reel-preview')) return;
          document.documentElement.setAttribute('data-smoke-reel-click-trusted', String(event.isTrusted));
          setTimeout(() => {
            // Native shared Reels were observed opening an individual post URL
            // before the semantic viewer appeared. Model that sequence here.
            history.pushState({}, '', '/p/shared-reel-fixture/');
            setTimeout(() => {
              const root = document.documentElement;
              root.setAttribute('data-smoke-preview-route-covered', String(root.getAttribute('data-antiscroll-visible') !== 'true'));
              const viewer = document.createElement('section');
              viewer.setAttribute('role', 'dialog');
              viewer.setAttribute('aria-modal', 'true');
              viewer.innerHTML = ${JSON.stringify(previewImage + '<button id="next-unrelated-reel">Next Reel</button>')};
              document.body.append(viewer);
            }, 30);
          }, 22);
        });` : '';
        response.end(`<body style="visibility:visible !important;opacity:1 !important"><main><label>Draft <input id="draft" value="saved locally"></label><nav><a id="messages" href="/direct/inbox/"><span data-label>Messages</span><span id="messages-badge">${sharedReelThread ? '1' : ''}</span></a><a href="/explore/">Explore</a></nav><p>Synthetic page</p>${inboxMarkup}${threadMarkup}${composerMarkup}</main><script>
          requestAnimationFrame(() => document.documentElement.setAttribute('data-smoke-first-frame', JSON.stringify({bodyVisibility:getComputedStyle(document.body).visibility,bodyOpacity:getComputedStyle(document.body).opacity,gatePresent:Boolean(document.querySelector('#antiscroll-gate'))})));
          ${threadScript}
          ${inboxScript}
          ${previewScript}
        </script></body></html>`);
      }, url.pathname === '/' ? slowBodyMs : 0);
      return;
    }
    if (request.url !== '/slow-fixture') {
      response.writeHead(404).end('not found');
      return;
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    response.write('<!doctype html><html><head><title>AntiScroll local fixture</title></head>');
    setTimeout(() => {
    response.end(`<body style="visibility: visible !important; opacity: 1 !important"><main><label>Draft <input id="draft" value="saved locally"></label><nav><a id="messages" href="/direct/inbox/"><span data-label>Messages</span><span id="messages-badge"></span></a></nav><p>fixture body</p></main><script>
      requestAnimationFrame(() => document.documentElement.setAttribute('data-smoke-first-frame', JSON.stringify({ bodyVisibility: getComputedStyle(document.body).visibility, bodyOpacity: getComputedStyle(document.body).opacity, gatePresent: Boolean(document.querySelector('#antiscroll-gate')), pageVisible: document.documentElement.getAttribute('data-antiscroll-visible') === 'true' })));
      // Run fetch in the page's own script rather than a BiDi evaluation realm.
      document.addEventListener('antiscroll-smoke-fetch', async event => {
        const mode = event.detail;
        const response = await fetch('/api/graphql?mode=' + mode, {
          method: 'POST', body: new URLSearchParams({ fb_api_req_friendly_name: 'IGDChatTabsJewelOffMsysQuery' })
        });
        const bytes = Array.from(new Uint8Array(await response.arrayBuffer()));
        document.documentElement.setAttribute('data-smoke-graph-response', JSON.stringify({ mode, bytes }));
      });
      </script></body></html>`);
    }, slowBodyMs);
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const fixturePort = server.address().port;
  const remotePortServer = createServer();
  await new Promise((resolve, reject) => {
    remotePortServer.once('error', reject);
    remotePortServer.listen(0, '127.0.0.1', resolve);
  });
  const remotePort = remotePortServer.address().port;
  await new Promise(resolve => remotePortServer.close(resolve));

  const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
  const gateContentScript = manifest.content_scripts.find(contentScript => contentScript.js?.includes('content/gate.js'));
  assert.ok(gateContentScript, 'production gate content script exists');
  const fixtureManifest = {
    manifest_version: manifest.manifest_version,
    name: 'AntiScroll smoke fixture',
    version: manifest.version,
    browser_action: manifest.browser_action,
    permissions: ['http://127.0.0.1/*', 'webRequest', 'webRequestBlocking', 'storage'],
    background: {
      scripts: ['shared/unread.js', 'shared/graphql.js', 'background.js', 'smoke-background.js'],
    },
    content_scripts: [{
      matches: [`http://127.0.0.1/*`],
      exclude_matches: ['http://127.0.0.1/settings-preview/*'],
      css: gateContentScript.css,
      js: ['shared/themes.js', 'content/glow.js', 'content/pause-appearance.js', 'content/gate.js', 'content/detection.js', 'shared/observation.js', 'content/observation-session.js', 'content/smoke-bridge.js'],
      css_origin: gateContentScript.css_origin,
      all_frames: false,
      run_at: gateContentScript.run_at,
    }],
    browser_specific_settings: { gecko: { id: `antiscroll-smoke-${process.pid}@local` } },
  };
  await mkdir(path.join(fixtureExtensionPath, 'content'), { recursive: true });
  await mkdir(path.join(fixtureExtensionPath, 'shared'), { recursive: true });
  await mkdir(path.join(fixtureExtensionPath, 'assets'), { recursive: true });
  await writeFile(path.join(fixtureExtensionPath, 'manifest.json'), `${JSON.stringify(fixtureManifest, null, 2)}\n`);
  for (const file of [
    'content/glow.js', 'content/pause-appearance.js', 'content/gate.js', 'content/detection.js', 'content/styles.css', 'content/observation-session.js',
    'shared/observation.js', 'shared/unread.js', 'shared/themes.js', 'background.js', 'assets/lock.svg',
  ]) {
    await cp(path.join(repoRoot, file), path.join(fixtureExtensionPath, file));
  }
  // Record draw submissions in the test copy only, using the same animation
  // timestamp as the production scheduler (no GPU synchronization/readback).
  const glowPath = path.join(fixtureExtensionPath, 'content/glow.js');
  const glowSource = await readFile(glowPath, 'utf8');
  const measuredGlow = glowSource.replace('budget.didDraw(timestamp);',
    'budget.didDraw(timestamp); globalThis.antiScrollSmokeDraw?.(timestamp);')
    .replace('gl.drawArrays(gl.POINTS, 0, particleCount);',
      'gl.drawArrays(gl.POINTS, 0, particleCount); globalThis.antiScrollSmokeInspect?.(gl, program, particleCount);');
  assert.notEqual(measuredGlow, glowSource);
  assert.match(measuredGlow, /antiScrollSmokeInspect/);
  await writeFile(glowPath, measuredGlow);
  // Change only the test copy's origin allowlist so the actual observation
  // adapter and sender can operate on a local fixture without Instagram data.
  const graphSource = await readFile(path.join(repoRoot, 'shared/graphql.js'), 'utf8');
  const fixtureGraphSource = graphSource
    .replace('"https://www.instagram.com/api/graphql*", "https://instagram.com/api/graphql*"', '"http://127.0.0.1/api/graphql*"')
    .replace('origin === "https://www.instagram.com" || origin === "https://instagram.com"', `origin === "http://127.0.0.1:${fixturePort}"`);
  assert.notEqual(fixtureGraphSource, graphSource, 'loopback allowlist replacement must apply');
  assert.doesNotMatch(fixtureGraphSource, /https:\/\/(?:www\.)?instagram\.com/);
  await writeFile(path.join(fixtureExtensionPath, 'shared/graphql.js'), fixtureGraphSource);
  await writeFile(path.join(fixtureExtensionPath, 'smoke-background.js'), `let latestRequest;
  browser.webRequest.onBeforeRequest.addListener(details => {
    latestRequest = {
      hasTabId: Number.isInteger(details.tabId) && details.tabId >= 0,
      isTopFrame: details.frameId === 0,
      hasDocumentId: typeof details.documentId === 'string' && Boolean(details.documentId),
      hasDocumentUrl: typeof details.documentUrl === 'string',
      mode: new URL(details.url).searchParams.get('mode'),
    };
  }, { urls: ['http://127.0.0.1/api/graphql*'] });
  browser.runtime.onMessage.addListener(message => {
    if (message?.type === 'antiscroll-smoke-request-info') return Promise.resolve(latestRequest);
  });\n`);
  await writeFile(path.join(fixtureExtensionPath, 'content', 'smoke-bridge.js'), `(() => {
  // Capture only timing for the real isolated-world animation callback. GPU
  // composition and display presentation are outside these CPU measurements.
  const nativeFrame = requestAnimationFrame.bind(window);
  let frameTimings = null, callbackTimes = null, drawTimes = null;
  globalThis.antiScrollSmokeDraw = timestamp => drawTimes?.push(timestamp);
  // Compare the same GPU pose with and without the active displacement. This
  // synchronous readback is armed only for the visual check, outside timings.
  document.addEventListener('antiscroll-smoke-globe-inspect', event => {
    globalThis.antiScrollSmokeInspect = (gl, program, particleCount) => {
      const weightsLocation = gl.getUniformLocation(program, 'strokeWeights');
      if (!weightsLocation) return;
      const weights = gl.getUniform(program, weightsLocation);
      if (!weights || !Array.from(weights).some(value => Math.abs(value) > 0.001)) return;
      globalThis.antiScrollSmokeInspect = null;
      const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
      const active = new Uint8Array(width * height * 4);
      const idle = new Uint8Array(active.length);
      const capture = () => {
        const image = document.createElement('canvas');
        image.width = width;
        image.height = height;
        const context = image.getContext('2d');
        context.fillStyle = '#000';
        context.fillRect(0, 0, width, height);
        context.drawImage(gl.canvas, 0, 0);
        return image.toDataURL('image/png');
      };
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, active);
      const activeImage = event.detail === 'preview' ? capture() : null;
      gl.uniform3f(weightsLocation, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.POINTS, 0, particleCount);
      gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, idle);
      if (activeImage) document.documentElement.setAttribute('data-smoke-globe-images', JSON.stringify([activeImage, capture()]));
      gl.uniform3fv(weightsLocation, weights);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.drawArrays(gl.POINTS, 0, particleCount);
      let changedPixels = 0, activePixels = 0;
      for (let i = 0; i < active.length; i += 4) {
        if (active[i + 3] || idle[i + 3]) activePixels++;
        if (active[i] !== idle[i] || active[i + 1] !== idle[i + 1] ||
            active[i + 2] !== idle[i + 2] || active[i + 3] !== idle[i + 3]) changedPixels++;
      }
      document.documentElement.setAttribute('data-smoke-globe-inspection', JSON.stringify({ changedPixels, activePixels,
        peakStroke: Math.max(...Array.from(weights, Math.abs)) }));
    };
  });
  globalThis.requestAnimationFrame = callback => nativeFrame(timestamp => {
    if (!frameTimings) return callback(timestamp);
    const start = performance.now();
    callback(timestamp);
    frameTimings.push(performance.now() - start);
    callbackTimes.push(timestamp);
  });
  document.addEventListener('antiscroll-smoke-globe-timing', event => {
    if (event.detail === 'start') { frameTimings = []; callbackTimes = []; drawTimes = []; }
    if (event.detail === 'stop') {
      document.documentElement.setAttribute('data-smoke-globe-timings', JSON.stringify(frameTimings));
      document.documentElement.setAttribute('data-smoke-globe-cadence', JSON.stringify({ callbackTimes, drawTimes }));
      frameTimings = null;
      drawTimes = callbackTimes = null;
    }
  });
  document.addEventListener('antiscroll-smoke-command', event => {
    if (event.detail === 'cover') globalThis.AntiScrollGate.cover('Smoke check');
    if (event.detail === 'reveal') globalThis.AntiScrollGate.reveal();
    document.documentElement?.setAttribute('data-smoke-covered', String(globalThis.AntiScrollGate.isCovered()));
  });
  globalThis.AntiScrollUnreadSession.subscribe(result => {
    const { kind, count, titleCount, source, observedAt, sequence, decisionLatencyMs, sampledCount, coverage } = result;
    document.documentElement?.setAttribute('data-smoke-detection', JSON.stringify({ kind, count, titleCount, source, observedAt, sequence, decisionLatencyMs, sampledCount, coverage }));
  });
  document.addEventListener('antiscroll-smoke-request-info', async () => {
    const info = await browser.runtime.sendMessage({ type: 'antiscroll-smoke-request-info' });
    if (info) document.documentElement?.setAttribute('data-smoke-native-request', JSON.stringify(info));
  });
})();\n`);

  // Install the real observer once, then exercise a loopback-only copy of
  // its manifest and request listener. No Instagram request or profile is used.
  async function createMediaObserverFixture() {
    const source = path.join(repoRoot, '.live-media-diagnostic');
    await cp(source, mediaObserverPath, { recursive: true });
    const observerManifest = JSON.parse(await readFile(path.join(source, 'manifest.json'), 'utf8'));
    observerManifest.browser_specific_settings.gecko.id = `antiscroll-media-smoke-${process.pid}@local`;
    observerManifest.permissions = [
      'http://127.0.0.1/*',
      ...(observerManifest.permissions ?? []).filter(permission => !permission.startsWith('https://')),
    ];
    observerManifest.content_scripts[0].matches = ['http://127.0.0.1/*'];
    observerManifest.content_scripts[0].js.push('smoke-media-bridge.js');
    await writeFile(path.join(mediaObserverPath, 'manifest.json'), JSON.stringify(observerManifest));
    const discoveryPath = path.join(mediaObserverPath, 'native-discovery.js');
    const discovery = await readFile(discoveryPath, 'utf8');
    const fixtureDiscovery = discovery
      .replace('new Set(["https://www.instagram.com", "https://instagram.com"])',
        `new Set(["http://127.0.0.1:${fixturePort}"])`)
      .replace('["https://www.instagram.com/api/graphql*", "https://instagram.com/api/graphql*"]',
        '["http://127.0.0.1/api/graphql*"]');
    assert.notEqual(fixtureDiscovery, discovery, 'observer loopback allowlist must be adapted');
    assert.doesNotMatch(fixtureDiscovery, /https:\/\/(?:www\.)?instagram\.com/);
    await writeFile(discoveryPath, fixtureDiscovery);
    const backgroundPath = path.join(mediaObserverPath, 'background.js');
    const background = await readFile(backgroundPath, 'utf8');
    const fixtureBackground = background.replace(
      'sender.url === browser.runtime.getURL("events.html")',
      `sender.frameId === 0 && sender.url?.startsWith("http://127.0.0.1:${fixturePort}/direct/")`,
    );
    assert.notEqual(fixtureBackground, background, 'observer read bridge must be adapted');
    await writeFile(backgroundPath, fixtureBackground);
    await writeFile(path.join(mediaObserverPath, 'smoke-media-bridge.js'), `(() => {
      document.addEventListener('antiscroll-smoke-discovery-read', async () => {
        const result = await browser.runtime.sendMessage({ type: 'read-events' });
        document.documentElement.setAttribute('data-smoke-discovery', JSON.stringify(result.discovery));
      });
    })();`);
    return { id: observerManifest.browser_specific_settings.gecko.id };
  }

  async function createAuthorizationFixture() {
    const origin = `http://127.0.0.1:${fixturePort}`;
    const authorizationManifest = structuredClone(manifest);
    authorizationManifest.name = 'AntiScroll authorization smoke fixture';
    authorizationManifest.permissions = [
      'http://127.0.0.1/*',
      ...manifest.permissions.filter(permission => !permission.startsWith('https://')),
    ];
    authorizationManifest.browser_specific_settings.gecko.id = `antiscroll-authorization-smoke-${process.pid}@local`;
    const youtubeScript = authorizationManifest.content_scripts.find(script => script.js.includes('content/youtube-controller.js'));
    youtubeScript.matches = ['http://127.0.0.1/youtube-fixture/*'];
    authorizationManifest.content_scripts = [authorizationManifest.content_scripts.find(script => script.js.includes('content/controller.js')), youtubeScript];
    authorizationManifest.content_scripts[0].matches = ['http://127.0.0.1/*'];
    authorizationManifest.content_scripts[0].exclude_matches = [
      'http://127.0.0.1/bootstrap', 'http://127.0.0.1/settings-preview/*', 'http://127.0.0.1/youtube-fixture/*',
    ];
    authorizationManifest.content_scripts[0].js.push('content/smoke-read-authorization.js');
    authorizationManifest.background.scripts.push('smoke-options-background.js');
    // A separate bootstrap page observes fixture-only options test results.
    // Exercise the actual extension options form from its own page script,
    // because BiDi does not evaluate moz-extension pages in this Zen version.
    authorizationManifest.content_scripts.push({
      matches: ['http://127.0.0.1/bootstrap'], js: ['content/smoke-bootstrap.js'],
      run_at: 'document_idle', all_frames: false,
    });
    await mkdir(authorizationExtensionPath, { recursive: true });
    for (const file of new Set([...manifest.background.scripts, ...gateContentScript.js, ...gateContentScript.css, ...youtubeScript.js, ...youtubeScript.css])) {
      await mkdir(path.dirname(path.join(authorizationExtensionPath, file)), { recursive: true });
      await cp(path.join(repoRoot, file), path.join(authorizationExtensionPath, file));
    }
    // Open the countdown shadow only in the disposable fixture so BiDi can
    // exercise its trusted Finish browsing button on both sites.
    const countdownPath = path.join(authorizationExtensionPath, 'content/countdown.js');
    const countdownSource = await readFile(countdownPath, 'utf8');
    const fixtureCountdown = countdownSource.replace('mode: "closed"', 'mode: "open"');
    assert.notEqual(fixtureCountdown, countdownSource, 'countdown fixture adapter must apply');
    await writeFile(countdownPath, fixtureCountdown);
    await cp(path.join(repoRoot, 'assets'), path.join(authorizationExtensionPath, 'assets'), { recursive: true });
    await cp(path.join(repoRoot, 'options'), path.join(authorizationExtensionPath, 'options'), { recursive: true });
    await cp(path.join(repoRoot, 'dashboard'), path.join(authorizationExtensionPath, 'dashboard'), { recursive: true });
    const optionsPath = path.join(authorizationExtensionPath, 'options', 'index.html');
    const optionsHtml = await readFile(optionsPath, 'utf8');
    await writeFile(optionsPath, optionsHtml.replace('</head>', '<script defer src="smoke-options.js"></script>\n</head>'));
    await writeFile(path.join(authorizationExtensionPath, 'options', 'smoke-options.js'),
      `(${optionsFixture.toString()})();\n`);
    await writeFile(path.join(authorizationExtensionPath, 'shared/graphql.js'), fixtureGraphSource);
    const routeSource = await readFile(path.join(repoRoot, 'shared/routes.js'), 'utf8');
    const fixtureRouteSource = routeSource.replace(/"https:\/\/www\.instagram\.com",\s*"https:\/\/instagram\.com",/, `"${origin}",`);
    assert.notEqual(fixtureRouteSource, routeSource, 'route allowlist must be adapted');
    assert.doesNotMatch(fixtureRouteSource, /https:\/\/(?:www\.)?instagram\.com/);
    await writeFile(path.join(authorizationExtensionPath, 'shared/routes.js'), fixtureRouteSource);
    const authorizationSource = await readFile(path.join(repoRoot, 'authorization.js'), 'utf8');
    const fixtureAuthorizationSource = authorizationSource
      .replace(/\{ url: \[\{ schemes: \["https"\], hostEquals: "www\.instagram\.com" \},\s*\{ schemes: \["https"\], hostEquals: "instagram\.com" \}\] \}/, '{ url: [{ schemes: ["http"], hostEquals: "127.0.0.1" }] }')
      .replace('url.protocol === "https:" && ["www.instagram.com", "instagram.com"].includes(url.hostname)', `url.origin === "${origin}"`);
    assert.notEqual(fixtureAuthorizationSource, authorizationSource, 'authorization origin must be adapted');
    assert.doesNotMatch(fixtureAuthorizationSource, /(?:www\.)?instagram\.com/);
    await writeFile(path.join(authorizationExtensionPath, 'authorization.js'), fixtureAuthorizationSource);
    const youtubeRoutesPath = path.join(authorizationExtensionPath, 'shared/youtube-routes.js');
    const youtubeRouteSource = await readFile(youtubeRoutesPath, 'utf8');
    const fixtureYoutubeRoutes = youtubeRouteSource.replace('const u = new URL(value);', `const u = new URL(value);
      if (u.origin === ${JSON.stringify(origin)} && u.pathname.startsWith('/youtube-fixture/')) {
        u.href = 'https://www.youtube.com' + u.pathname.slice('/youtube-fixture'.length) + u.search;
      }`);
    assert.notEqual(fixtureYoutubeRoutes, youtubeRouteSource, 'YouTube loopback route adapter must apply');
    await writeFile(youtubeRoutesPath, fixtureYoutubeRoutes);
    const youtubeGatePath = path.join(authorizationExtensionPath, 'content/youtube-gate.js');
    const youtubeGateSource = await readFile(youtubeGatePath, 'utf8');
    const fixtureYoutubeGate = youtubeGateSource.replace('mode: "closed"', 'mode: "open"')
      .replace('https://www.youtube.com/results?', `${origin}/youtube-fixture/results?`);
    assert.notEqual(fixtureYoutubeGate, youtubeGateSource, 'YouTube fixture gate adapter must apply');
    await writeFile(youtubeGatePath, fixtureYoutubeGate);
    await writeFile(path.join(authorizationExtensionPath, 'smoke-options-background.js'), `browser.runtime.onMessage.addListener((message, sender) => {
      if (message?.type === 'antiscroll-smoke-open-options') return browser.runtime.openOptionsPage();
      if (message?.type === 'antiscroll-smoke-tab-context') return Promise.resolve({
        cookieStoreId: sender.tab?.cookieStoreId ?? null,
        incognito: sender.tab?.incognito === true,
      });
    });\n`);
    await writeFile(path.join(authorizationExtensionPath, 'content/smoke-bootstrap.js'), `document.documentElement.setAttribute('data-smoke-options', browser.runtime.getURL('options/index.html'));
      const expose = result => document.documentElement.setAttribute('data-smoke-options-result', JSON.stringify(result ?? null));
      browser.storage.local.get('smokeOptions').then(result => expose(result.smokeOptions));
      browser.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.smokeOptions) expose(changes.smokeOptions.newValue);
      });
      document.addEventListener('antiscroll-smoke-options-command', event => browser.storage.local.set({smokeOptionsCommand: JSON.parse(event.detail)}));
      document.addEventListener('antiscroll-smoke-open-options', () => browser.runtime.sendMessage({type:'antiscroll-smoke-open-options'}).catch(error => document.documentElement.setAttribute('data-smoke-options-error', String(error))));\n`);
    await writeFile(path.join(authorizationExtensionPath, 'content/smoke-read-authorization.js'), `(() => {
      function expose(value) {
        document.documentElement?.setAttribute('data-smoke-authorization', JSON.stringify(value ?? null));
      }
      document.addEventListener('antiscroll-smoke-word-count', async event => {
        const { settings } = await browser.storage.local.get('settings');
        await browser.storage.local.set({ settings: { ...settings, wordCount: Number(event.detail) } });
        document.documentElement.setAttribute('data-smoke-word-count', String(event.detail));
      });
      document.addEventListener('antiscroll-smoke-browse-seconds', async event => {
        const { settings } = await browser.storage.local.get('settings');
        const browseSeconds = Number(event.detail);
        await browser.storage.local.set({ settings: { ...settings, browseSeconds } });
        document.documentElement.setAttribute('data-smoke-browse-seconds', String(browseSeconds));
      });
      globalThis.AntiScrollUnreadSession.subscribe(({ kind, count, titleCount }) => {
        document.documentElement?.setAttribute('data-smoke-signal', JSON.stringify({ kind, count, titleCount }));
      });
      browser.runtime.sendMessage({type:'antiscroll-smoke-tab-context'}).then(async context => {
        document.documentElement?.setAttribute('data-smoke-tab-context', JSON.stringify(context));
        const key = (context.incognito ? 'private:' : 'regular:') + context.cookieStoreId;
        const showContext = contexts => expose(contexts?.[key]);
        browser.storage.onChanged.addListener((changes, area) => {
          if (area === 'local' && changes.authorizationContexts) showContext(changes.authorizationContexts.newValue);
        });
        const result = await browser.storage.local.get('authorizationContexts');
        showContext(result.authorizationContexts);
      });
    })();\n`);
    await writeFile(path.join(authorizationExtensionPath, 'manifest.json'), `${JSON.stringify(authorizationManifest, null, 2)}\n`);
    return { origin, extensionId: authorizationManifest.browser_specific_settings.gecko.id };
  }

  browserProcess = spawn(zenPath, [
    '--headless',
    '--no-remote',
    `--profile=${profilePath}`,
    `--remote-debugging-port=${remotePort}`,
    'about:blank',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  console.log(`Started isolated Zen process ${browserProcess.pid}`);
  browserProcess.stderr.setEncoding('utf8');
  browserProcess.stderr.on('data', chunk => { stderr += chunk; });
  socket = await connectBiDi(remotePort);
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id || !pendingCommands.has(message.id)) return;
    const pending = pendingCommands.get(message.id);
    pendingCommands.delete(message.id);
    if (message.error) pending.reject(new Error(`${message.error}: ${message.message}`));
    else pending.resolve(message.result);
  });

  const session = await command('session.new', { capabilities: { alwaysMatch: {} } });
  assert.equal(session.capabilities.browserName, 'zen');
  assert.equal(session.capabilities['moz:headless'], true);
  console.log(`Zen ${session.capabilities.browserVersion} headless on ${session.capabilities.platformName}`);

  // Verify that Zen accepts the real production manifest unchanged.
  const productionInstall = await command('webExtension.install', {
    extensionData: { type: 'path', path: repoRoot },
  });
  assert.equal(productionInstall.extension, manifest.browser_specific_settings.gecko.id);
  assert.equal(manifest.browser_action?.default_title, 'AntiScroll settings', 'toolbar action must be registered');
  assert.equal(manifest.browser_action?.default_popup, undefined, 'toolbar action must remain a click handler');
  assert.equal(manifest.options_ui?.page, 'options/index.html', 'toolbar destination must be registered');

  // Verify the actual temporary observer manifest is accepted unchanged.
  const observerManifest = JSON.parse(await readFile(path.join(repoRoot, '.live-media-diagnostic', 'manifest.json'), 'utf8'));
  const observerInstall = await command('webExtension.install', {
    extensionData: { type: 'path', path: path.join(repoRoot, '.live-media-diagnostic') },
  });
  assert.equal(observerInstall.extension, observerManifest.browser_specific_settings.gecko.id);
  await command('webExtension.uninstall', { extension: observerInstall.extension });

  // Test the document-start gate on a loopback-only manifest copy and fixture.
  const fixtureInstall = await command('webExtension.install', {
    extensionData: { type: 'path', path: fixtureExtensionPath },
  });
  assert.match(fixtureInstall.extension, /^antiscroll-smoke-/);
  if (!optionsOnly) {
  const { context } = await command('browsingContext.create', { type: 'tab' });
  assert.ok(context, 'a fresh isolated browser tab is available');

  const startedAt = performance.now();
  await command('browsingContext.navigate', {
    context,
    url: `http://127.0.0.1:${fixturePort}/slow-fixture`,
    wait: 'none',
  });
  const commitToCheckMs = Math.round(performance.now() - startedAt);
  const earlyState = await waitForFixture(context, state => state.gateDirectChild, 'gate host did not mount before body');
  assert.equal(earlyState.hasBody, false, `fixture body arrived before the first check (${commitToCheckMs}ms)`);
  assert.equal(earlyState.gateVisible, null, 'the page begins covered');
  console.log(`PASS early gate: host mounted with no body (${commitToCheckMs} ms from navigate command)`);

  const hydratedState = await waitForFixture(context, state => state.hasBody && state.firstFrame, 'slow fixture first frame did not arrive');
  const bodyObservedMs = Math.round(performance.now() - startedAt);
  assert.equal(hydratedState.gateDirectChild, true);
  assert.equal(hydratedState.bodyInert, true);
  assert.equal(hydratedState.bodyVisibility, 'hidden');
  assert.equal(hydratedState.firstFrame.bodyVisibility, 'hidden', 'user-origin CSS must override fixture author !important');
  assert.equal(hydratedState.firstFrame.bodyOpacity, '0');
  assert.equal(hydratedState.firstFrame.gatePresent, true);
  assert.equal(hydratedState.firstFrame.pageVisible, false);
  assert.equal(hydratedState.activeElement, 'antiscroll-gate');
  assert.equal(hydratedState.gateHeading, 'Checking DMs…');
  assert.equal(hydratedState.leaveLabel, 'Leave Instagram');
  assert.equal(hydratedState.gateDisplay, 'grid');
  console.log(`PASS first body: body inert and hidden (${bodyObservedMs} ms from navigate command; ${slowBodyMs} ms server delay)`);

  const dragHeading = JSON.parse(await evaluate(context, `(() => {
    const heading = ${gateShadow}.querySelector('h1');
    const range = document.createRange();
    range.selectNodeContents(heading);
    const rect = range.getClientRects()[0];
    document.getSelection()?.removeAllRanges();
    return JSON.stringify({ startX: Math.round(rect.left + 2), endX: Math.round(rect.right - 2),
      y: Math.round(rect.top + rect.height / 2), selection: getComputedStyle(heading.closest('dialog')).userSelect });
  })()`));
  assert.equal(dragHeading.selection, 'none');
  await command('input.performActions', { context, actions: [{ type: 'pointer', id: 'smoke-mouse',
    parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', x: dragHeading.startX, y: dragHeading.y, origin: 'viewport', duration: 0 },
      { type: 'pointerDown', button: 0 },
      { type: 'pointerMove', x: dragHeading.endX, y: dragHeading.y, origin: 'viewport', duration: 80 },
      { type: 'pointerUp', button: 0 },
    ],
  }] });
  assert.equal(await evaluate(context, 'document.getSelection()?.toString() ?? ""'), '', 'dragging the pause heading must not select it');

  const theme = JSON.parse(await evaluate(context, `(() => {
    const host = document.getElementById('antiscroll-gate');
    const shadow = host.shadowRoot;
    const dialog = shadow.querySelector('dialog');
    const glow = shadow.querySelector('.cursor-glow');
    const viewport = glow.parentElement;
    const lava = shadow.querySelector('.lava-field');
    const liquid = lava.querySelector('svg.lava-liquid');
    const plasma = liquid.querySelector('g.lava-plasma');
    const goo = liquid.querySelector('defs filter#antiscroll-lava-goo');
    const [blur, threshold, blend, soften] = goo.children;
    const matrix = threshold.getAttribute('values').trim().split(/[\\s,]+/).map(Number);
    const stacking = element => Number(getComputedStyle(element).zIndex);
    const groups = Array.from(plasma.querySelectorAll('g.lava-cluster'), cluster => ({
      animated: getComputedStyle(cluster).animationName === 'lava-travel' && getComputedStyle(cluster).animationPlayState === 'running',
      blobs: Array.from(cluster.querySelectorAll('ellipse.lava-blob'), blob => {
        const style = getComputedStyle(blob);
        const bounds = blob.getBBox();
        return { painted: style.fill !== 'none' && parseFloat(style.fillOpacity) > 0,
          animated: style.animationName !== 'none' && style.animationPlayState === 'running',
          sized: bounds.width > 0 && bounds.height > 0,
          positioned: ['cx', 'cy'].every(property => Number.isFinite(parseFloat(blob.getAttribute(property)))),
          main: blob.classList.contains('lava-main'), satellite: blob.classList.contains('lava-satellite'),
          pointerEvents: style.pointerEvents };
      })
    }));
    return JSON.stringify({ root: getComputedStyle(document.documentElement).backgroundColor,
      dialog: getComputedStyle(dialog).backgroundColor,
      accent: getComputedStyle(dialog).getPropertyValue('--accent').trim(),
      brandColor: getComputedStyle(shadow.querySelector('.brand')).color,
      gradient: getComputedStyle(glow).backgroundImage,
      hitTesting: getComputedStyle(viewport).pointerEvents,
      lavaDecorative: viewport.getAttribute('aria-hidden') === 'true' && getComputedStyle(lava).pointerEvents === 'none',
      lavaBehindContent: stacking(lava) < stacking(glow) && stacking(viewport) < stacking(shadow.querySelector('section')),
      lavaBackground: getComputedStyle(lava).backgroundColor,
      lavaColors: Array.from(liquid.querySelectorAll('radialGradient stop'), stop => getComputedStyle(stop).stopColor),
      goo: { primitives: Array.from(goo.children, primitive => primitive.localName),
        units: goo.getAttribute('filterUnits'), layerCount: liquid.querySelectorAll('g.lava-plasma').length,
        reference: plasma.getAttribute('filter'), activeFilter: getComputedStyle(plasma).filter,
        staticLayer: getComputedStyle(plasma).animationName === 'none',
        deviation: Number(blur.getAttribute('stdDeviation')), finalDeviation: Number(soften.getAttribute('stdDeviation')),
        alphaGain: matrix[18], alphaOffset: matrix[19],
        connected: (!threshold.hasAttribute('in') || threshold.getAttribute('in') === blur.getAttribute('result')) &&
          (!blend.hasAttribute('in') || [blend.getAttribute('in'), blend.getAttribute('in2')].includes(threshold.getAttribute('result'))) &&
          (!soften.hasAttribute('in') || soften.getAttribute('in') === blend.getAttribute('result')) },
      groups,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches });
  })()`));
  assert.equal(theme.root, 'rgb(0, 0, 0)');
  assert.equal(theme.dialog, 'rgb(0, 0, 0)');
  assert.equal(theme.accent, '#f0d3c9');
  assert.equal(theme.brandColor, 'rgb(185, 170, 166)');
  await assertButtonGlass(context, 2);
  assert.match(theme.gradient, /radial-gradient/);
  assert.equal(theme.hitTesting, 'none');
  assert.equal(theme.lavaDecorative, true, 'lava field must be decorative and non-interactive');
  assert.equal(theme.lavaBehindContent, true, 'lava field must sit behind the particle globe and controls');
  assert.equal(theme.lavaBackground, 'rgb(0, 0, 0)');
  assert.deepEqual(theme.lavaColors, ['rgb(68, 68, 68)', 'rgb(136, 136, 136)', 'rgb(255, 255, 255)'],
    'lava gradient must use neutral gray and white');
  assert.deepEqual(theme.goo.primitives, ['feGaussianBlur', 'feColorMatrix', 'feBlend', 'feGaussianBlur'],
    'goo filter must blur, threshold, blend, and soften the silhouette');
  assert.equal(theme.goo.units, 'userSpaceOnUse', 'goo filter must use a stable viewport-relative region');
  assert.ok(theme.goo.layerCount === 1 && theme.goo.reference === 'url(#antiscroll-lava-goo)' &&
    /antiscroll-lava-goo/.test(theme.goo.activeFilter) && theme.goo.staticLayer,
    'a single stationary layer must use the active goo filter');
  assert.ok(theme.goo.deviation > 0 && theme.goo.finalDeviation > 0 &&
    theme.goo.alphaGain > 1 && theme.goo.alphaOffset < 0 && theme.goo.connected,
    'goo filter must connect the positive blurs, sharp alpha threshold and blend');
  function assertLavaCounts(groups) {
    assert.ok(groups.length >= 2 && groups.length <= 4, 'lava field must contain 2–4 clusters');
    for (const blobs of groups) {
      const mains = blobs.filter(blob => blob.main).length;
      const satellites = blobs.filter(blob => blob.satellite).length;
      assert.ok(mains === 1 && satellites >= 1 && satellites <= 2 &&
        blobs.every(blob => blob.main !== blob.satellite), 'each lava cluster must contain one main ellipse with 1–2 satellites');
    }
  }
  assertLavaCounts(theme.groups.map(group => group.blobs));
  assert.ok(theme.groups.every(group => group.animated), 'each lava cluster must have an active travel animation');
  assert.ok(theme.groups.flatMap(group => group.blobs).every(blob => blob.painted && blob.animated && blob.sized && blob.positioned && blob.pointerEvents === 'none'),
    'lava blobs must paint and animate without intercepting input');
  assert.equal(theme.reducedMotion, reducedMotion, 'fixture motion preference');
  await waitForValue(context, `Boolean(${gateShadow}.querySelector('.particle-globe-layer'))`, Boolean,
    'globe canvas did not mount for motion checks');
  assertGateMotion(await readGateMotion(context));
  await assertButtonMotion(context);
  const lavaMotion = ['--anchor-x', '--anchor-y',
    '--rise-x', '--rise-y', '--drift-x', '--drift-y', '--return-x', '--return-y', '--angle', '--duration', '--delay'];
  const readLavaParameters = () => evaluate(context, `JSON.stringify(Array.from(${gateShadow}.querySelectorAll('.lava-cluster'),
    cluster => ({ motion: Object.fromEntries(${JSON.stringify(lavaMotion)}.map(property => [property, cluster.style.getPropertyValue(property)])),
      blobs: Array.from(cluster.querySelectorAll('.lava-blob'), blob => ({ geometry: Object.fromEntries(${JSON.stringify([...lavaMotion, '--blob-width', '--blob-height'])}.map(property => [property, blob.style.getPropertyValue(property)])),
        main: blob.classList.contains('lava-main'), satellite: blob.classList.contains('lava-satellite'),
        center: ['cx', 'cy'].map(property => blob.getAttribute(property)) })) })))`);
  function assertLavaMotion(motion) {
    assert.ok(Object.values(motion).every(value => Number.isFinite(parseFloat(value))), 'lava parameters must be valid numeric CSS values');
    const duration = parseFloat(motion['--duration']);
    const delay = parseFloat(motion['--delay']);
    assert.ok(duration > 0 && delay <= 0 && delay >= -duration, 'lava animation phase must be within its cycle');
  }
  function assertLavaParameters(signature) {
    const parameters = JSON.parse(signature);
    assertLavaCounts(parameters.map(group => group.blobs));
    for (const group of parameters) {
      assertLavaMotion(group.motion);
      for (const { geometry: blob, center } of group.blobs) {
        assertLavaMotion(blob);
        assert.ok(center.every(value => Number.isFinite(parseFloat(value))), 'lava ellipses must have numeric centers');
        assert.ok(parseFloat(blob['--blob-width']) > 0 && parseFloat(blob['--blob-height']) > 0, 'lava blobs must have positive dimensions');
      }
    }
  }
  const initialLavaParameters = await readLavaParameters();
  assertLavaParameters(initialLavaParameters);
  await command('browsingContext.activate', { context });
  const lavaTransforms = `JSON.stringify(['.lava-cluster', '.lava-satellite'].map(selector => getComputedStyle(${gateShadow}.querySelector(selector)).transform))`;
  const initialLavaTransforms = JSON.parse(await evaluate(context, lavaTransforms));
  await waitForValue(context, lavaTransforms, value => JSON.parse(value).every((transform, i) => transform !== initialLavaTransforms[i]),
    'lava cluster travel and satellite drift did not advance');
  console.log('PASS lava field: decorative background animates behind the globe and foreground');
  if (globe1440p) await setViewport(context, { width: 2560, height: 1440 });
  await waitForValue(context, `Boolean(${particleCanvas}?.width > 1)`, Boolean, 'projected globe did not initialize');
  const canvasSize = JSON.parse(await evaluate(context, `JSON.stringify({
    width: ${particleCanvas}.width, height: ${particleCanvas}.height,
  })`));
  assert.ok(canvasSize.width > 1 && canvasSize.width <= 1024);
  assert.equal(canvasSize.width, canvasSize.height);
  await evaluate(context, `(() => {
    const dialog = document.querySelector('#antiscroll-gate').shadowRoot.querySelector('dialog');
    dialog.addEventListener('pointermove', event => {
      dialog.dataset.smokePointer = JSON.stringify({ x: event.clientX, y: event.clientY, trusted: event.isTrusted });
    }, { once: true });
    document.dispatchEvent(new CustomEvent('antiscroll-smoke-globe-timing', { detail: 'start' }));
    return true;
  })()`);
  await command('input.performActions', { context, actions: [{
    type: 'pointer', id: 'smoke-mouse', parameters: { pointerType: 'mouse' }, actions: [
      { type: 'pointerMove', x: 40, y: 100, origin: 'viewport', duration: 0 },
    ],
  }] });
  await waitForValue(context, `(() => {
    const shadow = document.querySelector('#antiscroll-gate').shadowRoot;
    const glow = shadow.querySelector('.cursor-glow');
    const rect = glow.getBoundingClientRect();
    return JSON.stringify({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2,
      width: innerWidth, height: innerHeight,
      transform: glow.style.transform, hidden: document.hidden,
      reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
      pointer: JSON.parse(shadow.querySelector('dialog').dataset.smokePointer || 'null') });
  })()`, value => {
    const state = JSON.parse(value);
    const dx = state.x - state.width / 2;
    const dy = state.y - state.height / 2;
    return state.pointer?.trusted && dx < 0 && dy < 0 && Math.hypot(dx, dy) <= 37;
  }, 'cursor glow did not lean toward the real pointer');
  // The globe keeps drawing after the pointer settles. Give the headless
  // compositor time to deliver frames before collecting CPU samples.
  await delay(2000);
  const timings = JSON.parse(await evaluate(context, `(() => {
    document.dispatchEvent(new CustomEvent('antiscroll-smoke-globe-timing', { detail: 'stop' }));
    return document.documentElement.getAttribute('data-smoke-globe-timings');
  })()`));
  assert.ok(timings.length >= 6, 'animation callback samples were captured');
  timings.sort((a, b) => a - b);
  const p95 = timings[Math.ceil(timings.length * 0.95) - 1];
  console.log(`PASS projected globe: ${canvasSize.width}px canvas, bounded real cursor motion and ${timings.length} animation callback samples (p95 ${p95.toFixed(3)} ms, max ${timings.at(-1).toFixed(3)} ms CPU)`);
  {
    const cadence = JSON.parse(await evaluate(context, "document.documentElement.getAttribute('data-smoke-globe-cadence')"));
    assert.ok(cadence.drawTimes.length >= 6, 'globe submits repeated rotation draws');
    assert.ok(cadence.drawTimes.length <= cadence.callbackTimes.length, 'at most one draw per animation callback');
    const drawIntervals = cadence.drawTimes.slice(1).map((time, i) => time - cadence.drawTimes[i]);
    assert.ok(drawIntervals.every(interval => interval > 0), 'no catch-up draw bursts');
    drawIntervals.sort((a, b) => a - b);
    const average = drawIntervals.reduce((sum, interval) => sum + interval, 0) / drawIntervals.length;
    const p99Interval = drawIntervals[Math.ceil(drawIntervals.length * 0.99) - 1];
    const slowest = drawIntervals.slice(-Math.ceil(drawIntervals.length * 0.01));
    const low = 1000 * slowest.length / slowest.reduce((sum, interval) => sum + interval, 0);
    console.log(`GLOBE DRAW CADENCE: ${cadence.drawTimes.length} draws, ${(1000 / average).toFixed(2)} FPS equivalent, p99 ${p99Interval.toFixed(2)} ms, 1% low ${low.toFixed(2)} FPS equivalent (submission timestamps)`);

    const viewport = JSON.parse(await evaluate(context, 'JSON.stringify({ x: innerWidth / 2, y: innerHeight / 2 })'));
    const move = (x, y, duration = 0) => ({ type: 'pointerMove', x: Math.round(x), y: Math.round(y), origin: 'viewport', duration });
    const pointerActions = actions => command('input.performActions', { context, actions: [{
      type: 'pointer', id: 'smoke-mouse', parameters: { pointerType: 'mouse' }, actions,
    }] });
    const timingCommand = detail => evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-globe-timing', { detail: '${detail}' })); true`);
    const reportTiming = async label => {
      await timingCommand('stop');
      const sample = JSON.parse(await evaluate(context, `JSON.stringify({
        cpu: JSON.parse(document.documentElement.getAttribute('data-smoke-globe-timings')),
        ...JSON.parse(document.documentElement.getAttribute('data-smoke-globe-cadence'))
      })`));
      assert.ok(sample.cpu.length >= 6 && sample.drawTimes.length >= 6, `${label} needs animation samples`);
      const intervals = sample.drawTimes.slice(1).map((time, i) => time - sample.drawTimes[i]).sort((a, b) => a - b);
      assert.ok(intervals.every(interval => interval > 0), `${label} has no draw bursts`);
      sample.cpu.sort((a, b) => a - b);
      const slow = intervals.slice(-Math.max(1, Math.ceil(intervals.length * .01)));
      const p95 = sample.cpu[Math.ceil(sample.cpu.length * .95) - 1];
      const cpuP99 = sample.cpu[Math.ceil(sample.cpu.length * .99) - 1];
      const p99 = intervals[Math.ceil(intervals.length * .99) - 1];
      const low = 1000 * slow.length / slow.reduce((sum, value) => sum + value, 0);
      console.log(`GLOBE ${label}: ${sample.cpu.length} callbacks, ${sample.drawTimes.length} draws, CPU p95 ${p95.toFixed(3)} ms, p99 ${cpuP99.toFixed(3)} ms, max ${sample.cpu.at(-1).toFixed(3)} ms, draw p99 ${p99.toFixed(2)} ms, 1% low ${low.toFixed(2)} FPS equivalent`);
    };

    // Inspect real WebGL output at a fixed pose. Readback runs separately from
    // the performance samples and is confined to the disposable fixture.
    const webgl = await evaluate(context, `Boolean(${particleCanvas}.getContext('webgl'))`);
    if (canvasFallback) assert.equal(webgl, false, 'forced Canvas fallback must be used');
    if (webgl) {
      await delay(800);
      const captureImages = process.env.ANTISCROLL_GLOBE_DISPLACEMENT_PREVIEW === '1';
      await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-globe-inspect', { detail: '${captureImages ? 'preview' : ''}' })); true`);
      await pointerActions([move(viewport.x - 100, viewport.y), move(viewport.x + 100, viewport.y, 30)]);
      const inspection = JSON.parse(await waitForValue(context,
        "document.documentElement.getAttribute('data-smoke-globe-inspection')", value => typeof value === 'string' && value.length > 0,
        'active displacement did not reach the WebGL renderer'));
      assert.ok(inspection.activePixels > 0 && inspection.changedPixels > 0, 'displacement changes rendered pixels at the same pose');
      console.log(`PASS globe displacement: ${inspection.changedPixels} changed pixels in WebGL readback`);
      if (captureImages) {
        const images = JSON.parse(await evaluate(context, "document.documentElement.getAttribute('data-smoke-globe-images')"));
        for (const [index, name] of ['active', 'idle'].entries()) {
          assert.match(images[index], /^data:image\/png;base64,/);
          const imagePath = path.join(tempRoot, `antiscroll-globe-displacement-${name}.png`);
          await writeFile(imagePath, Buffer.from(images[index].split(',')[1], 'base64'));
          console.log(`Captured fixture preview: ${imagePath}`);
        }
      }
      if (globe1440p) {
        await pointerActions([move(viewport.x - 60, viewport.y)]);
        await delay(800);
        await evaluate(context, `document.documentElement.removeAttribute('data-smoke-globe-inspection');
          document.dispatchEvent(new CustomEvent('antiscroll-smoke-globe-inspect')); true`);
        await pointerActions([move(viewport.x + 60, viewport.y, 1200)]);
        const slow = JSON.parse(await waitForValue(context,
          "document.documentElement.getAttribute('data-smoke-globe-inspection')", value => typeof value === 'string' && value.length > 0,
          'slow pointer motion did not reach the WebGL renderer'));
        assert.ok(slow.changedPixels > 0 && slow.peakStroke < 0.3, 'slow motion should cause gentle visible displacement');
        console.log(`PASS slow globe sweep: peak stroke ${slow.peakStroke.toFixed(3)}, ${slow.changedPixels} changed pixels`);
      }
    } else {
      console.log('GLOBE WebGL readback skipped: browser selected the 2D fallback');
    }
    await delay(1200);
    await timingCommand('start');
    await delay(3000);
    await reportTiming('IDLE');
    await evaluate(context, `(() => {
      const dialog = document.querySelector('#antiscroll-gate').shadowRoot.querySelector('dialog');
      dialog.dataset.smokeFlickCount = '0';
      dialog.addEventListener('pointermove', event => {
        if (event.isTrusted && event.pointerType === 'mouse') {
          dialog.dataset.smokeFlickCount = String(Number(dialog.dataset.smokeFlickCount) + 1);
        }
      }, { once: false });
      return true;
    })()`);
    await timingCommand('start');
    await pointerActions(Array.from({ length: 40 }, (_, i) => move(viewport.x + (i % 2 ? -100 : 100), viewport.y + (i % 2 ? -45 : 45), 75)));
    await reportTiming('REPEATED FLICKS');
    const trustedFlicks = Number(await evaluate(context, "document.querySelector('#antiscroll-gate').shadowRoot.querySelector('dialog').dataset.smokeFlickCount"));
    assert.ok(trustedFlicks >= 10, `expected repeated trusted pointer movement, got ${trustedFlicks}`);
    if (globe1440p && process.env.ANTISCROLL_VIEWPORT_PREVIEWS === '1') {
      await pointerActions([move(viewport.x, viewport.y)]);
      await delay(850);
      await captureViewport(context, `globe-1440p-${webgl ? 'webgl' : 'canvas'}`);
    }
  }

  if (!globeOnly) {
  const initialDetection = await waitForFixture(context, state => state.detection?.kind === 'unknown', 'initial empty badge was not unknown');
  assert.equal(initialDetection.detection.count, null);
  await evaluate(context, `document.title = '(1) Instagram'; true`);
  const titleOnly = await waitForFixture(context, state => state.detection?.titleCount === 1, 'title-only count was not observed');
  assert.equal(titleOnly.detection.kind, 'unknown');
  assert.equal(titleOnly.detection.count, null);

  async function fetchGraph(mode) {
    await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-fetch', { detail: '${mode}' })); true`);
    await waitForFixture(context, state => state.graphResponse?.mode === mode, `native ${mode} response was not observed by fixture page`);
    await evaluate(context, `document.dispatchEvent(new Event('antiscroll-smoke-request-info')); true`);
    const state = await waitForFixture(context, state => state.nativeRequest?.mode === mode, `native ${mode} request was not observed by fixture probe`);
    assert.deepEqual(Buffer.from(state.graphResponse.bytes), Buffer.from(graphBodies[mode]), `native response bytes remained intact (${mode})`);
    return state;
  }
  const zeroGraph = await fetchGraph('zero');
  const nativeDocumentSupported = zeroGraph.nativeRequest.hasDocumentId && zeroGraph.nativeRequest.hasTabId &&
    zeroGraph.nativeRequest.isTopFrame && zeroGraph.nativeRequest.hasDocumentUrl;
  if (nativeDocumentSupported) {
    const zeroResult = await waitForFixture(context, state => state.detection?.source === 'graphql', 'native partial zero was not delivered');
    assert.equal(zeroResult.detection.kind, 'unknown');
    assert.equal(zeroResult.detection.coverage, 'partial');
  }
  await fetchGraph('positive');
  if (nativeDocumentSupported) {
    const positiveResult = await waitForFixture(context, state => state.detection?.source === 'graphql' && state.detection.kind === 'positive', 'native positive was not delivered');
    assert.equal(positiveResult.detection.count, 1);
    assert.equal(positiveResult.detection.coverage, 'partial');
    console.log(`PASS native detector: partial zero unknown, positive classification delivered, decision latency ${positiveResult.detection.decisionLatencyMs.toFixed(2)} ms`);
  } else {
    const unsupportedState = await readFixtureState(context);
    assert.equal(unsupportedState.detection.kind, 'unknown');
    assert.equal(unsupportedState.detection.source, 'badge');
    console.log(`PASS native detector fail-safe: required request metadata unavailable (${JSON.stringify(zeroGraph.nativeRequest)}); stream observation skipped and unread remains unknown`);
  }
  await fetchGraph('malformed');
  console.log('PASS native response pass-through: valid and malformed streamed responses retained exact bytes');
  await evaluate(context, `document.querySelector('#messages-badge').textContent = '9+'; true`);
  const positiveBadge = await waitForFixture(context, state => state.detection?.kind === 'positive', 'positive badge was not observed');
  assert.equal(positiveBadge.detection.count, 9);
  await evaluate(context, `document.querySelector('#messages-badge').textContent = 'Messages'; true`);
  const unsupportedBadge = await waitForFixture(context, state => state.detection?.kind === 'unknown', 'unsupported text in badge did not invalidate readiness');
  assert.equal(unsupportedBadge.detection.count, null);
  await evaluate(context, `document.querySelector('#messages-badge').textContent = '1'; true`);
  await waitForFixture(context, state => state.detection?.kind === 'positive', 'badge did not reestablish positive after unsupported text');
  await evaluate(context, `document.querySelector('#messages-badge').remove(); true`);
  const readBadge = await waitForFixture(context, state => state.detection?.kind === 'zero', 'badge removal did not establish zero');
  assert.equal(readBadge.detection.count, 0);
  await fetchGraph('delayedPositive');
  // Native classification is asynchronous across extension contexts. Allow
  // time for a delayed startup summary to reach an already initialized badge.
  await delay(100);
  const afterLateNative = await readFixtureState(context);
  assert.equal(afterLateNative.detection.kind, 'zero', 'native positive must not override an initialized zero badge');
  assert.equal(afterLateNative.detection.sequence, readBadge.detection.sequence);
  console.log('PASS evidence ordering: initialized zero badge outranked a later native positive response');
  await evaluate(context, `document.querySelector('#messages').replaceWith(Object.assign(document.createElement('a'), { id: 'messages-replacement', href: '/direct/inbox/', innerHTML: '<span data-label>Messages</span><span></span>' })); true`);
  const replacedBadge = await waitForFixture(context, state => state.detection?.kind === 'unknown', 'replacement badge did not invalidate readiness');
  assert.equal(replacedBadge.detection.count, null);
  console.log(`PASS DOM detector: empty/title-only unknown, 9+ positive, unsupported badge text unknown, reinitialized badge removal zero, replacement unknown (positive decision latency ${positiveBadge.detection.decisionLatencyMs.toFixed(2)} ms)`);

  await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'reveal' })); true`);
  const revealedState = await waitForFixture(context, state => state.gateCovered === 'false', 'gate did not reveal');
  assert.equal(revealedState.bodyInert, false);
  assert.equal(await evaluate(context, "document.querySelector('#antiscroll-gate').shadowRoot.querySelector('.cursor-glow').style.transform"), '', 'revealing Instagram resets the glow');
  assert.equal(await evaluate(context, `Array.from(${gateShadow}.querySelectorAll('.lava-blob, .lava-cluster')).every(element => element.getAnimations().length === 0)`),
    true, 'revealing Instagram must stop lava animations');
  assert.equal(await evaluate(context, `Array.from(${gateShadow}.querySelectorAll('.brand, .gate-intro, .gate-actions, .particle-globe-layer'))
    .every(element => element.getAnimations().length === 0)`), true, 'revealing must stop foreground motion');
  assert.equal(revealedState.bodyVisibility, 'visible');
  assert.equal(revealedState.draft, 'saved locally');
  console.log('PASS reveal: page unfrozen and draft preserved');

  const reopenedMotion = JSON.parse(await evaluate(context, `(() => {
    document.getElementById('draft').value = 'edited draft';
    document.getElementById('draft').focus();
    const cover = () => document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'cover' }));
    cover();
    const shadow = ${gateShadow};
    const foreground = Array.from(shadow.querySelectorAll('.brand, .gate-intro, .gate-actions'));
    const before = foreground.map(element => element.getAnimations());
    const status = shadow.getElementById('gate-status');
    status.textContent = 'Changed status';
    cover();
    const after = foreground.map(element => element.getAnimations());
    return JSON.stringify({ counts: before.map(animations => animations.length),
      preserved: before.every((animations, index) => animations.length === after[index].length &&
        animations.every((animation, position) => animation === after[index][position])) });
  })()`));
  if (!reducedMotion) {
    assert.ok(reopenedMotion.counts.every(count => count > 0), 'reopening must start foreground entrances');
  }
  assert.equal(reopenedMotion.preserved, true, 'status changes must not restart foreground entrances');
  const coveredAgain = await waitForFixture(context, state => state.gateCovered === 'true', 'gate did not cover after reveal');
  assert.equal(coveredAgain.bodyInert, true);
  assert.equal(coveredAgain.bodyVisibility, 'hidden');
  assert.equal(coveredAgain.draft, 'edited draft');
  assert.equal(coveredAgain.activeElement, 'antiscroll-gate');
  assert.equal(await readLavaParameters(), initialLavaParameters, 'revealing and covering the same document must retain its lava parameters');
  console.log('PASS cover: page hidden, focus returned to gate, draft retained');

  await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'reveal' })); true`);
  const focusRestored = await waitForFixture(context, state => state.gateCovered === 'false', 'gate did not reveal after cover');
  assert.equal(focusRestored.activeElement, 'draft');
  assert.equal(focusRestored.draft, 'edited draft');
  console.log('PASS re-reveal: prior draft focus restored');

  await evaluate(context, `(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'native-modal';
    dialog.innerHTML = '<label>Modal draft <input id="modal-draft" value="draft in native modal"></label>';
    document.body.append(dialog);
    dialog.showModal();
    document.getElementById('modal-draft').focus();
    document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'cover' }));
    return true;
  })()`);
  const coveredModal = await waitForFixture(context, state => state.gateCovered === 'true', 'cover did not complete with a native modal open');
  assert.equal(coveredModal.activeElement, 'antiscroll-gate', 'the gate must get focus even when native modal UI makes the document inert');
  assert.equal(await evaluate(context, "document.getElementById('native-modal').matches(':modal')"), true, 'cover preserves the native dialog');
  assert.equal(await evaluate(context, "getComputedStyle(document.getElementById('native-modal')).visibility"), 'hidden');
  await evaluate(context, `(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'late-native-modal';
    dialog.innerHTML = '<button autofocus>Native button</button>';
    document.body.append(dialog);
    dialog.showModal();
    return true;
  })()`);
  await waitForFixture(context, state => state.activeElement === 'antiscroll-gate', 'a native dialog opened during cover took focus away from the gate');
  assert.equal(await evaluate(context, "getComputedStyle(document.getElementById('late-native-modal')).visibility"), 'hidden');
  await typeText(context, '\uE004'); // Tab moves from the gate heading to its Leave button.
  assert.equal(await evaluate(context, "document.getElementById('antiscroll-gate').shadowRoot.activeElement?.textContent"), 'Leave Instagram');
  await typeText(context, '\uE00C'); // Escape must not dismiss the access gate.
  assert.equal(await evaluate(context, "document.getElementById('antiscroll-gate').shadowRoot.querySelector('dialog').matches(':modal')"), true);
  assert.equal(await evaluate(context, "document.getElementById('late-native-modal').matches(':modal')"), true);
  await evaluate(context, "document.getElementById('late-native-modal').close(); document.getElementById('late-native-modal').remove(); true");
  await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'reveal' })); true`);
  const revealedModal = await waitForFixture(context, state => state.gateCovered === 'false', 'reveal did not complete with a native modal open');
  assert.equal(revealedModal.activeElement, 'modal-draft');
  assert.equal(await evaluate(context, "document.getElementById('modal-draft').value"), 'draft in native modal');
  await evaluate(context, "document.getElementById('native-modal').close(); document.getElementById('native-modal').remove(); true");
  console.log('PASS native modal: gate remains keyboard accessible above existing and later dialogs, resists Escape dismissal, and restores the native modal draft');

  await evaluate(context, `(() => { const replacement = document.implementation.createHTMLDocument('replacement').documentElement; document.documentElement.replaceWith(replacement); return true; })()`);
  const replacedRoot = await waitForFixture(context, state => state.gateDirectChild && state.bodyInert, 'gate did not recover a replaced document root');
  assert.equal(replacedRoot.gateVisible, null);
  console.log('PASS root replacement: new root was covered and received the gate');

  // A reload must begin covered again, including after the page had been revealed.
  await command('browsingContext.reload', { context, wait: 'none' });
  const afterReload = await waitForFixture(context, state => state.gateDirectChild && state.hasBody && state.bodyInert, 'gate did not remount covered on reload');
  assert.equal(afterReload.gateVisible, null);
  const reloadedLavaParameters = await readLavaParameters();
  assertLavaParameters(reloadedLavaParameters);
  assert.notEqual(reloadedLavaParameters, initialLavaParameters, 'a fresh document must generate a new lava arrangement and motion');
  console.log('PASS reload: gate remounted in covered state');

  await command('browsingContext.navigate', {
    context,
    url: 'data:text/html,<title>temporary page</title><body>temporary</body>',
    wait: 'complete',
  });
  await command('browsingContext.traverseHistory', { context, delta: -1 });
  const afterBack = await waitForFixture(context, state => state.gateDirectChild && state.hasBody && state.bodyInert, 'gate did not restore covered after browser back');
  assert.equal(afterBack.gateVisible, null);
  assert.equal(afterBack.bodyInert, true);
  console.log('PASS browser back: restored fixture remains covered');

  console.log('PASS production manifest install and isolated fixture browser mechanics');

  // The authorization test deliberately runs in a second fixture extension.
  // Its only adaptations are loopback origin allowlists and read-only probes.
  await command('browsingContext.close', { context });
  await command('webExtension.uninstall', { extension: fixtureInstall.extension });
  const mediaFixture = await createMediaObserverFixture();
  const mediaInstall = await command('webExtension.install', {
    extensionData: { type: 'path', path: mediaObserverPath },
  });
  assert.equal(mediaInstall.extension, mediaFixture.id);
  const { context: mediaContext } = await command('browsingContext.create', { type: 'tab' });
  await command('browsingContext.navigate', {
    context: mediaContext, url: `http://127.0.0.1:${fixturePort}/direct/t/smoke-thread/`, wait: 'complete',
  });
  await evaluate(mediaContext, "document.dispatchEvent(new Event('antiscroll-smoke-discovery-fetch')); true");
  const discoveryBytes = JSON.parse(await waitForValue(mediaContext,
    "document.documentElement.getAttribute('data-smoke-discovery-response')", Boolean,
    'synthetic discovery response was not received'));
  assert.deepEqual(Buffer.from(discoveryBytes), Buffer.from(graphBodies.discovery), 'discovery response bytes remained unchanged');
  const readDiscovery = async () => {
    await evaluate(mediaContext, "document.dispatchEvent(new Event('antiscroll-smoke-discovery-read')); true");
    return JSON.parse(await waitForValue(mediaContext,
      "document.documentElement.getAttribute('data-smoke-discovery')", Boolean, 'observer discovery summary was not returned'));
  };
  let discovery = await readDiscovery();
  if (nativeDocumentSupported) {
    const deadline = Date.now() + 5000;
    while (!discovery.summaries.some(item => item.operation === 'IGDSmokeQuery') && Date.now() < deadline) {
      await delay(50);
      // Clear the prior read so waitForValue waits for the new response.
      await evaluate(mediaContext, "document.documentElement.removeAttribute('data-smoke-discovery'); true");
      discovery = await readDiscovery();
    }
    const summary = discovery.summaries.find(item => item.operation === 'IGDSmokeQuery');
    assert.ok(summary, 'native request discovery did not observe the synthetic operation');
    assert.equal(summary.route, 'thread');
    assert.equal(summary.count, 1);
  } else {
    assert.equal(discovery.summaries.length, 0, 'missing native document metadata must not produce a discovery');
  }
  console.log(`PASS media observer: actual manifest installed, synthetic response unchanged, discovery ${nativeDocumentSupported ? 'observed' : 'skipped without native document metadata'}`);
  await command('browsingContext.close', { context: mediaContext });
  await command('webExtension.uninstall', { extension: mediaInstall.extension });
  }
  }
  if (!globeOnly) {
  const { origin, extensionId } = await createAuthorizationFixture();
  const authorizationInstall = await command('webExtension.install', {
    extensionData: { type: 'path', path: authorizationExtensionPath },
  });
  assert.equal(authorizationInstall.extension, extensionId);

  const { context: primary } = await command('browsingContext.create', { type: 'tab' });
  const navigateTo = (tab, route, wait = 'complete') => command('browsingContext.navigate', {
    context: tab, url: `${origin}${route}`, wait,
  });
  await navigateTo(primary, '/bootstrap');
  const optionsUrl = await waitForValue(primary, "document.documentElement.getAttribute('data-smoke-options')", Boolean, 'options page URL was not exposed');
  await evaluate(primary, "document.dispatchEvent(new Event('antiscroll-smoke-open-options')); true");
  let optionsContext;
  const optionsDeadline = Date.now() + 5000;
  while (Date.now() < optionsDeadline && !optionsContext) {
    const { contexts } = await command('browsingContext.getTree', {});
    optionsContext = contexts.find(tab => tab.url === optionsUrl)?.context;
    if (!optionsContext) await delay(50);
  }
  assert.ok(optionsContext, 'extension options tab opened');
  await waitForValue(primary, "document.documentElement.getAttribute('data-smoke-options-result')",
    value => Boolean(value && JSON.parse(value)?.ready), 'options page did not initialize', 10_000);
  const { context: previewContext } = await command('browsingContext.create', { type: 'tab' });
  const previewScheme = optionsForcedColors ? 'forced-colors' : optionsScheme ?? 'system';
  await navigateTo(previewContext, '/settings-preview/options/index.html');
  await waitForValue(previewContext, "Boolean(window.smokeOptionsStorage?.smokeOptions?.ready)", Boolean,
    'settings preview did not initialize');
  let optionsCommandId = 0;
  async function optionsCommand(action, pane) {
    const id = ++optionsCommandId;
    await evaluate(previewContext, `browser.storage.local.set(${JSON.stringify({ smokeOptionsCommand: { id, action, pane } })}); true`);
    const reply = JSON.parse(await waitForValue(previewContext,
      "JSON.stringify(window.smokeOptionsStorage.smokeOptionsReply ?? null)",
      value => Boolean(value && JSON.parse(value)?.id === id), `options ${action} did not reply`));
    assert.ok(!reply.error, `options ${action}: ${reply.error}`);
    return reply.result;
  }
  for (const viewport of [{ width: 1200, height: 900 }, { width: 600, height: 720 }, { width: 320, height: 720 }]) {
    await setViewport(previewContext, viewport);
    for (const [pane, name] of [[0, 'direct-messages'], [1, 'browsing-override'], [2, 'diagnostics-section'], [8, 'about-section'], [9, 'profile-section']]) {
      await optionsCommand('select', pane);
      const layout = await optionsCommand('snapshot');
      assert.equal(layout.activeId, name, 'options active category');
      assert.equal(layout.width, viewport.width, 'options viewport width');
      assert.equal(layout.height, viewport.height, 'options viewport height');
      assert.equal(layout.fontLoaded, true, 'bundled Montserrat should be loaded');
      if (viewport.width > 800) {
        assert.ok(layout.sidebar.x + layout.sidebar.width <= layout.content.x + 1,
          'desktop options sidebar should be beside content');
      } else {
        assert.ok(layout.sidebar.y + layout.sidebar.height <= layout.content.y + 1,
          'narrow options sidebar should be above content');
      }
      if (optionsScheme) assert.equal(layout.dark, optionsScheme === 'dark', 'options color scheme preference');
      if (optionsForcedColors) assert.equal(layout.forcedColors, true, 'forced colors should be active');
      if (!layout.forcedColors) assert.equal(layout.darkCanvas, true, 'AntiScroll should retain its dark canvas');
      console.log(`OPTIONS ${viewport.width}px ${name}: ${layout.dark ? 'dark' : 'light'}, forced colors ${layout.forcedColors ? 'active' : 'inactive'}, minimum text contrast ${layout.minContrast.toFixed(2)}:1`);
      await captureViewport(previewContext, `settings-${previewScheme}-${viewport.width}-${name}`);
    }
    if (viewport.width === 320) {
      await optionsCommand('select', 1);
      await optionsCommand('bottom');
      await captureViewport(previewContext, `settings-${previewScheme}-320-bottom`);
      await optionsCommand('clear-status');
    }
  }
  await optionsCommand('navigation');
  await optionsCommand('select', 0);
  await optionsCommand('focus-nav');
  await command('input.performActions', { context: previewContext, actions: [{ type: 'key', id: 'options-keyboard',
    actions: [{ type: 'keyDown', value: '\uE004' }, { type: 'keyUp', value: '\uE004' }] }] });
  assert.equal(await evaluate(previewContext, 'document.activeElement?.hash'), '#browsing-override',
    'Tab should move to the browsing category');
  await command('input.performActions', { context: previewContext, actions: [{ type: 'key', id: 'options-keyboard',
    actions: [{ type: 'keyDown', value: '\uE007' }, { type: 'keyUp', value: '\uE007' }] }] });
  await waitForValue(previewContext,
    "document.querySelector('.section-nav [aria-current=location]')?.hash",
    value => value === '#browsing-override', 'Enter did not activate the browsing category');
  await optionsCommand('select', 2);
  const focus = await optionsCommand('focus');
  assert.equal(focus.focused, true, 'diagnostics must be keyboard focusable');
  await command('input.performActions', { context: previewContext, actions: [{ type: 'key', id: 'options-keyboard',
    actions: [{ type: 'keyDown', value: ' ' }, { type: 'keyUp', value: ' ' }] }] });
  assert.equal(await optionsCommand('checked'), true, 'Space should toggle diagnostics');
  await command('input.performActions', { context: previewContext, actions: [{ type: 'key', id: 'options-keyboard',
    actions: [{ type: 'keyDown', value: ' ' }, { type: 'keyUp', value: ' ' }] }] });
  assert.equal(await optionsCommand('checked'), false, 'Space should restore diagnostics');
  await command('browsingContext.close', { context: previewContext });
  await evaluate(primary, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-options-command', {
    detail: ${JSON.stringify(JSON.stringify({ id: ++optionsCommandId, action: 'save' }))}
  })); true`);
  const optionsResult = JSON.parse(await waitForValue(primary, "document.documentElement.getAttribute('data-smoke-options-result')", value => Boolean(value && typeof JSON.parse(value)?.passed === 'boolean'), 'options page did not report results', 10_000));
  assert.equal(optionsResult.passed, true, optionsResult.error);
  await command('browsingContext.close', { context: optionsContext });
  console.log('PASS options: desktop and narrow layouts, section navigation, keyboard toggle, defaults, validation and persistence');

  if (!optionsOnly) {
    const { context: youtubeContext } = await command('browsingContext.create', { type: 'tab' });
    const youtubeMode = "document.documentElement.getAttribute('data-as-yt-open') || ''";
    const youtubeGate = "document.getElementById('as-yt-gate')?.shadowRoot";
    const youtubeClick = selector => clickElement(youtubeContext, `${youtubeGate}.querySelector(${JSON.stringify(selector)})`);
    await navigateTo(youtubeContext, '/youtube-fixture/');
    await waitForValue(youtubeContext, `Boolean(${youtubeGate})`, Boolean, 'YouTube early gate host did not mount');
    assert.equal(await waitForValue(youtubeContext, 'document.documentElement.dataset.firstNativeVisible', value => value !== undefined, 'missing YouTube first-frame sample'), 'false');
    assert.equal(await evaluate(youtubeContext, youtubeMode), '');
    await waitForValue(youtubeContext, "Array.from(document.fonts).some(face => face.family === 'AntiScroll Montserrat' && face.status === 'loaded')",
      Boolean, 'YouTube did not load the bundled Montserrat font');
    assert.match(await evaluate(youtubeContext, `getComputedStyle(${youtubeGate}.querySelector('h1')).fontFamily`), /AntiScroll Montserrat/);
    assert.match(await evaluate(youtubeContext, `getComputedStyle(${youtubeGate}.querySelector('#typing')).fontFamily`), /AntiScroll Montserrat/);
    assert.equal(await evaluate(youtubeContext, `getComputedStyle(${youtubeGate}.querySelector('.lava-cluster')).animationName`), 'lava-travel');
    await waitForValue(youtubeContext, `Boolean(${youtubeGate}.querySelector('.particle-globe-layer'))`, Boolean, 'YouTube particle globe did not mount');
    await navigateTo(youtubeContext, '/youtube-fixture/results?search_query=fixture');
    await waitForValue(youtubeContext, youtubeMode, value => value === 'search', 'native YouTube search remained gated');
    assert.equal(await evaluate(youtubeContext, "getComputedStyle(document.getElementById('shorts')).display"), 'none');
    await clickElement(youtubeContext, "document.getElementById('result')");
    await waitForValue(youtubeContext, youtubeMode, value => value === 'video', 'trusted search result did not authorize the exact video');
    assert.equal(await evaluate(youtubeContext, "getComputedStyle(document.getElementById('related')).display"), 'none');
    assert.equal(await evaluate(youtubeContext, `Array.from(${youtubeGate}.querySelectorAll('.lava-cluster, .lava-blob')).every(element => element.getAnimations().length === 0)`), true,
      'revealing the native YouTube video stops background animation');
    await evaluate(youtubeContext, "history.pushState({}, '', '/youtube-fixture/watch?v=lmnopqrstuv'); true");
    await waitForValue(youtubeContext, youtubeMode, value => value === '', 'unrelated video remained authorized');
    await navigateTo(youtubeContext, '/youtube-fixture/watch?v=abcdefghijk');
    await waitForValue(youtubeContext, `Boolean(${youtubeGate}?.querySelector('#watch')?.getClientRects().length)`, Boolean, 'direct video did not offer explicit selection');
    await youtubeClick('#watch');
    await waitForValue(youtubeContext, youtubeMode, value => value === 'video', 'explicit direct-video selection did not authorize');
    await command('browsingContext.reload', { context: youtubeContext, wait: 'complete' });
    await waitForValue(youtubeContext, `Boolean(${youtubeGate}?.querySelector('#watch')?.getClientRects().length)`, Boolean, 'reload unexpectedly restored a document-only video selection');
    await navigateTo(youtubeContext, '/youtube-fixture/');
    await waitForValue(youtubeContext, `Boolean(${youtubeGate}?.querySelector('#continue')?.getClientRects().length && !${youtubeGate}.querySelector('#continue').disabled)`, Boolean, 'YouTube override unavailable');
    const ytDuration = `${youtubeGate}.querySelector('#duration')`;
    const ytOptions = JSON.parse(await evaluate(youtubeContext, `JSON.stringify(Array.from(${ytDuration}.options, option => Number(option.value)))`));
    assert.ok(ytOptions.includes(60000) && ytOptions.length > 1, 'YouTube should offer shorter durations');
    await evaluate(youtubeContext, `${ytDuration}.focus(); true`);
    await typeText(youtubeContext, '\uE011'); // WebDriver Home selects the shortest duration.
    await typeText(youtubeContext, '\uE004'); // Tab commits the selection.
    assert.equal(await evaluate(youtubeContext, `${ytDuration}.value`), '60000');
    await youtubeClick('#continue');
    const ytPrompt = await waitForValue(youtubeContext, `${youtubeGate}.querySelector('.prompt')?.textContent`,
      value => typeof value === 'string' && value.split(' ').length === 10, 'YouTube challenge did not start');
    assert.match(await evaluate(youtubeContext, `${youtubeGate}.querySelector('#duration-summary').textContent`), /1 minute/);
    await typeText(youtubeContext, ytPrompt);
    await waitForValue(youtubeContext, `${youtubeGate}.querySelector('#start').disabled`, value => value === false,
      'YouTube challenge did not finish', 8_000);
    assert.equal(await evaluate(youtubeContext, youtubeMode), '', 'YouTube must wait for explicit start');
    await youtubeClick('#start');
    await waitForValue(youtubeContext, youtubeMode, value => value === 'full', 'YouTube browsing did not start');
    const finishButton = "document.querySelector('[role=group][aria-label^=\"Browsing,\"]')?.shadowRoot?.querySelector('button')";
    await waitForValue(youtubeContext, `Boolean(${finishButton}?.getClientRects().length)`, Boolean, 'YouTube finish action missing');
    await clickElement(youtubeContext, finishButton);
    await waitForValue(youtubeContext, youtubeMode, value => value === '', 'YouTube early finish did not cover browsing');
    await command('browsingContext.close', { context: youtubeContext });
    await command('browsingContext.activate', { context: primary });
    console.log('PASS YouTube fixture: early coverage, intentional video, route restriction, duration selection and early finish');
  }

  if (!optionsOnly) {
  const authorizationStartedAt = performance.now();
  await navigateTo(primary, '/', 'none');
  const firstAuthorizationFrame = await waitForAuthorization(primary, state => state.firstFrame !== null, 'authorization first frame was not observed');
  const authorizationPaintMs = Math.round(performance.now() - authorizationStartedAt);
  assert.equal(firstAuthorizationFrame.path, '/');
  assert.equal(firstAuthorizationFrame.firstFrame.bodyVisibility, 'hidden');
  assert.equal(firstAuthorizationFrame.firstFrame.bodyOpacity, '0');
  assert.equal(firstAuthorizationFrame.firstFrame.gatePresent, true);
  assert.equal(firstAuthorizationFrame.bodyInert, true);
  const temporary = await waitForAuthorization(primary, state => state.path === '/direct/inbox/' && state.visible && state.stored?.dmMode === 'TEMP_DM', 'unknown status did not redirect to temporary inbox access', 8_000);
  assert.ok(Number.isSafeInteger(temporary.stored.dmDeadline));
  const fallbackDeadline = temporary.stored.dmDeadline;
  console.log(`PASS integrated first frame at ${authorizationPaintMs} ms (1200 ms synthetic delay), unresolved status granted inbox-only access`);

  const { context: secondary } = await command('browsingContext.create', { type: 'tab' });
  await navigateTo(secondary, '/direct/inbox/');
  const secondTemporary = await waitForAuthorization(secondary, state => state.visible && state.stored?.dmMode === 'TEMP_DM', 'second tab did not inherit temporary access');
  assert.equal(secondTemporary.stored.dmDeadline, fallbackDeadline);
  await command('browsingContext.reload', { context: primary, wait: 'complete' });
  const reloadedTemporary = await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'TEMP_DM', 'reload did not inherit temporary access');
  assert.equal(reloadedTemporary.stored.dmDeadline, fallbackDeadline);

  await evaluate(primary, "history.pushState({},'', '/explore/'); true");
  await waitForAuthorization(primary, state => state.path === '/explore/' && !state.visible && state.bodyInert, 'DM access exposed forbidden SPA route');
  await navigateTo(primary, '/direct/t/smoke-thread/');
  await waitForAuthorization(primary, state => state.path === '/direct/t/smoke-thread/' && state.visible && !state.bodyInert, 'DM thread route did not reveal');
  await evaluate(primary, "document.getElementById('draft').value = 'pending draft'; true");
  assert.equal(await evaluate(primary, "Boolean(document.querySelector(\"[role='article'][aria-labelledby][tabindex] #shared-media\"))"), true, 'thread fixture exposes shared media inside the semantic article');
  await clickElement(primary, "document.querySelector(\"[role='article'][aria-labelledby][tabindex] #shared-media\")");
  await waitForAuthorization(primary, state => state.path === '/p/example/' && state.visible && !state.bodyInert, 'trusted media link in a DM article did not open its shared post');
  assert.equal(await evaluate(primary, "document.documentElement.getAttribute('data-smoke-media-click-trusted')"), 'true', 'shared media navigation came from a trusted WebDriver click');
  await evaluate(primary, "history.pushState({},'', '/direct/t/other-fixture/'); dispatchEvent(new PopStateEvent('popstate')); history.pushState({},'', '/p/example/'); dispatchEvent(new PopStateEvent('popstate')); true");
  await waitForAuthorization(primary, state => state.path === '/p/example/' && !state.visible && state.bodyInert, 'navigation away from a shared viewer did not revoke exact-media access');
  await evaluate(primary, "history.pushState({},'', '/direct/t/smoke-thread/'); dispatchEvent(new PopStateEvent('popstate')); true");
  await waitForAuthorization(primary, state => state.path === '/direct/t/smoke-thread/' && state.visible && !state.bodyInert, 'original conversation was not accessible after stale media grant rejection');
  await clickElement(primary, "document.querySelector(\"[role='article'][aria-labelledby][tabindex] #shared-media\")");
  await waitForAuthorization(primary, state => state.path === '/p/example/' && state.visible && !state.bodyInert, 'a new trusted DM click did not authorize the shared viewer');
  await evaluate(primary, "history.pushState({},'', '/explore/'); dispatchEvent(new PopStateEvent('popstate')); true");
  const returnedToThread = await waitForAuthorization(primary, state => state.path === '/direct/t/smoke-thread/' && state.visible && !state.bodyInert, 'unrelated route from shared media did not return to the originating conversation');
  assert.equal(returnedToThread.path, '/direct/t/smoke-thread/');
  await evaluate(primary, "history.pushState({},'', '/explore/'); true");
  await waitForAuthorization(primary, state => state.path === '/explore/' && !state.visible && state.bodyInert, 'unrelated Explore route remained gated after returning from shared media');
  await evaluate(primary, "history.pushState({},'', '/direct/t/smoke-thread/'); true");
  await waitForAuthorization(primary, state => state.path === '/direct/t/smoke-thread/' && state.visible && !state.bodyInert, 'conversation did not recover after unrelated-route gating');
  await evaluate(primary, "document.getElementById('draft').value = 'pending draft'; true");
  console.log('PASS temporary DM session: shared absolute deadline survived second tab and reload; trusted media click opened the shared post, stale media access was revoked, unrelated navigation returned to and preserved the conversation, and direct Explore stayed gated');

  const expiryTimeout = Math.max(5000, fallbackDeadline - Date.now() + 5000);
  const expired = await waitForAuthorization(primary, state => state.stored?.dmMode === 'BLOCKED' && !state.visible && state.bodyInert, 'temporary deadline did not cover first tab', expiryTimeout);
  assert.equal(expired.draft, 'pending draft');
  await waitForAuthorization(secondary, state => state.stored?.dmMode === 'BLOCKED' && !state.visible && state.bodyInert, 'temporary deadline did not cover second tab');
  await command('browsingContext.reload', { context: secondary, wait: 'complete' });
  const afterExpiryReload = await waitForAuthorization(secondary, state => state.stored?.dmMode === 'BLOCKED' && !state.visible && state.bodyInert, 'reload renewed expired fallback');
  assert.equal(afterExpiryReload.stored.dmDeadline, null);
  console.log('PASS temporary expiry covered both tabs, preserved draft, and reload did not restart fallback');

  assert.equal(await evaluate(primary, "document.querySelector('#messages-badge')?.textContent.trim() ?? ''"), '');
  const initialNotificationCheck = await waitForFixture(primary,
    state => state.signal?.kind === 'unknown' && state.signal.titleCount === null,
    'authorization bridge did not expose the current empty-title unknown observation');
  assert.equal(initialNotificationCheck.signal.count, null);
  await evaluate(primary, "document.title = '(7) Instagram'; true");
  const notificationOnly = await waitForFixture(primary,
    state => state.signal?.titleCount === 7 && state.signal.kind === 'unknown',
    'generic notification title was not observed as non-DM evidence');
  assert.equal(notificationOnly.signal.count, null);
  await delay(100);
  const afterNotificationOnly = await readAuthorization(primary);
  assert.equal(afterNotificationOnly.visible, false, 'generic notification count must not reveal the blocked page');
  assert.equal(afterNotificationOnly.bodyInert, true);
  assert.equal(afterNotificationOnly.stored.dmMode, 'BLOCKED', 'generic notification count must not grant DM grace or unread access');
  assert.equal(afterNotificationOnly.stored.dmDeadline, null);
  assert.equal(afterNotificationOnly.stored.fullDeadline, null, 'generic notification count must not grant FULL access');
  assert.equal(afterNotificationOnly.gateHeading, 'Instagram is paused.', 'a resolved blocked decision must show the pause state');
  await evaluate(primary, "document.title = 'Instagram'; true");
  await waitForFixture(primary, state => state.signal?.titleCount === null && state.signal.kind === 'unknown',
    'title did not return to the empty-badge unknown state before the legitimate badge control');
  console.log('PASS integrated notification-only control: generic title count stayed unknown and BLOCKED with no DM or FULL deadline');

  const defaultContext = await waitForAuthorization(primary, state => state.tabContext?.cookieStoreId, 'regular tab sender did not expose cookie-store metadata');
  assert.equal(defaultContext.tabContext.incognito, false);
  const { userContext } = await command('browser.createUserContext');
  const { context: isolated } = await command('browsingContext.create', { type: 'tab', userContext });
  await navigateTo(isolated, '/direct/inbox/');
  const isolatedTemporary = await waitForAuthorization(isolated, state => state.tabContext?.cookieStoreId && state.visible && state.stored?.dmMode === 'TEMP_DM', 'isolated cookie store did not establish its own temporary session', 8_000);
  assert.notEqual(isolatedTemporary.tabContext.cookieStoreId, defaultContext.tabContext.cookieStoreId);
  assert.ok(isolatedTemporary.stored.dmDeadline > fallbackDeadline);
  assert.equal((await readAuthorization(primary)).stored.dmMode, 'BLOCKED');
  await evaluate(isolated, "history.pushState({},'', '/explore/'); true");
  await waitForAuthorization(isolated, state => state.path === '/explore/' && !state.visible, 'isolated DM-only session exposed Explore');
  console.log('PASS Firefox cookie-store metadata is exposed without cookies permission; independent context has its own bounded fallback');

  await command('browsingContext.activate', { context: primary });
  await navigateTo(primary, '/direct/inbox/');
  await waitForAuthorization(primary, state => state.path === '/direct/inbox/' && state.stored?.dmMode === 'BLOCKED', 'blocked inbox fixture did not load');
  const inactiveChallengeMotion = await waitForValue(primary, `(() => {
    const challenge = ${gateShadow}.querySelector('.antiscroll-challenge');
    return challenge && !challenge.hidden && !challenge.classList.contains('challenge-active')
      ? getComputedStyle(challenge).animationName : null;
  })()`, value => typeof value === 'string', 'inactive challenge did not become available');
  assert.equal(inactiveChallengeMotion, reducedMotion ? 'none' : 'gate-action-enter',
    'inactive challenge entrance must respect the motion preference');
  await evaluate(primary, `(() => {
    const root = document.documentElement;
    const heading = ${gateShadow}.getElementById('gate-heading');
    const progressObserver = new MutationObserver(() => {
      if (heading.textContent !== 'Unread DMs found.') return;
      root.setAttribute('data-smoke-found-status', 'true');
      progressObserver.disconnect();
    });
    progressObserver.observe(heading, { childList: true, characterData: true, subtree: true });
    const started = performance.now();
    const observer = new MutationObserver(() => {
      if (root.getAttribute('data-antiscroll-visible') !== 'true') return;
      root.setAttribute('data-smoke-reveal-ms', String(performance.now() - started));
      observer.disconnect();
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-antiscroll-visible'] });
    document.querySelector('#messages-badge').textContent='1';
    return true;
  })()`);
  await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'DM_UNREAD', 'reliable positive did not grant DM access');
  assert.equal(await evaluate(primary, "document.documentElement.getAttribute('data-smoke-found-status')"), 'true',
    'positive evidence should update the covered gate before the authorization reveals messages');
  assert.notEqual((await readAuthorization(isolated)).stored.dmMode, 'DM_UNREAD', 'positive unread leaked into another cookie store');
  const reliableToRevealMs = Number(await waitForValue(primary, "document.documentElement.getAttribute('data-smoke-reveal-ms')", value => value !== null, 'synthetic badge-to-reveal timing was not observed'));
  assert.ok(Number.isFinite(reliableToRevealMs) && reliableToRevealMs >= 0);

  await navigateTo(primary, '/direct/t/shared-reel-thread/');
  await waitForAuthorization(primary, state => state.path === '/direct/t/shared-reel-thread/' && state.visible && state.stored?.dmMode === 'DM_UNREAD',
    'read conversation with a shared Reel was not accessible during unread DM access');
  await clickElement(primary, "document.querySelector('#shared-reel-preview img')");
  const openedReel = await waitForAuthorization(primary, state => state.path === '/p/shared-reel-fixture/' && state.visible && !state.bodyInert && state.stored?.dmMode === 'DM_UNREAD',
    'trusted anchorless Reel preview in a DM did not open its native viewer');
  assert.equal(openedReel.stored.dmDeadline, null, 'opening the shared Reel must preserve unread access');
  assert.equal(await evaluate(primary, "document.documentElement.getAttribute('data-smoke-reel-click-trusted')"), 'true');
  assert.equal(await evaluate(primary, "document.documentElement.getAttribute('data-smoke-preview-route-covered')"), 'true',
    'media must stay covered while waiting for the new viewer');
  await clickElement(primary, "document.querySelector('#next-unrelated-reel')");
  await waitForAuthorization(primary, state => state.path === '/direct/t/shared-reel-thread/' && state.visible && state.stored?.dmMode === 'DM_UNREAD',
    'advancing to an unrelated Reel did not return to the conversation');
  await evaluate(primary, "history.pushState({},'', '/p/shared-reel-fixture/'); true");
  await waitForAuthorization(primary, state => state.path === '/p/shared-reel-fixture/' && !state.visible && state.bodyInert,
    'reopening the old media route without a fresh DM preview click must stay covered');
  console.log('PASS unread shared Reel: trusted anchorless media preview opened, unrelated next Reel returned to the thread, and a stale media route stayed gated');

  await navigateTo(primary, '/direct/inbox/');
  await evaluate(primary, "document.querySelector('#messages-badge').textContent='1'; true");
  await waitForAuthorization(primary, state => state.path === '/direct/inbox/' && state.visible && state.stored?.dmMode === 'DM_UNREAD',
    'unread access did not recover for the last-read control');
  await evaluate(primary, "document.getElementById('draft').value = 'unsubmitted draft'; true");
  await clickElement(primary, "document.querySelector('#smoke-conversation')");
  const grace = await waitForAuthorization(primary, state => state.path === '/direct/t/smoke-thread/' && state.visible && state.stored?.dmMode === 'DM_GRACE', 'opening the last unread conversation did not start grace');
  assert.ok(grace.stored.dmDeadline > Date.now());
  assert.equal(grace.draft, 'unsubmitted draft');
  assert.equal(await evaluate(primary, "document.documentElement.getAttribute('data-smoke-read-click-trusted')"), 'true');
  const sharedGrace = await waitForAuthorization(secondary, state => state.visible && state.stored?.dmMode === 'DM_GRACE', 'second tab did not receive last-read grace');
  assert.equal(sharedGrace.stored.dmDeadline, grace.stored.dmDeadline);
  for (const tab of [primary, secondary]) {
    await command('browsingContext.activate', { context: tab });
    await waitForValue(tab, "document.querySelector('[role=timer]')?.getAttribute('aria-label') ?? null",
      value => typeof value === 'string' && value.startsWith('DM grace,'),
      'shared grace countdown did not appear');
  }
  await command('browsingContext.activate', { context: primary });
  await evaluate(primary, "document.title = '(2) Instagram'; true");
  assert.equal((await readAuthorization(primary)).stored.dmDeadline, grace.stored.dmDeadline, 'title changes must not restart grace');
  console.log(`PASS reliable positive and last-unread grace; synthetic DOM mutation to observed reveal took ${reliableToRevealMs.toFixed(2)} ms (${reliableToRevealMs <= 20 ? 'within' : 'above'} 20 ms target, excluding BiDi polling)`);

  // Use the real thread fixture's composer with a fresh, initialized badge.
  // An outgoing row must renew known-zero grace without creating a send grant.
  await navigateTo(primary, '/direct/t/smoke-thread/');
  await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'DM_GRACE', 'thread did not inherit grace');
  await evaluate(primary, "document.getElementById('messages-badge').textContent='1'; true");
  await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'DM_UNREAD', 'new unread evidence did not suspend grace');
  await evaluate(primary, "document.getElementById('messages-badge').remove(); true");
  const beforeGraceSend = await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'DM_GRACE', 'reading new unread evidence did not resume grace');
  await clickElement(primary, "document.getElementById('smoke-composer')");
  await typeText(primary, 'grace message');
  await typeText(primary, '\uE007');
  const renewedGrace = await waitForAuthorization(primary, state => state.stored?.dmDeadline > beforeGraceSend.stored.dmDeadline, 'confirmed outgoing message did not renew known-zero grace');
  assert.equal(renewedGrace.stored.sendDeadline, null, 'grace renewal cannot create an explicit send grant');
  await waitForAuthorization(secondary, state => state.stored?.dmDeadline === renewedGrace.stored.dmDeadline, 'outgoing grace renewal did not propagate across tabs');
  console.log('PASS outgoing grace renewal: settled synthetic text send reset the shared known-zero deadline');

  await evaluate(primary, "history.pushState({},'', '/explore/'); true");
  await waitForAuthorization(primary, state => state.path === '/explore/' && !state.visible, 'grace exposed Explore');
  const continueControl = gateControl('Continue anyway');
  const startControl = gateControl('Start browsing');
  await waitForValue(primary, `(() => { const control = ${continueControl}; return Boolean(control && control.getClientRects().length); })()`, Boolean, 'override button did not appear');
  await assertButtonGlass(primary, 5);
  const originalViewport = JSON.parse(await evaluate(primary, 'JSON.stringify({ width: innerWidth, height: innerHeight })'));
  // Exercise split-tab dimensions on the actual gate in the disposable profile.
  // The initial resize precedes pointer motion, so the CSS-centered globe can be checked.
  const viewports = [
    { width: 600, height: 720 }, { width: 1200, height: 360 },
    { width: 360, height: 720 }, { width: 960, height: 540 }, { width: 320, height: 300 },
  ];
  for (const [index, viewport] of viewports.entries()) {
    await setViewport(primary, viewport);
    await assertGateLayout(primary, viewport, { centered: index === 0 });
    if (index < 2 && process.env.ANTISCROLL_VIEWPORT_PREVIEWS === '1') {
      await assertPointerFollows(primary, viewport, { x: viewport.width / 2, y: viewport.height / 2 });
      await captureViewport(primary, `blocked-${viewport.width}x${viewport.height}`);
    }
    await assertReachable(primary, gateControl('Leave Instagram'), 'Leave Instagram');
    await assertReachable(primary, continueControl, 'Continue anyway');
    await assertPointerFollows(primary, viewport);
  }
  await setViewport(primary, viewports[0]);
  await assertButtonRim(primary, 'gate');
  // Change only the isolated fixture's settings, then keep a real typed draft across resizes.
  async function fixtureWordCount(count) {
    await evaluate(primary, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-word-count', { detail: ${count} })); true`);
    await waitForValue(primary, "document.documentElement.getAttribute('data-smoke-word-count')", value => value === String(count),
      `fixture word count ${count} was not saved`);
    await delay(100); // Allow the background storage-change listener to process the fixture update.
  }
  await fixtureWordCount(100);
  await setViewport(primary, viewports[0]);
  await clickElement(primary, continueControl);
  const longPrompt = await waitForValue(primary, `${gateShadow}.getElementById('antiscroll-typing-prompt')?.textContent`,
    value => typeof value === 'string' && value.split(' ').length === 100, '100-word prompt did not appear');
  const challengeMotion = JSON.parse(await evaluate(primary, `JSON.stringify(
    ['.challenge-timer', '.challenge-stats', '.challenge-prompt', '.challenge-keyboard', '.challenge-actions']
      .map(selector => { const element = ${gateShadow}.querySelector(selector);
        return element && getComputedStyle(element).animationName; }))`));
  assert.deepEqual(challengeMotion, Array(5).fill(reducedMotion ? 'none' : 'challenge-enter'),
    'challenge entrance must respect the motion preference');
  await assertButtonRim(primary, 'challenge');
  await waitForValue(primary, "Array.from(document.fonts).some(face => face.family === 'AntiScroll Montserrat' && face.status === 'loaded')",
    Boolean, 'bundled Montserrat did not load in the isolated extension');
  await clickElement(primary, challengeInput);
  await assertTape(primary, '');
  assert.equal(await evaluate(primary, `${gateShadow}.querySelectorAll('.challenge-key').length`), 34,
    'keyboard must include lowercase letters, punctuation and space');
  const rowStarts = JSON.parse(await evaluate(primary, `JSON.stringify(Array.from(
    ${gateShadow}.querySelectorAll('.challenge-key-row'), row => row.firstElementChild.getBoundingClientRect().x))`));
  assert.ok(rowStarts.length === 4 && rowStarts[0] < rowStarts[1] && rowStarts[1] < rowStarts[2],
    'keyboard rows should be staggered');
  assert.equal(await evaluate(primary, `Array.from(${gateShadow}.querySelectorAll('.challenge-key'),
    key => key.textContent).filter(text => /^[a-z]$/.test(text)).join('')`), 'qwertyuiopasdfghjklzxcvbnm',
    'keyboard must use lowercase QWERTY labels');
  await prepareTapeMotion(primary);
  await typeText(primary, 'X');
  await assertTapeMotion(primary);
  assert.equal(await evaluate(primary, `${gateShadow}.querySelectorAll('.challenge-error').length`), 1,
    'incorrect input must highlight the wrong letter');
  assert.match(await evaluate(primary, `${gateShadow}.querySelector('.challenge-stats').textContent`), /0% accuracy/,
    'accuracy must reflect an incorrect letter');
  await typeText(primary, '\uE003'); // WebDriver Backspace
  await assertTape(primary, '');
  await typeText(primary, longPrompt.slice(0, 2));
  await assertTape(primary, longPrompt.slice(0, 2));
  let draftLength = 2;
  for (const [index, viewport] of viewports.entries()) {
    await setViewport(primary, viewport);
    if (index === 2) {
      // A real long prefix advances the tape before subsequent resizes.
      await beginTapeInputTiming(primary);
      for (let offset = 2; offset < 242; offset += 40) {
        await typeText(primary, longPrompt.slice(offset, offset + 40));
      }
      await endTapeInputTiming(primary);
      draftLength = 242;
      const deep = await assertTape(primary, longPrompt.slice(0, draftLength));
      assert.ok(deep.track.x < deep.viewport.x - 100, 'long prompt should move horizontally through the tape');
    }
    const layout = await assertGateLayout(primary, viewport, { challenge: true });
    assert.equal(layout.input, longPrompt.slice(0, draftLength), 'typing draft must survive viewport resize');
    await assertTape(primary, longPrompt.slice(0, draftLength));
    if (index < 2 && process.env.ANTISCROLL_VIEWPORT_PREVIEWS === '1') {
      await assertPointerFollows(primary, viewport, { x: viewport.width / 2, y: viewport.height / 2 });
      await captureViewport(primary, `challenge-${viewport.width}x${viewport.height}`);
    }
    await assertReachable(primary, challengeInput, 'typing field');
    await assertReachable(primary, startControl, 'Start browsing');
    await assertReachable(primary, gateControl('Cancel'), 'Cancel');
    await assertPointerFollows(primary, viewport);
  }
  await clickElement(primary, gateControl('Cancel'));
  await waitForValue(primary, `Boolean(${continueControl} && !${continueControl}.hidden)`, Boolean, 'challenge did not cancel');
  assert.equal(await evaluate(primary, `${challengeInput}.value`), '', 'cancel must clear the challenge draft');
  await fixtureWordCount(10);
  await setViewport(primary, null);
  await waitForValue(primary, `innerWidth === ${originalViewport.width} && innerHeight === ${originalViewport.height}`, Boolean,
    'original viewport was not restored');
  console.log('PASS split viewports: blocked and 100-word challenge layouts, reachable controls, live pointer tracking, draft preservation and cancellation');
  if (process.env.ANTISCROLL_GLOBE_PREVIEW === '1') {
    await waitForValue(primary, `Boolean(${particleCanvas}?.width > 1)`, Boolean, 'preview globe did not initialize');
    const screenshot = await command('browsingContext.captureScreenshot', { context: primary, origin: 'viewport' });
    const previewPath = path.join(tempRoot, 'antiscroll-globe-preview.png');
    await writeFile(previewPath, Buffer.from(screenshot.data, 'base64'));
    console.log(`Captured fixture preview: ${previewPath}`);
  }
  await clickElement(primary, continueControl);
  const prompt = await waitForValue(primary, "document.querySelector('#antiscroll-gate').shadowRoot.getElementById('antiscroll-typing-prompt')?.textContent", value => typeof value === 'string' && value.split(' ').length === 10, 'typing prompt did not appear');
  await assertTape(primary, '');
  await setViewport(primary, { width: 1600, height: 900 });
  await assertTape(primary, '');
  const desktopTape = JSON.parse(await evaluate(primary, `(() => {
    const shadow = ${gateShadow};
    const prompt = shadow.querySelector('.challenge-prompt');
    const caret = shadow.querySelector('.challenge-caret').getBoundingClientRect();
    const bounds = prompt.getBoundingClientRect();
    return JSON.stringify({ size: parseFloat(getComputedStyle(prompt).fontSize),
      family: getComputedStyle(prompt).fontFamily,
      caretDelta: Math.abs(caret.x + caret.width / 2 - bounds.x - bounds.width / 2),
      caretHeight: caret.height });
  })()`));
  assert.equal(desktopTape.size, 80, 'desktop tape should reach the 5rem font cap');
  assert.match(desktopTape.family, /AntiScroll Montserrat/);
  assert.ok(desktopTape.caretDelta < 1 && desktopTape.caretHeight >= 3, 'underline caret should be centered');
  await captureViewport(primary, 'challenge-desktop');
  await setViewport(primary, null);
  const challengeGeometry = () => evaluate(primary, `(() => {
    const shadow = ${gateShadow};
    const details = shadow.querySelector('.challenge-details');
    const rect = node => { const { x, y, width, height } = node.getBoundingClientRect(); return [x, y, width, height]; };
    const band = getComputedStyle(details, '::before');
    return JSON.stringify({ warnings: rect(shadow.querySelector('.challenge-warnings')),
      actions: rect(shadow.querySelector('.challenge-actions')),
      prompt: rect(shadow.querySelector('.challenge-prompt')),
      promptBackground: getComputedStyle(shadow.querySelector('.challenge-prompt')).backgroundColor,
      bandWidth: parseFloat(band.width), bandPointer: band.pointerEvents,
      blur: band.backdropFilter, edgeBlur: band.filter, mask: band.maskImage,
      background: band.backgroundColor, top: parseFloat(band.top), viewport: innerWidth });
  })()`).then(JSON.parse);
  const beforeWarning = await challengeGeometry();
  assert.equal(beforeWarning.promptBackground, 'rgba(0, 0, 0, 0)');
  assert.ok(beforeWarning.bandWidth >= beforeWarning.viewport - 1);
  assert.equal(beforeWarning.bandPointer, 'none');
  assert.equal(beforeWarning.edgeBlur, 'blur(10px)');
  assert.ok(beforeWarning.top <= -32, 'typing backdrop should extend well beyond the details');
  if (beforeWarning.blur !== 'none') {
    assert.match(beforeWarning.mask, /linear-gradient/);
    assert.equal(beforeWarning.background, 'rgba(0, 0, 0, 0.8)');
    assert.equal(beforeWarning.blur, 'blur(16px)');
  }
  await typeText(primary, '\uE004'); // WebDriver Tab
  await waitForValue(primary, `Boolean(${gateShadow}.querySelector('.challenge-warning.warning-visible'))`, Boolean,
    'leaving the input should show the focus warning');
  const afterWarning = await challengeGeometry();
  for (const key of ['warnings', 'actions', 'prompt']) {
    assert.deepEqual(afterWarning[key], beforeWarning[key], `${key} shifted when the focus warning appeared`);
  }
  await clickElement(primary, challengeInput);
  await waitForValue(primary, `${gateShadow}.activeElement?.id === 'antiscroll-typing-input'`, Boolean,
    'clicking the tape should focus its native input');
  assert.equal(await evaluate(primary, `Boolean(${gateShadow}.querySelector('.challenge-warning.warning-visible'))`), false,
    'focus warning should clear when typing resumes');
  const pastePrevented = await evaluate(primary, `(() => { const field = document.querySelector('#antiscroll-gate').shadowRoot.getElementById('antiscroll-typing-input'); return !field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true})); })()`);
  assert.equal(pastePrevented, true);
  await typeText(primary, 'x');
  assert.equal(await evaluate(primary, `${startControl}.disabled`), true);
  await evaluate(primary, `(() => {
    const dialog = document.createElement('dialog');
    dialog.id = 'challenge-native-modal';
    dialog.innerHTML = '<button autofocus>Native modal control</button>';
    document.body.append(dialog);
    dialog.showModal();
    return true;
  })()`);
  await waitForValue(primary, "document.getElementById('antiscroll-gate').shadowRoot.activeElement?.id === 'antiscroll-typing-input'", Boolean, 'late native dialog interrupted challenge focus');
  assert.equal(await evaluate(primary, "document.getElementById('antiscroll-gate').shadowRoot.activeElement.value"), 'x', 'late native dialog lost partially typed challenge text');
  await evaluate(primary, "document.getElementById('challenge-native-modal').close(); document.getElementById('challenge-native-modal').remove(); true");
  await typeText(primary, '\uE003'); // WebDriver Backspace key
  const incorrectAndExtra = (prompt[0] === 'x' ? 'z' : 'x') + prompt.slice(1) + 'x';
  await typeText(primary, incorrectAndExtra);
  assert.equal(await evaluate(primary, `getComputedStyle(${gateShadow}.querySelector('.challenge-error')).color`), 'rgb(189, 65, 65)');
  assert.equal(await evaluate(primary, `getComputedStyle(${gateShadow}.querySelector('.challenge-extra')).color`), 'rgb(136, 52, 52)');
  await typeText(primary, '\uE012'); // Left arrow moves the caret onto the extra character.
  assert.equal(await evaluate(primary, `getComputedStyle(${gateShadow}.querySelector('.challenge-extra.challenge-current')).color`), 'rgb(136, 52, 52)');
  assert.equal(await evaluate(primary, `getComputedStyle(${challengeInput}).userSelect`), 'text');
  await command('input.performActions', { context: primary, actions: [{ type: 'key', id: 'smoke-keyboard', actions: [
    { type: 'keyDown', value: '\uE009' }, { type: 'keyDown', value: 'a' },
    { type: 'keyUp', value: 'a' }, { type: 'keyUp', value: '\uE009' },
  ] }] });
  assert.equal(await evaluate(primary, `${challengeInput}.selectionStart`), 0);
  assert.equal(await evaluate(primary, `${challengeInput}.selectionEnd`), incorrectAndExtra.length);
  await typeText(primary, '\uE003');
  assert.equal(await evaluate(primary, `${challengeInput}.value`), '', 'native keyboard selection and correction remain available');
  await typeText(primary, prompt);
  const typedValue = await evaluate(primary, "document.querySelector('#antiscroll-gate').shadowRoot.getElementById('antiscroll-typing-input').value");
  assert.equal(typedValue, prompt);
  assert.equal(await evaluate(primary, `${challengeInput}.readOnly`), true, 'completed typing must be locked');
  await typeText(primary, '\uE003x'); // Backspace and an extra character must leave the completed text intact.
  assert.equal(await evaluate(primary, `${challengeInput}.value`), prompt, 'completed text must survive further keys');
  const completionState = `JSON.stringify({ disabled: ${startControl}.disabled,
    timer: ${gateShadow}.querySelector('.challenge-timer').textContent,
    feedback: ${gateShadow}.querySelector('.challenge-feedback').textContent,
    stats: ${gateShadow}.querySelector('.challenge-stats').textContent,
    active: Boolean(${gateShadow}.querySelector('.challenge-active')),
    enteredCharacters: ${challengeInput}.value.length })`;
  const typedState = JSON.parse(await evaluate(primary, completionState));
  if (typedState.timer !== 'Wait complete') {
    assert.equal(typedState.disabled, true, 'typing alone must not enable browsing before the wait');
  }
  await waitForValue(primary, completionState, value => !JSON.parse(value).disabled,
    'completed challenge was not enabled after the wait', 6_000);
  assert.equal((await readAuthorization(primary)).visible, false, 'wait and correct input still require explicit start');
  await clickElement(primary, startControl);
  const full = await waitForAuthorization(primary, state => state.visible && Number.isSafeInteger(state.stored?.fullDeadline), 'explicit challenge start did not reveal Explore');
  const fullDeadline = full.stored.fullDeadline;
  const secondaryFull = await waitForAuthorization(secondary, state => state.visible && Number.isSafeInteger(state.stored?.fullDeadline), 'full browsing was not shared with second tab');
  assert.equal(secondaryFull.stored.fullDeadline, fullDeadline);
  for (const tab of [primary, secondary]) {
    await command('browsingContext.activate', { context: tab });
    await waitForValue(tab, "document.querySelector('[role=timer]')?.getAttribute('aria-label') ?? null",
      value => typeof value === 'string' && value.startsWith('Browsing,'),
      'shared full browsing countdown did not appear');
  }
  await command('browsingContext.activate', { context: primary });
  const isolatedDuringFull = await readAuthorization(isolated);
  assert.equal(isolatedDuringFull.stored.fullDeadline, null, 'full browsing deadline leaked into another cookie store');
  assert.equal(isolatedDuringFull.visible, false, 'another cookie store revealed Explore during default-store FULL');
  await evaluate(secondary, "history.pushState({},'', '/reels/'); true");
  await waitForAuthorization(secondary, state => state.path === '/reels/' && state.visible, 'full browsing did not permit Reels');
  console.log('PASS typing override: paste prevention, error correction via WebDriver keys, timer, explicit start, shared full deadline');

  await waitForAuthorization(primary, state => state.stored?.fullDeadline === null && !state.visible && state.bodyInert, 'full expiry did not cover Explore', Math.max(5000, fullDeadline - Date.now() + 5000));
  await waitForAuthorization(secondary, state => state.stored?.fullDeadline === null && !state.visible && state.bodyInert, 'full expiry did not cover Reels');
  await command('browser.removeUserContext', { userContext });
  console.log('PASS full expiry: forbidden active routes in both tabs covered without refreshing');

  await command('browsingContext.activate', { context: primary });
  // Offer multiple choices without making the existing expiry test wait minutes.
  async function fixtureBrowseSeconds(seconds) {
    await evaluate(primary, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-browse-seconds', { detail: ${seconds} })); true`);
    await waitForValue(primary, "document.documentElement.getAttribute('data-smoke-browse-seconds')",
      value => value === String(seconds), 'fixture browsing maximum was not saved');
    await delay(100);
  }
  await fixtureBrowseSeconds(120);
  const igDuration = `${gateShadow}.querySelector('.challenge-duration select')`;
  await waitForValue(primary, `Boolean(${igDuration}?.getClientRects().length && !${continueControl}?.disabled)`,
    Boolean, 'Instagram duration selection unavailable');
  assert.deepEqual(JSON.parse(await evaluate(primary, `JSON.stringify(Array.from(${igDuration}.options, option => Number(option.value)))`)),
    [60000, 120000], 'Instagram duration options should respect the configured maximum');
  await evaluate(primary, `${igDuration}.focus(); true`);
  await typeText(primary, '\uE011'); // Home selects one minute.
  await typeText(primary, '\uE004'); // Tab commits the selection.
  assert.equal(await evaluate(primary, `${igDuration}.value`), '60000');
  await clickElement(primary, continueControl);
  const selectedPrompt = await waitForValue(primary, `${gateShadow}.getElementById('antiscroll-typing-prompt')?.textContent`,
    value => typeof value === 'string' && value.split(' ').length === 10, 'selected-duration challenge did not start');
  assert.match(await evaluate(primary, `${gateShadow}.querySelector('.challenge-duration-summary').textContent`), /1 minute/);
  await typeText(primary, selectedPrompt);
  await waitForValue(primary, `${startControl}.disabled`, value => value === false, 'selected-duration challenge did not finish', 8_000);
  assert.equal((await readAuthorization(primary)).visible, false, 'selection must still require explicit start');
  await clickElement(primary, startControl);
  const selectedGrant = await waitForAuthorization(primary, state => state.visible && Number.isSafeInteger(state.stored?.fullDeadline),
    'selected-duration grant did not start');
  assert.equal(selectedGrant.stored.fullDurationMs, 60000);
  await waitForAuthorization(secondary, state => state.stored?.fullDeadline === selectedGrant.stored.fullDeadline,
    'selected duration was not shared');
  const finishButton = "document.querySelector('[role=group][aria-label^=\"Browsing,\"]')?.shadowRoot?.querySelector('button')";
  await waitForValue(primary, `Boolean(${finishButton}?.getClientRects().length)`, Boolean, 'Instagram finish action missing');
  await clickElement(primary, finishButton);
  await waitForAuthorization(primary, state => !state.visible && state.stored?.fullDeadline === null, 'Instagram early finish did not cover browsing');
  await waitForAuthorization(secondary, state => !state.visible && state.stored?.fullDeadline === null, 'Instagram early finish did not propagate');
  await fixtureBrowseSeconds(4);
  console.log('PASS Instagram duration selection: bounded choice, explicit start, shared deadline and early finish');

  await navigateTo(primary, '/');
  await waitForAuthorization(primary, state => state.path === '/' && !state.visible && state.stored?.dmMode === 'BLOCKED', 'manual send option needs a paused home page');
  const messageControl = gateControl('I want to send a message');
  await waitForValue(primary, `Boolean(${messageControl}?.getClientRects().length)`, Boolean, 'manual send action must be visible');
  const startedAt = Date.now();
  await clickElement(primary, messageControl);
  const sendGrant = await waitForAuthorization(primary, state => state.path === '/direct/inbox/' && state.visible && Number.isSafeInteger(state.stored?.sendDeadline), 'manual send action did not open the inbox');
  assert.ok(sendGrant.stored.sendDeadline >= startedAt + 300_000 && sendGrant.stored.sendDeadline <= sendGrant.now + 300_000);
  assert.equal(sendGrant.stored.fullDeadline, null);
  await navigateTo(secondary, '/direct/inbox/');
  await waitForAuthorization(secondary, state => state.visible && state.stored?.sendDeadline === sendGrant.stored.sendDeadline, 'same-store inbox must share the manual deadline');
  await evaluate(secondary, "history.pushState({},'', '/'); true");
  await waitForAuthorization(secondary, state => !state.visible && state.path === '/' && state.stored?.sendDeadline === sendGrant.stored.sendDeadline, 'manual DM access must not reveal the feed');
  await command('browsingContext.activate', { context: secondary });
  await clickElement(secondary, messageControl);
  await waitForAuthorization(secondary, state => state.visible && state.path === '/direct/inbox/' && state.stored?.sendDeadline === sendGrant.stored.sendDeadline, 'returning to the inbox must preserve the active manual deadline');
  await command('browsingContext.activate', { context: primary });
  await navigateTo(primary, '/direct/t/smoke-thread/');
  await waitForAuthorization(primary, state => state.visible && state.stored?.sendDeadline === sendGrant.stored.sendDeadline, 'conversation must share manual access');
  await waitForValue(primary, "document.querySelector('[role=timer]')?.getAttribute('aria-label') || ''", value => value.startsWith('Messages,'), 'manual send timer is missing');
  await clickElement(primary, "document.getElementById('smoke-composer')");
  await typeText(primary, 'test draft');
  await delay(1200);
  assert.equal((await readAuthorization(primary)).stored.sendDeadline, sendGrant.stored.sendDeadline, 'typing by itself must not renew');
  await evaluate(primary, "document.getElementById('smoke-composer').dataset.result='failed'; true");
  await clickElement(primary, "document.getElementById('smoke-send')");
  await delay(1300);
  assert.equal((await readAuthorization(primary)).stored.sendDeadline, sendGrant.stored.sendDeadline, 'failed send must not renew');
  await evaluate(primary, "delete document.getElementById('smoke-composer').dataset.result; true");
  await clickElement(primary, "document.getElementById('smoke-composer')");
  await typeText(primary, 'test message');
  await typeText(primary, '\uE007');
  const renewed = await waitForAuthorization(primary, state => state.stored?.sendDeadline > sendGrant.stored.sendDeadline, 'successful outgoing message did not renew manual access');
  assert.ok(renewed.stored.sendDeadline >= renewed.now + 298_000 && renewed.stored.sendDeadline <= renewed.now + 300_000);
  await evaluate(primary, "history.pushState({},'', '/direct/t/other-fixture/'); true");
  await waitForAuthorization(primary, state => state.visible && state.path === '/direct/t/other-fixture/', 'manual access did not follow conversation SPA navigation');
  await clickElement(primary, "document.getElementById('smoke-composer')");
  await typeText(primary, 'test clicked message');
  await clickElement(primary, "document.getElementById('smoke-send')");
  const clickedRenewal = await waitForAuthorization(primary, state => state.stored?.sendDeadline > renewed.stored.sendDeadline, 'trusted Send button did not renew the deadline after SPA navigation');
  await waitForAuthorization(secondary, state => state.stored?.sendDeadline === clickedRenewal.stored.sendDeadline, 'manual renewal did not propagate across tabs');
  await evaluate(primary, "history.pushState({},'', '/direct/t/smoke-thread/'); true");
  await waitForAuthorization(primary, state => state.visible && state.path === '/direct/t/smoke-thread/', 'manual access did not return to original conversation');
  await command('browsingContext.reload', { context: primary, wait: 'complete' });
  await waitForAuthorization(primary, state => state.visible && state.stored?.sendDeadline === clickedRenewal.stored.sendDeadline, 'reload restarted manual access');
  await evaluate(primary, "history.pushState({},'', '/explore/'); true");
  await waitForAuthorization(primary, state => state.path === '/explore/' && !state.visible && state.bodyInert, 'manual send access revealed Explore');
  console.log('PASS manual send: trusted pause action, five-minute shared DMs only, draft and failed-send negative controls, successful send renewal, reload and route restriction');
  }
  }
} catch (error) {
  console.error(`Smoke assertion failure: ${error.stack ?? error}`);
  if (stderr) console.error(`Zen stderr (tail):\n${stderr.slice(-3000)}`);
  throw error;
} finally {
  if (socket?.readyState === WebSocket.OPEN) {
    try { await command('browser.close', {}); } catch {}
  }
  for (const { reject } of pendingCommands.values()) reject(new Error('Smoke test finished'));
  pendingCommands.clear();
  try { socket?.close(); } catch {}
  try { server?.close(); } catch {}
  if (browserProcess?.pid) {
    try {
      execFileSync('taskkill.exe', ['/PID', String(browserProcess.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {}
  }
  let cleaned = false;
  for (let attempt = 0; attempt < 8 && !cleaned; attempt += 1) {
    try {
      await rm(profileRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      cleaned = true;
    } catch (error) {
      if (attempt === 7) throw error;
      await delay(250);
    }
  }
}
