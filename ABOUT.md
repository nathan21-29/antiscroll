# AntiScroll

A lightweight Firefox extension for Zen Browser that keeps Instagram useful for talking to friends while interrupting habitual scrolling.

## Desktop expansions

The expanded beta also supports intentional YouTube search and explicit single-video access. Unrestricted YouTube browsing has an independent five-minute session window and a configurable 30-minute daily allowance shared across regular containers. Separate container authorization still applies. The allowance accounts for elapsed unrestricted access, while optional usage statistics distinguish foreground use and video playback. Search and intentionally selected single videos are excluded from the recreational allowance.

Adaptive friction shares a regular-profile daily override count across Instagram and YouTube while retaining independent authorization. The four default typing/wait floors are 15 words/30 seconds, 25/60, 50/120 and 100/180. Stronger base settings take precedence. Disable adaptive friction or customize its schedule in settings. Private counters are ephemeral.

Recreational sessions now offer a choice of one, three or five minutes where available, together with the configured maximum or remaining YouTube allowance. The selected duration is enforced by the shared access deadline. Select **Finish browsing** on the countdown to end a session early. Optional profile-wide cooldowns follow expiry or early finish, with configurable default tiers of five, ten and twenty minutes. A break of sixty minutes after the cooldown ends resets the tier by default. Overlapping authorized sessions retain their deadline; subsequent completions can extend the cooldown. Messaging and selected-video access remain available.

Typing remains the default intervention. Settings offer a quiet waiting period, optional breathing guidance and session planning with explicit confirmation. Alternative modes default to a ten-second wait and use the stronger adaptive wait floor from the second daily tier onward. Each challenge captures its requirements and still requires an explicit start. The dashboard measures recreational attempts initiated by a challenge, explicit abandonment, starts, early finishes, expiry, repeat starts within ten minutes and measured session duration. Incomplete episodes are shown separately; analytics identifiers are transient and detailed browsing content is excluded.

Theme presets and a local custom-color editor apply to extension-owned surfaces. The 21 presets are grouped into AntiScroll originals (bliss+, Tide, Orchard and Paper), code editors (Monokai and One Dark Pro), keycap sets (GMK-inspired Olivia, WoB, Darling, Botanical, Modern Dolch and 8008), and two Everyday Life collections sampled from photographic swatches. Earth & warmth contains Green Plum, Amber Toast, Strawberry Jam and Fig & Clay. Aquatic contains Moon Jelly, Blue Current, Violet Jelly, Glasswater and Deep Sea. Each photo-based palette retains the five sampled hex colors and uses related shades to maintain readable controls and text. Appearance is stored separately from grants and challenge state. The usage dashboard shows local daily aggregates, a seven-day trend, a comparison to the prior week, policy limits and explicit override decisions. Optional statistics can be disabled or cleared separately from policy counters. See [ROADMAP.md](ROADMAP.md) for validation status and pending native-browser controls.

The Import & export settings category saves and restores a versioned YAML profile locally. It includes preferences, the active theme ID and every custom theme's name and role-based six-digit hex colors. Restoring a validated profile replaces both preference records in a single storage operation after confirmation. Access grants and usage/enforcement history are outside the profile format.

## Intended behavior

| Situation | Access |
| --- | --- |
| Unread DMs | Instagram inbox, active conversations and media shared within them |
| No unread DMs after initial check | Blocking screen |
| Last unread DM read | DM-only grace period, reset by new messages sent or received while there are no unread DMs |
| Unread status unavailable | Temporary DM-only access for the configured grace duration while detection retries |
| I want to send a message | Five minutes of DM-only access, renewed each time an outgoing message is confirmed |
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

