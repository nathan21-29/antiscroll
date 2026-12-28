(() => {
  "use strict";

  const styles = `
    .antiscroll-challenge { margin-top: 1rem; }
    .antiscroll-challenge:not(.challenge-active) {
      display: inline-block;
      margin: .5rem 0 0 .5rem;
    }
    .antiscroll-challenge[hidden], .antiscroll-challenge [hidden] {
      display: none !important;
    }
    .antiscroll-challenge p { margin: 0 0 .75rem; }
    .antiscroll-challenge .challenge-primary {
      background: light-dark(#315946, #a5caac);
      color: light-dark(#fff, #1c3224);
      border-color: transparent;
      font-weight: 600;
    }
    .antiscroll-challenge .challenge-primary:hover {
      background: light-dark(#274837, #b6d5bc);
    }
    .antiscroll-challenge button:disabled {
      cursor: default;
      opacity: .55;
    }
    .antiscroll-challenge .challenge-timer {
      font-variant-numeric: tabular-nums;
      font-weight: 600;
    }
    .antiscroll-challenge .challenge-prompt {
      padding: .85rem;
      margin-bottom: .75rem;
      border-radius: 8px;
      background: light-dark(#eeece6, #303830);
      color: light-dark(#5a635a, #c1c5bf);
      font: 1rem/1.8 ui-monospace, monospace;
      overflow: auto;
      max-height: clamp(5rem, 30vh, 12rem);
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .antiscroll-challenge .challenge-correct {
      color: light-dark(#245239, #b3d7b9);
      font-weight: 650;
    }
    .antiscroll-challenge .challenge-error {
      color: light-dark(#a0232e, #ff9d9f);
      text-decoration: underline;
      text-decoration-thickness: 2px;
    }
    .antiscroll-challenge .challenge-current {
      background: light-dark(#d5dfd2, #536855);
      outline: 1px solid light-dark(#64806a, #b3d7b9);
      border-radius: 2px;
    }
    .antiscroll-challenge label {
      display: block;
      margin-bottom: .35rem;
      font-weight: 600;
    }
    .antiscroll-challenge textarea {
      box-sizing: border-box;
      width: 100%;
      min-height: 4rem;
      resize: vertical;
      padding: .7rem;
      border-radius: 6px;
      border: 1px solid currentColor;
      background: transparent;
      color: inherit;
      font: 1rem/1.5 ui-monospace, monospace;
    }
    .antiscroll-challenge .challenge-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: .5rem;
    }
    .antiscroll-challenge .challenge-feedback {
      font-size: .9rem;
      min-height: 1.35em;
    }
    .antiscroll-challenge .challenge-sr-only {
      position: absolute;
      clip-path: inset(50%);
      width: 1px;
      height: 1px;
      overflow: hidden;
      white-space: nowrap;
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
    return typeof value?.id === "string" && value.id.length > 0 &&
      Number.isSafeInteger(value.readyAt) && Number.isSafeInteger(value.wordCount) &&
      typeof value.prompt === "string" && /^[a-z]+(?: [a-z]+)*$/.test(value.prompt) &&
      value.prompt.split(" ").length === value.wordCount;
  }

  function mount(panel, callbacks) {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(styles);
    const shadow = panel.getRootNode();
    shadow.adoptedStyleSheets = [...shadow.adoptedStyleSheets, sheet];

    const container = element("div", "antiscroll-challenge");
    container.hidden = true;
    const continueButton = button("Continue anyway", true);
    const details = element("div");
    details.hidden = true;

    const timer = element("p", "challenge-timer");
    timer.setAttribute("role", "timer");
    timer.setAttribute("aria-live", "off");
    const instructions = element("p", "", "Type the words in order, with one space between them.");
    const prompt = element("div", "challenge-prompt");
    prompt.setAttribute("aria-hidden", "true");
    const accessiblePrompt = element("p", "challenge-sr-only");
    accessiblePrompt.id = "antiscroll-typing-prompt";

    const label = element("label", "", "Type the words");
    const input = element("textarea");
    input.id = "antiscroll-typing-input";
    label.htmlFor = input.id;
    input.setAttribute("aria-describedby", accessiblePrompt.id);
    input.setAttribute("autocomplete", "off");
    input.setAttribute("autocorrect", "off");
    input.setAttribute("autocapitalize", "off");
    input.spellcheck = false;
    input.rows = 2;

    const feedback = element("p", "challenge-feedback");
    feedback.setAttribute("role", "status");
    const actions = element("div", "challenge-actions");
    const startButton = button("Start browsing", true);
    startButton.disabled = true;
    const cancelButton = button("Cancel");
    actions.append(startButton, cancelButton);
    details.append(timer, instructions, prompt, accessiblePrompt, label, input, feedback, actions);
    const error = element("p", "challenge-feedback");
    error.setAttribute("role", "status");
    error.hidden = true;
    container.append(continueButton, details, error);
    panel.append(container);

    let available = false;
    let current = null;
    let generation = 0;
    let interval = null;
    let characters = [];
    let busy = false;
    let composing = false;
    let typedText = "";

    function cancelRemotely(id) {
      // Cancellation also happens on lifecycle changes where sending a message
      // may fail. The background still invalidates the document on navigation.
      try {
        Promise.resolve(callbacks.cancel(id)).catch(() => {});
      } catch {
        // The extension may be reloading.
      }
    }

    function reset(cancel = true) {
      generation++;
      if (cancel && current) cancelRemotely(current.id);
      current = null;
      clearInterval(interval);
      interval = null;
      busy = false;
      composing = false;
      typedText = "";
      input.value = "";
      input.disabled = false;
      cancelButton.disabled = false;
      characters = [];
      prompt.replaceChildren();
      accessiblePrompt.textContent = "";
      feedback.textContent = "";
      startButton.disabled = true;
      details.hidden = true;
      container.classList.remove("challenge-active");
      continueButton.disabled = false;
      continueButton.hidden = false;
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
      const now = Date.now();
      const remaining = Math.max(0, Math.ceil((current.readyAt - now) / 1000));
      const nextTimer = remaining ? `Wait ${remaining} ${remaining === 1 ? "second" : "seconds"}` : "Wait complete";
      if (timer.textContent !== nextTimer) timer.textContent = nextTimer;

      const typed = !composing && typedText === input.value &&
        AntiScrollChallenge.matchesText(current, typedText);
      startButton.disabled = busy || !typed || remaining > 0;
      let nextFeedback = "Keep typing.";
      if (typed) {
        nextFeedback = remaining ? "Typing complete. Finish waiting." : "Ready to start browsing.";
      } else if (!current.prompt.startsWith(typedText)) {
        nextFeedback = "Correct the highlighted characters.";
      } else if (!remaining) {
        nextFeedback = "Wait complete. Finish typing.";
      }
      if (feedback.textContent !== nextFeedback) feedback.textContent = nextFeedback;
    }

    function updateCharacters() {
      if (!current) return;
      const typed = typedText;
      for (let index = 0; index < characters.length; index++) {
        const character = characters[index];
        character.classList.toggle("challenge-correct", index < typed.length && typed[index] === current.prompt[index]);
        character.classList.toggle("challenge-error", index < typed.length && typed[index] !== current.prompt[index]);
        character.classList.toggle("challenge-current", index === typed.length);
      }
      const next = characters[Math.min(typed.length, characters.length - 1)];
      if (next) {
        const bounds = prompt.getBoundingClientRect();
        const position = next.getBoundingClientRect();
        if (position.bottom > bounds.bottom - 8) {
          prompt.scrollTop += position.bottom - bounds.bottom + 8;
        } else if (position.top < bounds.top + 8) {
          prompt.scrollTop -= bounds.top - position.top + 8;
        }
      }
      updateTime();
    }

    function display(challenge) {
      current = challenge;
      container.classList.add("challenge-active");
      continueButton.hidden = true;
      details.hidden = false;
      accessiblePrompt.textContent = challenge.prompt;
      const fragment = document.createDocumentFragment();
      characters = Array.from(challenge.prompt, letter => {
        const character = element("span", "", letter);
        fragment.append(character);
        return character;
      });
      prompt.replaceChildren(fragment);
      input.maxLength = challenge.prompt.length + 20;
      updateCharacters();
      interval = setInterval(updateTime, 200);
      input.focus();
    }

    continueButton.addEventListener("click", async event => {
      if (!event.isTrusted || !available || busy || current) return;
      busy = true;
      continueButton.disabled = true;
      error.hidden = true;
      const attempt = ++generation;
      let challenge;
      try {
        challenge = await callbacks.start();
      } catch {
        // The background may be starting or reloading.
      }
      if (attempt !== generation || !available) {
        if (validChallenge(challenge)) cancelRemotely(challenge.id);
        return;
      }
      busy = false;
      continueButton.disabled = false;
      if (!validChallenge(challenge)) {
        showError("Unable to start the challenge. Try again.");
        return;
      }
      display(challenge);
    });

    cancelButton.addEventListener("click", event => {
      if (!event.isTrusted || busy) return;
      reset();
      continueButton.focus();
    });

    startButton.addEventListener("click", async event => {
      if (!event.isTrusted || !available || busy || composing || typedText !== input.value ||
          !AntiScrollChallenge.isComplete(current, typedText, Date.now())) return;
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
      if (event.inputType?.startsWith("insertFromPaste") || event.inputType === "insertFromDrop") {
        event.preventDefault();
      } else if (!event.isTrusted || input.value !== typedText) {
        // A changed value must first come from actual input in the field.
        event.preventDefault();
        input.value = typedText;
      }
    });
    input.addEventListener("compositionstart", event => {
      if (!event.isTrusted) return;
      composing = true;
      updateTime();
    });
    input.addEventListener("compositionend", event => {
      if (!event.isTrusted) return;
      composing = false;
      typedText = input.value;
      updateCharacters();
    });
    input.addEventListener("input", event => {
      if (!event.isTrusted) {
        input.value = typedText;
        return;
      }
      typedText = input.value;
      updateCharacters();
    });

    return Object.freeze({ reset, setAvailable });
  }

  globalThis.AntiScrollChallengeUI = Object.freeze({ mount });
})();
