async function update() {
  try {
    const events = await browser.runtime.sendMessage({type: "read-events"});
    document.querySelector("#events").textContent = events.slice().reverse().map(event => JSON.stringify(event)).join("\n") || "No events yet.";
  } catch {
    document.querySelector("#events").textContent = "Observer unavailable.";
  }
}
update();
setInterval(update, 1000);
document.querySelector("#mark").addEventListener("click", async () => {
  const mark = document.querySelector("#control").value;
  const accepted = await browser.runtime.sendMessage({type: "mark", mark}).catch(() => false);
  document.querySelector("#marked").textContent = accepted ? "Control marked." : "Observer unavailable.";
  if (accepted) update();
});
