(() => {
  "use strict";
  const eventView = document.querySelector("#events");
  const exportView = document.querySelector("#export");
  const status = document.querySelector("#status");
  let refreshing = false;

  async function update() {
    if (refreshing) return;
    refreshing = true;
    try {
      const events = await browser.runtime.sendMessage({ type: "read-events" });
      const ordered = events.slice().reverse();
      eventView.textContent = ordered.map(event => JSON.stringify(event)).join("\n") || "No events yet.";
      exportView.value = JSON.stringify(events, null, 2);
    } catch {
      eventView.textContent = "Observer unavailable.";
      exportView.value = "";
    } finally {
      refreshing = false;
    }
  }

  document.querySelector("#mark").addEventListener("click", async () => {
    const marker = document.querySelector("#marker").value;
    try {
      const accepted = await browser.runtime.sendMessage({ type: "mark-control", marker });
      status.textContent = accepted ? `Recorded: ${marker}` : "Marker was not accepted.";
      await update();
    } catch {
      status.textContent = "Observer unavailable; marker not recorded.";
    }
  });

  document.querySelector("#clear").addEventListener("click", async () => {
    try {
      const cleared = await browser.runtime.sendMessage({ type: "clear-events" });
      status.textContent = cleared ? "Events cleared." : "Clear request was not accepted.";
      await update();
    } catch {
      status.textContent = "Observer unavailable; events were not cleared.";
    }
  });

  document.querySelector("#copy").addEventListener("click", () => {
    exportView.focus();
    exportView.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch { /* Selection remains available for manual copy. */ }
    status.textContent = copied ? "JSON copied." : "JSON selected; use Ctrl+C or Command+C.";
  });

  update();
  setInterval(update, 1000);
})();
