import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";

function setup() {
  let now = new Date(2027, 0, 2, 12).getTime(), mono = 0, handler, settingsChanged;
  const event = () => ({ addListener() {} });
  const local = { settings:{youtubeBrowseSeconds:5,youtubeDailySeconds:8,waitSeconds:1,wordCount:10} };
  class Clock extends Date { static now() { return now; } }
  const browser = {
    runtime:{id:"test",getURL:()=>"moz-extension://test/",onMessage:{addListener(fn){handler=fn;}}},
    storage:{local:{ async get(){return local;}, async set(v){Object.assign(local,v);} },onChanged:{addListener(fn){settingsChanged=fn;}}},
    tabs:{onRemoved:event(),async sendMessage(){}}, windows:{onRemoved:event(),async getAll(){return [];}},
    webNavigation:{onCommitted:event(),onHistoryStateUpdated:event()},
    alarms:{onAlarm:event(),create(){},async clear(){}}
  };
  let queue = Promise.resolve(), commits = 0;
  const recreation = { ready:Promise.resolve(), run(fn){const p=queue.then(fn);queue=p.catch(()=>{});return p;},
    policy(){return {wordCount:10,waitSeconds:1,tier:1};},
    async commit({writes}){commits++;await browser.storage.local.set(writes);return {ok:true};},
    async finishCooldown({writes}){await browser.storage.local.set(writes);return true;} };
  const ctx=vm.createContext({browser,Date:Clock,URL,crypto:webcrypto,Uint32Array,performance:{now:()=>mono},setInterval(){},setTimeout(){return 1;},clearTimeout(){},AntiScrollRecreation:recreation});
  for (const p of ["shared/settings.js","shared/friction.js","shared/challenge.js","shared/youtube-routes.js","shared/youtube-budget.js","youtube-authorization.js"])
    vm.runInContext(readFileSync(p,"utf8"),ctx,{filename:p});
  const sender=(id,url,documentId="doc"+id,extra={})=>({id:"test",frameId:0,documentId,url,
    tab:{id,active:true,cookieStoreId:"firefox-default",...extra}});
  return { send:(m,s)=>handler(m,s),sender,advance:ms=>{now+=ms;mono+=ms;},rollback:ms=>{now-=ms;},
    jumpWall:ms=>{now+=ms;},changeSettings:values=>{local.settings={...local.settings,...values};settingsChanged({settings:{newValue:local.settings}},"local");},commits:()=>commits,local };
}
test("exact selections cannot authorize another video or container", async () => {
  const f=setup(), search=f.sender(1,"https://www.youtube.com/results?search_query=test");
  const watch=f.sender(1,"https://www.youtube.com/watch?v=abcdefghijk");
  await f.send({type:"yt:state"},search);
  assert.equal(await f.send({type:"yt:select",url:"https://evil.test/watch?v=abcdefghijk"},search),false);
  assert.equal(await f.send({type:"yt:select",url:watch.url},search),true);
  assert.equal((await f.send({type:"yt:state"},watch)).videoId,"abcdefghijk");
  assert.equal((await f.send({type:"yt:state"},f.sender(1,"https://www.youtube.com/watch?v=12345678901"))).videoId,null);
  assert.equal((await f.send({type:"yt:state"},f.sender(2,watch.url,"doc2",{cookieStoreId:"other"}))).videoId,null);
});
test("timed grants serialize, expire and consume shared allowance", async () => {
  const f=setup(), a=f.sender(1,"https://www.youtube.com/"), b=f.sender(2,"https://www.youtube.com/");
  await f.send({type:"yt:state"},a); await f.send({type:"yt:state"},b);
  const c=await f.send({type:"yt:challenge"},a);
  assert.equal(await f.send({type:"yt:submit",id:c.id,input:c.prompt},a),false);
  f.advance(1000);
  const results=await Promise.all([f.send({type:"yt:submit",id:c.id,input:c.prompt},a),f.send({type:"yt:submit",id:c.id,input:c.prompt},a)]);
  assert.equal(results[0],true); assert.equal(results[1],false); assert.equal(f.commits(),1);
  assert.ok((await f.send({type:"yt:state"},b)).fullDeadline);
  f.advance(6000);
  const state=await f.send({type:"yt:state"},b);
  assert.equal(state.fullDeadline,null); assert.equal(state.remainingMs,3000);
});
test("duration bounds and exact early finish retain spent allowance", async () => {
  const f=setup(), a=f.sender(1,"https://www.youtube.com/");
  await f.send({type:"yt:state"},a);
  assert.equal(await f.send({type:"yt:challenge",durationMs:5001},a),null);
  const c=await f.send({type:"yt:challenge",durationMs:5000},a);
  f.advance(1000);
  assert.equal(await f.send({type:"yt:submit",id:c.id,input:c.prompt},a),true);
  const state=await f.send({type:"yt:state"},a);
  assert.equal(state.fullDurationMs,5000);
  f.advance(1000);
  assert.equal(await f.send({type:"yt:finish",deadline:state.fullDeadline+1},a),false);
  assert.equal(await f.send({type:"yt:finish",deadline:state.fullDeadline},a),true);
  const ended=await f.send({type:"yt:state"},a);
  assert.equal(ended.fullDeadline,null);
  assert.equal(ended.remainingMs,7000);
});
test("lowering the daily allowance shortens or immediately ends an active grant", async () => {
  for (const limit of [3, 1]) {
    const f=setup(), a=f.sender(1,"https://www.youtube.com/");
    await f.send({type:"yt:state"},a);
    const c=await f.send({type:"yt:challenge"},a); f.advance(1000);
    assert.equal(await f.send({type:"yt:submit",id:c.id,input:c.prompt},a),true);
    const initial=await f.send({type:"yt:state"},a);
    f.advance(2000); f.changeSettings({youtubeDailySeconds:limit});
    const changed=await f.send({type:"yt:state"},a);
    assert.equal(changed.fullDeadline,limit === 3 ? initial.fullDeadline-2000 : null);
    f.advance(10000);
    const expired=await f.send({type:"yt:state"},a);
    assert.equal(expired.fullDeadline,null);
    assert.equal(expired.remainingMs,0);
  }
});


