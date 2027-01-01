async function update() {
  try {
    const result = await browser.runtime.sendMessage({type: "read-events"});
    document.querySelector("#events").textContent = result.events.slice().reverse().map(event => JSON.stringify(event)).join("\n") || "No media events yet.";
    document.querySelector("#discovery").textContent = JSON.stringify(result.discovery, null, 2);
  } catch {
    document.querySelector("#events").textContent = "Observer unavailable.";
    document.querySelector("#discovery").textContent = "Observer unavailable.";
  }
}
update();
setInterval(update, 1000);
