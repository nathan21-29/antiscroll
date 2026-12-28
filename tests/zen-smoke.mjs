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
const slowBodyMs = 1200;
let browserProcess;
let socket;
let server;
let stderr = '';
let nextCommandId = 1;
const pendingCommands = new Map();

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
        reject(error);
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
    visible: document.documentElement?.getAttribute('data-antiscroll-visible') === 'true',
    bodyVisibility: document.body && getComputedStyle(document.body).visibility,
    bodyInert: document.body?.hasAttribute('inert') ?? false,
    firstFrame: document.documentElement?.getAttribute('data-smoke-first-frame')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-first-frame')) : null,
    stored: document.documentElement?.getAttribute('data-smoke-authorization')
      ? JSON.parse(document.documentElement.getAttribute('data-smoke-authorization')) : null,
    draft: document.getElementById('draft')?.value ?? null,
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
  };

  server = createServer((request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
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
    if (['/', '/bootstrap', '/direct/inbox/', '/direct/t/smoke-thread/', '/explore/', '/reels/', '/p/example/'].includes(url.pathname)) {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.write('<!doctype html><html><head><title>Instagram synthetic authorization fixture</title></head>');
      setTimeout(() => {
        response.end(`<body style="visibility:visible !important;opacity:1 !important"><main><label>Draft <input id="draft" value="saved locally"></label><nav><a id="messages" href="/direct/inbox/"><span>Messages</span></a><a href="/explore/">Explore</a></nav><p>Synthetic page</p></main><script>
          requestAnimationFrame(() => document.documentElement.setAttribute('data-smoke-first-frame', JSON.stringify({bodyVisibility:getComputedStyle(document.body).visibility,bodyOpacity:getComputedStyle(document.body).opacity,gatePresent:Boolean(document.querySelector('#antiscroll-gate'))})));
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
    response.end(`<body style="visibility: visible !important; opacity: 1 !important"><main><label>Draft <input id="draft" value="saved locally"></label><nav><a id="messages" href="/direct/inbox/"><span>Messages</span></a></nav><p>fixture body</p></main><script>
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
    permissions: ['http://127.0.0.1/*', 'webRequest', 'webRequestBlocking'],
    background: {
      scripts: ['shared/unread.js', 'shared/graphql.js', 'background.js', 'smoke-background.js'],
    },
    content_scripts: [{
      matches: [`http://127.0.0.1/*`],
      css: gateContentScript.css,
      js: ['content/gate.js', 'content/detection.js', 'shared/observation.js', 'content/observation-session.js', 'content/smoke-bridge.js'],
      css_origin: gateContentScript.css_origin,
      all_frames: false,
      run_at: gateContentScript.run_at,
    }],
    browser_specific_settings: { gecko: { id: `antiscroll-smoke-${process.pid}@local` } },
  };
  await mkdir(path.join(fixtureExtensionPath, 'content'), { recursive: true });
  await mkdir(path.join(fixtureExtensionPath, 'shared'), { recursive: true });
  await writeFile(path.join(fixtureExtensionPath, 'manifest.json'), `${JSON.stringify(fixtureManifest, null, 2)}\n`);
  for (const file of [
    'content/gate.js', 'content/detection.js', 'content/styles.css', 'content/observation-session.js',
    'shared/observation.js', 'shared/unread.js', 'background.js',
  ]) {
    await cp(path.join(repoRoot, file), path.join(fixtureExtensionPath, file));
  }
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

  async function createAuthorizationFixture() {
    const origin = `http://127.0.0.1:${fixturePort}`;
    const authorizationManifest = structuredClone(manifest);
    authorizationManifest.name = 'AntiScroll authorization smoke fixture';
    authorizationManifest.permissions = [
      'http://127.0.0.1/*',
      ...manifest.permissions.filter(permission => !permission.startsWith('https://')),
    ];
    authorizationManifest.browser_specific_settings.gecko.id = `antiscroll-authorization-smoke-${process.pid}@local`;
    authorizationManifest.content_scripts[0].matches = ['http://127.0.0.1/*'];
    authorizationManifest.content_scripts[0].exclude_matches = ['http://127.0.0.1/bootstrap'];
    authorizationManifest.content_scripts[0].js.push('content/smoke-read-authorization.js');
    authorizationManifest.background.scripts.push('smoke-options-background.js');
    // A separate bootstrap page exposes only the options URL. The actual
    // options page is then used to configure short, supported durations.
    authorizationManifest.content_scripts.push({
      matches: ['http://127.0.0.1/bootstrap'], js: ['content/smoke-bootstrap.js'],
      run_at: 'document_idle', all_frames: false,
    });
    await mkdir(authorizationExtensionPath, { recursive: true });
    for (const file of [...manifest.background.scripts, ...gateContentScript.js, ...gateContentScript.css]) {
      await mkdir(path.dirname(path.join(authorizationExtensionPath, file)), { recursive: true });
      await cp(path.join(repoRoot, file), path.join(authorizationExtensionPath, file));
    }
    await cp(path.join(repoRoot, 'options'), path.join(authorizationExtensionPath, 'options'), { recursive: true });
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
    await writeFile(path.join(authorizationExtensionPath, 'smoke-options-background.js'), `browser.runtime.onMessage.addListener(message => {
      if (message?.type === 'antiscroll-smoke-open-options') return browser.runtime.openOptionsPage();
    });\n`);
    await writeFile(path.join(authorizationExtensionPath, 'content/smoke-bootstrap.js'), `document.documentElement.setAttribute('data-smoke-options', browser.runtime.getURL('options/index.html'));
      document.addEventListener('antiscroll-smoke-open-options', () => browser.runtime.sendMessage({type:'antiscroll-smoke-open-options'}).catch(error => document.documentElement.setAttribute('data-smoke-options-error', String(error))));\n`);
    await writeFile(path.join(authorizationExtensionPath, 'content/smoke-read-authorization.js'), `(() => {
      function expose(value) {
        document.documentElement?.setAttribute('data-smoke-authorization', JSON.stringify(value ?? null));
      }
      browser.storage.local.get('authorization').then(result => expose(result.authorization));
      browser.storage.onChanged.addListener((changes, area) => {
        if (area === 'local' && changes.authorization) expose(changes.authorization.newValue);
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

  // Test the document-start gate on a loopback-only manifest copy and fixture.
  const fixtureInstall = await command('webExtension.install', {
    extensionData: { type: 'path', path: fixtureExtensionPath },
  });
  assert.match(fixtureInstall.extension, /^antiscroll-smoke-/);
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
  assert.equal(hydratedState.gateHeading, 'Instagram is paused.');
  assert.equal(hydratedState.leaveLabel, 'Leave Instagram');
  assert.equal(hydratedState.gateDisplay, 'grid');
  console.log(`PASS first body: body inert and hidden (${bodyObservedMs} ms from navigate command; ${slowBodyMs} ms server delay)`);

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
  await evaluate(context, `document.querySelector('#messages span').textContent = '9+'; true`);
  const positiveBadge = await waitForFixture(context, state => state.detection?.kind === 'positive', 'positive badge was not observed');
  assert.equal(positiveBadge.detection.count, 9);
  await evaluate(context, `document.querySelector('#messages span').textContent = 'Messages'; true`);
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
  await evaluate(context, `document.querySelector('#messages').replaceWith(Object.assign(document.createElement('a'), { id: 'messages-replacement', href: '/direct/inbox/', innerHTML: '<span>Messages</span>' })); true`);
  const replacedBadge = await waitForFixture(context, state => state.detection?.kind === 'unknown', 'replacement badge did not invalidate readiness');
  assert.equal(replacedBadge.detection.count, null);
  console.log(`PASS DOM detector: empty/title-only unknown, 9+ positive, same-anchor removal zero, replacement unknown (positive decision latency ${positiveBadge.detection.decisionLatencyMs.toFixed(2)} ms)`);

  await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'reveal' })); true`);
  const revealedState = await waitForFixture(context, state => state.gateCovered === 'false', 'gate did not reveal');
  assert.equal(revealedState.bodyInert, false);
  assert.equal(revealedState.bodyVisibility, 'visible');
  assert.equal(revealedState.draft, 'saved locally');
  console.log('PASS reveal: page unfrozen and draft preserved');

  await evaluate(context, `document.getElementById('draft').value = 'edited draft'; document.getElementById('draft').focus(); document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'cover' })); true`);
  const coveredAgain = await waitForFixture(context, state => state.gateCovered === 'true', 'gate did not cover after reveal');
  assert.equal(coveredAgain.bodyInert, true);
  assert.equal(coveredAgain.bodyVisibility, 'hidden');
  assert.equal(coveredAgain.draft, 'edited draft');
  assert.equal(coveredAgain.activeElement, 'antiscroll-gate');
  console.log('PASS cover: page hidden, focus returned to gate, draft retained');

  await evaluate(context, `document.dispatchEvent(new CustomEvent('antiscroll-smoke-command', { detail: 'reveal' })); true`);
  const focusRestored = await waitForFixture(context, state => state.gateCovered === 'false', 'gate did not reveal after cover');
  assert.equal(focusRestored.activeElement, 'draft');
  assert.equal(focusRestored.draft, 'edited draft');
  console.log('PASS re-reveal: prior draft focus restored');

  await evaluate(context, `(() => { const replacement = document.implementation.createHTMLDocument('replacement').documentElement; document.documentElement.replaceWith(replacement); return true; })()`);
  const replacedRoot = await waitForFixture(context, state => state.gateDirectChild && state.bodyInert, 'gate did not recover a replaced document root');
  assert.equal(replacedRoot.gateVisible, null);
  console.log('PASS root replacement: new root was covered and received the gate');

  // A reload must begin covered again, including after the page had been revealed.
  await command('browsingContext.reload', { context, wait: 'none' });
  const afterReload = await waitForFixture(context, state => state.gateDirectChild && state.hasBody && state.bodyInert, 'gate did not remount covered on reload');
  assert.equal(afterReload.gateVisible, null);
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
  await waitForValue(optionsContext, "!document.getElementById('controls')?.disabled", Boolean, 'options page did not load settings');
  const defaults = JSON.parse(await evaluate(optionsContext, `JSON.stringify({
    durations: ['graceSeconds','waitSeconds','browseSeconds'].map(id => Number(document.getElementById(id).value)),
    wordCount: Number(document.getElementById('wordCount').value),
    wordCounts: Array.from(document.getElementById('wordCount').options, option => Number(option.value)),
    diagnostics: document.getElementById('diagnostics').checked,
  })`));
  assert.deepEqual(defaults, { durations: [180, 30, 300], wordCount: 15, wordCounts: [10,15,25,50,100], diagnostics: false });
  await evaluate(optionsContext, `document.getElementById('graceSeconds').value = 0; document.getElementById('settings').requestSubmit(); true`);
  await waitForValue(optionsContext, "document.getElementById('graceSeconds').getAttribute('aria-invalid')", value => value === 'true', 'invalid option was not rejected');
  await evaluate(optionsContext, `document.getElementById('graceSeconds').value = 12; document.getElementById('waitSeconds').value = 4;
    document.getElementById('wordCount').value = '10'; document.getElementById('browseSeconds').value = 4;
    document.getElementById('settings').requestSubmit(); true`);
  await waitForValue(optionsContext, "document.getElementById('status').textContent", value => value === 'Settings saved.', 'valid settings did not save');
  await command('browsingContext.reload', { context: optionsContext, wait: 'complete' });
  await waitForValue(optionsContext, "!document.getElementById('controls')?.disabled && document.getElementById('graceSeconds').value === '12' && document.getElementById('wordCount').value === '10'", Boolean, 'saved settings were not reloaded');
  await command('browsingContext.close', { context: optionsContext });
  console.log('PASS options: defaults, five word counts, invalid duration, saved settings persisted through reload');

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
  await evaluate(primary, "history.pushState({},'', '/direct/t/smoke-thread/'); true");
  await waitForAuthorization(primary, state => state.path === '/direct/t/smoke-thread/' && state.visible && !state.bodyInert, 'DM thread route did not reveal');
  await evaluate(primary, "document.getElementById('draft').value = 'pending draft'; true");
  console.log('PASS temporary DM session: shared absolute deadline survived second tab and reload, forbidden SPA route covered, thread route revealed');

  const expiryTimeout = Math.max(5000, fallbackDeadline - Date.now() + 5000);
  const expired = await waitForAuthorization(primary, state => state.stored?.dmMode === 'BLOCKED' && !state.visible && state.bodyInert, 'temporary deadline did not cover first tab', expiryTimeout);
  assert.equal(expired.draft, 'pending draft');
  await waitForAuthorization(secondary, state => state.stored?.dmMode === 'BLOCKED' && !state.visible && state.bodyInert, 'temporary deadline did not cover second tab');
  await command('browsingContext.reload', { context: secondary, wait: 'complete' });
  const afterExpiryReload = await waitForAuthorization(secondary, state => state.stored?.dmMode === 'BLOCKED' && !state.visible && state.bodyInert, 'reload renewed expired fallback');
  assert.equal(afterExpiryReload.stored.dmDeadline, null);
  console.log('PASS temporary expiry covered both tabs, preserved draft, and reload did not restart fallback');

  await command('browsingContext.activate', { context: primary });
  const reliableStartedAt = performance.now();
  await evaluate(primary, "document.querySelector('#messages span').textContent='1'; true");
  await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'DM_UNREAD', 'reliable positive did not grant DM access');
  const reliableToRevealMs = Math.round(performance.now() - reliableStartedAt);
  await evaluate(primary, "document.querySelector('#messages span').textContent='Messages'; true");
  const grace = await waitForAuthorization(primary, state => state.visible && state.stored?.dmMode === 'DM_GRACE', 'last unread read did not start grace');
  assert.ok(grace.stored.dmDeadline > Date.now());
  console.log(`PASS reliable positive and last-unread grace; synthetic DOM mutation to observed reveal took ${reliableToRevealMs} ms including BiDi polling`);

  await evaluate(primary, "history.pushState({},'', '/explore/'); true");
  await waitForAuthorization(primary, state => state.path === '/explore/' && !state.visible, 'grace exposed Explore');
  const continueControl = gateControl('Continue anyway');
  const startControl = gateControl('Start browsing');
  await waitForValue(primary, `(() => { const control = ${continueControl}; return Boolean(control && control.getClientRects().length); })()`, Boolean, 'override button did not appear');
  await clickElement(primary, continueControl);
  const prompt = await waitForValue(primary, "document.querySelector('#antiscroll-gate').shadowRoot.getElementById('antiscroll-typing-prompt')?.textContent", value => typeof value === 'string' && value.split(' ').length === 10, 'typing prompt did not appear');
  const pastePrevented = await evaluate(primary, `(() => { const field = document.querySelector('#antiscroll-gate').shadowRoot.getElementById('antiscroll-typing-input'); return !field.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true})); })()`);
  assert.equal(pastePrevented, true);
  await typeText(primary, 'x');
  assert.equal(await evaluate(primary, `${startControl}.disabled`), true);
  await typeText(primary, '\uE003'); // WebDriver Backspace key
  await typeText(primary, prompt);
  const typedValue = await evaluate(primary, "document.querySelector('#antiscroll-gate').shadowRoot.getElementById('antiscroll-typing-input').value");
  assert.equal(typedValue, prompt);
  assert.equal(await evaluate(primary, `${startControl}.disabled`), true, 'typing alone must not start browsing before the wait');
  await waitForValue(primary, `!${startControl}.disabled`, Boolean, 'completed challenge was not enabled after the wait', 6_000);
  assert.equal((await readAuthorization(primary)).visible, false, 'wait and correct input still require explicit start');
  await clickElement(primary, startControl);
  const full = await waitForAuthorization(primary, state => state.visible && Number.isSafeInteger(state.stored?.fullDeadline), 'explicit challenge start did not reveal Explore');
  const fullDeadline = full.stored.fullDeadline;
  const secondaryFull = await waitForAuthorization(secondary, state => state.visible && Number.isSafeInteger(state.stored?.fullDeadline), 'full browsing was not shared with second tab');
  assert.equal(secondaryFull.stored.fullDeadline, fullDeadline);
  await evaluate(secondary, "history.pushState({},'', '/reels/'); true");
  await waitForAuthorization(secondary, state => state.path === '/reels/' && state.visible, 'full browsing did not permit Reels');
  console.log('PASS typing override: paste prevention, error correction via WebDriver keys, timer, explicit start, shared full deadline');

  await waitForAuthorization(primary, state => state.stored?.fullDeadline === null && !state.visible && state.bodyInert, 'full expiry did not cover Explore', Math.max(5000, fullDeadline - Date.now() + 5000));
  await waitForAuthorization(secondary, state => state.stored?.fullDeadline === null && !state.visible && state.bodyInert, 'full expiry did not cover Reels');
  console.log('PASS full expiry: forbidden active routes in both tabs covered without refreshing');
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
      await rm(profileRoot, { recursive: true, force: true });
      cleaned = true;
    } catch (error) {
      if (attempt === 7) throw error;
      await delay(250);
    }
  }
}
