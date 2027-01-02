// Chrome MV3 adapter for the small subset of Firefox APIs used by AntiScroll.
// Load before every extension page, content-script bundle and service worker.
(() => {
  "use strict";
  const api = globalThis.chrome;
  const nativeEvent = api.runtime.onMessage;
  const listeners = new WeakMap();
  const errorKey = "__antiscrollChromeResponseError_v1";

  function adaptListener(listener) {
    if (!listeners.has(listener)) {
      listeners.set(listener, (message, sender, sendResponse) => {
        let result;
        try { result = listener(message, sender, sendResponse); }
        catch (error) {
          sendResponse({ [errorKey]: String(error?.message ?? error) });
          return false;
        }
        // An unhandled message must remain unclaimed so another listener can answer.
        if (result === undefined) return false;
        if (result && typeof result.then === "function") {
          Promise.resolve(result).then(sendResponse, error => {
            sendResponse({ [errorKey]: String(error?.message ?? error) });
          });
          return true;
        }
        // The Firefox sendResponse callback can also be used asynchronously.
        if (result === true) return true;
        sendResponse(result);
        return false;
      });
    }
    return listeners.get(listener);
  }

  const onMessage = {
    addListener(listener) { nativeEvent.addListener(adaptListener(listener)); },
    removeListener(listener) { nativeEvent.removeListener(adaptListener(listener)); },
    hasListener(listener) { return nativeEvent.hasListener(adaptListener(listener)); },
    hasListeners() { return nativeEvent.hasListeners(); },
  };

  function unwrap(response) {
    if (response && typeof response === "object" && Object.hasOwn(response, errorKey)) {
      throw new Error(response[errorKey]);
    }
    return response;
  }

  // Chrome MV3 provides promises for these methods. Keep sender and message
  // options intact, including documentId targeting on tabs.sendMessage.
  const runtime = new Proxy({}, {
    get(_, property) {
      if (property === "onMessage") return onMessage;
      if (property === "sendMessage") return (...args) => api.runtime.sendMessage(...args).then(unwrap);
      return Reflect.get(api.runtime, property);
    },
  });
  const tabs = new Proxy({}, {
    get(_, property) {
      if (property === "sendMessage") return (...args) => api.tabs.sendMessage(...args).then(unwrap);
      return Reflect.get(api.tabs, property);
    },
  });
  const facade = new Proxy({}, {
    get(_, property) {
      if (property === "runtime") return runtime;
      if (property === "tabs") return tabs;
      if (property === "browserAction") return api.action;
      return Reflect.get(api, property);
    },
  });

  // The build rewrites shared API references to this facade. Leave Chrome's
  // native browser namespace untouched, regardless of its property descriptor.
  globalThis.AntiScrollChrome = facade;
})();