The blocked screen offers **Leave Instagram**, **Continue anyway**, and **I want to send a message**. The message action opens the inbox or the currently paused conversation immediately for five minutes. A confirmed outgoing text send renews the shared deadline and can also renew an active DM grace period when unread status is confirmed zero. The native composer and a unique new matching message row provide local confirmation, with recognized pending and failed messages excluded. Live confirmation of this UI signal and other send types remains pending. Clicking Continue anyway starts the wait and a Monkeytype-inspired typing challenge. Both the timer and correctly typing the randomly selected words must be completed before the user can explicitly start the browsing window. The typing field locks as soon as all words are correct, so the completed result is preserved during any remaining wait. The challenge runs entirely locally using a bundled word list and simple text comparison. No AI or external service is needed.

## Performance

Hide Instagram content before its first visible render to prevent any flash of the feed. Detect unread DM state within 20 ms of reliable data becoming available to the extension. Live testing in Zen identified native GraphQL responses as the recommended startup detector and the numeric Messages navigation badge as the live detector. The native badge query arrived 5–127 ms ahead of the positive DOM badge in three tests. The badge led the tab title by 9 ms on message arrival and 3 ms on read.

Initial empty badges and plain titles are unreliable: unread pages briefly look identical to genuinely empty inboxes. GraphQL read-receipt comparison correctly identified zero and one unread in the sampled threads, but returned only 15 threads with further pages available. A reliable global initial-zero marker remains unverified. Use an event-driven, three-state detector (positive, confirmed zero, unknown); grant bounded temporary DM-only access for inconclusive results. Keep the home feed covered throughout detection, and never infer zero from an arbitrary delay.

