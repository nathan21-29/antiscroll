(() => {
  "use strict";

  const { durationLimits, wordCounts, usageRetentionDays: retentionChoices, normalize, defaults } = AntiScrollSettings;
  const form = document.getElementById("settings");
  const controls = document.getElementById("controls");
  const status = document.getElementById("status");
  const durationFields = ["graceSeconds", "waitSeconds", "browseSeconds", "youtubeBrowseSeconds"]
    .map(name => document.getElementById(name));
  const dailyField = document.getElementById("youtubeDailySeconds");
  const youtubeEnabled = document.getElementById("youtubeEnabled");
  const usageEnabled = document.getElementById("usageEnabled");
  const usageRetentionDays = document.getElementById("usageRetentionDays");
  const frictionEnabled = document.getElementById("frictionEnabled");
  const tierFields = [1, 2, 3, 4].map(index => ({
    words: document.getElementById(`frictionWords${index}`),
    wait: document.getElementById(`frictionWait${index}`),
  }));
  const frictionPreview = document.getElementById("friction-preview");
  const budgetStatus = document.getElementById("youtube-budget-status");
  let dailyCount = null;
  let policyRequest = 0;
  let settingsRevision = 0;
  let baseline = null;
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

  for (const field of [...durationFields, ...tierFields.map(tier => tier.wait)]) {
    field.min = durationLimits.min;
    field.max = durationLimits.max;
  }
  document.getElementById("durationHelp").textContent =
    `Enter whole seconds from ${durationLimits.min} to ${durationLimits.max}.`;

  for (const field of [wordCount, ...tierFields.map(tier => tier.words)]) {
    for (const count of wordCounts) {
      const option = document.createElement("option");
      option.value = count;
      option.textContent = `${count} words`;
      field.append(option);
    }
  }
  for (const days of retentionChoices) {
    const option = document.createElement("option");
    option.value = days;
    option.textContent = `${days} days`;
    usageRetentionDays.append(option);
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

  function populate(settings, keys = Object.keys(settings)) {
    for (const field of durationFields) if (keys.includes(field.name)) field.value = settings[field.name];
    if (keys.includes("wordCount")) wordCount.value = settings.wordCount;
    if (keys.includes("diagnostics")) diagnostics.checked = settings.diagnostics;
    if (keys.includes("youtubeDailySeconds")) dailyField.value = settings.youtubeDailySeconds;
    if (keys.includes("youtubeEnabled")) youtubeEnabled.checked = settings.youtubeEnabled;
    if (keys.includes("usageEnabled")) usageEnabled.checked = settings.usageEnabled;
    if (keys.includes("usageRetentionDays")) usageRetentionDays.value = settings.usageRetentionDays;
    if (keys.includes("frictionEnabled")) frictionEnabled.checked = settings.frictionEnabled;
    if (keys.includes("frictionLevels")) populateTiers(settings.frictionLevels);
  }

  function populateTiers(levels) {
    tierFields.forEach(({ words, wait }, index) => {
      words.value = levels[index].wordCount;
      wait.value = levels[index].waitSeconds;
    });
  }

  function draft() {
    return {
      ...Object.fromEntries(durationFields.map(field => [field.name, field.valueAsNumber])),
      wordCount: Number(wordCount.value), diagnostics: diagnostics.checked,
      youtubeEnabled: youtubeEnabled.checked, youtubeDailySeconds: dailyField.valueAsNumber,
      usageEnabled: usageEnabled.checked, usageRetentionDays: Number(usageRetentionDays.value), frictionEnabled: frictionEnabled.checked,
      frictionLevels: tierFields.map(({ words, wait }) => ({ wordCount: Number(words.value), waitSeconds: wait.valueAsNumber })),
    };
  }

  const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

  function acceptSettings(value) {
    const latest = normalize(value);
    if (baseline) {
      const edits = draft();
      const untouched = Object.keys(latest).filter(key => sameValue(edits[key], baseline[key]));
      populate(latest, untouched);
    } else populate(latest);
    baseline = latest;
  }

  function updatePreview() {
    if (!Number.isSafeInteger(dailyCount)) return;
    const policy = AntiScrollFriction.policy(normalize(draft()), dailyCount);
    frictionPreview.textContent = `${dailyCount} completed today. Next override: ${policy.wordCount} words and ${policy.waitSeconds} seconds.`;
  }

  async function refreshPolicy() {
    const request = ++policyRequest;
    try {
      const result = await browser.runtime.sendMessage({ type: "antiscroll:friction-preview" });
      if (request !== policyRequest) return;
      if (Number.isSafeInteger(result?.count)) {
        dailyCount = result.count;
        updatePreview();
      }
    } catch { /* Enforcement remains in the background. */ }
    try {
      const budget = await browser.runtime.sendMessage({ type: "antiscroll:youtube-budget" });
      if (request === policyRequest && Number.isFinite(budget?.remainingMs)) budgetStatus.textContent = `${Math.ceil(budget.remainingMs / 1000)} seconds of unrestricted YouTube access remaining today.`;
    } catch { /* The settings page can be used without a budget snapshot. */ }
  }

  document.getElementById("friction-reset").addEventListener("click", () => {
    populateTiers(defaults.frictionLevels);
    let correctedError = false;
    for (const field of tierFields.flatMap(tier => [tier.words, tier.wait])) {
      if (field.getAttribute("aria-invalid") === "true") correctedError = true;
      field.removeAttribute("aria-invalid");
    }
    if (correctedError) showStatus("");
    updatePreview();
  });

  form.addEventListener("input", event => {
    const wasInvalid = event.target.getAttribute("aria-invalid") === "true";
    event.target.removeAttribute("aria-invalid");
    if (wasInvalid || !status.classList.contains("error")) showStatus("");
    updatePreview();
  });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (controls.disabled) return;

    for (const field of [...durationFields, dailyField, wordCount, usageRetentionDays, ...tierFields.flatMap(tier => [tier.words, tier.wait])]) field.removeAttribute("aria-invalid");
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
    if (!Number.isSafeInteger(dailyField.valueAsNumber) || dailyField.valueAsNumber < 1 || dailyField.valueAsNumber > 86400) {
      focusInvalid(dailyField);
      showStatus("Choose a daily allowance between 1 and 86,400 seconds.", true);
      return;
    }
    if (!retentionChoices.includes(Number(usageRetentionDays.value))) {
      focusInvalid(usageRetentionDays);
      showStatus("Choose an available statistics retention period.", true);
      return;
    }
    for (const [index, tier] of tierFields.entries()) {
      if (!wordCounts.includes(Number(tier.words.value)) || (index && Number(tier.words.value) < Number(tierFields[index - 1].words.value))) {
        focusInvalid(tier.words);
        showStatus("Choose a typing length at least as high as the preceding tier.", true);
        return;
      }
      if (!validDuration(tier.wait) || (index && tier.wait.valueAsNumber < tierFields[index - 1].wait.valueAsNumber)) {
        focusInvalid(tier.wait);
        showStatus("Choose a valid wait at least as long as the preceding tier.", true);
        return;
      }
    }

    const settings = normalize(draft());
    const changes = Object.fromEntries(Object.entries(settings)
      .filter(([key, value]) => !sameValue(value, baseline[key])));
    const revision = settingsRevision;

    controls.disabled = true;
    try {
      const result = await browser.runtime.sendMessage({ type: "antiscroll:settings-update", changes });
      if (!result?.settings) throw new Error("Settings update failed");
      if (revision === settingsRevision) {
        baseline = normalize(result.settings);
        populate(baseline);
      }
      showStatus("Settings saved.");
      refreshPolicy();
    } catch {
      showStatus("Settings could not be saved. Try again.", true);
    } finally {
      controls.disabled = false;
    }
  });

  async function load() {
    try {
      const { settings } = await browser.storage.local.get("settings");
      if (!baseline) acceptSettings(settings);
      controls.disabled = false;
      refreshPolicy();
    } catch {
      showStatus("Settings could not be loaded. Reload this page to try again.", true);
    }
  }

  load();
  if (typeof AntiScrollThemeOptions !== "undefined") AntiScrollThemeOptions.mount(document.getElementById("theme-settings"));
  window.addEventListener("focus", refreshPolicy);
  browser.storage.onChanged?.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.settings) {
      settingsRevision++;
      acceptSettings(changes.settings.newValue);
    }
    if (changes.settings || changes.recreationLedger || changes.youtubeAuthorization) refreshPolicy();
  });
})();
