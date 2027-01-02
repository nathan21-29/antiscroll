# AntiScroll for Chrome

This directory contains the Chrome port of AntiScroll. The Firefox/Zen extension remains in the repository root. The Chrome build requires Chrome 120 or later. It uses Manifest V3 and runs locally with Instagram and YouTube access controls, settings, themes and the usage dashboard.

## Build and install

From the repository root, with Node.js installed, run

```sh
node chrome/build.mjs
```

The build creates `chrome/extension/`. In Chrome, open `chrome://extensions`, enable **Developer mode**, select **Load unpacked**, and choose the `chrome/extension` directory. Open Instagram or YouTube, or reload any existing tabs for the extension's early content scripts to run. Use **AntiScroll settings** in the extensions menu to open settings.

After changing source files, run the build again, select **Reload** on the AntiScroll card in `chrome://extensions`, and reload the affected site tabs. Keep the built directory in place while Chrome loads it. To remove the extension, select **Remove** on its card and reload the site tabs.

The generated extension uses a Manifest V3 service worker for shared authorization and policy decisions. Chrome may stop and restart the worker between events. Session-only enforcement metadata supports recovery within the browser session. Full browser restart remains unverified. Usage aggregates may undercount across worker suspension.

## Behavior

Instagram provides native inbox and conversation access when unread DMs are detected. Reading the last unread message starts a configurable grace period. The pause screen also offers a five-minute message session and a deliberate browsing challenge. Full browsing starts only after completing the challenge, waiting and selecting **Start browsing**. Access deadlines are shared across tabs and survive refreshes.

Chrome's static content-script styles use author-origin CSS. Firefox's user-origin stylesheet setting is unavailable, so first-frame coverage must be checked against native page styles. Chrome cannot use Firefox's response-stream filtering API. The port observes the native Messages badge and related page signals. An empty badge during startup can be a placeholder, so an unknown result gets one bounded DM-only window while detection continues. A positive badge can establish unread status. An unknown result cannot repeatedly renew the window. Instagram changes its interface over time, and shared-media viewers and message-send confirmation need live checks.

YouTube search and deliberate selection of an individual video remain available. Unrestricted viewing requires a challenge and uses a separate daily allowance. Adaptive friction, cooldowns, themes, settings import and export, and optional local usage statistics are available through settings.

## Settings and migration

Open AntiScroll settings to adjust the DM grace period, override wait, typing length, browsing windows and YouTube allowance. The defaults are 3 minutes of DM grace, 30 seconds of override wait, 15 words and a 5-minute browsing window. The typing options are 10, 15, 25, 50 and 100 words.

To transfer preferences from the Zen extension, use **Import & export** in its settings to save the YAML profile, then import it in Chrome. The profile contains preferences and custom themes. Access grants, policy counters and usage history are excluded.

## Privacy and permissions

The extension works with the browser's existing site sessions. Settings, policy counters and optional aggregate usage statistics stay in local extension storage. Access recovery metadata is held in session storage. Challenge validation happens locally. The extension does not send message contents or browsing history to an external service. Message text used to confirm an outgoing send is compared locally and is not stored.

Chrome requests access to the supported Instagram and YouTube origins plus the extension APIs needed for local storage, alarms and navigation. Chrome's extension permission prompts and isolation differ from Firefox's. Chrome does not provide Firefox's container cookie stores. Access is shared across tabs within one Chrome profile. Separate Chrome profiles have separate extension state. Incognito access is disabled in this port.

## Verification

Run the shared unit tests from the repository root with

```sh
node --test tests/*.test.mjs
node --test chrome/tests/*.test.mjs
node chrome/build.mjs --check
```

Run the isolated Chromium smoke test with

```sh
node chrome/tests/chrome-smoke.mjs
```

Set `CHROME_BINARY` to select a specific Chromium or Chrome executable. The test uses a disposable profile and loads the unpacked extension through Chrome's debugging protocol. In the managed test environment, direct Chrome 159 required the optional `CHROME_SMOKE_NO_SANDBOX=1` override. Normal Edge runs worked without it. Keep the browser sandbox enabled for ordinary use.

Disposable Chrome 159 and Edge fixtures passed seven groups covering first-frame cover, DM unknown/positive/read transitions, restricted routes, YouTube search and selected/unrelated videos, settings, dashboard rendering and refresh. Stopping the worker during unread-to-zero and stopping it again before opening a new tab or reloading preserved the shared grace deadline. VM tests cover challenge and selected-video restart and stale registration. These checks use synthetic pages and do not establish authenticated site behavior.

After building, check the loaded extension in Chrome. Test cold loads and refreshes, unread arrival and reading, the message session, challenge completion and expiry across tabs, Instagram shared posts and reels, and YouTube search, selected video and unrestricted playback. Also test settings and theme changes and the dashboard. Native site behavior and first-frame gating need verification in the Chrome version and signed-in sessions you use.

## Technical references

- [Chrome content scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Chrome extension service worker lifecycle](https://developer.chrome.com/docs/extensions/develop/concepts/service-workers/lifecycle)
- [Firefox response stream filtering](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/filterResponseData)
