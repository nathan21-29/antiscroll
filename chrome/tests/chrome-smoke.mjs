// Isolated Chromium smoke test. Run `node chrome/build.mjs` first.
// The real extension is loaded unchanged. HTTPS site names resolve to a local
// fixture server only in the disposable browser process.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { createServer } from 'node:https';
import { access, mkdir, mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const extension = path.join(root, 'chrome', 'extension');
const hosts = ['www.instagram.com', 'instagram.com', 'www.youtube.com', 'youtube.com', 'm.youtube.com'];
const candidates = [process.env.CHROME_BINARY, 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', '/usr/bin/chromium', '/usr/bin/google-chrome'].filter(Boolean);
let binary;
for (const candidate of candidates) { try { await access(candidate); binary = candidate; break; } catch {} }
if (!binary) throw new Error('Set CHROME_BINARY to a Chromium browser supporting unpacked extensions.');
const manifest = JSON.parse(await readFile(path.join(extension, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3, 'Build the Chrome extension first');

// Minimal ephemeral X.509 certificate. No certificate store or user profile
// is modified. The test browser ignores certificate errors for this fixture.
function certificate() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const bytes = (...values) => Buffer.concat(values.map(v => Buffer.isBuffer(v) ? v : Buffer.from(v)));
  const der = (tag, ...parts) => {
    const body = bytes(...parts), n = body.length;
    const len = n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]);
    return bytes([tag], len, body);
  };
  const seq = (...v) => der(0x30, ...v);
  const algorithm = seq([0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b], [0x05, 0x00]);
  const name = seq(der(0x31, seq([0x06, 0x03, 0x55, 0x04, 0x03], der(0x0c, Buffer.from('AntiScroll fixture')))));
  const validity = seq(der(0x17, Buffer.from('250101000000Z')), der(0x17, Buffer.from('490101000000Z')));
  const serial = randomBytes(16); serial[0] &= 0x7f;
  const tbs = seq(der(0xa0, der(0x02, [2])), der(0x02, serial), algorithm, name, validity, name,
    publicKey.export({ format: 'der', type: 'spki' }));
  const cert = seq(tbs, algorithm, der(0x03, [0], sign('sha256', tbs, privateKey)));
  const pem = cert.toString('base64').match(/.{1,64}/g).join('\n');
  return { key: privateKey.export({ format: 'pem', type: 'pkcs8' }), cert: `-----BEGIN CERTIFICATE-----\n${pem}\n-----END CERTIFICATE-----\n` };
}

// The first animation-frame probe checks the actual page surface and its
// ancestors. The fixture never supplies any extension state or bypass.
function fixture() {
  const isInstagram = location.hostname.endsWith('instagram.com');
  window.fixtureFrames = [];
  window.setBadge = count => { document.querySelector('#badge').textContent = count ? String(count) : ''; };
  function sample() {
    const surface = document.querySelector('#native-surface');
    if (surface) {
      let visible = true;
      for (let node = surface; node; node = node.parentElement) {
        const css = getComputedStyle(node);
        if (css.display === 'none' || css.visibility === 'hidden' || Number(css.opacity) === 0) visible = false;
      }
      window.fixtureFrames.push({ visible, gate: !!document.querySelector(isInstagram ? '#antiscroll-gate' : '#as-yt-gate') });
      if (window.fixtureFrames.length > 240) window.fixtureFrames.shift();
    }
    requestAnimationFrame(sample);
  }
  requestAnimationFrame(sample);
}
const server = createServer(certificate(), (req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`<!doctype html><html><head><title>Fixture</title><script>(${fixture.toString()})();</script></head>
    <body><main id="native-surface"><a href="/direct/inbox/">Messages<span id="badge"></span></a>
    <a id="video-link" href="https://www.youtube.com/watch?v=abcdefghijk">Selected video</a>
    <div id="related">Related videos</div><p>Native page content</p></main></body></html>`);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
await mkdir(path.join(root, 'tmp'), { recursive: true });
const scratch = await mkdtemp(path.join(root, 'tmp', 'chrome-smoke-'));
const profile = path.join(scratch, 'profile');
let child, socket, sendPacket, stderr = '', id = 0;
const pending = new Map();
const waitFor = async (fn, description, timeout = 15000) => {
  const deadline = Date.now() + timeout;
  let lastError;
  while (Date.now() < deadline) {
    try { const value = await fn(); if (value) return value; } catch (error) { lastError = error; }
    await delay(50);
  }
  throw new Error(`${description} timed out${lastError ? `: ${lastError.message}` : ''}\n${stderr.slice(-1600)}`);
};
function command(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const requestId = ++id;
    const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`${method} timed out`)); }, 10000);
    pending.set(requestId, { resolve, reject, timer });
    sendPacket(JSON.stringify({ id: requestId, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function evaluate(session, expression) {
  const result = await command('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, session);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text);
  return result.result.value;
}
async function tab(url) {
  const { targetId } = await command('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await command('Target.attachToTarget', { targetId, flatten: true });
  await command('Page.enable', {}, sessionId);
  await command('Page.navigate', { url }, sessionId);
  return { sessionId, targetId };
}
async function navigate(session, url) { await command('Page.navigate', { url }, session); }
async function waitValue(session, expression, description) {
  return waitFor(() => evaluate(session, expression), description);
}
const js = (session, expression) => evaluate(session, expression);
function receive(packet) {
  const message = JSON.parse(packet);
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id); clearTimeout(request.timer);
  if (message.error) request.reject(new Error(message.error.message)); else request.resolve(message.result);
}
async function click(session, selector) {
  const point = await js(session, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width/2, y: r.y + r.height/2 }; })()`);
  await command('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...point }, session);
  await command('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...point }, session);
}
try {
  const rules = [...hosts.map(host => `MAP ${host} 127.0.0.1:${port}`), 'MAP * ~NOTFOUND'].join(', ');
  // Branded Chrome no longer accepts --load-extension. Its CDP Extensions
  // domain installs the unpacked build over the debugging pipe instead.
  const pipe = /(?:^|[\\/])chrome(?:\.exe)?$/i.test(binary) || process.env.CHROME_SMOKE_PIPE === '1';
  child = spawn(binary, ['--headless=new', `--user-data-dir=${profile}`,
    ...(pipe ? ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging'] : ['--remote-debugging-port=0']),
    '--disable-breakpad', '--disable-crash-reporter',
    ...(process.env.CHROME_SMOKE_NO_SANDBOX === '1' ? ['--no-sandbox'] : []),
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--no-proxy-server', '--ignore-certificate-errors', `--host-resolver-rules=${rules}`,
    ...(pipe ? [] : [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`]), 'about:blank'],
    { stdio: pipe ? ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'] : ['ignore', 'ignore', 'pipe'] });
  child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-12000); });
  if (pipe) {
    let buffer = '';
    child.stdio[4].setEncoding('utf8');
    child.stdio[4].on('data', chunk => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf('\0')) !== -1) {
        const packet = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (packet) receive(packet);
      }
    });
    sendPacket = packet => child.stdio[3].write(packet + '\0');
    await command('Browser.getVersion');
    await command('Extensions.loadUnpacked', { path: extension });
  } else {
    const activePort = await waitFor(async () => (await readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\r?\n/), 'DevTools listener');
    socket = new WebSocket(`ws://127.0.0.1:${activePort[0]}${activePort[1]}`);
    await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
    socket.addEventListener('message', event => receive(event.data));
    sendPacket = packet => socket.send(packet);
  }

  const { sessionId: ig } = await tab('https://www.instagram.com/');
  await waitValue(ig, `document.querySelector('#antiscroll-gate')?.shadowRoot?.querySelector('dialog[open]')`, 'Instagram gate');
  await waitValue(ig, `window.fixtureFrames?.length >= 2`, 'Instagram frame probe');
  assert.equal(await js(ig, `window.fixtureFrames.every(f => !f.visible)`), true, 'home content flashed before authorization');
  console.log('PASS Instagram home first frames covered');

  await navigate(ig, 'https://www.instagram.com/direct/inbox/');
  await waitValue(ig, `location.pathname === '/direct/inbox/' && document.documentElement.dataset.antiscrollVisible === 'true'`, 'temporary DM-only access');
  await js(ig, `setBadge(1); true`);
  await waitValue(ig, `document.documentElement.dataset.antiscrollVisible === 'true' && !document.querySelector('[role=timer]')`, 'positive badge access');
  await js(ig, `setBadge(0); true`);
  await waitValue(ig, `document.documentElement.dataset.antiscrollVisible === 'true' && !!document.querySelector('[role=timer]')`, 'DM grace countdown');
  await navigate(ig, 'https://www.instagram.com/explore/');
  await waitValue(ig, `location.pathname === '/explore/' && document.querySelector('#antiscroll-gate')?.shadowRoot?.querySelector('dialog[open]')`, 'Explore remains covered');
  console.log('PASS unknown, positive, read and disallowed Instagram routes');

  const { sessionId: yt } = await tab('https://www.youtube.com/');
  await waitValue(yt, `document.querySelector('#as-yt-gate') && !document.querySelector('#as-yt-gate').hidden`, 'YouTube gate');
  await waitValue(yt, `window.fixtureFrames?.length >= 2`, 'YouTube frame probe');
  assert.equal(await js(yt, `window.fixtureFrames.every(f => !f.visible)`), true, 'YouTube home flashed');
  await navigate(yt, 'https://www.youtube.com/results?search_query=fixture');
  await waitValue(yt, `document.documentElement.getAttribute('data-as-yt-open') === 'search'`, 'YouTube search');
  await navigate(yt, 'https://www.youtube.com/watch?v=abcdefghijk');
  await waitValue(yt, `location.pathname === '/watch' && document.querySelector('#as-yt-gate') && !document.querySelector('#as-yt-gate').hidden`, 'direct watch gated');
  await navigate(yt, 'https://www.youtube.com/results?search_query=fixture');
  await waitValue(yt, `document.documentElement.getAttribute('data-as-yt-open') === 'search' && !!document.querySelector('#video-link')`, 'search ready for selection');
  await click(yt, '#video-link');
  await waitValue(yt, `location.pathname === '/watch' && document.documentElement.getAttribute('data-as-yt-open') === 'video'`, 'selected video access');
  assert.equal(await js(yt, `getComputedStyle(document.querySelector('#related')).display`), 'none', 'related videos must remain hidden');
  await navigate(yt, 'https://www.youtube.com/watch?v=lmnopqrstuv');
  await waitValue(yt, `location.search === '?v=lmnopqrstuv' && !document.querySelector('#as-yt-gate')?.hidden && !document.documentElement.hasAttribute('data-as-yt-open')`, 'unselected video remains gated');
  console.log('PASS YouTube first frames, search, selected video and unrelated watch gate');

  const worker = await waitFor(async () => (await command('Target.getTargets')).targetInfos.find(t =>
    t.type === 'service_worker' && /^chrome-extension:\/\/[a-p]{32}\/service-worker\.js$/.test(t.url)), 'extension worker');
  // URL.origin is null for chrome-extension: in Node, so use its authority.
  const optionsUrl = `chrome-extension://${new URL(worker.url).hostname}/options/index.html`;
  const { sessionId: options } = await tab(optionsUrl);
  await waitValue(options, `document.querySelector('#controls') && !document.querySelector('#controls').disabled`, 'settings ready');
  await js(options, `document.querySelector('#graceSeconds').value = '42'; document.querySelector('#settings').requestSubmit(); true`);
  await waitValue(options, `document.querySelector('#status').textContent === 'Settings saved.'`, 'settings save');
  await navigate(options, optionsUrl);
  await waitValue(options, `document.querySelector('#graceSeconds')?.value === '42' && !document.querySelector('#controls').disabled`, 'settings persisted');
  console.log('PASS extension settings saved and reloaded');

  await js(options, `document.querySelector('a[href="#theme-section"]').click(); true`);
  await waitValue(options, `document.querySelectorAll('.theme-card').length === 21 && !document.querySelector('#theme-section').hidden`, 'theme collections ready');
  assert.deepEqual(await js(options, `Array.from(document.querySelectorAll('.theme-category'), section =>
    [section.getAttribute('aria-label'), section.querySelectorAll('.theme-card').length])`), [
    ['AntiScroll originals', 4], ['Code editors', 2], ['Keycap sets', 6],
    ['Everyday life · Earth & warmth', 4], ['Everyday life · Aquatic', 5],
  ]);
  for (const width of [1200, 320]) {
    await command('Emulation.setDeviceMetricsOverride', { width, height: 800, deviceScaleFactor: 1, mobile: false }, options);
    await waitValue(options, `window.innerWidth === ${width}`, 'theme viewport resized');
    assert.equal(await js(options, `(() => {
      const pane = document.querySelector('.settings-pane');
      const bounds = pane.getBoundingClientRect();
      return pane.scrollWidth <= pane.clientWidth + 1 &&
        [...document.querySelectorAll('.theme-card')].every(card => {
          const rect = card.getBoundingClientRect();
          return rect.width > 0 && rect.left >= bounds.left && rect.right <= bounds.right;
        });
    })()`), true, `theme collections should fit a ${width}px viewport`);
  }
  for (const [id, bg] of [
    ['green-plum', '#192825'], ['amber-toast', '#15292a'], ['strawberry-jam', '#162626'],
    ['fig-and-clay', '#482a28'], ['moon-jelly', '#042035'], ['blue-current', '#052234'],
    ['violet-jelly', '#181c4b'], ['glasswater', '#162d35'], ['deep-sea', '#06151c'],
  ]) {
    const selector = `[data-theme-focus="apply-${id}"]`;
    await js(options, `document.querySelector(${JSON.stringify(selector)}).click(); true`);
    await waitValue(options, `document.querySelector(${JSON.stringify(selector)}).disabled &&
      document.documentElement.style.getPropertyValue('--as-bg') === '${bg}'`, `apply ${id}`);
  }
  await waitValue(ig, `document.querySelector('#antiscroll-gate')?.style.getPropertyValue('--as-bg') === '#06151c'`, 'Instagram theme propagation');
  await waitValue(yt, `document.querySelector('#as-yt-gate')?.style.getPropertyValue('--as-bg') === '#06151c'`, 'YouTube theme propagation');
  await command('Emulation.clearDeviceMetricsOverride', {}, options);
  await navigate(options, optionsUrl);
  await waitValue(options, `document.documentElement.style.getPropertyValue('--as-bg') === '#06151c'`, 'theme persisted');
  console.log('PASS theme collections at 320px and 1200px, photo presets and live gate propagation');

  // A second tab and an MV3 worker restart must retain the same absolute
  // deadline. Read only synthetic profile state from the extension page.
  await navigate(ig, 'https://www.instagram.com/direct/inbox/');
  await command('Page.bringToFront', {}, ig);
  await waitValue(ig, `location.pathname === '/direct/inbox/' && !!document.querySelector('#badge') && document.documentElement.dataset.antiscrollVisible === 'true'`, 'inbox ready');
  await js(ig, `setBadge(1); true`);
  const storedMode = `chrome.storage.local.get('authorizationContexts').then(x => x.authorizationContexts?.['regular:chrome-default']?.dmMode)`;
  await waitFor(async () => await js(options, storedMode) === 'DM_UNREAD', 'unread before restart');
  await waitValue(ig, `document.documentElement.dataset.antiscrollVisible === 'true' && !document.querySelector('[role=timer]')`, 'unread visible before restart');
  async function stopWorker() {
    const running = await waitFor(async () => (await command('Target.getTargets')).targetInfos.find(t => t.url === worker.url), 'running extension worker');
    assert.equal((await command('Target.closeTarget', { targetId: running.targetId })).success, true, 'extension worker should stop');
    await waitFor(async () => !(await command('Target.getTargets')).targetInfos.some(t => t.url === worker.url), 'worker stopped');
  }
  await stopWorker();
  await js(ig, `setBadge(0); true`);
  await waitFor(async () => await js(options, storedMode) === 'DM_GRACE', 'stored grace before restart');
  await waitValue(ig, `!!document.querySelector('[role=timer]')`, 'grace before restart');
  console.log('PASS unread-to-read transition wakes the stopped worker');
  const readGrace = `chrome.storage.local.get('authorizationContexts').then(x => x.authorizationContexts?.['regular:chrome-default']?.dmMode === 'DM_GRACE' && x.authorizationContexts['regular:chrome-default'].dmDeadline)`;
  const deadline = await waitValue(options, readGrace, 'persisted grace deadline');
  await stopWorker();
  const { sessionId: second } = await tab('https://www.instagram.com/direct/inbox/');
  await waitValue(second, `location.pathname === '/direct/inbox/' && document.documentElement.dataset.antiscrollVisible === 'true' && !!document.querySelector('[role=timer]')`, 'second tab restored grace');
  await waitFor(async () => (await command('Target.getTargets')).targetInfos.some(t => t.url === worker.url), 'worker restarted');
  assert.equal(await js(options, readGrace), deadline, 'worker restart or new tab must not extend grace');
  await navigate(second, 'https://www.instagram.com/direct/inbox/');
  await waitValue(second, `location.pathname === '/direct/inbox/' && document.documentElement.dataset.antiscrollVisible === 'true' && !!document.querySelector('[role=timer]')`, 'reloaded tab restored grace');
  assert.equal(await js(options, readGrace), deadline, 'reload must not extend grace');
  console.log('PASS worker restart, second tab and reload preserve absolute grace deadline');

  const dashboardUrl = `chrome-extension://${new URL(worker.url).hostname}/dashboard/index.html`;
  const { sessionId: dashboard } = await tab(dashboardUrl);
  await waitValue(dashboard, `!!document.querySelector('#policy')?.children.length && !!document.querySelector('#trend')?.children.length`, 'usage dashboard summary');
  assert.equal(await js(dashboard, `document.querySelector('h1').textContent`), 'Usage');
  await waitValue(dashboard, `document.documentElement.style.getPropertyValue('--as-bg') === '#06151c'`, 'dashboard theme propagation');
  await js(dashboard, `document.querySelector('#refresh').click(); true`);
  await waitValue(dashboard, `!!document.querySelector('#policy').children.length && !!document.querySelector('#trend').children.length`, 'dashboard refresh');
  console.log('PASS usage dashboard renders and refreshes');
} finally {
  if (sendPacket && (!socket || socket.readyState === WebSocket.OPEN)) {
    try { await command('Browser.close'); } catch {}
    socket?.close();
  }
  if (child && child.exitCode === null) {
    await Promise.race([new Promise(resolve => child.once('exit', resolve)), delay(3000)]);
    if (child.exitCode === null) child.kill();
  }
  server.close();
  const resolvedRoot = await realpath(path.join(root, 'tmp'));
  const resolvedScratch = await realpath(scratch);
  const relative = path.relative(resolvedRoot, resolvedScratch);
  if (!/^chrome-smoke-[A-Za-z0-9]+$/.test(relative) || path.isAbsolute(relative)) {
    throw new Error('Refusing to remove scratch outside the generated smoke directory');
  }
  await rm(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
}
