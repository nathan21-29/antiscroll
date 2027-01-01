(() => {
  "use strict";
  const events = [];
  const started = performance.now();
  let sequence = 0;
  const controls = [];
  const allowedMarks = new Set(["baseline", "send", "failed-send", "receive", "incoming-no-badge", "typing", "receipt", "reaction", "older-history",
    "reload", "thread-switch", "media", "notification", "other"]);

  function append(event) {
    events.push({sequence: ++sequence, elapsedMs: Math.round(performance.now() - started), ...event});
    if (events.length > 150) events.shift();
    return sequence;
  }

  function controlAt(occurredAt) {
    if (!Number.isFinite(occurredAt)) return null;
    // Delivery can lag a later marker. Attribute by occurrence, and leave
    // events older than retained markers unassociated.
    return controls.findLast(control => control.at < occurredAt) ?? null;
  }

  browser.runtime.onMessage.addListener((message, sender) => {
    if (sender.id !== browser.runtime.id) return;
    if (message?.type === "read-events" && sender.url === browser.runtime.getURL("events.html")) {
      return Promise.resolve(events.slice());
    }
    if (message?.type === "mark" && sender.url === browser.runtime.getURL("events.html") && allowedMarks.has(message.mark)) {
      const at = performance.timeOrigin + performance.now();
      const id = append({event: "control-start", control: message.mark});
      controls.push({at, id, mark: message.mark});
      if (controls.length > 150) controls.shift();
      return Promise.resolve(true);
    }
    if (message?.type !== "observation" || sender.frameId !== 0 || !Number.isInteger(sender.tab?.id) || sender.tab.id < 0) return;
    // Content script emits only fixed field categories and numeric/boolean summaries.
    if (!message.event || JSON.stringify(message.event).length > 6000 || !Number.isFinite(message.occurredAt)) return;
    const control = controlAt(message.occurredAt);
    append({...message.event, control: control?.mark ?? null, controlSequence: control?.id ?? null,
      controlScope: "observer-wide"});
  });
  browser.browserAction.onClicked.addListener(tab => {
    const options = { url: browser.runtime.getURL("events.html"), active: true };
    if (Number.isInteger(tab?.windowId)) options.windowId = tab.windowId;
    return browser.tabs.create(options);
  });
})();
