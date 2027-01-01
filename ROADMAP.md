# AntiScroll roadmap

Updated January 1, 2027 · Firefox/Zen desktop beta.

**Next task:** Restore isolated Zen automation session startup and run `node tests/zen-smoke.mjs` against the latest beta, including the YouTube loopback fixture and shared-background/font assertions. Then perform logged-in and logged-out native YouTube route/player/suppression controls and native theme/dashboard visual checks. Reload the production extension for Instagram Stage 4 of [LIVE_TESTING.md](LIVE_TESTING.md), followed by the remaining release queue. The four desktop expansions passed a second-round QA iteration, 338 combined Node regressions and package verification. The January 1 appearance update passed all 323 main Node tests, isolated Edge visual-property checks and package verification. Native browser acceptance is still pending.

## Source of truth

- [ABOUT.md](ABOUT.md) — product behavior, defaults and UI.
- [AGENTS.md](AGENTS.md) — engineering constraints and native unread research.
- [LIVE_TESTING.md](LIVE_TESTING.md) — authenticated test procedures.
- [ROADMAP_HISTORY.md](ROADMAP_HISTORY.md) — previous implementation log, detailed specifications, measurements and acceptance matrices. Consult only for relevant historical context.
- [ios/ROADMAP.md](ios/ROADMAP.md) — separate iOS proof of concept and device-testing blockers.

## Current implementation

| Area | Status and key constraint |
| --- | --- |
| Manifest and early gate | Locally verified. MV2, Instagram-scoped document-start user CSS, fail-closed; preserve native DOM, draft and focus. |
| Unread detection | Locally verified; live positive and initialized zero observed. Initial global zero still unknown. |
| Shared authorization | Locally verified. Checking, blocked, unread, grace, temporary DM, explicit send and full access. Absolute deadlines scoped by cookie store; private grants memory-only. |
| DM navigation/media | Synthetic coverage passed. Exact-media provenance and anchorless individual-route viewer handling implemented; native variants pending. |
| Grace and activity | Last-read transition and outgoing known-zero grace renewal covered by synthetic Node checks. Native outgoing validation and a badge-less incoming marker remain pending. |
| Explicit message access | Five-minute DM_SEND grant, independent shared deadline. Trusted text submit + cleared composer + unique matching row beyond the surviving original tail, settled for 1 second without pending/failure markers. Salted transient fingerprint; anonymous confirmation only. Real composer, optimistic failures and attachment-only sends pending. |
| Override and settings | Locally verified. Wait and exact typing + explicit Start browsing; cancellation, paste prevention, all word counts and shared expiry. Settings affect new grants. |
| Pause UI | Locally verified. Montserrat, responsive typing tape/keyboard, shared pie timer, black/peach glass controls with diagonally mirrored rims, particle globe and white liquid background. |
| Diagnostics and packaging | Observer toolbar actions previously verified in isolated Zen; event-control attribution now has synthetic regressions. Original live-profile failure needs retest. Source-verified unsigned beta includes both licenses. |
| Theme framework | Implemented, Node verified. Four presets, custom palettes, storage-driven scoped tokens, live renderer updates, contrast checks and settings editor. Visual and physical rendering checks pending. |
| YouTube intentional viewing | Implemented, Node verified. Independent gate, search and exact-video grants, shared recreational allowance with isolated container authorization, absolute expiry. Native player and route acceptance pending. |
| Adaptive friction | Implemented, Node verified. Four configurable tiers, profile-wide serialized grant/count transaction, private ephemeral count and stale-challenge replacement. Live cross-site challenge controls pending. |
| Local usage dashboard | Implemented, Node verified. Foreground/playback measurement, explicit outcomes, configurable retention, optional statistics and clear history. Browser charts, focus and playback acceptance pending. |

### Previous browser-verified checkpoint (December 30)

- 243/243 Node tests; 26 production files in package check; syntax and whitespace checks passed.
- Full isolated Zen 1.28b smoke passed in normal and reduced motion. Synthetic badge-to-reveal 2.90/2.76 ms. Final pending/failure marker adjustment verified by unit tests after the browser run began.
- Beta ZIP rebuilt and verified against all source bytes and CRCs: 105,708 bytes, SHA-256 `12577c6fe3cddc0d34ae6ad97c8c58d3615dd0469a84c0c7a6de230db9190b5c`.
- Authenticated production latency and physical display performance remain unverified.

