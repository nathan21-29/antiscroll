import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

function setup() {
  let now = 1000;
  let listener;
  let nativeResult;
  let resolveDigest;
  const context = vm.createContext({
    Date: {now: () => now}, performance: {now: () => now - 1000}, URL,
    AntiScrollGraphQL: {observe(_api, _classify, callback) { nativeResult = callback; }},
    AntiScrollUnread: {classifyGraphQL() {}},
    AntiScrollAccountContinuity: {
      observe() { return new Promise(resolve => { resolveDigest = resolve; }); },
      clear() {}, forgetTab() {},
    },
    browser: {
      webRequest: {},
      runtime: {id: "observer", getURL: path => `moz-extension://observer/${path}`,
        onMessage: {addListener(callback) { listener = callback; }}},
      tabs: {onRemoved: {addListener() {}}},
      browserAction: {onClicked: {addListener() {}}},
    },
  });
  vm.runInContext(readFileSync(new URL("./background.js", import.meta.url), "utf8"), context);
  const sender = {id: "observer", url: "moz-extension://observer/events.html", frameId: 0};
  return {
    setNow(value) { now = value; },
    send(message) { return listener(message, sender); },
    native(startedAt) { nativeResult({tabId: 1, documentId: "doc", requestStartedAt: startedAt,
      operation: "IGDChatTabsJewelOffMsysQuery", result: {kind: "unknown"}, token: {}, payload: {}}); },
    finish() { resolveDigest({category: "same", responseLatencyMs: 10}); },
  };
}

test("late companion results retain the request's control and clear discards pending results", async () => {
  const h = setup();
  await h.send({type: "mark-control", marker: "account-switch-a-to-b"});
  h.setNow(1010);
  h.setNow(1020);
  await h.send({type: "mark-control", marker: "account-switch-b-to-a"});
  h.native(1010);
  h.finish();
  await Promise.resolve();
  let events = await h.send({type: "read-events"});
  assert.equal(events.at(-1).control, "account-switch-a-to-b");
  assert.equal(events.at(-1).controlSequence, events[0].sequence);
  assert.equal("requestStartedAt" in events.at(-1), false);

  h.setNow(1030);
  h.native(1025);
  h.setNow(1040);
  await h.send({type: "clear-events"});
  h.finish();
  await Promise.resolve();
  h.native(1025);
  events = await h.send({type: "read-events"});
  assert.equal(events.length, 0);
});
