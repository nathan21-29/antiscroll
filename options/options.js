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
  const sectionLinks = [...document.querySelectorAll(".section-nav a")];
  const pageTitle = document.getElementById("page-title");
  const settingsPane = document.getElementById("settings-pane");

  // Each category has its own pane, while all settings belong to the same form.
  function updateCurrentSection() {
    const current = sectionLinks.find(link => link.hash === location.hash) ?? sectionLinks[0];
    for (const link of sectionLinks) {
      const selected = link === current;
      document.getElementById(link.hash.slice(1)).hidden = !selected;
      if (selected) link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    }
    pageTitle.textContent = current.textContent.trim();
    settingsPane.scrollTop = 0;
  }
  updateCurrentSection();
  window.addEventListener("hashchange", updateCurrentSection);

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

  function focusInvalid(field) {
    field.setAttribute("aria-invalid", "true");
    const section = field.closest("section");
    if (section.hidden) {
      history.replaceState(null, "", `#${section.id}`);
      updateCurrentSection();
    }
    field.focus();
  }

  function populate(settings) {
    for (const field of durationFields) field.value = settings[field.name];
    wordCount.value = settings.wordCount;
    diagnostics.checked = settings.diagnostics;
  }

  form.addEventListener("input", event => {
    const wasInvalid = event.target.getAttribute("aria-invalid") === "true";
    event.target.removeAttribute("aria-invalid");
    if (wasInvalid || !status.classList.contains("error")) showStatus("");
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (controls.disabled) return;

    for (const field of durationFields) field.removeAttribute("aria-invalid");
    wordCount.removeAttribute("aria-invalid");
    const invalidField = durationFields.find(field => !validDuration(field));
    if (invalidField) {
      focusInvalid(invalidField);
      showStatus(`Choose a whole number of seconds between ${durationLimits.min} and ${durationLimits.max}.`, true);
      return;
    }
    if (!wordCounts.includes(Number(wordCount.value))) {
      focusInvalid(wordCount);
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