test("containers require separate grants while sharing the daily budget", async () => {
  const f=setup(), a=f.sender(1,"https://www.youtube.com/"), b=f.sender(2,"https://www.youtube.com/","doc2",{cookieStoreId:"other"});
  await f.send({type:"yt:state"},a); await f.send({type:"yt:state"},b);
  const c=await f.send({type:"yt:challenge"},a); f.advance(1000);
  assert.equal(await f.send({type:"yt:submit",id:c.id,input:c.prompt},a),true);
  const sa=await f.send({type:"yt:state"},a), sb=await f.send({type:"yt:state"},b);
  assert.ok(sa.fullDeadline); assert.equal(sb.fullDeadline,null);
  const d=await f.send({type:"yt:challenge"},b); f.advance(1000);
  assert.equal(await f.send({type:"yt:submit",id:d.id,input:d.prompt},b),true);
  assert.equal((await f.send({type:"yt:state"},b)).fullDeadline,sa.fullDeadline);
  f.advance(3000);
  assert.equal((await f.send({type:"yt:state"},a)).remainingMs,4000);
});
test("clock rollback blocks an active grant and further overrides", async () => {
  const f=setup(), a=f.sender(1,"https://www.youtube.com/");
  await f.send({type:"yt:state"},a);
  const c=await f.send({type:"yt:challenge"},a); f.advance(1000);
  await f.send({type:"yt:submit",id:c.id,input:c.prompt},a);
  f.advance(2000); await f.send({type:"yt:state"},a); f.rollback(3000);
  const state=await f.send({type:"yt:state"},a);
  assert.equal(state.fullDeadline,null); assert.equal(state.remainingMs,0);
  assert.equal(await f.send({type:"yt:challenge"},a),null);
});
test("disabling protection revokes prior selections and unfinished challenges", async () => {
  const f=setup(), search=f.sender(1,"https://www.youtube.com/results?search_query=test"), home=f.sender(2,"https://www.youtube.com/");
  await f.send({type:"yt:state"},search); await f.send({type:"yt:state"},home);
  await f.send({type:"yt:select",url:"https://www.youtube.com/watch?v=abcdefghijk"},search);
  const c=await f.send({type:"yt:challenge"},home);
  f.changeSettings({youtubeEnabled:false});
  f.changeSettings({youtubeEnabled:true});
  f.advance(1000);
  assert.equal((await f.send({type:"yt:state"},f.sender(1,"https://www.youtube.com/watch?v=abcdefghijk"))).videoId,null);
  assert.equal(await f.send({type:"yt:submit",id:c.id,input:c.prompt},home),false);
});
test("wall-clock jumps cannot complete a YouTube challenge early", async () => {
  const f=setup(), a=f.sender(1,"https://www.youtube.com/");
  await f.send({type:"yt:state"},a);
  const c=await f.send({type:"yt:challenge"},a);
  f.jumpWall(10000);
  assert.equal(await f.send({type:"yt:submit",id:c.id,input:c.prompt},a),false);
});
test("a shared grant invalidates other same-container challenges after expiry", async () => {
  const f=setup(), a=f.sender(1,"https://www.youtube.com/"), b=f.sender(2,"https://www.youtube.com/");
  await f.send({type:"yt:state"},a); await f.send({type:"yt:state"},b);
  const ca=await f.send({type:"yt:challenge"},a), cb=await f.send({type:"yt:challenge"},b);
  f.advance(1000);
  assert.equal(await f.send({type:"yt:submit",id:ca.id,input:ca.prompt},a),true);
  f.advance(6000);
  assert.equal(await f.send({type:"yt:submit",id:cb.id,input:cb.prompt},b),false);
  assert.equal(f.commits(),1);
});