### Offline release hardening (December 31)

- Authenticated controls and physical display measurements are deferred until the user is available. Parallel offline reviews cover outgoing activity, authorization/deadlines, route/media enforcement, unread ordering, and packaging. Existing dirty-tree implementation is preserved.
- Outgoing confirmation now requires the original last conversation row to survive hydration and cancels ambiguous multiple matching rows. Focused send-activity tests passed (5/5); the native sender/acknowledgment and failure markers still require Stage 4.
- Navigation and route review passed 38/38 focused tests. Same-URL native viewer identity remains an authenticated blocker.
- The native-only unread lease now re-arms if a timer fires before its deadline. Detector/session tests passed 55/55. No authoritative initial zero was established.
- The existing outgoing confirmation candidate now renews grace while the shared DM state is confirmed zero and grace is still active. Unread access takes precedence over a simultaneous send timer, which is retained separately. A delayed explicit-send reply cannot redirect a newer full-browsing grant. Reject reliable observation times more than 200 ms ahead of the background clock, clamp smaller cross-context clock rounding, and revoke grants on rollback behind reliable evidence. State/authorization tests passed 50/50 and controller tests passed 18/18. Actual outgoing and badge-less incoming activity remain pending Stage 4; no incoming marker was added.
- Deferred Canvas fallback allocation after hidden WebGL context loss until the gate is visible again. Glow tests passed 28/28; physical display performance remains unmeasured.
- Shared challenge-record validation now rejects malformed records. Input events reject bulk paste/drop/yank/replacement even if `beforeinput` is missing. Focused challenge tests passed 18/18.
- Package includes the existing project license and the font license (27 allowlisted files). Windows .NET ZIP build verifies all extracted entry names and hashes against captured source bytes before publishing the local archive. Package checks passed 10/10 focused tests and a disposable ZIP build. Public-license notice/ownership and final compatibility/lint/reviewer checks are still pending.
- Live Observer now tags native/account results by the control at request start, drops results initiated before Clear, and provides an explicit same-account reload control. Article Observer tags delayed events by occurrence-time control sequence. All 26 targeted diagnostic tests passed; authenticated behavior remains pending.
- Added a disposable Zen fixture control for outgoing known-zero grace renewal across two tabs. Final combined Node regression passed 273/273 (258 main tests and 15 direct continuity/article observer tests), package check passed (27 files), syntax and whitespace checks passed. Isolated Zen attempts failed at WebSocket connection or `session.new` before assertions. A standalone disposable-profile raw WebSocket probe received HTTP 101, followed by Zen process exit `0xC0000005` (access violation) and connection reset; a local Node WebSocket echo worked. A delayed Zen startup retry also crashed, and the installed Firefox fallback did not open a BiDi listener. No harness workaround was applied. Browser acceptance is unverified this session and no normal browser profile was used.
- Rebuilt and source-hash verified `dist/AntiScroll-v0.1.0-beta.zip` (110,413 bytes, SHA-256 `f96b6bee55be3a782ea2785a0e4fc4ad872a6234f469e87299e8338b94912f55`). Independent ZIP inspection passed all entry CRCs and confirmed 27 forward-slash paths. The previous Mozilla lint was for an older archive; the linter is not available in this environment's executable path or npm cache.
- Checkpointed the repository in separate local commits for the iOS proof of concept, diagnostic observers, particle renderer, desktop extension and documentation. The downloaded `swiftly.tar.gz` toolchain installer is ignored and retained locally.

## Release queue

| Priority | Remaining work | Acceptance |
| --- | --- | --- |
| P0 | Explicit messaging and grace (Stage 4, then Stage 2) | Pause action opens inbox; successful send renews five minutes across tabs; failed/cancelled sends, typing and older history do not renew. Read last unread → grace; genuine incoming/outgoing while zero renews grace. Verify expiry. |
| P0 | Unread and gate (Stage 2) | Cold/warm loads, slow connection, no feed flash; positive, initial zero/unknown, and notification-only controls. One bounded fallback, no refresh renewal. Record native readiness separately from decision latency (target ≤20 ms). |
| P0 | Shared media (Stage 1) | Shared post, carousel and Reel, exact item identity, same-URL viewer and unrelated next-item restriction; back, reload, new tab and direct URLs. |
| P0 | Account isolation (Stage 3) | A→B→A within one cookie store, same-account reload negative control; ensure old grants cannot carry to another account. |
| P1 | Physical display performance | Measure frame presentation and tail pacing on user's display and modest iGPU where practical. White liquid SVG filter is expensive in headless Zen. |
| P2 | Public release | Finish authenticated acceptance, verify supported Firefox versions/license, privacy statement and reviewer instructions/test account; rebuild and lint final package. |

