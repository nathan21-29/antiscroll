(() => {
  "use strict";
  const hosts = new Set(["youtube.com", "www.youtube.com", "m.youtube.com", "youtu.be"]);
  const idPattern = /^[A-Za-z0-9_-]{11}$/;
  function classify(value) {
    try {
      const u = new URL(value);
      if (u.protocol !== "https:" || u.port || u.username || u.password || !hosts.has(u.hostname)) return { kind: "unknown" };
      const path = u.pathname.replace(/\/$/, "") || "/";
      let id = null;
      if (u.hostname === "youtu.be") id = /^\/([A-Za-z0-9_-]{11})$/.exec(path)?.[1];
      else if (path === "/watch" && u.searchParams.getAll("v").length === 1) id = u.searchParams.get("v");
      else id = /^\/live\/([A-Za-z0-9_-]{11})$/.exec(path)?.[1];
      if (id && idPattern.test(id)) return { kind: "watch", id };
      if (u.hostname === "youtu.be") return { kind: "unknown" };
      if (path === "/") return { kind: "home" };
      if (path === "/results") return { kind: "search" };
      if (/^\/shorts\/[A-Za-z0-9_-]{11}$/.test(path)) return { kind: "shorts" };
      if (path === "/playlist") return { kind: "playlist" };
      if (/^\/(feed|subscriptions)(\/|$)/.test(path)) return { kind: "feed" };
      if (/^\/(channel\/|@|c\/|user\/)/.test(path)) return { kind: "channel" };
      return { kind: "unknown" };
    } catch { return { kind: "unknown" }; }
  }
  function allowed(route, grant, now) {
    if (grant?.fullDeadline > now) return true;
    if (route.kind === "search") return true;
    return route.kind === "watch" && route.id === grant?.videoId;
  }
  globalThis.AntiScrollYouTubeRoutes = Object.freeze({ classify, allowed });
})();
