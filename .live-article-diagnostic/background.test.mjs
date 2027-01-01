import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

function setup() {
  let listener;
  let now = 100;
  const context = vm.createContext({
    performance: {timeOrigin: 1000, now: () => now},
    browser: {
      runtime: {
        id: "article-observer",
        getURL: path => `moz-extension://article-observer/${path}`,
        onMessage: {addListener: callback => { listener = callback; }},
        openOptionsPage: () => Promise.resolve(),
      },
      browserAction: {onClicked: {addListener: () => {}}},
    },
  });
  vm.runInContext(readFileSync(new URL("./background.js", import.meta.url), "utf8"), context);
  const optionsSender = {id: "article-observer", url: "moz-extension://article-observer/events.html"};
  const contentSender = (tabId, url = "https://www.instagram.com/direct/t/thread/") => ({
    id: "article-observer", frameId: 0, tab: {id: tabId}, url,
  });
  return {send: (message, sender) => listener(message, sender), optionsSender, contentSender,
    setNow(value) { now = value; }};
}

test("only trusted options-page marks are accepted; both missing UI controls are allowed", async () => {
  const {send, optionsSender} = setup();
  assert.equal(await send({type: "mark", mark: "failed-send"}, {...optionsSender, id: "other-extension"}), undefined);
  assert.equal(await send({type: "mark", mark: "incoming-no-badge"}, {...optionsSender, url: "https://example.test/"}), undefined);
  assert.equal(await send({type: "mark", mark: "failed-send"}, optionsSender), true);
  assert.equal(await send({type: "mark", mark: "incoming-no-badge"}, optionsSender), true);
  assert.equal(await send({type: "mark", mark: "not-a-control"}, optionsSender), undefined);
});

test("events use the newest accepted marker and reject untrusted observation senders", async () => {
  const {send, optionsSender, contentSender} = setup();
  await send({type: "mark", mark: "failed-send"}, optionsSender);
  await send({type: "observation", event: {event: "rows", documentTag: 11, episode: 1}},
    {...contentSender(1), id: "other-extension"});
  await send({type: "observation", event: {event: "rows", documentTag: 11, episode: 1}},
    {...contentSender(1), frameId: 2});
  await send({type: "observation", event: {event: "rows", documentTag: 11, episode: 1}},
    {...contentSender(-1)});
  await send({type: "mark", mark: "incoming-no-badge"}, optionsSender);
  await send({type: "observation", occurredAt: 1101, event: {event: "rows", documentTag: 22, episode: 3}}, contentSender(2));

  const events = await send({type: "read-events"}, optionsSender);
  assert.deepEqual(Array.from(events, event => event.event), ["control-start", "control-start", "rows"]);
  assert.equal(events[0].control, "failed-send");
  assert.equal(events[1].control, "incoming-no-badge");
  assert.equal(events[2].control, "incoming-no-badge");
  assert.equal(events[2].controlScope, "observer-wide");
  assert.equal(events[2].documentTag, 22);
  assert.equal(events[2].episode, 3);
});

test("delayed observations retain the control active when they occurred", async () => {
  const {send, optionsSender, contentSender, setNow} = setup();
  await send({type: "mark", mark: "send"}, optionsSender);
  setNow(200);
  await send({type: "mark", mark: "failed-send"}, optionsSender);
  await send({type: "observation", occurredAt: 1150,
    event: {event: "activity-candidate", documentTag: 11, episode: 1}}, contentSender(1));
  const events = await send({type: "read-events"}, optionsSender);
  assert.equal(events.at(-1).control, "send");
  assert.equal(events.at(-1).controlSequence, events[0].sequence);
  assert.equal("occurredAt" in events.at(-1), false);
});
