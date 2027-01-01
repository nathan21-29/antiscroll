import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

function setup() {
  const events = new Map(), elements = new Map(), messages = [];
  class Video {
    constructor(src) { this.currentSrc=src; this.paused=true; this.ended=false; }
    pause() { this.paused=true; }
  }
  let main=new Video("blob:first"), secondary=new Video("blob:preview"), id="abcdefghijk", observer, onMessage, mono=0;
  const attrs=new Map(), location={href:"https://www.youtube.com/watch?v=abcdefghijk"};
  const document={
    documentElement:{setAttribute:(k,v)=>attrs.set(k,v),removeAttribute:k=>attrs.delete(k)},
    addEventListener:(name,fn)=>events.set(name,[...(events.get(name)||[]),fn]),
    querySelector:s=>s === "video.html5-main-video" ? main :
      s === "ytd-watch-flexy[video-id]" ? {getAttribute:()=>id} : null,
    querySelectorAll:()=>[main,secondary].filter(Boolean),
    createElement:()=>({style:{},textContent:""})
  };
  const el=s=>{
    if (!elements.has(s)) elements.set(s,{hidden:false,value:"",disabled:false,style:{},addEventListener(){},replaceChildren(){},focus(){}});
    return elements.get(s);
  };
  const gate={host:{isConnected:true},el,show(){},hide(){},mount(){}};
  let videoId=id;
  const browser={runtime:{
    async sendMessage(m) {
      messages.push(m);
      if (m.type === "yt:state") return {enabled:true,fullDeadline:null,remainingMs:1000,videoId};
      if (m.type === "yt:end") { videoId=null; return true; }
      if (m.type === "yt:select") { videoId=id; return true; }
      if (m.type === "yt:challenge") return {id:"challenge1",prompt:"one two",policy:{waitSeconds:1}};
      return true;
    },
    id:"test",onMessage:{addListener(fn){onMessage=fn;}}
  }};
  const ctx=vm.createContext({document,location,browser,URL,HTMLVideoElement:Video,
    performance:{now:()=>mono},setTimeout:()=>1,clearTimeout(){},setInterval(){},
    addEventListener(){},MutationObserver:class {constructor(fn){observer=fn;} observe(){}},
    AntiScrollYouTubeGate:gate, AntiScrollYouTubeRoutes:{classify(value){
      const u=new URL(value); return {kind:"watch",id:u.searchParams.get("v")};
    }}
  });
  vm.runInContext(readFileSync("content/youtube-controller.js","utf8"),ctx);
  const flush=()=>new Promise(resolve=>setImmediate(resolve));
  const emit=(name,target)=>{const e={target,stopped:false,stopImmediatePropagation(){this.stopped=true;}};for(const fn of events.get(name)||[]) {fn(e);if(e.stopped) break;}return e;};
  return {flush,emit,attrs,messages,el,get main(){return main;},get secondary(){return secondary;},
    replace(){main=new Video("blob:replacement");observer([{type:"childList",addedNodes:[{nodeType:1,matches:()=>true}],removedNodes:[]}]);},
    select(){return el("#watch").onclick({isTrusted:true});},
    message(m){onMessage(m,{id:"test"});},setMono(n){mono=n;}};
}

test("secondary media cannot revoke the selected video or affect playback state",async()=>{
  const f=setup(); await f.flush();
  assert.equal(f.attrs.get("data-as-yt-open"),"video");
  f.secondary.paused=false; f.emit("play",f.secondary);
  assert.equal(f.secondary.paused,true);
  assert.equal(f.emit("ended",f.secondary).stopped,false);
  assert.equal(f.messages.some(m=>m.type==="yt:end"),false);
  assert.equal(f.attrs.get("data-as-yt-open"),"video");
});
test("ending preserves replay and replacement revokes cleanly before reselection",async()=>{
  const f=setup(); await f.flush();
  f.main.paused=false; f.emit("playing",f.main);
  f.main.ended=true;
  assert.equal(f.emit("ended",f.main).stopped,true);
  assert.equal(f.attrs.get("data-as-yt-open"),"video");
  f.main.ended=false; f.main.paused=false; f.emit("play",f.main); f.emit("playing",f.main);
  f.replace(); await f.flush();
  assert.equal(f.attrs.has("data-as-yt-open"),false);
  assert.ok(f.messages.some(m=>m.type==="yt:end"));
  await f.select(); await f.flush();
  assert.equal(f.attrs.get("data-as-yt-open"),"video");
  f.main.paused=false; f.emit("play",f.main); f.emit("playing",f.main);
  assert.equal(f.attrs.get("data-as-yt-open"),"video");
});
test("peer invalidation hides only the matching challenge and countdown uses monotonic time",async()=>{
  const f=setup(); await f.flush();
  await f.el("#continue").onclick({isTrusted:true});
  assert.match(f.el("#timer").textContent,/Wait 1 seconds/);
  f.message({type:"yt:invalidate",id:"other"});
  assert.equal(f.el("section").hidden,false);
  f.message({type:"yt:invalidate",id:"challenge1"});
  assert.equal(f.el("section").hidden,true);
  await f.el("#start").onclick({isTrusted:true});
  assert.equal(f.messages.some(m=>m.type==="yt:submit"),false);
});
