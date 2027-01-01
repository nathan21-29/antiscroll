(() => {
  "use strict";

  browser.browserAction.onClicked.addListener(() => {
    browser.runtime.openOptionsPage().catch(() => {
      // The browser can reject opening a page while the extension shuts down.
    });
  });

  // Serialize independent settings-tab edits. Each page sends only its changed
  // fields so a stale form cannot restore another tab's privacy or access policy.
  let settingsWrites = Promise.resolve();
  browser.runtime.onMessage.addListener((message, sender) => {
    if (message?.type !== "antiscroll:settings-update" || sender.id !== browser.runtime.id ||
        sender.url?.split(/[?#]/, 1)[0] !== browser.runtime.getURL("options/index.html")) return;
    const task = settingsWrites.then(async () => {
      const { settings } = await browser.storage.local.get("settings");
      const current = AntiScrollSettings.normalize(settings);
      const patch = Object.fromEntries(Object.entries(message.changes ?? {})
        .filter(([key]) => Object.hasOwn(current, key)));
      const next = AntiScrollSettings.normalize({ ...current, ...patch });
      if (Object.keys(patch).length) await browser.storage.local.set({ settings: next });
      return { settings: next };
    });
    settingsWrites = task.catch(() => {});
    return task;
  });

  AntiScrollGraphQL.observe(browser.webRequest, AntiScrollUnread.classifyGraphQL, observation => {
    const { tabId, documentId, requestStartedAt, result } = observation;
    // Target the originating document, not merely its tab/frame. A response
    // from a replaced document must never initialize the new page.
    browser.tabs.sendMessage(tabId, {
      type: "antiscroll:graphql-observation",
      requestStartedAt,
      reliableAt: performance.timeOrigin + performance.now(),
      result,
    }, { documentId }).catch(() => {
      // The document might have navigated away or have no active listener.
    });
  });
})();
