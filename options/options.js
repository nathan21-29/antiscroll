(() => {
  "use strict";

  const { durationLimits, wordCounts, normalize } = AntiScrollSettings;
  const form = document.getElementById("settings");
  const controls = document.getElementById("controls");
  const status = document.getElementById("status");
  const durationFields = ["graceSeconds", "waitSeconds", "browseSeconds"]
    .map(name => document.getElementById(name));
  const wordCount = document.getElementById("wordCount");
  const diagnostics = document.getElementById("diagnostics");

  for (const field of durationFields) {
    field.min = durationLimits.min;
    field.max = durationLimits.max;
  }
  document.getElementById("durationHelp").textContent =
    `Enter whole seconds from ${durationLimits.min} to ${durationLimits.max}.`;

  for (const count of wordCounts) {
    const option = document.createElement("option");
    option.value = count;
    option.textContent = `${count} words`;
    wordCount.append(option);
  }

  function showStatus(message, error = false) {
    status.textContent = message;
    status.classList.toggle("error", error);
  }

  function validDuration(field) {
    const value = field.valueAsNumber;
    return Number.isSafeInteger(value) && value >= durationLimits.min && value <= durationLimits.max;
  }

  function populate(settings) {
    for (const field of durationFields) field.value = settings[field.name];
    wordCount.value = settings.wordCount;
    diagnostics.checked = settings.diagnostics;
  }

  form.addEventListener("input", event => {
    event.target.removeAttribute("aria-invalid");
    if (!status.classList.contains("error")) showStatus("");
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (controls.disabled) return;

    for (const field of durationFields) field.removeAttribute("aria-invalid");
    wordCount.removeAttribute("aria-invalid");
    const invalidField = durationFields.find(field => !validDuration(field));
    if (invalidField) {
      invalidField.setAttribute("aria-invalid", "true");
      invalidField.focus();
      showStatus(`Choose a whole number of seconds between ${durationLimits.min} and ${durationLimits.max}.`, true);
      return;
    }
    if (!wordCounts.includes(Number(wordCount.value))) {
      wordCount.setAttribute("aria-invalid", "true");
      wordCount.focus();
      showStatus("Choose one of the available typing word counts.", true);
      return;
    }

    const settings = normalize({
      graceSeconds: durationFields[0].valueAsNumber,
      waitSeconds: durationFields[1].valueAsNumber,
      browseSeconds: durationFields[2].valueAsNumber,
      wordCount: Number(wordCount.value),
      diagnostics: diagnostics.checked,
    });

    controls.disabled = true;
    try {
      await browser.storage.local.set({ settings });
      showStatus("Settings saved.");
    } catch {
      showStatus("Settings could not be saved. Try again.", true);
    } finally {
      controls.disabled = false;
    }
  });

  async function load() {
    try {
      const { settings } = await browser.storage.local.get("settings");
      populate(normalize(settings));
      controls.disabled = false;
    } catch {
      showStatus("Settings could not be loaded. Reload this page to try again.", true);
    }
  }

  load();
})();
