import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const context = vm.createContext({});
vm.runInContext(readFileSync(new URL("./activity.js", import.meta.url), "utf8"), context);
const classify = context.AntiScrollActivityProbe.classifyCandidate;
const advance = context.AntiScrollActivityProbe.advanceIntent;

test("composer intent plus fresh tail row yields only a structural candidate", () => {
  assert.equal(classify({intentKind: "enter-submit", elapsedMs: 80, sameEpisode: true,
    baseline: false, freshRows: 1, freshTailRows: 1, pendingToAcknowledged: 0, failedRows: 0}),
  "fresh-tail-row-after-intent");
});

test("explicit failure and pending-to-ack transitions outrank row structure", () => {
  const base = {intentKind: "nearby-button", elapsedMs: 300, sameEpisode: true,
    baseline: false, freshRows: 1, freshTailRows: 1, pendingToAcknowledged: 0, failedRows: 0};
  assert.equal(classify({...base, failedRows: 1}), "failure-marker-after-intent");
  assert.equal(classify({...base, pendingToAcknowledged: 1}), "pending-to-ack-after-intent");
});

test("typing-only, baseline, expired, and cross-episode observations do not become candidates", () => {
  const base = {intentKind: "enter-submit", elapsedMs: 200, sameEpisode: true,
    baseline: false, freshRows: 0, freshTailRows: 0, pendingToAcknowledged: 0, failedRows: 0};
  assert.equal(classify(base), "intent-only");
  assert.equal(classify({...base, baseline: true, freshRows: 1}), "baseline-only");
  assert.equal(classify({...base, elapsedMs: 10001}), "expired");
  assert.equal(classify({...base, sameEpisode: false, freshRows: 1}), "ineligible");
});

test("an optimistic row cannot consume the intent before later status evidence", () => {
  const intent = {reported: new Set()};
  const sample = {intentKind: "enter-submit", elapsedMs: 80, sameEpisode: true,
    baseline: false, freshRows: 1, freshTailRows: 1, pendingToAcknowledged: 0, failedRows: 0};
  assert.equal(advance(intent, sample).candidate, "fresh-tail-row-after-intent");
  const repeated = advance(intent, {...sample, elapsedMs: 100});
  assert.equal(repeated.candidate, null);
  assert.equal(repeated.intent, intent);

  const committed = advance(repeated.intent, {...sample, elapsedMs: 240,
    freshRows: 0, freshTailRows: 0, pendingToAcknowledged: 1});
  assert.equal(committed.candidate, "pending-to-ack-after-intent");
  assert.equal(committed.intent, intent);
  assert.equal(advance(intent, {...sample, elapsedMs: 300, failedRows: 1}).candidate,
    "failure-marker-after-intent");
  assert.equal(advance(intent, {...sample, elapsedMs: 10001}).intent, null);
  assert.equal(advance(intent, {...sample, sameEpisode: false}).intent, null);
});
