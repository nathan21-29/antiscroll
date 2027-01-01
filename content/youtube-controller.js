(() => {
  "use strict";
  const R = AntiScrollYouTubeRoutes, gate = AntiScrollYouTubeGate;
  const send = (type, data = {}) => browser.runtime.sendMessage({ type, ...data }).catch(() => null);
  const invalidated = new Set();
  let grant = null, timer = null, challenge = null, revision = 0, mode = null, playing = false, playbackElement = null, tickTimer = null, localReady = 0, lastHref = location.href, player = null, source = "", previousInput = "", challengeRequest = 0, requesting = false;
  const route = () => R.classify(location.href);
  function pause() { document.querySelectorAll("video").forEach(v => { if (!v.paused) v.pause(); }); }
  function setPlaying(element) {
    if (playbackElement === element) return;
    playbackElement = element; playing = !!element;
    send("yt:playback", { playing });
  }
  function render() {
    const r = route(), now = Date.now();
    const next = grant?.enabled === false ? "full" : grant?.fullDeadline > now ? "full" :
      r.kind === "search" ? "search" : r.kind === "watch" && r.id === grant?.videoId ? "video" : null;
    if (playbackElement && (next !== "video" && next !== "full" || r.kind !== "watch" ||
        playbackElement !== mainVideo() || playbackElement.paused || playbackElement.ended)) setPlaying(null);
    globalThis.AntiScrollUsageView?.update("youtube", next === "full" ? "recreational" : next ? "intentional-video" : "blocked", grant?.enabled !== false, playing);
    if (next === mode && next !== null) {
      document.documentElement?.setAttribute("data-as-yt-open", next);
      gate.hide();
      clearTimeout(timer);
      if (grant?.fullDeadline > now) timer = setTimeout(() => { grant = null; render(); refresh(); }, grant.fullDeadline-now);
      return;
    }
    if ((mode === "video" || mode === "full") && !next) { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); }
    if (mode === "full" && next !== "full") pause();
    if (mode === "video" && next !== "video") { pause(); if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); player = null; source = ""; }
    mode = next;
    if (next) {
      document.documentElement?.setAttribute("data-as-yt-open", next); gate.hide();
    } else {
      document.documentElement?.removeAttribute("data-as-yt-open"); pause(); gate.show();
      gate.el("#watch").hidden = r.kind !== "watch";
    }
    clearTimeout(timer);
    if (grant?.fullDeadline > now) timer = setTimeout(() => { grant = null; render(); refresh(); }, grant.fullDeadline - now);
  }
  async function refresh() {
    const token = ++revision, result = await send("yt:state");
    if (token !== revision) return;
    if (!result) {
      grant = null;
      render();
      return;
    }
    grant = result;
    if ((result.fullDeadline > Date.now() || result.enabled === false) && (challenge || requesting)) {
      ++challengeRequest; requesting = false; challenge = null;
      gate.el("section").hidden = true; clearTimeout(tickTimer);
    }
    globalThis.AntiScrollUsageView?.refresh();
    gate.el("#budget").textContent = "Daily browsing remaining: " + Math.ceil((result.remainingMs || 0)/60000) + " min";
    gate.el("#continue").disabled = requesting || !result.remainingMs || !!result.fullDeadline;
    render();
  }
  async function select(url) {
    if (await send("yt:select", { url })) { await refresh(); return true; }
    return false;
  }
  document.addEventListener("click", e => {
    if (!e.isTrusted || e.button !== 0) return;
    if (mode === "video") {
      const link = e.target.closest?.("a[href]");
      if (link && R.classify(link.href).kind === "watch" && R.classify(link.href).id !== grant?.videoId) {
        e.preventDefault(); e.stopImmediatePropagation();
      }
      return;
    }
    if (mode !== "search") return;
    const a = e.target.closest?.("a[href]");
    if (!a || R.classify(a.href).kind !== "watch") return;
    e.preventDefault(); e.stopImmediatePropagation();
    const url = a.href;
    select(url).then(ok => { if (ok) location.href = url; });
  }, true);
  gate.el("#watch").onclick = e => { if (e.isTrusted) select(location.href); };
  gate.el("#leave").onclick = async e => { if (!e.isTrusted) return; await send("yt:leave"); location.href = "about:blank"; };
  gate.el("#continue").onclick = async e => { if (!e.isTrusted || requesting) return;
    const request = ++challengeRequest;
    requesting = true; gate.el("#continue").disabled = true;
    const result = await send("yt:challenge");
    if (request !== challengeRequest) return;
    requesting = false;
    gate.el("#continue").disabled = false;
    challenge = result; if (!challenge || invalidated.has(challenge.id)) { challenge = null; return; }
    localReady = performance.now() + challenge.policy.waitSeconds * 1000;
    gate.el("section").hidden = false; previousInput = "";
    gate.el("#typing").value = ""; showPrompt(); gate.el("#typing").disabled = false; tick(); gate.el("#typing").focus();
  };
  function showPrompt() {
    const prompt = gate.el(".prompt"), input = gate.el("#typing").value;
    if (!challenge) return;
    const nodes = Array.from(challenge.prompt, (c, i) => {
      const span = document.createElement("span");
      span.textContent = c;
      if (i < input.length) span.style.color = input[i] === c ? "var(--as-typing-correct,#fff)" : "var(--as-typing-error,#f66)";
      return span;
    });
    prompt.replaceChildren(...nodes);
  }
  function tick() {
    if (!challenge) return;
    const left = Math.max(0, Math.ceil((localReady-performance.now())/1000));
    gate.el("#timer").textContent = (challenge.policy?.tier > 1 ? "Additional friction for repeated browsing. " : "") + (left ? "Wait " + left + " seconds" : "Wait complete");
    gate.el("#start").disabled = left > 0 || gate.el("#typing").value !== challenge.prompt;
    clearTimeout(tickTimer);
    if (left) tickTimer = setTimeout(tick, 200);
  }
  gate.el("#typing").addEventListener("input", e => {
    const input = gate.el("#typing");
    if (!e.isTrusted || (!e.isComposing && (input.value.length > previousInput.length + 1 || /paste|drop|replacement/i.test(e.inputType || "")))) input.value = previousInput;
    previousInput = input.value;
    showPrompt();
    if (challenge && gate.el("#typing").value === challenge.prompt) gate.el("#typing").disabled = true;
    tick();
  });
  for (const event of ["paste", "drop", "beforeinput"]) gate.el("#typing").addEventListener(event, e => {
    if (event !== "beforeinput" || /paste|drop|replacement/i.test(e.inputType || "")) e.preventDefault();
  });
  gate.el("#cancel").onclick = e => { if (!e.isTrusted) return; const cancelledId = challenge?.id; ++challengeRequest; challenge = null; gate.el("section").hidden = true; send("yt:cancel", { id:cancelledId, explicit:true }); };
  gate.el("#start").onclick = async e => { if (!e.isTrusted) return;
    if (!challenge) return;
    const id = challenge.id;
    const result = await send("yt:submit", { id, input:gate.el("#typing").value });
    if (challenge?.id !== id) { if (result === true) refresh(); return; }
    if (result?.replacement) {
      challenge = result.replacement;
      localReady = performance.now() + challenge.policy.waitSeconds * 1000;
      gate.el("#typing").value = ""; previousInput = ""; showPrompt(); gate.el("#typing").disabled = false; tick(); return;
    }
    if (result === true) {
      challenge = null; gate.el("section").hidden = true; refresh();
    }
  };
  browser.runtime.onMessage.addListener((m, sender) => {
    if (sender.id !== browser.runtime.id) return;
    if (m?.type === "yt:invalidate" && typeof m.id === "string") {
      invalidated.add(m.id);
      if (invalidated.size > 32) invalidated.delete(invalidated.values().next().value);
      if (challenge?.id === m.id) {
        ++challengeRequest; requesting = false; challenge = null;
        gate.el("section").hidden = true; clearTimeout(tickTimer);
      }
    }
    if (m?.type === "yt:refresh") { ++revision; grant = null; render(); refresh(); }
  });
  function navigation() {
    if (location.href !== lastHref) {
      lastHref = location.href; ++challengeRequest; requesting = false;
      if (challenge) send("yt:cancel", {id:challenge.id});
      challenge = null; gate.el("section").hidden = true;
    }
    render(); refresh();
  }
  for (const event of ["popstate","pageshow","yt-navigate-start","yt-navigate-finish"]) addEventListener(event, navigation, true);
  document.addEventListener("play", e => {
    if (e.target instanceof HTMLVideoElement) {
      if (mode === "video" && e.target !== mainVideo()) { e.target.pause(); return; }
      if (mode === "video") checkPlayer();
      if (!mode || mode === "search" || mode === "video" && (route().kind !== "watch" || route().id !== grant?.videoId)) { e.target.pause(); render(); }
      else render();
    }
  }, true);
  document.addEventListener("playing", e => {
    if (e.target === mainVideo() && route().kind === "watch" && (mode === "full" || mode === "video")) {
      if (mode === "video") checkPlayer();
      if (mode === "full" || mode === "video") { setPlaying(e.target); render(); }
    }
  }, true);
  for (const event of ["pause", "waiting", "ended"]) document.addEventListener(event, e => {
    if (e.target === playbackElement) { setPlaying(null); render(); }
  }, true);
  document.addEventListener("loadstart", e => { if (e.target === mainVideo() && mode === "video") checkPlayer(); }, true);
  document.addEventListener("ended", e => {
    if (mode !== "video" || !(e.target instanceof HTMLVideoElement) ||
        e.target !== mainVideo() || document.querySelector(".html5-video-player.ad-showing")) return;
    // Keep the selected video available for native replay and seeking. Prevent
    // the player's automatic next-item handler from consuming this event.
    e.stopImmediatePropagation();
    e.target.pause(); setPlaying(null); render();
  }, true);
  new MutationObserver(records => {
    if (!gate.host.isConnected) gate.mount();
    if (location.href !== lastHref) navigation();
    if (mode === "video" && records.some(record => record.type === "attributes" ?
        record.target.matches("video, ytd-watch-flexy") :
        [...record.addedNodes, ...record.removedNodes].some(node => node.nodeType === 1 &&
          (node.matches("video, ytd-watch-flexy") || node.querySelector("video, ytd-watch-flexy"))))) checkPlayer();
  }).observe(document, {childList:true, subtree:true, attributes:true, attributeFilter:["video-id", "src"]});
  function mainVideo() { return document.querySelector("video.html5-main-video"); }
  function checkPlayer() {
    if (mode !== "video") return;
    const id = document.querySelector("ytd-watch-flexy[video-id]")?.getAttribute("video-id");
    const main = mainVideo();
    const src = main?.currentSrc || "";
    const changed = player && (player !== main || source && src && source !== src);
    if (main && !changed) { player = main; if (src) source = src; }
    if (id && id !== grant?.videoId || changed) {
      ++revision; send("yt:end"); grant = null; render();
    }
  }
  setInterval(checkPlayer, 1000);
  document.addEventListener("keydown", e => {
    if (mode === "video" && (e.key === "MediaTrackNext" || e.shiftKey && e.key.toLowerCase() === "n")) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { render(); refresh(); } });
  setInterval(() => { if (!document.hidden) refresh(); }, 5000);
  render(); refresh();
})();
