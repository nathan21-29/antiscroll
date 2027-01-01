(() => {
  "use strict";
  function dayKey(now) {
    const d = new Date(now);
    return [d.getFullYear(), String(d.getMonth()+1).padStart(2,"0"), String(d.getDate()).padStart(2,"0")].join("-");
  }
  function nextDay(now) {
    const d = new Date(now);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()+1).getTime();
  }
  // Charge elapsed grant time once, independent of the number of tabs.
  function reconcile(previous, now, dailyMs) {
    const day = dayKey(now);
    if (!previous || !Number.isSafeInteger(previous.updatedAt) || now < previous.updatedAt)
      return { day: previous?.day && previous.day > day ? previous.day : day, usedMs: dailyMs, deadline: null, updatedAt: now };
    if (typeof previous.day !== "string" || day < previous.day) return { day:previous.day || day, usedMs:dailyMs, deadline:null, updatedAt:now };
    let usedMs = Number.isSafeInteger(previous.usedMs) && previous.usedMs >= 0 ? previous.usedMs : dailyMs;
    let deadline = Number.isSafeInteger(previous.deadline) ? previous.deadline : null;
    let cursor = previous.updatedAt;
    if (previous.day !== day) {
      // Old-day usage cannot carry into today. Only charge the current day.
      cursor = new Date(now).setHours(0,0,0,0);
      usedMs = 0;
    }
    if (deadline !== null) {
      usedMs += Math.max(0, Math.min(now, deadline) - cursor);
      if (now >= deadline || usedMs >= dailyMs) deadline = null;
      else deadline = Math.min(deadline, now + Math.max(0, dailyMs - usedMs), nextDay(now));
    }
    return { day, usedMs, deadline, updatedAt: now };
  }
  function start(previous, now, sessionMs, dailyMs) {
    const s = reconcile(previous, now, dailyMs);
    if (s.deadline !== null || s.usedMs >= dailyMs) return s;
    return { ...s, deadline: Math.min(now + sessionMs, now + dailyMs - s.usedMs, nextDay(now)) };
  }
  globalThis.AntiScrollYouTubeBudget = Object.freeze({ dayKey, nextDay, reconcile, start });
})();