Use the temporary observers individually as directed in LIVE_TESTING.md. Native media discovery should collect anonymous operation names before narrowly allowlisting response shapes. Prior anchorless same-URL previews lacked reliable pre-click identity; unrelated Reel scroll was unavailable in the tested layout. Older-history scrolling generated new tail keys, so row identity alone cannot prove activity. Keep logs anonymous and never copy native message or account data.

### 2. Build the unread detector

- Startup: passively observe allowlisted native GraphQL operations, forward bytes unchanged, bound buffers, require Firefox document ID; publish anonymous classifications only. Badge query leads DOM by 5–127 ms but lacks own viewer ID; companion query provides it. Match receipt identity and validate timestamps. Partial zero (15 threads with further pages), muted/other-folder ambiguity and missing receipts remain inconclusive.
- Live: cache and observe numeric `a[href="/direct/inbox/"]` badge using textContent, reacquire on replacement; title is corroboration only. Accept positive immediately. Trust initialized same-link positive→zero; new document/route placeholders are unknown. Initialized DOM evidence outranks stale startup results.
- Initial global zero is unresolved. The inbox-only system-folder query did not establish coverage or an aggregate. Three seconds of checking leads to a **single** grace-length temporary DM window; unknown cannot renew it. Never infer zero from load, delay or plain title.
- Full architecture, privacy limits, measured controls and original acceptance requirements: [AGENTS.md](AGENTS.md#live-unread-signal-test) and [historical detector specification](ROADMAP_HISTORY.md#2-build-the-unread-detector).

### Performance and publishing notes

- Globe: 90 FPS ceiling (stable integer cadence), 60 FPS under sustained irregularity/pressure, 30 FPS Canvas fallback. Resolution-first degradation for missed refreshes; native-rate cursor smoothing. Preserve tail latency and 1% lows.
- Earlier simple-background fixture: ~60 FPS equivalent submissions, 16.68 ms p99 interval, 59.95 FPS 1% low; draw subsection 0.020 ms p95, whole callback ~0.100 ms p95. Final liquid effect headless samples ~10–20 FPS equivalent. GPU/display presentation and VRR unmeasured. Aim for ~10× headroom relative to fast Ryzen host; consider GPU liquid equivalent with user if physical cadence is insufficient.
- December 29 AMO review: older 25-file ZIP passed addons-linter with zero errors/warnings/notices. MV2 scope and local-only processing reviewed; explain transient receipt/identity processing and exact byte forwarding. Instagram terms applicability remains unresolved. No AMO submission or human review yet. See [review record](ROADMAP_HISTORY.md#mozilla-add-ons-publishing-readiness-review-december-29-2026).

## Desktop expansion (implemented; browser acceptance pending)

The user requested implementation of all four expansions while the remaining authenticated Instagram controls are pending. Keep the existing release queue open. Establish the theme foundation and shared friction interface while building the independent YouTube and dashboard surfaces. Preserve independent site grants, conservative migrations, minimal permissions, local data only and no private durable analytics. Reuse existing UI, challenge and deadlines where suitable.

### Expansion integration checkpoint (January 1)

- The normalized settings now include enabled YouTube, adaptive friction and optional local usage statistics, with a 300-second YouTube session, 1,800-second daily allowance, and four configurable nondecreasing friction floors. The existing Instagram base settings migrate independently. Theme records use a separate storage key.
- Manifest and package integration now include the isolated YouTube gate/authority, shared friction/theme/usage modules, dashboard, and expanded settings. Instagram and YouTube run separate top-level early content scripts with user-origin CSS, and recreational grants use a single serialized background friction ledger.
- Initial integrated Node run passed 267/267 tests. Additional authority, usage and theme tests plus the independent integration review are still in progress. The authenticated release queue and native YouTube route/player/suppression checks remain outstanding.
- Retried `node tests/zen-smoke.mjs` with a new disposable profile. Zen reported a BiDi listener but the WebSocket did not open; the run stopped before the extension install or assertions. This reproduces the December 31 environment startup blocker. The normal profile was untouched.
- Added a new disposable loopback YouTube smoke control covering first-frame gating, native search, trusted result selection, recommendation suppression, direct-link selection, navigation to unrelated media and document-only reload behavior. It adapts route and gate inspection only in the test copy. It has not run in Zen because of the BiDi startup blocker.
- Theme presets/editor, shared friction, usage accounting and dashboard have completed focused Node verification. The dashboard includes selectable 7/30/90-day retention, prunes immediately on reduction, excludes private usage, and distinguishes foreground/playback and elapsed policy budget. The YouTube authority now uses one regular-profile budget with independent container grants; a second container requires its own challenge and joins only the remaining interval of an already-active budget.
- Dedicated integration and surface reviews checked cross-site grant durability, stale challenges, cookie-store and private isolation, renderer token propagation, usage focus/visibility, policy snapshots and settings validation. Findings were returned to the implementing agents for fixes.
- Final combined Node regression passed 305/305 (290 main tests and 15 direct continuity/article diagnostic tests). Package reference check passed all 42 production files. Production JavaScript and smoke syntax checks and `git diff --check` passed. A second isolated Zen run against the final source again reported a BiDi listener but failed to open the WebSocket, before any browser assertion. No normal profile was touched.
- Rebuilt the source-verified unsigned beta `dist/AntiScroll-v0.1.0-beta.zip` (146,101 bytes, SHA-256 `1e90528a94a167a40dae8c300e570f8b679df6b843590bbd327c738c20be54e5`). Independent ZIP inspection verified 42 forward-slash entry names and all CRCs. Public release lint and authenticated/native-browser acceptance remain open.
- Intentional YouTube video selection is document-scoped, with a bounded exact-ID handoff from a trusted search-result click. Refresh requires explicit selection again. Native player identity uses available watch metadata and player/source replacement checks; this and the suppression selectors remain provisional until authenticated and logged-out Zen controls are run. Full recreational access currently stops at local midnight. A shared active allowance can be joined only through a fresh grant in another regular container.

### Expansion QA and iteration (January 1)

- Baseline regression on the existing expanded source passed 290/290 main Node tests. Parallel QA is underway for YouTube, adaptive friction and Instagram integration, themes, usage/dashboard, independent integration and isolated Zen recovery. Settings/package checks and final integration belong to the orchestrator. The native acceptance and release queue remain open.
- Settings QA fixed sparse/malformed friction-tier normalization, stale asynchronous policy responses, retention-field error clearing and default-tier reset feedback. Expanded settings/state regression passed 30/30, including stored settings migration, limits and asynchronous preview ordering. Package path validation passed 42 files.
- Isolated Zen recovery reproduced the BiDi WebSocket startup failure. A separate disposable-profile Marionette control opened its TCP listener and protocol greeting but reset on `WebDriver:NewSession`; Zen exited with Windows access violation `0xC0000005`. This indicates a browser session startup failure across two automation transports. No extension assertions or normal-profile activity occurred.
- Independent integration review passed 32/32 focused checks and identified YouTube player-event ownership and stale-player cleanup defects. Those findings were handed to the YouTube QA stream. Usage QA corrected sleep-gap overcount, startup retention pruning, clear-history failure reporting and missing policy limits; its first focused run passed 17/17. Adaptive-friction QA implemented monotonic wait enforcement and challenge-ID-scoped Instagram invalidation, with 77/77 existing focused checks passing before additional regression cases.
- Second-round cross-feature review found that same-scope challenges could survive another tab's override if its broadcast was delayed or missed, and stale settings tabs could overwrite privacy/access controls. Both authorities now invalidate peer challenges on successful grants, with ID-scoped UI invalidations and fresh monotonic waits. Settings now serialize changed-field updates in the background and preserve local drafts when other tabs update settings. Settings/state/manifest tests passed 40/40; Instagram authorization passed 41/41 and YouTube tests passed 12/12.
- YouTube fixes also distinguish the selected native player from secondary media events, clean up replaced player state, pause on authorization loss, and measure designated playback across wait/pause/end transitions. Intentional replay preserves the selected identity while next-item access remains restricted. Native ads, player replacement, suppression and replay controls remain provisional.
- Usage/dashboard fixes additionally prevent a renewed grant from counting an expired interval gap, prune idle history on local-day maintenance, preserve data when initial storage fails, and show durable clear failures. Its final focused regression passed 21/21.
- Theme QA fixed preset/contrast, editor keyboard/focus/draft updates, forced-color treatment and light countdown color scheme; 35/35 focused theme/glow checks passed. Serialized theme edits and pending-save behavior are being verified in the second round.
- An isolated non-Zen Edge loopback page with mock extension APIs rendered all seven settings sections, theme cards and the seeded dashboard. The final 375×700 check exercised custom name/color editing, invalid-hex save blocking, applying a custom palette through the actual theme handler, switching to Paper, rejecting and correcting an invalid friction tier, dashboard clear/cancel, empty and disabled states and no horizontal overflow. This is extension-owned DOM/UI evidence only; native Zen/Firefox WebExtension and authenticated site behavior are unverified. Temporary profiles and fixture files were cleaned up.
- Serialized theme updates now reject conflicting edits to the same custom palette and preserve simultaneous independent creations. The editor is inert during a pending save and retains its draft on failure; the new theme-background/editor regressions passed 11/11. The manifest/package include the restricted background theme handler (43 production files). A third independent review found no further actionable settings, theme or scope-invalidation defects.
- Combined main and diagnostic Node regression passed 338/338 (323 main, 15 direct continuity/article observer tests). JavaScript syntax, 43-file package reference validation and `git diff --check` passed. The successful run included the updated GraphQL background harness, which now supplies the newly registered runtime message listener.
- Rebuilt `dist/AntiScroll-v0.1.0-beta.zip` from the QA-updated source. Independent ZIP inspection matched all 43 source files byte-for-byte, checked entry names and CRCs, and confirmed 151,105 bytes with SHA-256 `b007a57cc81d96f05e498ba31710d7ac5bd26c43a10c15a80738640bbb58ccc1`.
- Final isolated `node tests/zen-smoke.mjs` retry against the QA-updated source still failed at `connectBiDi`: Zen advertised its loopback WebDriver endpoint but the WebSocket did not open, before extension installation or any fixture assertion. The disposable profile was used; the normal profile was untouched. Do not mark native acceptance complete until the startup blocker is resolved and the original checks run.
- Captured 13 real 1440×900 screenshots for the QA handoff using isolated Edge fixtures with production interface scripts, mock extension APIs and illustrative dashboard data. They cover the Instagram and YouTube pause/challenge surfaces, theme presets and custom controls, adaptive friction, YouTube settings and usage dashboard. Visual inspection identified two minor settings polish items for a future UI pass: tightly packed custom palette controls and generic duration help visible on the Theme pane. No production change was made during screenshot capture, and native Zen rendering remains pending.

### Theme framework

- January 1 appearance alignment: both site gates now use the shared bundled Montserrat loader and the original Instagram liquid-field and particle-globe implementation. YouTube applies theme colors to the background and stops the effect on reveal. Settings and dashboard use matching Montserrat weights and fallbacks.
- All 323 main Node tests passed after the appearance alignment, together with changed-script syntax and whitespace checks. An isolated Edge loopback fixture confirmed both gates load the bundled font, use the same heading weight and size, and render the same liquid backdrop colors, animation and globe dimensions even with YouTube's smaller native root font. It also verified challenge shading and stopping/restarting effects on reveal/reopen. The Zen smoke retry failed at the existing BiDi startup blocker before extension installation; its new visual assertions are pending. Neither test used the normal browser profile.
- Rebuilt and independently verified the 44-file unsigned beta, with all ZIP entry names, CRCs and source bytes matching. After removing surplus end-of-file blank lines before committing, the final archive size is 152,420 bytes and SHA-256 is `d7eeaf67eaf834ed6d0b13c85172a7e37ec7ddaf5c1f8478a1dbb7432a14926f`.

- Inventory theme-sensitive CSS, shadow UI, SVG gradients, Canvas and WebGL colors. Preserve current black/peach/white default and structural alpha/masks.
- Shared versioned roles, stable preset/custom IDs, bounded records, validated hex and defaults for missing roles. Scoped CSS tokens and resolved renderer palettes; safe first-frame fallback; no per-frame parsing.
- Original preset cards and custom palette editor with grouped colors, preview, save/cancel, duplicate/rename/delete/reset; contrast warnings and accessible defaults. Immediate storage-driven propagation without remounting challenge, resetting deadlines or changing native surfaces.
- Verify every component, live switching during access/challenge, restart/migration, invalid data, contrast, forced colors, small panes and rendering cost.
- [Detailed plan and acceptance](ROADMAP_HISTORY.md#future-milestone-4--extension-wide-theme-framework)

### YouTube intentional viewing

- First map home/search/watch/Shorts, links, playlists, live, fullscreen and SPA/player identity in Zen (logged in/out); identify stable suppression hooks before expanding permissions.
- Gate home; offer native search and explicit single-video selection, including incoming links. Bind grants to exact canonical video, preserve playback controls, suppress recommendations/Shorts/autoplay/next item; cover and pause when authorization ends. Unknown routes conservative. No inferred educational intent.
- Independent early gate and authorization for deliberate unrestricted browsing. Proposed five-minute session and 30-minute daily recreational allowance; bound deadline to remaining allowance, account elapsed grants once across tabs, rollover/restart safely. Decide whether opted-in recreational single-video sessions consume allowance.
- Settings and acceptance: no flash, native controls, exact-video transitions, budget/expiry across reloads, tabs, sleep/midnight, failures and profile isolation; rerun Instagram regressions.
- [Detailed plan and acceptance](ROADMAP_HISTORY.md#future-milestone-1--youtube-intentional-viewing)

### Adaptive friction

- Configurable shared daily regular-profile recreational override count (Instagram + YouTube), with proposed floors: 1st 15 words/30s, 2nd 25/60s, 3rd 50/120s, 4th+ 100/180s. Respect stronger base settings; private counter ephemeral. Exclude DM and intentional video grants.
- Snapshot effective requirements in challenge; increment only when successful explicit recreational grant is issued. Serialize durable count/grant, revalidate competing challenges and deduplicate; show next tier in settings.
- Verify all base lengths, custom schedule, disabled behavior, cancellation, duplicate/racing grants, persistence and calendar/clock changes.
- [Detailed plan and acceptance](ROADMAP_HISTORY.md#future-milestone-2--adaptive-friction)

### Local usage dashboard

- Aggregate daily messaging/shared media, intentional video, recreational browsing, explicit leave, cancel and completed overrides. Show today, seven-day and prior-week breakdowns, remaining allowance and next friction tier.
- Distinguish measured foreground use, playback and elapsed grant budget. One focused visible authorized interval across windows; reconcile route/mode, player, focus, expiry, sleep/restart and midnight; bounded checkpoints. Deduplicate explicit outcomes.
- Store only aggregate counts/dates/durations, proposed rolling 90-day retention, optional statistics and clear history. Preserve minimal enforcement counters; no URLs, titles, content, identities or private durable analytics.
- Accessible responsive local charts and snapshot API. Verify clock-injected totals, player/foreground transitions, no duplicates, privacy, retention and empty states.
- [Detailed plan and acceptance](ROADMAP_HISTORY.md#future-milestone-3--local-usage-dashboard)

## Verification and handoff

After each significant decision/change/test, update the relevant status or queue row and next task here. Record new findings and limitations briefly; retain detailed research in the appropriate referenced document.

- `node --test tests/*.test.mjs`
- `node tests/zen-smoke.mjs` (disposable profile, actual manifest plus loopback fixture; preserve normal profile)
- `node scripts/package.mjs --check`; rebuild beta on production changes and verify allowlisted source bytes.
- Check first-frame gate, route and deadline consistency, draft preservation, challenge correction/paste/wait/start, split layout, settings migrations and local privacy.
- Mark local and authenticated verification separately. Preserve the original acceptance matrix in [ROADMAP_HISTORY.md](ROADMAP_HISTORY.md#8-test-matrix-and-release-checkpoints).
