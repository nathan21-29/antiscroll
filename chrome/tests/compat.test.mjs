import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const source = readFileSync(new URL("../compat.js", import.meta.url), "utf8");

function fixture(browserDescriptor) {
  const handlers = new Set();
  const event = {
    addListener: fn => handlers.add(fn), removeListener: fn => handlers.delete(fn),
    hasListener: fn => handlers.has(fn), hasListeners: () => handlers.size > 0,
  };
  let sent;
  const chrome = {
    runtime: { onMessage: event, id: "test", sendMessage: async (...args) => { sent = args; return args[0]; } },
    tabs: { sendMessage: async (...args) => { sent = args; return args[1]; } },
    action: { onClicked: {} }, alarms: { clear: async () => true, create: async () => {} },
  };
  const context = vm.createContext({ chrome });
  if (browserDescriptor) Object.defineProperty(context, "browser", browserDescriptor);
  vm.runInContext(source, context);
  return { context, handlers, chrome, sent: () => sent };
}

test("unhandled listeners do not claim a response and sender is passed through", async () => {
  const { context, handlers } = fixture();
  const sender = { id: "test", tab: { id: 5 }, documentId: "doc" };
  const ignore = () => undefined;
  const respond = (message, actual) => message.type === "yes" ? Promise.resolve(actual) : undefined;
  context.AntiScrollChrome.runtime.onMessage.addListener(ignore);
  context.AntiScrollChrome.runtime.onMessage.addListener(respond);
  const results = [];
  const returns = [];
  for (const handler of handlers) returns.push(handler({ type: "yes" }, sender, result => results.push(result)));
  assert.deepEqual(returns, [false, true]);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(results[0], sender);
  context.AntiScrollChrome.runtime.onMessage.removeListener(ignore);
  assert.equal(context.AntiScrollChrome.runtime.onMessage.hasListener(ignore), false);
});

test("promise rejection reaches the caller and message options remain intact", async () => {
  const { context, handlers, sent } = fixture();
  context.AntiScrollChrome.runtime.onMessage.addListener(() => Promise.reject(new Error("failed")));
  let response;
  assert.equal([...handlers][0]({}, {}, value => { response = value; }), true);
  await new Promise(resolve => setImmediate(resolve));
  await assert.rejects(context.AntiScrollChrome.runtime.sendMessage(response), /failed/);
  await assert.rejects(context.AntiScrollChrome.tabs.sendMessage(4, response, { documentId: "abc" }), /failed/);
  assert.equal(sent()[2].documentId, "abc");
});

test("action and alarms use native APIs without replacing the browser namespace", async () => {
  for (const configurable of [true, false]) {
    const native = { runtime: {} };
    const { context, chrome } = fixture({ value: native, configurable, writable: false });
    assert.equal(context.browser, native);
    assert.equal(context.AntiScrollChrome.browserAction, chrome.action);
    assert.equal(await context.AntiScrollChrome.alarms.clear("test"), true);
  }
});
