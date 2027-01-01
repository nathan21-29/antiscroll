import test from "node:test";
import assert from "node:assert/strict";
import "../shared/youtube-routes.js";
import "../shared/youtube-budget.js";
const R = globalThis.AntiScrollYouTubeRoutes, B = globalThis.AntiScrollYouTubeBudget;
test("YouTube routes bind exact IDs and reject untrusted origins", () => {
  const id = "abcdefghijk";
  assert.deepEqual(R.classify("https://www.youtube.com/watch?v="+id+"&list=foo&t=20"), {kind:"watch",id});
  assert.deepEqual(R.classify("https://youtu.be/"+id), {kind:"watch",id});
  assert.deepEqual(R.classify("https://www.youtube.com/live/"+id+"?feature=share"), {kind:"watch",id});
  assert.equal(R.classify("https://www.youtube.com/live/invalid").kind,"unknown");
  assert.equal(R.classify("https://youtube.com.evil.test/watch?v="+id).kind,"unknown");
  assert.equal(R.classify("https://www.youtube.com/shorts/"+id).kind,"shorts");
  assert.equal(R.allowed({kind:"watch",id:"other"}, {videoId:id}, 1),false);
});
test("shared budget charges once, caps sessions and does not restart on refresh", () => {
  const now = new Date(2027,0,2,12).getTime(), seed = {day:B.dayKey(now),usedMs:0,deadline:null,updatedAt:now};
  const s = B.start(seed,now,5000,8000);
  const a = B.reconcile(s,now+3000,8000);
  assert.equal(a.usedMs,3000);
  assert.equal(B.start(a,now+3000,5000,8000).deadline,now+5000);
  const b = B.reconcile(a,now+6000,8000);
  assert.equal(b.usedMs,5000);
  assert.equal(B.start(b,now+6000,5000,8000).deadline,now+9000);
});
