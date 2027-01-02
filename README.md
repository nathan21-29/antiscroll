<div align="center">
  <img src="assets/lock.svg" width="88" height="88" alt="AntiScroll logo">

  <h1>AntiScroll</h1>

  <p><strong>Make room for conversations.</strong></p>
  <p>A lightweight browser extension for Zen that helps you stay connected on Instagram and use YouTube intentionally.</p>
  <p><code>v0.1.0 beta</code> &middot; <code>Zen Browser</code> &middot; <code>Firefox WebExtension</code></p>
  <p><a href="#getting-started">Get started</a> &middot; <a href="#settings">Settings</a> &middot; <a href="ABOUT.md">About the project</a></p>
</div>

## Why AntiScroll?

Sometimes you open Instagram to reply to a friend and end up spending half an hour scrolling. AntiScroll introduces a moment to pause, keeps the native messaging experience available when you have unread DMs, and makes browsing a deliberate choice.

## Features

- **Messages first.** Open your inbox when unread DMs arrive and finish conversations during a configurable grace period.
- **DM-only access.** Keep the home feed, Explore and general Reels browsing gated while allowing supported posts and reels shared in conversations.
- **Start a conversation.** Choose **I want to send a message** on the pause screen for five minutes of DM-only access, renewed when an outgoing message is confirmed by the conversation UI.
- **Intentional browsing.** Complete your configured challenge and wait to unlock a limited full-access session.
- **A calm pause screen.** An interactive particle globe and softly animated white lava-lamp background create a moment to reconsider opening Instagram.
- **Shared access timers.** See the time remaining, with deadlines that follow you across tabs and survive refreshes.
- **Intentional YouTube viewing.** Search and open an individual video deliberately, with distracting discovery surfaces restricted during intentional viewing. Unrestricted sessions use a separate daily allowance.
- **Adaptive friction.** Repeated daily recreational overrides increase the required typing and wait across both sites. The schedule is configurable.
- **Planned browsing breaks.** Choose a session duration up to your configured maximum and finish a break early from its countdown.
- **Optional cooldowns and pauses.** Set escalating cooldowns between recreational sessions, or choose typing, quiet waiting, breathing guidance, or a deliberate session plan.
- **Personal appearance.** Choose a theme preset or customize the extension's palette without interrupting an active challenge.
- **Local usage dashboard.** Review aggregate foreground time, recreational attempts and outcomes, session lengths, repeat starts, policy limits and weekly trends. Collection is optional.
- **Local by design.** Settings, challenge validation and access state stay on your device. No external services or telemetry are required.

## How it works

| Situation | What happens |
| --- | --- |
| Unread DMs | Open Instagram's native inbox and conversations. |
| Last unread DM read | Begin a DM-only grace period. |
| No unread DMs | Show the pause screen once the detector confirms the inbox is empty. |
| Unread status unknown | Allow one bounded DM-only session while detection continues. |
| Want to send a message | Choose **I want to send a message** to open DMs for five minutes. Sending a message renews the timer. |
| Want to browse | Select a duration, choose **Continue anyway**, complete your configured challenge, then select **Start browsing**. |
| Finish a break | Select **Finish browsing** on the access countdown. An enabled cooldown applies after expiry or early finish. |
| Time runs out | Cover Instagram again in the current tab. |
| Open YouTube | Search, explicitly select a video or complete the unrestricted browsing challenge. |
| YouTube allowance exhausted | Intentional search and video selection remain available. |

## Getting started

AntiScroll is currently an unsigned development beta for Zen Browser.

For Chrome, see the [Manifest V3 port and installation instructions](chrome/README.md).

1. Download or clone this repository.
2. Open Zen and enter `about:debugging#/runtime/this-firefox` in the address bar.
3. Select **Load Temporary Add-on...** and choose the repository's `manifest.json`.
4. Open or refresh Instagram.

