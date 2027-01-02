(() => {
  "use strict";

  const styles = `
    .antiscroll-challenge { margin-top: 1rem; min-width: 0; }
    .antiscroll-challenge:not(.challenge-active) {
      display: inline-block;
      vertical-align: middle;
      margin: 0 0 0 .5rem;
    }
    .challenge-send { margin-left: .5rem; }
    .challenge-duration {
      display: flex; flex-wrap: wrap; align-items: center; gap: .4rem .7rem;
      margin: 0 0 .65rem; color: var(--muted); font-size: .9rem;
    }
    .challenge-duration select {
      min-width: 7rem; padding: .45rem .65rem; border: 1px solid var(--as-border, #73645f);
      border-radius: .65rem; background: var(--as-panel, #181615); color: var(--as-text, #f8f5f4);
      font: inherit; cursor: pointer;
    }
    .challenge-duration[hidden], .challenge-duration-summary[hidden] { display: none !important; }
    .challenge-duration-summary { color: var(--accent); font-size: .9rem; font-weight: 600; }
    .challenge-cooldown { color: var(--muted); font-size: .9rem; margin: .3rem 0 .65rem !important; }
    .challenge-alternative { color: var(--muted); font-size: 1rem; }
    .challenge-plan { display: flex; gap: .6rem; align-items: baseline; margin: .8rem 0; }
    .challenge-plan input { accent-color: var(--as-accent, #f0d3c9); }
    .antiscroll-challenge[hidden], .antiscroll-challenge [hidden] { display: none !important; }
    .antiscroll-challenge p { margin: 0; }
    .antiscroll-challenge .challenge-timer {
      color: var(--accent); font-variant-numeric: tabular-nums; font-weight: 600;
    }
    .antiscroll-challenge .challenge-instructions {
      margin: .35rem 0 .7rem; color: var(--muted); font-size: .9rem;
    }
    .antiscroll-challenge .challenge-stats {
      display: flex; flex-wrap: wrap; align-items: baseline; gap: .3rem 1rem;
      margin: .5rem 0; color: var(--muted); font-size: .85rem;
      font-variant-numeric: tabular-nums;
    }
    .antiscroll-challenge .challenge-details {
      position: relative; isolation: isolate;
    }
    .antiscroll-challenge .challenge-details::before {
      content: ""; position: absolute; z-index: 0; pointer-events: none;
      top: -3rem; bottom: -3rem; left: 50%; width: 100vw;
      transform: translateX(-50%);
      background: linear-gradient(to bottom, transparent, color-mix(in srgb, var(--as-scrim, #000) 12%, transparent) 12%,
        color-mix(in srgb, var(--as-scrim, #000) 48%, transparent) 25%, color-mix(in srgb, var(--as-scrim, #000) 80%, transparent) 40%, color-mix(in srgb, var(--as-scrim, #000) 80%, transparent) 60%,
        color-mix(in srgb, var(--as-scrim, #000) 48%, transparent) 75%, color-mix(in srgb, var(--as-scrim, #000) 12%, transparent) 88%, transparent);
      filter: blur(10px);
    }
    .antiscroll-challenge .challenge-details > * {
      position: relative; z-index: 1;
    }
    @supports (backdrop-filter: blur(1px)) {
      .antiscroll-challenge .challenge-details::before {
        background: color-mix(in srgb, var(--as-scrim, #000) 80%, transparent);
        backdrop-filter: blur(16px);
        mask-image: linear-gradient(to bottom, transparent, rgb(0 0 0 / 15%) 12%,
          rgb(0 0 0 / 60%) 25%, #000 40%, #000 60%,
          rgb(0 0 0 / 60%) 75%, rgb(0 0 0 / 15%) 88%, transparent);
      }
    }
    .antiscroll-challenge .challenge-prompt {
      --tape-size: clamp(1.65rem, 7vw, 5rem);
      position: relative; isolation: isolate; overflow: hidden; box-sizing: border-box;
      width: 100%; height: 1.65em; margin-inline: auto;
      background: transparent; color: var(--as-typing-untyped, #a5948e); font-family: 'AntiScroll Montserrat', Montserrat, system-ui, sans-serif;
      font-size: var(--tape-size); font-weight: 400; line-height: 1.3;
    }
    .antiscroll-challenge .challenge-track {
      position: absolute; top: 0; bottom: 0; left: 50%; display: flex; align-items: center;
      width: max-content; white-space: pre; pointer-events: none;
      transform: translate3d(0, 0, 0); transition: transform 120ms ease-out;
      will-change: transform;
    }
    .antiscroll-challenge .challenge-track > span { position: relative; }
    .antiscroll-challenge .challenge-current:not(.challenge-correct):not(.challenge-error):not(.challenge-extra) { color: var(--as-typing-caret, #f0d3c9); }
    .antiscroll-challenge .challenge-correct { color: var(--as-typing-correct, #fff); }
    .antiscroll-challenge .challenge-error { color: var(--as-typing-error, #bd4141); }
    .antiscroll-challenge .challenge-extra { color: var(--as-typing-extra, #883434); }
    .antiscroll-challenge .challenge-track > .challenge-extra-text { position: static; display: flex; }
    .antiscroll-challenge .challenge-caret {
      position: absolute; z-index: 1; left: 50%; bottom: .12em; width: .58em; height: .07em;
      transform: translateX(-50%); border-radius: 999px; background: var(--as-typing-caret, #f0d3c9); pointer-events: none;
    }
    .antiscroll-challenge .challenge-input {
      position: absolute; inset: 0; z-index: 2; box-sizing: border-box;
      width: 100%; height: 100%; opacity: 0; cursor: text;
      user-select: text;
      font-size: 16px;
    }
    .antiscroll-challenge .challenge-input:read-only { cursor: default; }
    .antiscroll-challenge .challenge-keyboard {
      display: grid; gap: .22rem; margin: .65rem 0; user-select: none;
    }
    .antiscroll-challenge .challenge-key-row {
      display: flex; justify-content: center; gap: .2rem;
    }
    .antiscroll-challenge .challenge-key {
      display: grid; place-items: center; flex: 0 1 1.8rem; min-width: 0;
      height: 1.65rem; border: 1px solid var(--as-key-border, #4c4441); border-radius: .25rem;
      background: var(--as-key-bg, #343231); color: var(--as-key-text, #b9aaa6); font-size: .8rem; line-height: 1;
    }
    .antiscroll-challenge .challenge-key.challenge-space { flex-basis: 8rem; }
    .antiscroll-challenge .challenge-key.challenge-pressed {
      animation: challenge-key-react 140ms ease-out;
    }
    .antiscroll-challenge .challenge-key.challenge-wrong { animation-name: challenge-key-wrong; }
    .antiscroll-challenge .challenge-key.challenge-alternate { animation-name: challenge-key-react-alternate; }
    .antiscroll-challenge .challenge-key.challenge-alternate.challenge-wrong { animation-name: challenge-key-wrong-alternate; }
    @keyframes challenge-key-react {
      from { background: var(--as-key-active, #f0d3c9); color: var(--as-on-accent, #000); }
    }
    @keyframes challenge-key-wrong {
      from { background: var(--as-key-error, #883434); color: var(--as-typing-correct, #fff); }
    }
    @keyframes challenge-key-react-alternate {
      from { background: var(--as-key-active, #f0d3c9); color: var(--as-on-accent, #000); }
    }
    @keyframes challenge-key-wrong-alternate {
      from { background: var(--as-key-error, #883434); color: var(--as-typing-correct, #fff); }
    }
    .antiscroll-challenge .challenge-warning {
      color: var(--as-typing-caret, #f0d3c9); font-size: .85rem; line-height: 1.25; margin: 0;
      visibility: hidden;
    }
    .antiscroll-challenge .challenge-warning.warning-visible { visibility: visible; }
    .antiscroll-challenge .challenge-warnings {
      display: grid; gap: .1rem; margin: .25rem 0;
    }
    .antiscroll-challenge .challenge-actions {
      display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; margin-top: .5rem;
    }
    .antiscroll-challenge .challenge-feedback { font-size: .9rem; min-height: 1.35em; }
    .antiscroll-challenge .challenge-sr-only {
      position: absolute; clip-path: inset(50%); width: 1px; height: 1px;
      overflow: hidden; white-space: nowrap;
    }
    .antiscroll-challenge .challenge-details:not([hidden]) > :not(.challenge-sr-only) {
      animation: challenge-enter .34s cubic-bezier(.2, .75, .2, 1) backwards;
    }
    .antiscroll-challenge .challenge-details:not([hidden]) > .challenge-stats,
    .antiscroll-challenge .challenge-details:not([hidden]) > .challenge-prompt {
      animation-delay: 35ms;
    }
    .antiscroll-challenge .challenge-details:not([hidden]) > .challenge-keyboard,
    .antiscroll-challenge .challenge-details:not([hidden]) > .challenge-actions {
      animation-delay: 65ms;
    }
    @keyframes challenge-enter {
      from { opacity: 0; transform: translateY(6px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @media (prefers-reduced-motion: reduce) {
      .antiscroll-challenge .challenge-details:not([hidden]) > :not(.challenge-sr-only) { animation: none; }
      /* Keep the typing tape aligned smoothly with the current character. */
      .antiscroll-challenge .challenge-key.challenge-pressed { animation: none; }
    }
    @media (max-width: 420px) {
      .antiscroll-challenge:not(.challenge-active) { margin: .5rem 0 0; }
      .antiscroll-challenge .challenge-key-row { gap: .12rem; }
      .antiscroll-challenge .challenge-key { height: 1.45rem; font-size: .72rem; }
    }
    @media (max-height: 800px) {
      .antiscroll-challenge.challenge-active { margin-top: .65rem; }
      .antiscroll-challenge .challenge-keyboard { margin: .4rem 0; gap: .12rem; }
      .antiscroll-challenge .challenge-key { height: 1.35rem; }
      .antiscroll-challenge .challenge-instructions { margin: .2rem 0 .35rem; }
      .antiscroll-challenge .challenge-prompt { --tape-size: clamp(1.5rem, 6.5vw, 3.5rem); }
    }
    @media (max-height: 620px) {
      .antiscroll-challenge .challenge-details::before { top: -1.5rem; bottom: -1.5rem; }
      .antiscroll-challenge .challenge-prompt { --tape-size: clamp(1.35rem, 6.5vw, 3.5rem); }
      .antiscroll-challenge .challenge-keyboard { gap: .08rem; margin: .25rem 0; }
      .antiscroll-challenge .challenge-key { height: 1.05rem; font-size: .65rem; }
      .antiscroll-challenge .challenge-stats { margin: .25rem 0; }
    }
    @media (max-height: 480px) and (min-width: 720px) {
      .antiscroll-challenge .challenge-keyboard { gap: .06rem; margin: .15rem 0; }
      .antiscroll-challenge .challenge-key { height: .85rem; font-size: .6rem; }
      .antiscroll-challenge .challenge-details {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr) auto;
        align-items: center;
        gap: .2rem .65rem;
      }
      .antiscroll-challenge .challenge-instructions,
      .antiscroll-challenge .challenge-stats { margin: 0; }
      .antiscroll-challenge .challenge-prompt,
      .antiscroll-challenge .challenge-keyboard,
      .antiscroll-challenge .challenge-warnings { grid-column: 1 / -1; }
      .antiscroll-challenge .challenge-warnings { grid-template-columns: 1fr 1fr; }
      .antiscroll-challenge .challenge-feedback { grid-column: 1 / 3; }
      .antiscroll-challenge .challenge-actions {
        grid-column: 3;
        justify-content: flex-end;
        margin-top: 0;
      }
    }
  `;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function button(text, primary = false) {
    const node = element("button", primary ? "challenge-primary" : "", text);
    node.type = "button";
    return node;
  }

  function validChallenge(value) {
    return AntiScrollChallenge.isValidChallenge(value);
  }

  function bulkInsertion(inputType) {
    return typeof inputType === "string" && (inputType.startsWith("insertFromPaste") ||
      inputType === "insertFromDrop" || inputType === "insertFromYank" || inputType === "insertReplacementText");
  }

  function mount(panel, callbacks) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    const shadow = panel.getRootNode();
    shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];

    const container = element("div", "antiscroll-challenge");
    container.hidden = true;
    const continueButton = button("Continue anyway");
    continueButton.className = "challenge-continue";
    const sendButton = button("I want to send a message");
    sendButton.className = "challenge-send";
    const durationLabel = element("label", "challenge-duration", "Browsing duration");
    const durationSelect = element("select");
    durationLabel.append(durationSelect);
    const durationSummary = element("p", "challenge-duration-summary");
    durationSummary.hidden = true;
    const cooldownNotice = element("p", "challenge-cooldown");
    cooldownNotice.setAttribute("role", "status");
    cooldownNotice.hidden = true;
    const details = element("div", "challenge-details");
    details.hidden = true;
    const timer = element("p", "challenge-timer");
    timer.setAttribute("role", "timer");
    timer.setAttribute("aria-live", "off");
    const instructions = element("p", "challenge-instructions", "Type the words in order, with one space between them.");
    const stats = element("div", "challenge-stats");
    const progress = element("span", "", "0 words");
    const accuracy = element("span", "", "100% accuracy");
    stats.append(progress, accuracy);

    const prompt = element("div", "challenge-prompt");
    const track = element("div", "challenge-track");
    const extraText = element("span", "challenge-extra-text");
    track.setAttribute("aria-hidden", "true");
    const caret = element("div", "challenge-caret");
    caret.setAttribute("aria-hidden", "true");
    const accessiblePrompt = element("p", "challenge-sr-only");
    accessiblePrompt.id = "antiscroll-typing-prompt";
    const input = element("input", "challenge-input");
    input.type = "text";
    input.id = "antiscroll-typing-input";
    input.setAttribute("aria-label", "Type the words");
    input.setAttribute("aria-describedby", accessiblePrompt.id);
    input.setAttribute("autocomplete", "off");
    input.setAttribute("autocorrect", "off");
    input.setAttribute("autocapitalize", "off");
    input.spellcheck = false;
    prompt.append(track, caret, input);

    const keyboard = element("div", "challenge-keyboard");
    keyboard.setAttribute("aria-hidden", "true");
    const keys = new Map();
    for (const row of ["qwertyuiop[]", "asdfghjkl;'", "zxcvbnm,./", " "]) {
      const line = element("div", "challenge-key-row");
      for (const letter of row) {
        const key = element("span", letter === " " ? "challenge-key challenge-space" : "challenge-key",
          letter === " " ? "space" : letter);
        key.addEventListener("animationend", () => {
          if (pressedKey === key) clearPressed();
        });
        keys.set(letter, key);
        line.append(key);
      }
      keyboard.append(line);
    }
    const capsWarning = element("p", "challenge-warning", "Caps Lock is on.");
    const focusWarning = element("p", "challenge-warning", "Typing field is out of focus.");
    capsWarning.setAttribute("aria-hidden", "true");
    focusWarning.setAttribute("aria-hidden", "true");
    const warnings = element("div", "challenge-warnings");
    warnings.append(capsWarning, focusWarning);
    const policyNotice = element("p", "challenge-instructions");
    policyNotice.setAttribute("role", "status");
    policyNotice.hidden = true;
    const alternative = element("p", "challenge-alternative");
    alternative.hidden = true;
    const planLabel = element("label", "challenge-plan", "I have chosen what I want to do and when I will finish.");
    const planConfirm = element("input");
    planConfirm.type = "checkbox";
    planLabel.append(planConfirm);
    planLabel.hidden = true;
    const feedback = element("p", "challenge-feedback");
    feedback.setAttribute("role", "status");
    const actions = element("div", "challenge-actions");
    const startButton = button("Start browsing", true);
    startButton.disabled = true;
    const cancelButton = button("Cancel");
    actions.append(startButton, cancelButton);
    details.append(durationSummary, policyNotice, timer, alternative, planLabel, instructions, stats, prompt, accessiblePrompt, keyboard, warnings, feedback, actions);
    const error = element("p", "challenge-feedback");
    error.setAttribute("role", "status");
    error.hidden = true;
    container.append(durationLabel, continueButton, sendButton, cooldownNotice, details, error);
    panel.append(container);

    let available = false;
    let current = null;
    let generation = 0;
    let interval = null;
    let characters = [];
    let extraCharacters = [];
    let centers = [];
    let widths = [];
    let currentCharacter = null;
    let pressedKey = null;
    let busy = false;
    let composing = false;
    let typingComplete = false;
    let typedText = "";
    let correctCount = 0;
    let firstMismatch = Infinity;
    let wordEnds = [];
    let displayDeadline = 0;
    let durations = [];
    let selectedDuration = 0;
    let cooldownUntil = 0;
    let cooldownTimer = null;
    const invalidated = new Set();

    function durationText(ms) {
      const seconds = Math.ceil(ms / 1000);
      if (seconds % 60 === 0) return `${seconds / 60} ${seconds === 60 ? "minute" : "minutes"}`;
      return `${seconds} ${seconds === 1 ? "second" : "seconds"}`;
    }

    function setDurations(optionsMs) {
      const next = Array.isArray(optionsMs) ? [...new Set(optionsMs.filter(ms =>
        Number.isSafeInteger(ms) && ms > 0 && ms <= 3600000))].sort((a, b) => a - b).slice(0, 8) : [];
      if (next.length === durations.length && next.every((ms, i) => ms === durations[i])) return;
      durations = next;
      if (!durations.includes(selectedDuration)) selectedDuration = durations.at(-1) || 0;
      durationSelect.replaceChildren(...durations.map(ms => {
        const option = element("option", "", durationText(ms));
        option.value = String(ms);
        return option;
      }));
      durationSelect.value = String(selectedDuration || "");
      updateContinue();
    }

    function updateContinue() {
      if (!current && !busy) continueButton.disabled = !selectedDuration || cooldownUntil > Date.now();
    }

    function setCooldown(until) {
      const next = Number.isSafeInteger(until) && until > Date.now() ? until : 0;
      if (next === cooldownUntil) return;
      cooldownUntil = next;
      if (cooldownTimer !== null) clearTimeout(cooldownTimer);
      cooldownTimer = null;
      cooldownNotice.hidden = !next;
      cooldownNotice.textContent = next ? `Browsing available at ${new Date(next).toLocaleString()}. Messages remain available.` : "";
      if (next) scheduleCooldown();
      updateContinue();
      if (current) updateTime();
    }

    function scheduleCooldown() {
      cooldownTimer = setTimeout(() => {
        cooldownTimer = null;
        if (cooldownUntil > Date.now()) scheduleCooldown();
        else setCooldown(0);
      }, Math.min(2147483647, Math.max(1, cooldownUntil - Date.now() + 1)));
    }

    planConfirm.addEventListener("change", event => {
      if (!event.isTrusted || current?.mode !== "planning") {
        planConfirm.checked = current?.mode === "planning" && typingComplete;
        return;
      }
      typedText = planConfirm.checked ? "planned" : "";
      typingComplete = planConfirm.checked;
      updateTime();
    });

    durationSelect.addEventListener("change", () => {
      const value = Number(durationSelect.value);
      if (!current && !busy && durations.includes(value)) selectedDuration = value;
      else durationSelect.value = String(selectedDuration || "");
    });

    function invalidate(id) {
      if (typeof id !== "string" || !id || id.length > 128) return;
      invalidated.add(id);
      if (invalidated.size > 64) invalidated.delete(invalidated.values().next().value);
      if (current?.id === id) reset(false);
    }

    function waitRemaining() { return Math.max(0, displayDeadline - performance.now()); }

    function setWarning(warning, visible) {
      warning.classList.toggle("warning-visible", visible);
      warning.setAttribute("aria-hidden", String(!visible));
    }

    function cancelRemotely(id, explicit = false) {
      try {
        Promise.resolve(callbacks.cancel(id, explicit)).catch(() => {});
      } catch {
        // The extension may be reloading.
      }
    }

    function clearPressed() {
      pressedKey?.classList.remove("challenge-pressed", "challenge-wrong", "challenge-alternate");
      pressedKey = null;
    }

    function reset(cancel = true, explicit = false) {
      generation++;
      if (cancel && current) cancelRemotely(current.id, explicit);
      window.removeEventListener("resize", measureTrack);
      current = null;
      policyNotice.hidden = true;
      policyNotice.textContent = "";
      clearInterval(interval);
      interval = null;
      busy = composing = false;
      typingComplete = false;
      typedText = "";
      correctCount = 0;
      firstMismatch = Infinity;
      wordEnds = [];
      displayDeadline = 0;
      input.value = "";
      input.disabled = false;
      input.readOnly = false;
      alternative.hidden = planLabel.hidden = true;
      planConfirm.checked = false;
      for (const node of [instructions, stats, prompt, accessiblePrompt, keyboard, warnings]) node.hidden = false;
      caret.hidden = false;
      cancelButton.disabled = false;
      characters = [];
      extraCharacters = [];
      extraText.replaceChildren();
      centers = [];
      widths = [];
      currentCharacter = null;
      clearPressed();
      track.replaceChildren();
      track.style.transform = "translate3d(0, 0, 0)";
      accessiblePrompt.textContent = "";
      feedback.textContent = "";
      setWarning(capsWarning, false);
      setWarning(focusWarning, false);
      startButton.disabled = true;
      details.hidden = true;
      container.classList.remove("challenge-active");
      updateContinue();
      continueButton.hidden = false;
      durationLabel.hidden = false;
      durationSummary.hidden = true;
      durationSelect.disabled = false;
      sendButton.disabled = false;
      sendButton.hidden = false;
      error.hidden = true;
      error.textContent = "";
    }

    function setAvailable(value) {
      if (!value && available) reset();
      available = Boolean(value);
      container.hidden = !available;
    }

    function showError(message) {
      error.textContent = message;
      error.hidden = false;
    }

    function updateTime() {
      if (!current) return;
      const remaining = Math.ceil(waitRemaining() / 1000);
      const nextTimer = remaining ? `Wait ${remaining} ${remaining === 1 ? "second" : "seconds"}` : "Wait complete";
      if (timer.textContent !== nextTimer) timer.textContent = nextTimer;
      startButton.disabled = busy || !typingComplete || remaining > 0 || cooldownUntil > Date.now();
      let nextFeedback = "Keep typing.";
      if (current.mode && current.mode !== "typing") {
        nextFeedback = current.mode === "planning" && !typingComplete ? "Confirm your plan to continue." :
          remaining ? "Finish waiting." : "Ready to start browsing.";
      } else if (typingComplete) {
        nextFeedback = remaining ? "Typing complete. Finish waiting." : "Ready to start browsing.";
      } else if (typedText.length > current.prompt.length) {
        nextFeedback = typedText.startsWith(current.prompt)
          ? "Remove the extra text at the end."
          : "Correct the highlighted characters and remove the extra text.";
      } else if (!current.prompt.startsWith(typedText)) {
        nextFeedback = "Correct the highlighted characters.";
      } else if (!remaining) {
        nextFeedback = "Wait complete. Finish typing.";
      }
      if (feedback.textContent !== nextFeedback) feedback.textContent = nextFeedback;
    }

    function updateStats() {
      const prefix = Math.min(typedText.length, firstMismatch);
      let low = 0;
      let high = wordEnds.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (wordEnds[middle] <= prefix) low = middle + 1;
        else high = middle;
      }
      const completed = low;
      const percent = typedText.length ? Math.round(correctCount / typedText.length * 100) : 100;
      const progressText = `${completed} / ${current.wordCount} words`;
      const accuracyText = `${percent}% accuracy`;
      if (progress.textContent !== progressText) progress.textContent = progressText;
      if (accuracy.textContent !== accuracyText) accuracy.textContent = accuracyText;
    }

    // Measure only when the prompt or font size changes. Keystrokes reuse these
    // positions and move the tape with a compositor transform.
    function measureTrack() {
      if (!current) return;
      const allCharacters = [...characters, ...extraCharacters];
      widths = allCharacters.map(character => character.offsetWidth);
      centers = allCharacters.map((character, index) => character.offsetLeft + widths[index] / 2);
      if (allCharacters.length) {
        const last = allCharacters[allCharacters.length - 1];
        centers.push(last.offsetLeft + last.offsetWidth + last.offsetWidth / 2);
        widths.push(last.offsetWidth);
      }
      updateCursor();
    }

    function updateCursor() {
      if (!current) return;
      const index = typingComplete ? typedText.length :
        Math.min(input.selectionStart ?? typedText.length, characters.length + extraCharacters.length);
      const marker = characters[index] ?? extraCharacters[index - characters.length] ?? null;
      if (currentCharacter !== marker) {
        currentCharacter?.classList.remove("challenge-current");
        marker?.classList.add("challenge-current");
        currentCharacter = marker;
      }
      if (centers[index] !== undefined) track.style.transform = `translate3d(${-centers[index]}px, 0, 0)`;
      if (widths[index]) caret.style.width = `${widths[index]}px`;
    }

    function updateCharacters(previous = "") {
      if (!current) return;
      // Appending and deleting update only the changed characters. Native
      // string comparisons identify the common prefix before a correction.
      let first;
      if (typedText.startsWith(previous)) first = previous.length;
      else if (previous.startsWith(typedText)) first = typedText.length;
      else {
        first = 0;
        while (first < previous.length && first < typedText.length && previous[first] === typedText[first]) first++;
      }
      const end = Math.max(previous.length, typedText.length);
      for (let index = first; index < end; index++) {
        if (index < previous.length && previous[index] === current.prompt[index]) correctCount--;
        if (index < typedText.length && typedText[index] === current.prompt[index]) correctCount++;
        const character = characters[index];
        if (!character) continue;
        character.classList.toggle("challenge-correct", index < typedText.length && typedText[index] === current.prompt[index]);
        character.classList.toggle("challenge-error", index < typedText.length && typedText[index] !== current.prompt[index]);
      }
      if (first <= firstMismatch) {
        let index = first;
        while (index < typedText.length && typedText[index] === current.prompt[index]) index++;
        firstMismatch = index < typedText.length ? index : Infinity;
      }
      const extra = typedText.slice(characters.length);
      if (extra !== previous.slice(characters.length)) {
        const fragment = document.createDocumentFragment();
        extraCharacters = Array.from(extra, letter => {
          const character = element("span", "challenge-extra", letter);
          fragment.append(character);
          return character;
        });
        extraText.replaceChildren(fragment);
        measureTrack();
      }
      if (!composing && AntiScrollChallenge.matchesText(current, typedText)) {
        typingComplete = true;
        input.readOnly = true;
        caret.hidden = true;
        setWarning(capsWarning, false);
        setWarning(focusWarning, false);
        clearPressed();
      }
      updateCursor();
      updateStats();
      updateTime();
    }

    function display(challenge) {
      current = challenge;
      const duration = Number.isSafeInteger(challenge.durationMs) && challenge.durationMs > 0
        ? challenge.durationMs : selectedDuration;
      durationSummary.textContent = `Browsing session · ${durationText(duration)}. You can finish early.`;
      durationSummary.hidden = false;
      durationLabel.hidden = true;
      // The background's monotonic clock has a different time origin. Start a
      // conservative local countdown when its challenge arrives.
      const waitMs = challenge.readyMono !== undefined && Number.isSafeInteger(challenge.policy?.waitSeconds) &&
        challenge.policy.waitSeconds > 0 ? challenge.policy.waitSeconds * 1000 : Math.max(0, challenge.readyAt - Date.now());
      displayDeadline = performance.now() + waitMs;
      if (challenge.policy?.enabled) {
        policyNotice.textContent = `Daily challenge tier ${challenge.policy.tier} · ${challenge.policy.wordCount} words · ${challenge.policy.waitSeconds}s wait.`;
        policyNotice.hidden = false;
      }
      wordEnds = [];
      for (let i = 0; i < challenge.prompt.length; i++) {
        if (challenge.prompt[i] === " ") wordEnds.push(i + 1);
      }
      wordEnds.push(challenge.prompt.length);
      container.classList.add("challenge-active");
      continueButton.hidden = true;
      sendButton.hidden = true;
      details.hidden = false;
      if (challenge.mode && challenge.mode !== "typing") {
        alternative.hidden = false;
        alternative.textContent = challenge.mode === "breathing"
          ? "If comfortable, breathe slowly in and out while you pause. Let your breathing settle naturally."
          : challenge.mode === "planning" ? "Decide what you want to do during this browsing session and when to finish."
            : "Take a quiet moment before starting your browsing session.";
        planLabel.hidden = challenge.mode !== "planning";
        for (const node of [instructions, stats, prompt, accessiblePrompt, keyboard, warnings]) node.hidden = true;
        typingComplete = challenge.mode !== "planning";
        typedText = "";
        updateTime();
        interval = setInterval(updateTime, 200);
        (challenge.mode === "planning" ? planConfirm : cancelButton).focus();
        return;
      }
      accessiblePrompt.textContent = challenge.prompt;
      const fragment = document.createDocumentFragment();
      characters = Array.from(challenge.prompt, letter => {
        const character = element("span", "", letter);
        fragment.append(character);
        return character;
      });
      track.replaceChildren(fragment);
      track.append(extraText);
      input.maxLength = challenge.prompt.length + 20;
      measureTrack();
      updateCharacters();
      window.addEventListener("resize", measureTrack);
      interval = setInterval(updateTime, 200);
      input.focus();
    }

    continueButton.addEventListener("click", async event => {
      if (!event.isTrusted || !available || busy || current || cooldownUntil > Date.now() || !durations.includes(selectedDuration)) return;
      busy = true;
      durationSelect.disabled = true;
      continueButton.disabled = true;
      sendButton.disabled = true;
      error.hidden = true;
      const attempt = ++generation;
      let challenge;
      try {
        challenge = await callbacks.start(selectedDuration);
      } catch {
        // The background may be starting or reloading.
      }
      if (attempt !== generation || !available) {
        if (validChallenge(challenge)) cancelRemotely(challenge.id);
        return;
      }
      busy = false;
      updateContinue();
      durationSelect.disabled = false;
      sendButton.disabled = false;
      if (validChallenge(challenge) && invalidated.has(challenge.id)) return;
      if (!validChallenge(challenge)) {
        showError("Unable to start the challenge. Try again.");
        return;
      }
      display(challenge);
    });

    sendButton.addEventListener("click", async event => {
      if (!event.isTrusted || !available || busy || current) return;
      busy = true;
      sendButton.disabled = true;
      continueButton.disabled = true;
      error.hidden = true;
      const attempt = ++generation;
      let granted = false;
      try { granted = await callbacks.startSend(); } catch { /* A subsequent click can retry. */ }
      if (attempt !== generation || !available) return;
      busy = false;
      sendButton.disabled = false;
      updateContinue();
      if (!granted) showError("Unable to open messages. Try again.");
    });

    cancelButton.addEventListener("click", event => {
      if (!event.isTrusted || busy) return;
      reset(true, true);
      continueButton.focus();
    });

    startButton.addEventListener("click", async event => {
      if (!event.isTrusted || !available || busy || !typingComplete || cooldownUntil > Date.now() || waitRemaining() > 0 ||
          !AntiScrollChallenge.matchesText(current, typedText)) return;
      const attempt = generation;
      busy = true;
      input.disabled = true;
      cancelButton.disabled = true;
      updateTime();
      let granted = false;
      try {
        granted = await callbacks.submit(current.id, typedText);
      } catch {
        // A lost or stale challenge must be restarted.
      }
      if (attempt !== generation) return;
      if (validChallenge(granted?.replacement)) {
        const replacement = granted.replacement;
        reset(false);
        display(replacement);
        policyNotice.textContent = "The daily browsing limit changed this challenge. Complete the new typing and wait requirements.";
        policyNotice.hidden = false;
        return;
      }
      if (granted === true) {
        reset(false);
        setAvailable(false);
        return;
      }
      reset();
      showError("The challenge could not be completed. Try again.");
      continueButton.focus();
    });

    for (const type of ["paste", "drop", "dragover"]) {
      input.addEventListener(type, event => event.preventDefault());
    }
    input.addEventListener("beforeinput", event => {
      if (typingComplete || !event.isTrusted || input.value !== typedText) {
        event.preventDefault();
        input.value = typedText;
      } else if (bulkInsertion(event.inputType)) {
        event.preventDefault();
      }
    });
    // The tape is a visual view of the input. Keep native keyboard selection
    // and correction, and leave Tab free for moving between controls.
    input.addEventListener("pointerdown", event => {
      event.preventDefault();
      input.focus();
    });
    input.addEventListener("keydown", event => {
      if (!event.isTrusted || typingComplete) return;
      setWarning(capsWarning, Boolean(event.getModifierState?.("CapsLock")));
      const previousKey = pressedKey;
      const previousAlternate = previousKey?.classList.contains("challenge-alternate");
      clearPressed();
      const key = keys.get(event.key?.toLowerCase());
      if (key && !event.ctrlKey && !event.metaKey && !event.altKey) {
        // Alternate identical animation names to restart a repeated key flash
        // without synchronously flushing the browser's layout.
        pressedKey = key;
        key.classList.add("challenge-pressed");
        if (key === previousKey && !previousAlternate) key.classList.add("challenge-alternate");
        if (event.key !== current?.prompt[input.selectionStart]) key.classList.add("challenge-wrong");
      }
    });
    input.addEventListener("keyup", event => {
      if (!event.isTrusted || typingComplete) return;
      setWarning(capsWarning, Boolean(event.getModifierState?.("CapsLock")));
    });
    input.addEventListener("focus", () => { setWarning(focusWarning, false); });
    input.addEventListener("blur", () => {
      if (current && !typingComplete) setWarning(focusWarning, true);
      clearPressed();
    });
    input.addEventListener("compositionstart", event => {
      if (!event.isTrusted || typingComplete) return;
      composing = true;
      updateTime();
    });
    input.addEventListener("compositionend", event => {
      if (typingComplete) {
        input.value = typedText;
        return;
      }
      if (!event.isTrusted) return;
      composing = false;
      const previous = typedText;
      typedText = input.value;
      updateCharacters(previous);
    });
    input.addEventListener("input", event => {
      if (!event.isTrusted || typingComplete || bulkInsertion(event.inputType)) {
        input.value = typedText;
        return;
      }
      const previous = typedText;
      typedText = input.value;
      updateCharacters(previous);
    });
    input.addEventListener("selectionchange", updateCursor);

    container.addEventListener("antiscroll-font-ready", measureTrack);

    setDurations([300000]);
    return Object.freeze({ reset, setAvailable, setDurations, setCooldown, invalidate });
  }

  globalThis.AntiScrollChallengeUI = Object.freeze({ mount });
})();
