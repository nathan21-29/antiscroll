import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

test('each temporary observer opens its own diagnostic page in the clicked window', async () => {
  for (const observer of ['.live-media-diagnostic', '.live-diagnostic', '.live-article-diagnostic']) {
    const source = await readFile(new URL(`../${observer}/background.js`, import.meta.url), 'utf8');
    let click;
    const opened = [];
    const context = vm.createContext({
      performance: { now: () => 0 },
      AntiScrollNativeDiscovery: { createCollector: () => ({}), install() {} },
      AntiScrollGraphQL: { observe() {} },
      AntiScrollUnread: { classifyGraphQL() {} },
      browser: {
        runtime: {
          getURL: path => `moz-extension://${observer}/${path}`,
          onMessage: { addListener() {} },
        },
        tabs: {
          onRemoved: { addListener() {} },
          create: options => { opened.push({ ...options }); return Promise.resolve(); },
        },
        browserAction: { onClicked: { addListener: callback => { click = callback; } } },
        webRequest: {},
      },
    });
    vm.runInContext(source, context, { filename: `${observer}/background.js` });
    await click({ windowId: 42 });
    await click(null);
    assert.deepEqual(opened, [{
      url: `moz-extension://${observer}/events.html`, windowId: 42, active: true,
    }, {
      url: `moz-extension://${observer}/events.html`, active: true,
    }]);
  }
});