Temporary add-ons must be loaded again after restarting Zen. See the [installation guide](INSTALL.md) for detailed instructions, updating and removing the extension.

## Settings

Open **AntiScroll settings** from Zen's extensions menu to personalize the amount of friction.

| Setting | Default | Available values |
| --- | --- | --- |
| DM grace period | 3 minutes | 1–3,600 seconds |
| Override wait | 30 seconds | 1–3,600 seconds |
| Typing challenge | 15 words | 10, 15, 25, 50 or 100 words |
| Instagram browsing window | 5 minutes | 1–3,600 seconds |
| YouTube unrestricted window | 5 minutes | 1–3,600 seconds |
| YouTube daily allowance | 30 minutes | 1–86,400 seconds |
| Adaptive friction | Enabled | Four configurable tiers, or off |
| Browsing cooldown | Off | Three configurable tiers (5, 10, 20 minutes by default), 60-minute reset interval |
| Challenge style | Typing | Typing, quiet wait, breathing guidance, session planning |
| Alternative pause | 10 seconds | 6–3,600 seconds |
| Usage statistics | Enabled | On or off, clear history, 7/30/90-day retention |
| Theme | bliss+ | 21 presets across five collections (AntiScroll originals, code editors, keycap sets, earth & warmth, and aquatic), or custom |

The Theme pane includes nine Everyday Life palettes sampled from photographic color swatches. Earth & warmth includes Green Plum, Amber Toast, Strawberry Jam and Fig & Clay. Aquatic includes Moon Jelly, Blue Current, Violet Jelly, Glasswater and Deep Sea.

Choose **Import & export** at the bottom of the settings navigation to download or restore an `antiscroll-profile.yaml` file. The profile includes saved preferences, the selected theme and all custom palettes. Each palette contains named color roles such as `bg`, `text` and `accent` with quoted six-digit hex values (for example, `accent: "#f0d3c9"`). Use the downloaded file as a template for editing, keeping its version, complete settings and YAML block structure. Import replaces the existing settings and custom theme library after confirmation. Usage history, access grants and enforcement counters are excluded from the profile.

## Privacy

AntiScroll uses Instagram's existing session and observes native unread indicators locally. It does not store message contents, transmit collected data or require an external service. Optional anonymous timing diagnostics are disabled by default.

The extension uses Instagram- and YouTube-scoped host permissions and keeps access state separate across Firefox cookie stores. It stores only daily aggregate statistics when collection is enabled. Private-window authorization and friction counters are memory-only.

## Development

AntiScroll is written in plain JavaScript, CSS and HTML as a Firefox Manifest V2 WebExtension.

With Node.js installed, run the unit tests and validate the beta package:

```sh
node --test tests/*.test.mjs
node scripts/package.mjs --check
```

Run the isolated browser smoke test (requires Node.js 22+ and Zen):

```sh
node tests/zen-smoke.mjs
```

Build the unsigned beta ZIP:

```sh
node scripts/package.mjs
```

The archive is generated in `dist/`. The smoke test uses a disposable profile and leaves your normal Zen profile untouched.

## Project status

Earlier local beta builds passed synthetic Instagram fixtures in Zen. The expanded development beta adds YouTube, adaptive friction, a theme editor and a usage dashboard. See the roadmap for current regression results and remaining native-browser acceptance checks. Initial global zero-unread detection, real message activity resets, shared-media variants and account switching still require authenticated Instagram verification.

| Document | Contents |
| --- | --- |
| [ABOUT.md](ABOUT.md) | Detailed product behavior, design and technical background |
| [INSTALL.md](INSTALL.md) | Installation, configuration and beta limitations |
| [ROADMAP.md](ROADMAP.md) | Implementation progress and remaining work |
| [LIVE_TESTING.md](LIVE_TESTING.md) | Authenticated Instagram acceptance checks |
| [AGENTS.md](AGENTS.md) | Engineering guidance and detector research |

---

<div align="center">
  Built for more intentional Instagram use.
</div>