See [AGENTS.md](AGENTS.md#live-unread-signal-test) for measurements and the exact observed response fields.

## Development

For local use, follow [INSTALL.md](INSTALL.md). The remaining authenticated acceptance controls are collected in [LIVE_TESTING.md](LIVE_TESTING.md) for a later session.

AntiScroll is an installable Firefox Manifest V2 extension. Separate top-level content scripts and user-origin stylesheets run at `document_start` on Instagram and YouTube. Permissions are limited to those host origins, passive response observation, local storage, alarms and browser navigation events. The stable Gecko ID is `antiscroll@local`.

The development implementation includes shared DM authorization and deadlines within each Firefox cookie store, guarded inbox and conversation routes, the timed typing challenge and a local settings page. Separate browser containers have independent authorization, and private-window authorization stays in memory. Switching Instagram accounts within the same cookie store has no verified detection marker yet. Unresolved initial unread status enters a single grace-length temporary DM session after three seconds of checking. Unknown status cannot renew that session after it expires. Shared media can open from exact links or from native conversation preview buttons that promptly open an individual media route and a new media viewer. The latter uses the observed Instagram click, route and modal sequence to lock access to that item and still needs authenticated verification. Viewers with no identifiable media route remain gated. The initial global zero marker and native outgoing confirmation within zero-unread conversations still require live validation. Incoming activity while the badge stays empty has no verified production signal yet.

When upgrading from the earlier shared-authorization development build, previous grants are revoked because they lack a cookie-store identity. Your friction settings are preserved.

### Load a temporary add-on in Zen

1. Open `about:debugging#/runtime/this-firefox` in Zen.
2. Choose **Load Temporary Add-on...** and select this repository's `manifest.json`.
3. After changing extension files, use **Reload** for AntiScroll on the same page. Reload the Instagram tab as well to run updated document-start scripts.

Temporary add-ons are for local development and are removed when the browser restarts. Load the temporary add-on, then open or reload a logged-in Instagram tab on either supported origin. The AntiScroll pause screen should appear before Instagram content. **Leave Instagram** navigates to a blank page. **Continue anyway** opens a local typing and waiting challenge when browsing is gated. Reload the add-on after extension edits, then reload Instagram to run updated document-start files.

The pause screen uses a black and peach palette and a smoothed cursor-following particle globe. Two to four subdued white lava-lamp bodies and their smaller companion drops drift over a black field, with randomized sizes, starting positions and paths on each page load. A shared SVG filter joins nearby drops into fluid silhouettes, with a final Gaussian blur that softens the liquid behind the globe and controls. The shapes animate through CSS transforms and stop when Instagram is revealed. The gate distinguishes unread checking, unread messages found while access is opening, and the paused state. The rotating shell has an evenly populated base, denser winding filaments, a sparse outer particle cloud and gently varying rotational speed. Its soft-edged WebGL dots use subpixel coverage to reduce shimmer. Slow cursor movement gently displaces nearby points; faster flicks produce stronger displacement and a damped return. Globe drawing is capped at 90 FPS and uses even display intervals where possible (90 FPS on 90 Hz, 60 FPS on 120 Hz, 72 FPS on 144 Hz). If refresh cadence is unstable for two measurement windows, the draw ceiling falls to 60 FPS with real-time spacing and recovers after three stable windows. Cursor motion follows each browser refresh callback. Sustained missed callbacks lower the globe's render resolution first, then its draw ceiling to 60 FPS if necessary. The antialiased 2D fallback has a 30 FPS ceiling. The typing challenge uses a center-anchored single-line tape, an underline caret, locally bundled Montserrat, live accuracy and word progress, and a reactive QWERTY keyboard. The layout adapts to narrow and short split panes. Complete the words and wait for the countdown before selecting **Start browsing**.

The pause screen's interface draws on the motion of the [nothinzip portfolio](https://github.com/nothinzip/nothinzip.github.io). Its background fades in over 280 ms, the heading and status lift into place over 300 ms, and the corner wordmark fades in place. Actions enter with 60 ms and 120 ms staggered delays. The globe has a subtle one-second heartbeat and the challenge reveals over 340 ms. Buttons use translucent peach and rose-tinted glass with a soft backdrop blur, reflective gradient and steady squircle outline. A rim highlight follows the inverted cursor position across the page, with paired left and right actions mirroring each other across both axes. Hover and press ease the tint and edge highlight while keeping the button geometry fixed. These interface effects respect the browser's reduced-motion preference.

During grace, temporary DM access and full browsing, a small pie and digital timer show the remaining shared access window. The timer follows the original deadline across tabs and disappears when access ends. The typing tape's smooth scrolling, globe rotation, cursor easing, particle displacement and lava-lamp drift stay active even when the browser requests reduced motion.

### Build an unsigned local beta archive

From PowerShell in the repository, run `node scripts/package.mjs`. It verifies the manifest version and every local manifest/options-page reference, then creates `dist/AntiScroll-v<VERSION>-beta.zip`. The archive is allowlisted to production extension files; tests, temporary browser profiles, diagnostic probes, and repository documentation are not included. Run `node scripts/package.mjs --check` to perform the same checks without creating an archive. You can choose another archive location with `node scripts/package.mjs --out C:\path\to\AntiScroll-beta.zip`.

To try the archive locally, extract it to a folder, open `about:debugging#/runtime/this-firefox` in Zen, choose **Load Temporary Add-on...**, and select the extracted `manifest.json`. Temporary installation is unsigned and lasts only until Zen restarts. This workflow does not sign or submit the add-on.

This is a development beta. Initial global zero-unread readiness is not verified, so unknown status uses a bounded temporary DM-only fallback. Shared-media provenance and message activity resets still need live validation; see the limitations above and the acceptance checklist in [AGENTS.md](AGENTS.md). The synthetic Zen smoke test does not establish authenticated Instagram behavior.

Click **AntiScroll settings** in Zen's extensions menu or pinned toolbar to open settings in a tab. You can also open **Preferences** or **Options** for AntiScroll in `about:addons`. Configure per-site access durations, typing length, the daily allowance, adaptive friction, themes and usage statistics. Friction applies to new challenges. Usage statistics have a configurable 7-, 30- or 90-day retention period, with 90 days by default. Optional anonymous diagnostics are off by default and report detector/state timings in the extension console. Settings and authorization metadata stay local; AntiScroll does not transmit collected data. The manifest declares Firefox's `none` data-collection category.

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

