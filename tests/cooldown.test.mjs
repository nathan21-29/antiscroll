import test from "node:test";
import assert from "node:assert/strict";
import "../shared/settings.js";
import "../shared/cooldown.js";

const C = globalThis.AntiScrollCooldown;
const config = { cooldownEnabled: true, cooldownMinutes: [5, 10, 20], cooldownResetMinutes: 60 };
const minute = 60_000;
const ig = "instagram:regular:firefox-container-1";
const yt = "youtube:regular:firefox-default";

test("starts are scoped, immutable, and cannot renew or replace a deadline", () => {
  const empty = C.reconcile(null, 1000, config);
  const a = C.start(empty, 1000, config, ig, 3000);
  assert.deepEqual(empty.active, {});
  assert.equal(a.active[ig], 3000);
  assert.equal(Object.isFrozen(a.active), true);
  assert.equal(C.start(a, 1100, config, ig, 9000).active[ig], 3000);
  assert.equal(C.start(a, 1100, config, yt, 4000).active[yt], 4000);
  assert.deepEqual(C.start(a, 1100, config, "__proto__", 4000).active, a.active);
  assert.deepEqual(C.start(a, 1100, config, "constructor", 4000).active, a.active);
  assert.deepEqual(C.start(a, 1100, config, "bad key", 4000).active, a.active);
  assert.deepEqual(C.start(a, 1100, config, yt, 1100).active, a.active);
});

test("expiry and early finish enforce tiers without accepting stale finish requests", () => {
  let s = C.start(null, 1000, config, ig, 2000);
  s = C.finish(s, 1500, config, ig, 1999);
  assert.equal(s.active[ig], 2000);
  s = C.finish(s, 1500, config, ig, 2000);
  assert.equal(s.cooldownUntil, 1500 + 5 * minute);
  assert.deepEqual(C.policy(s, 1600, config), { cooldownEnabled: true, cooldownUntil: s.cooldownUntil, cooldownTier: 1 });
  assert.deepEqual(C.start(s, 1600, config, yt, 900000).active, {});
  const until = s.cooldownUntil;
  s = C.start(s, until, config, yt, until + 1000);
  s = C.reconcile(s, until + 1000, config);
  assert.equal(s.streak, 2);
  assert.equal(s.cooldownUntil, until + 1000 + 10 * minute);
  assert.equal(C.finish(s, until + 1000, config, yt, until + 1000).streak, 2);
});

test("overlapping sessions settle in deadline order after sleep and cap the tier", () => {
  let s = C.start(null, 0, config, ig, 3000);
  s = C.start(s, 0, config, yt, 2000);
  s = C.start(s, 0, config, "third", 4000);
  s = C.start(s, 0, config, "fourth", 5000);
  s = C.reconcile(s, 6000, config);
  assert.equal(s.streak, 3);
  assert.equal(s.cooldownUntil, 5000 + 20 * minute);
  assert.deepEqual(s.active, {});
  assert.equal(C.policy(s, s.cooldownUntil + 60 * minute - 1, config).cooldownTier, 3);
  assert.equal(C.policy(s, s.cooldownUntil + 60 * minute, config).cooldownTier, 0);
});

test("a completion after a long gap resets the streak at its actual time", () => {
  let s = C.start(null, 0, config, ig, 1000);
  s = C.start(s, 0, config, yt, 1000 + 70 * minute);
  s = C.reconcile(s, 1000 + 70 * minute, config);
  assert.equal(s.streak, 1);
  assert.equal(s.cooldownUntil, 1000 + 75 * minute);
});

test("disabled policy clears history and enabling tracks only newly started sessions", () => {
  let s = C.start(null, 1000, config, ig, 3000);
  s = C.reconcile(s, 2000, { ...config, cooldownEnabled: false });
  assert.deepEqual(s.active, {});
  assert.equal(s.streak, 0);
  s = C.finish(s, 3000, config, ig, 3000);
  assert.equal(s.streak, 0);
});

test("corrupt data and clock rollback impose a bounded conservative cooldown", () => {
  assert.throws(() => C.reconcile(null, NaN, config), RangeError);
  const corrupt = C.reconcile({ version: 1, updatedAt: 100, active: JSON.parse('{"__proto__":500}'), streak: 0, cooldownUntil: null }, 1000, config);
  assert.equal(corrupt.cooldownUntil, 1000 + 20 * minute);
  let s = C.start(null, 5000, config, ig, 10000);
  s = C.reconcile(s, 4000, config);
  assert.equal(s.updatedAt, 5000);
  assert.equal(s.cooldownUntil, 5000 + 20 * minute);
  assert.deepEqual(s.active, {});
  assert.equal(C.policy(s, 4000, config).cooldownUntil, s.cooldownUntil);
});

test("active scope storage is bounded", () => {
  let s = null;
  for (let i = 0; i < 70; i++) s = C.start(s, 1000, config, `scope:${i}`, 2000);
  assert.equal(Object.keys(s.active).length, 64);
  assert.equal(Object.hasOwn(s.active, "scope:64"), false);
});

test("adjust shortens only, settles exhaustion, and survives serialization", () => {
  let s = C.start(null, 1000, config, yt, 10000);
  s = C.adjust(s, 2000, config, yt, 10000, 5000);
  assert.equal(s.active[yt], 5000);
  s = C.adjust(s, 2500, config, yt, 5000, 9000);
  assert.equal(s.active[yt], 5000);
  s = C.reconcile(JSON.parse(JSON.stringify(s)), 6000, config);
  assert.equal(s.cooldownUntil, 5000 + 5 * minute);
  let immediate = C.start(null, 1000, config, yt, 10000);
  immediate = C.adjust(immediate, 2000, config, yt, 10000, null);
  assert.equal(immediate.cooldownUntil, 2000 + 5 * minute);
  assert.deepEqual(C.adjust(C.start(null, 1000, config, yt, 10000), 2000, config, yt, 10000, null, true).active, {});
});
