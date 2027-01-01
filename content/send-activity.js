(() => {
  "use strict";

  const editorSelector = "textarea,[contenteditable='true']";
  const rowSelector = "[role='article'][aria-labelledby][tabindex]";
  const statusSelector = "[data-message-status],[data-status],[data-pending],[aria-busy]";
  const intentWindowMs = 10_000;
  const settleMs = 1000;

  function normalized(value) {
    return String(value ?? "").replace(/\u200b/g, "").replace(/\s+/g, " ").trim();
  }

  function draft(editor) {
    return normalized(editor.value ?? editor.textContent);
  }

  // Compare a draft with a newly displayed outgoing row using a short-lived
  // salted fingerprint. No message text or fingerprint leaves this closure.
  function fingerprint(value, salt) {
    let hash = salt;
    for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
    return hash;
  }

  function rowStatus(row) {
    let pending = false;
    for (const node of [row, ...row.querySelectorAll(statusSelector)]) {
      const statuses = [node.getAttribute("data-message-status"), node.getAttribute("data-status")];
      if (statuses.some(status => ["failed", "error"].includes(status))) return "failed";
      if (statuses.some(status => ["pending", "sending", "queued"].includes(status)) ||
          ["", "true"].includes(node.getAttribute("data-pending")) || node.getAttribute("aria-busy") === "true") pending = true;
    }
    return pending ? "pending" : "ready";
  }

  function start({ eligible, onSent }) {
    let intent = null;
    let observer = null;
    let expiryTimer;
    let settleTimer;

    function reset() {
      observer?.disconnect();
      observer = null;
      clearTimeout(expiryTimer);
      clearTimeout(settleTimer);
      intent = null;
    }

    function inThread() {
      return eligible() && AntiScrollRoutes.classifyRoute(location.href).kind === "thread";
    }

    function sample() {
      if (!intent) return;
      if (!inThread() || location.pathname !== intent.path || !intent.editor.isConnected ||
          document.documentElement !== intent.root || !intent.scope.isConnected) return reset();

      if (!draft(intent.editor)) intent.cleared = true;
      if (!intent.cleared) return;

      const rows = [...intent.scope.querySelectorAll(rowSelector)];
      const lastExisting = intent.tail ? rows.indexOf(intent.tail) : -1;
      // A surviving earlier row does not establish that the original tail
      // survived. Replaced history must not be treated as a newly sent row.
      if (intent.tail && lastExisting < 0) return reset();
      const fresh = rows.slice(lastExisting + 1).filter(row => !intent.baseline.has(row));
      const matches = fresh.filter(row => [row, ...row.querySelectorAll("div,span,p")].some(node => {
        const text = normalized(node.textContent);
        return text.length === intent.length && fingerprint(text, intent.salt) === intent.hash;
      }));
      // More than one matching new row leaves the submit's identity ambiguous.
      if (matches.length > 1) return reset();
      const candidate = matches[0];
      const status = candidate && rowStatus(candidate);
      if (status === "failed") return reset();
      if (!candidate || status === "pending") {
        clearTimeout(settleTimer);
        intent.candidate = null;
        return;
      }
      // Instagram may first render an optimistic row. Require it to survive
      // a short settling interval with no recognized pending/failure marker.
      if (intent.candidate !== candidate) {
        clearTimeout(settleTimer);
        intent.candidate = candidate;
        intent.readyAt = performance.now() + settleMs;
        settleTimer = setTimeout(sample, settleMs);
      } else if (performance.now() >= intent.readyAt) {
        reset();
        onSent();
      } else {
        clearTimeout(settleTimer);
        settleTimer = setTimeout(sample, Math.ceil(intent.readyAt - performance.now()));
      }
    }

    function arm(editor) {
      if (!inThread() || !editor?.isConnected) return;
      const text = draft(editor);
      if (!text) return;
      const scope = editor.closest("main,[role='main']") ?? document.body;
      if (!scope) return;
      reset();
      const salt = crypto.getRandomValues(new Uint32Array(1))[0];
      const baseline = [...scope.querySelectorAll(rowSelector)];
      intent = { editor, scope, root: document.documentElement, path: location.pathname,
        length: text.length, salt, hash: fingerprint(text, salt),
        baseline: new Set(baseline), tail: baseline.at(-1), cleared: false, candidate: null };
      observer = new MutationObserver(sample);
      observer.observe(scope, { subtree: true, childList: true, characterData: true, attributes: true,
        attributeFilter: ["data-message-status", "data-status", "data-pending", "aria-busy"] });
      expiryTimer = setTimeout(reset, intentWindowMs);
      queueMicrotask(sample);
    }

    document.addEventListener("keydown", event => {
      if (!event.isTrusted || event.key !== "Enter" || event.shiftKey || event.ctrlKey ||
          event.altKey || event.metaKey || event.isComposing || event.repeat) return;
      arm(event.target?.closest?.(editorSelector));
    }, true);

    document.addEventListener("click", event => {
      if (!event.isTrusted || event.button !== 0 || !inThread()) return;
      const button = event.composedPath().find(node => node?.matches?.("button,[role='button']"));
      if (!button || button.disabled || button.getAttribute("aria-disabled") === "true" ||
          ![button.getAttribute("aria-label"), button.textContent,
            button.querySelector("[aria-label]")?.getAttribute("aria-label")]
            .some(label => normalized(label).toLowerCase() === "send")) return;
      let region = button.parentElement;
      for (let depth = 0; region && depth < 6; depth++, region = region.parentElement) {
        const editors = [...region.querySelectorAll(editorSelector)];
        if (editors.length === 1) { arm(editors[0]); return; }
        if (editors.length > 1) return;
      }
    }, true);

    return Object.freeze({ reset });
  }

  globalThis.AntiScrollSendActivity = Object.freeze({ start });
})();
