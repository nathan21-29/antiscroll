import test from "node:test";
import assert from "node:assert/strict";
import "../.live-media-diagnostic/native-discovery.js";

const { operationCategory, eligible, createCollector, install } = globalThis.AntiScrollNativeDiscovery;
const operation = "IGDExampleQuery";
const request = overrides => ({
  method: "POST", type: "xmlhttprequest", frameId: 0, tabId: 4,
  documentId: "private-document", timeStamp: 100,
  url: "https://www.instagram.com/api/graphql/",
  documentUrl: "https://www.instagram.com/direct/t/private-thread/",
  originUrl: "https://www.instagram.com/",
  requestBody: { formData: { fb_api_req_friendly_name: [operation], variables: ["private-value"] } },
  ...overrides,
});
const raw = text => ({ raw: [{ bytes: new TextEncoder().encode(text).buffer }] });

test("only a unique bounded IGD operation name is exported", () => {
  assert.equal(operationCategory(request().requestBody), operation);
  assert.equal(operationCategory(raw("variables=private&fb_api_req_friendly_name=useIGDExampleMutation")), "useIGDExampleMutation");
  assert.equal(operationCategory({ formData: { fb_api_req_friendly_name: ["IGDExampleSubscription"] } }), "IGDExampleSubscription");
  for (const name of ["OtherQuery", "IGD123Query", "IGDPrivate/Query", "IGD" + "A".repeat(100) + "Query"]) {
    assert.equal(operationCategory({ formData: { fb_api_req_friendly_name: [name] } }), "other");
  }
  assert.equal(operationCategory(raw("fb_api_req_friendly_name=IGDAQuery&fb_api_req_friendly_name=IGDBQuery")), "unavailable");
  assert.equal(operationCategory({ formData: { fb_api_req_friendly_name: [operation, operation] } }), "unavailable");
  assert.equal(operationCategory(raw("x".repeat(128 * 1024 + 1))), "unavailable");
  assert.equal(operationCategory({ raw: [{ bytes: new Uint8Array([255]).buffer }] }), "unavailable");
  assert.equal(operationCategory({ raw: Array.from({ length: 129 }, () => ({ bytes: new ArrayBuffer(0) })) }), "unavailable");
  assert.equal(operationCategory({ error: "private" }), "unavailable");
  const formData = new Proxy({ fb_api_req_friendly_name: [operation] }, {
    get(target, key) {
      assert.equal(key, "fb_api_req_friendly_name");
      return target[key];
    },
  });
  assert.equal(operationCategory({ formData }), operation);
});

test("only same-origin top-level native DM GraphQL requests with document identity qualify", () => {
  assert.equal(eligible(request()).route, "thread");
  assert.equal(eligible(request({ documentUrl: "https://www.instagram.com/direct/inbox/" })).route, "inbox");
  for (const overrides of [
    { method: "GET" }, { type: "main_frame" }, { frameId: 2 }, { tabId: -1 },
    { documentId: "" }, { documentId: undefined }, { timeStamp: NaN },
    { url: "https://instagram.com/api/graphql/" },
    { url: "https://www.instagram.com/api/graphql-extra" },
    { url: "https://www.instagram.com.evil.example/api/graphql/" },
    { originUrl: "https://evil.example/" },
    { documentUrl: "https://www.instagram.com/p/private/" },
    { documentUrl: "https://www.instagram.com/direct/t/" },
    { documentUrl: "https://user@www.instagram.com/direct/inbox/" },
  ]) assert.equal(eligible(request(overrides)), null);
});

test("summaries are bounded, anonymous, separate and distinguish document and route changes", () => {
  let clock = 20;
  const collector = createCollector(() => clock);
  collector.observe(request());
  clock += 5;
  collector.observe(request());
  collector.observe(request({ documentUrl: "https://www.instagram.com/direct/t/another-private-thread/" }));
  collector.observe(request({ documentUrl: "https://www.instagram.com/direct/inbox/" }));
  collector.observe(request({ documentId: "another-private-document" }));
  let result = collector.read();
  assert.deepEqual(result.summaries.map(x => [x.phase, x.count]), [
    ["first-seen-document", 2], ["same-document", 2], ["same-document-route-kind-change", 1],
  ]);
  assert.deepEqual(result.summaries.map(x => x.route), ["thread", "thread", "inbox"]);
  assert.doesNotMatch(JSON.stringify(result), /private|https:|variables|documentId|tabId/);
  result.summaries[0].count = 123;
  assert.equal(collector.read().summaries[0].count, 2);
  for (let i = 0; i < 200; i++) {
    const suffix = String.fromCharCode(65 + Math.floor(i / 26), 65 + i % 26);
    collector.observe(request({ requestBody: { formData: { fb_api_req_friendly_name: ["IGDExample" + suffix + "Query"] } } }));
  }
  result = collector.read();
  assert.equal(result.summaries.length, 80);
  assert.ok(result.dropped > 0);
});

test("listener is passive and requests only requestBody", () => {
  let listener, options, removed;
  const api = { onBeforeRequest: {
    addListener(fn, filter, extra) { listener = fn; options = { filter, extra }; },
    removeListener(fn) { removed = fn; },
  } };
  const collector = createCollector(() => 0);
  const stop = install(api, collector);
  assert.deepEqual(options.extra, ["requestBody"]);
  assert.equal(listener(request()), undefined);
  assert.equal(collector.read().summaries.length, 1);
  stop();
  assert.equal(removed, listener);
});
