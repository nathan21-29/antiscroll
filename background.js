(() => {
  "use strict";

  browser.browserAction.onClicked.addListener(() => {
    browser.runtime.openOptionsPage().catch(() => {
      // The browser can reject opening a page while the extension shuts down.
    });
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
