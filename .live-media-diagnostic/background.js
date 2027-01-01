(() => {
  "use strict";
  const events = [];
  const started = performance.now();
  let sequence = 0;
  const discovery = AntiScrollNativeDiscovery.createCollector(() => performance.now());
  AntiScrollNativeDiscovery.install(browser.webRequest, discovery);

  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return;
    if (message?.type === "read-events" && sender.url === browser.runtime.getURL("events.html")) {
      return Promise.resolve({ events: events.slice(), discovery: discovery.read() });
    }
    if (message?.type !== "observation" || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id)) return;
    // Content script emits only fixed field categories and numeric/boolean summaries.
    if (!message.event || JSON.stringify(message.event).length > 6000) return;
    events.push({sequence: ++sequence, elapsedMs: Math.round(performance.now() - started), ...message.event});
    if (events.length > 100) events.shift();
  });
  browser.browserAction.onClicked.addListener(tab => {
    const options = { url: browser.runtime.getURL("events.html"), active: true };
    if (Number.isInteger(tab?.windowId)) options.windowId = tab.windowId;
    return browser.tabs.create(options);
  });
})();
