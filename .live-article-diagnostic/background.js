(() => {
  "use strict";
  const events = [];
  const started = performance.now();
  let sequence = 0;
  let activeControl = null;
  const allowedMarks = new Set(["baseline", "send", "failed-send", "receive", "incoming-no-badge", "typing", "receipt", "reaction", "older-history",
    "reload", "thread-switch", "media", "notification", "other"]);

  function append(event) {
    events.push({sequence: ++sequence, elapsedMs: Math.round(performance.now() - started), ...event});
    if (events.length > 150) events.shift();
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return;
    if (message?.type === "read-events" && sender.url === browser.runtime.getURL("events.html")) {
      return Promise.resolve(events.slice());
    }
    if (message?.type === "mark" && sender.url === browser.runtime.getURL("events.html") && allowedMarks.has(message.mark)) {
      activeControl = message.mark;
      append({event: "control-start", control: message.mark});
      return Promise.resolve(true);
    }
    if (message?.type !== "observation" || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || sender.tab.id < 0) return;
    // Content script emits only fixed field categories and numeric/boolean summaries.
    if (!message.event || JSON.stringify(message.event).length > 6000) return;
    append({...message.event, control: activeControl, controlScope: "observer-wide"});
  });
  browser.browserAction.onClicked.addListener(() => browser.runtime.openOptionsPage());
})();
