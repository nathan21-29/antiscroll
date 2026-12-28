# AntiScroll

A lightweight Firefox extension for Zen Browser that keeps Instagram useful for talking to friends while interrupting habitual scrolling.

## Intended behavior

| Situation | Access |
| --- | --- |
| Unread DMs | Instagram inbox, active conversations and media shared within them |
| No unread DMs after initial check | Blocking screen |
| Last unread DM read | DM-only grace period, reset by new messages sent or received while there are no unread DMs |
| Unread status unavailable | Temporary DM-only access for the configured grace duration while detection retries |
| Deliberate override completed | Full Instagram for a limited browsing window |
| Access expires | Blocking screen in the current tab |

Instagram's home feed, Explore, and general Reels browsing require the deliberate override. Posts and Reels opened from a DM are accessible during DM-only sessions. Advancing to unrelated media returns the user to the conversation.

## Friction settings

| Setting | Default | Configurable |
| --- | --- | --- |
| DM grace period | 3 minutes | Yes |
| Override wait | 30 seconds | Yes |
| Typing challenge | 15 words (proposed) | 10, 15, 25, 50, 100 words |
| Override browsing window | 5 minutes | Yes |

The blocked screen offers an immediate way to leave and a **Continue anyway** action. Clicking Continue anyway starts the wait and a Monkeytype-inspired typing challenge. Both the timer and correctly typing the randomly selected words must be completed before the user can explicitly start the browsing window. The challenge runs entirely locally using a bundled word list and simple text comparison. No AI or external service is needed.

## Performance

Hide Instagram content before its first visible render to prevent any flash of the feed. Detect unread DM state within 20 ms of reliable data becoming available to the extension. Live testing in Zen identified native GraphQL responses as the recommended startup detector and the numeric Messages navigation badge as the live detector. The native badge query arrived 5–127 ms ahead of the positive DOM badge in three tests. The badge led the tab title by 9 ms on message arrival and 3 ms on read.

Initial empty badges and plain titles are unreliable: unread pages briefly look identical to genuinely empty inboxes. GraphQL read-receipt comparison correctly identified zero and one unread in the sampled threads, but returned only 15 threads with further pages available. A reliable global initial-zero marker remains unverified. Use an event-driven, three-state detector (positive, confirmed zero, unknown); grant bounded temporary DM-only access for inconclusive results. Keep the home feed covered throughout detection, and never infer zero from an arbitrary delay.

See [AGENTS.md](AGENTS.md#live-unread-signal-test) for measurements and the exact observed response fields.

## Development

AntiScroll is an installable Firefox Manifest V2 extension. Its top-level content script and user-origin stylesheet run at `document_start` to cover Instagram before the feed renders. Permissions are limited to Instagram host access, passive response observation, local storage, alarms and browser navigation events. The stable Gecko ID is `antiscroll@local`.

The development implementation includes shared DM authorization and deadlines, guarded inbox and conversation routes, the timed typing challenge and a local settings page. Unresolved initial unread status enters a single grace-length temporary DM session after three seconds of checking. Unknown status cannot renew that session after it expires. The initial global zero marker, confirmed outgoing/incoming activity within zero-unread conversations, and actual shared-media viewer provenance still require live Instagram validation. Shared-media links without verified provenance remain gated.

### Load a temporary add-on in Zen

1. Open `about:debugging#/runtime/this-firefox` in Zen.
2. Choose **Load Temporary Add-on...** and select this repository's `manifest.json`.
3. After changing extension files, use **Reload** for AntiScroll on the same page. Reload the Instagram tab as well to run updated document-start scripts.

Temporary add-ons are for local development and are removed when the browser restarts. Load the temporary add-on, then open or reload a logged-in Instagram tab on either supported origin. The AntiScroll pause screen should appear before Instagram content. **Leave Instagram** navigates to a blank page. **Continue anyway** opens a local typing and waiting challenge when browsing is gated. Reload the add-on after extension edits, then reload Instagram to run updated document-start files.

Use AntiScroll's Preferences or Options from `about:addons` to configure the three durations (whole seconds from 1 to 3,600) and typing length. Settings apply to new access windows and challenges. Optional anonymous diagnostics are off by default and report detector/state timings in the extension console. All settings and authorization metadata are stored locally.

Run the repository checks from the project directory with Node.js installed:

```powershell
node --test tests/*.test.mjs
```

The Node tests verify manifest registration, synthetic unread parsing, byte-preserving response observation, evidence ordering, authorization and deadline transitions, route classification and challenge validation. To run the separate Zen smoke test (Node 22 or newer and Zen installed), use:

```powershell
node tests/zen-smoke.mjs
```

The smoke test launches headless Zen with a temporary profile, installs the actual manifest, and exercises the gate on a local slow-stream fixture. It leaves the normal browser profile untouched. Follow [AGENTS.md](AGENTS.md) and [ROADMAP.md](ROADMAP.md) for verification results, the full acceptance checks and known unread-detection limitations.

Read [AGENTS.md](AGENTS.md) for engineering constraints and measured evidence, and [ROADMAP.md](ROADMAP.md) for the detailed implementation sequence, technical hints, acceptance criteria and test matrix.

### References

- [Project planning brief](https://chatgpt.com/space/page_eabde5ed433c8191bc1971ed921359b5)
- [Zen extension support](https://docs.zen-browser.app/user-manual/extensions)
- [Lighter Feed for Instagram](https://addons.mozilla.org/en-US/firefox/addon/lighter-feed-for-instagram/) demonstrates access to shared reels while restricting subsequent scrolling.
- [one sec desktop interventions](https://tutorials.one-sec.app/en/articles/3310978) are inspiration for intentional access friction.

