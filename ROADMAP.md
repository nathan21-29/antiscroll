# AntiScroll implementation roadmap

This is the implementation guide for future CLI sessions. The README defines product behavior and AGENTS.md defines engineering constraints and measured evidence. The repository began with documentation only. Implement in phases, with each phase independently reviewable. Paths and function names below are suggestions.

## Implementation tracker

Last updated: December 27, 2026.

| Phase | Status | Verification |
| --- | --- | --- |
| 0. Baseline | Complete | Zen 1.28b (engine executable file version 162.0.2) reported by isolated headless WebDriver BiDi; actual unmodified MV2 manifest installed temporarily as `antiscroll@local`. Two manifest contract tests pass. |
| 1. Paint-safe gate | Implemented, synthetic Zen verification passed | Isolated slow-stream fixture passed first-frame CSS, body hidden/inert, focus isolation, reveal/re-cover, draft preservation, root replacement, reload and history back. Live authenticated Instagram paint/request verification remains open. |
| 2. Unread detector | Implemented, synthetic Zen verification passed | 44 detector tests and integrated loopback native stream/DOM checks passed. Initial global zero, real notification variants, and authenticated timing remain open. |
| 3. Shared authorization | Implemented, integration verification in progress | 12 pure transition/settings tests pass. Background/controller, deadlines and multi-tab synthetic tests in progress. |
| 4. Route restriction and media | Partial | 10 pure URL/provenance tests pass; route controller integration pending. Actual conversation media click/overlay provenance requires live validation. |
| 5. Message activity | Pending live evidence | Probe protocol defined; no verified zero-unread activity marker. |
| 6. Deliberate override | Implemented, integration verification in progress | Six pure and synthetic DOM challenge tests pass. Full grant and expiry integration pending. |
| 7. Settings/privacy | Implemented, integration review in progress | Options page and validated settings registered, VM checks pass. Cross-cutting review and browser verification pending. |
| 8. Acceptance/release | In progress | Full isolated Zen integration and authenticated scenario matrix remain outstanding. |

### Historical checkpoint (Phases 0–2)

- Added `manifest.json` using Firefox MV2, Gecko ID `antiscroll@local`, top-level Instagram HTTPS matches, and document-start CSS then JS. Chose `css_origin: user` so important gate rules take precedence over Instagram author styles. MDN confirms that static CSS is applied before the corresponding JS and Firefox supports user-origin injection. No extra API permissions are requested until needed.
- Added `content/styles.css` and `content/gate.js`. User-origin CSS covers the root and native children unless the exact `data-antiscroll-visible="true"` attribute is present. The gate is mounted as a direct child of the document root, outside the application body, with a shadow-isolated dialog and local dark/light styles. The native subtree remains mounted and hidden, allowing hydration. Inertness is applied reversibly to native root children; observers are limited to document/root child changes and the visibility attribute. The gate is reapplied on root/host replacement and pagehide for back-forward cache safety. The isolated `AntiScrollGate.cover(message)`, `.reveal()` and `.isCovered()` interface is a visibility layer for the later controller. There is currently no production grant path or challenge UI.
- `tests/manifest.test.mjs` checks the early top-level injection, user styles and Instagram-only scope using Node's built-in test runner. Both tests passed. Zen smoke harness investigation is ongoing.
- `node --check content/gate.js` passed. A separate code review confirmed the root-only observer, reversible inertness, and fail-closed initial CSS. README now describes the runnable but intentionally covered checkpoint and diagnostic commands.
- First isolated headless Zen launch reported a WebDriver BiDi listening address but failed to start tab subprocesses (Windows error -2147024809); the loopback socket was unavailable. The authorized isolated retry succeeded outside the process sandbox with `session.new`, `browsingContext.navigate`, `script.evaluate`, and `webExtension.install`. Zen identified itself as version 1.28b and installed the actual manifest. An automated slow fixture smoke test is being developed. No logged-in session was navigated or modified.
- Because the Phase 1 browser test is still in progress, Phase 2 pure parser and DOM observer work can proceed independently. Keep these detectors unwired from granting access until the gate and observation paths have been verified. The initial-zero limitation and bounded unknown fallback remain mandatory.
- Added `shared/unread.js` with the conservative pure GraphQL classifier. It requires own per-thread viewer identity, matching receipt and valid timestamp/flag fields; a validated unmuted positive is actionable. Sample coverage is recorded anonymously. Even a complete sampled folder with no positive remains unknown until global coverage is validated. Thirteen synthetic tests passed, including missing identity/receipt, muted, malformed, partial zero, error responses, duplicates and stateless response order.
- Added `shared/graphql.js` with an allowlisted passive stream adapter. It forwards each original array buffer, disconnects before JSON decoding, caps inspection at 512 KiB per response with at most eight concurrent filters, and retains no request bodies. Raw request-form extraction is bounded at 128 KiB. It requires a top-level Instagram document and Firefox `documentId` for safe response correlation; missing identity skips interception without affecting native requests. Nine synthetic adapter tests passed, including original byte equality, split UTF-8, malformed and oversized streams, filters and disconnect/error paths. Real Firefox stream behavior still needs verification. No production listener is registered or additional API permission requested yet.
- Added `shared/observation.js`, a pure per-document episode selection and sequencing helper. Positive DOM/zero after initialization takes precedence over delayed startup GraphQL, partial unknown cannot erase a native positive, stale native requests are ignored. Four synthetic ordering/session tests pass. It must be integrated into the content/background messaging path before Phase 2 can be marked complete.
- Added `content/detection.js`, an independent DOM observer and numeric/title parser. An initially empty badge is unknown, a numeric DM badge is positive, and empty is zero only after a positive on the same initialized link. The observer watches the cached link and its ancestor path, searches added nodes while the link is missing, and rechecks title/head/root replacement and pathname changes without polling. Six tests passed, including zero after initialization, anchor and route replacement. Native SPA changes with neither an observed mutation nor popstate need the Phase 4 history-state signal; localization and layout variants need live testing. The full Node suite currently has 34 passing tests (including two manifest tests).
- `tests/zen-smoke.mjs` exercises production manifest installation plus a separate loopback-only synthetic fixture extension in a fresh headless Zen profile using built-in WebDriver BiDi. First slow-stream run observed the shadow host about 52 ms after navigation and the delayed body hidden/inert. The initial test incorrectly expected a focus restoration before any pre-cover native focus existed; the corrected control explicitly focuses a draft during reveal and then covers/reveals. The corrected run passed initial cover at 43 ms from the navigation command, body hidden/inert at 1,227 ms with a 1,200 ms server delay, reveal/re-cover, focus isolation/restoration, draft retention, root replacement, reload, and history-back checks. A subsequent run observed the host at 42 ms before body arrival, and the body animation-frame sample at 1,234 ms had `visibility:hidden`, `opacity:0` and the gate present despite author inline important declarations attempting to show native content. The body was inert; shadow UI and the same lifecycle checks passed. These are fixture timings, not actual Instagram paint or network-readiness measurements. The normal Zen profile was untouched and the fixture artifacts were removed.
- Added `background.js` and `content/observation-session.js` to target GraphQL summaries to the originating Firefox document ID, validate messages, combine DOM and startup evidence, restart observation episodes on route/root change or back-forward restore, and expose the anonymous ordered current result for the Phase 3 controller. Eight session tests pass, including message validation, ordering, lifecycle, and `tabs.sendMessage` document targeting. No persistent data or access grants have been introduced.
- Registered the Phase 2 content/background scripts in `manifest.json`, with `webRequest` and `webRequestBlocking` for native response filtering under MV2. Existing Instagram host scope is unchanged. The production manifest installed in Zen; the first subsequent fixture run failed because the fixture copy inherited the new scripts without copying the corresponding files. Fixing that test-only copy is in progress; actual production manifest paths and order pass the expanded contract tests.
- Added adapter concurrency-cap test and DOM title-only notification, early root/head replacement and discovery regression tests. Full Node suite at this point passes 38 tests (36 detector and two manifest tests). No generic-title notification can establish a positive DM observation in these fixtures.
- After session integration and manifest registration, `node --test tests/*.test.mjs` passed all 46 tests. The source and tests remain dependency-free. README now describes the detector checkpoint, local loading, and the optional isolated Zen smoke command.
- README now explains local temporary installation and reload. Source paths are deliberately minimal and will grow with the phases.
- Historical live tests used the English desktop Stories/feed and Messages navigation layout in Zen 1.28b. The installed Zen version matches the tested version. No extra access to the user's authenticated browser profile has been needed.
- The running Zen instance is in use, and neither GeckoDriver nor a Playwright CLI is on PATH. Node 26 provides native WebSocket support for dependency-free Zen WebDriver BiDi testing in a separate temporary profile. Preserve the original profile and existing tabs.
- Authoritative initial global zero remains unresolved as documented in Phase 2. No unread detection or authorization will run in the initial gate checkpoint.

**Prior next task:** Correct the test-only fixture extension copy, verify production manifest install and detector DOM/native stream transitions, and implement the Phase 3 pure authorization/clocks. These tasks are now implemented as recorded below.

### Current implementation session

- Baseline rechecked: all 46 existing Node tests pass. The updated Zen loopback fixture installs the actual production manifest and exercises the production detector code with the test-only endpoint changed to loopback. A fresh BiDi-created tab was required for native requests to carry a valid tab ID; the initial headless tab returned -1. The integrated fixture passed DOM unknown/positive/zero/replacement and native partial-zero/positive delivery, preserving valid, split UTF-8 and malformed response bytes. Recorded gate host at 53 ms and hidden native first frame at 1,234 ms with a 1,200 ms server delay. The local DOM and native decision samples rounded to 0.00 ms. These are synthetic observations, and the live authenticated controls remain outstanding.
- Parallel work has started on pure authorization/settings transitions, route classification and exact-media provenance, and the original local typing challenge. The background will serialize shared authorization transitions and persist deadlines, with per-document sequences and foreground enforcement. Initial global zero remains unknown; a single bounded fallback will be used.
- Implemented and verified `shared/settings.js` and `shared/state.js` with 12 passing pure tests. Checking lasts up to three seconds, initial unknown gets one grace-length fallback anchored to the end of checking, deadlines remain absolute, and persisted positives require revalidation. Settings use whole seconds in the range 1–3,600 and apply to subsequent grants. FULL is independent of the latent DM state and has an immutable deadline. A detected clock rollback revokes the stored grant. `authorization.js` and `content/controller.js` are undergoing integration review for storage failure, startup restore, document handshake and SPA/root lifecycle ordering.
- Implemented `shared/routes.js` with 10 passing route/provenance tests. Exact canonical inbox/thread and individual media routes are distinguished from feed/general Reels/Explore/unknown routes. Media grants require a verified same-tab conversation click, exact media identity and current parent DM grant; no live DOM selector or overlay authorization is validated. The content route guard is being integrated with the history/navigation signal and fail-closed gate.
- Implemented the local challenge generator and gate-mounted UI (`shared/challenge.js`, `content/challenge.js`) and a settings options page (`options/`). Pending challenges are in memory, associated with their document, and only a correct exact sequence after the absolute wait permits an explicit start. Six pure/synthetic UI tests and options VM checks passed. Registered all production scripts and options with the additional `storage`, `alarms` and `webNavigation` permissions; the WebNavigation event listeners are restricted to Instagram hosts. All three manifest contract tests pass. Full isolated browser verification is in preparation.
- Phase 5 review found no validated stable evidence for genuine sends or incoming messages that never increment the badge. The existing startup thread timestamp and generic UI mutations do not establish activity. Leave this reset path pending live validation; positive-to-zero badge transitions continue to work through authorization.
- Live Phase 5 probe plan: select the native message history container manually in an active confirmed-zero conversation, baseline existing rows and candidate semantic attribute names, and record only anonymous mutation counts, marker stability/commit booleans and relative timings. Test successful outgoing (including media and acknowledgement), incoming while the conversation is open/hidden, failed or retried sends, typing, receipts, reactions, unsending, older history, virtualization, route/root/reload and multiple tabs. A committed fresh message marker must distinguish all controls. If a stable opaque ID is validated, use ephemeral session-salted digests for bounded in-memory cross-tab deduplication and never persist row IDs or digests. Until validated, no activity-reset observer is registered.
- During background integration review, a new regression test exposed that restoring persisted DM_UNREAD to CHECKING was not immediately saved; repeated restarts could renew checking. Corrective work is in progress along with storage failure, stale document and snapshot-race handling. The intermediate full run had 81 passing tests and this one expected failing regression.
- At the resumed checkpoint, the restart regression is fixed and the full Node suite passes all 110 tests. Background tests also cover stale cross-tab observations, retired documents, leaving Instagram when a foreign URL is unavailable, storage-write failure, and preventing a failed explicit FULL grant from taking effect on retry. Navigation tests cover route pre-cover, exact-media grants, expiry and recovery from a held same-URL viewer. Options tests exercise defaults, persistence, invalid inputs, accessible errors and storage failure. The challenge now requires trusted interaction and resists synthetic input, and its layout supports shorter viewports.
- A startup GraphQL positive that never receives corroborating DOM evidence has a three-second revalidation lease. On expiry its result becomes unknown, never zero. The observation-session tests verify expiration, delayed native responses and cancellation on a reliable badge. Background lease enforcement and controller lifecycle tests are being checked in the resumed session.
- The first integrated Zen launches after production registration installed the full manifest successfully and passed the Phase 2 loopback fixture (latest recorded host 72 ms, hidden body 1,253 ms, native decision 1 ms, DOM 0 ms). The second fixture, exercising shared authorization and the typing UI, was interrupted at the browser options-page check: Zen's BiDi endpoint did not allow evaluation of the extension page with the current test session privileges. The next run will isolate any test-only configuration in the disposable profile, and the options VM tests already verify the production settings code. No authenticated browser profile has been changed.

**Next actionable task:** Finish integration/lifecycle fixes and their regression tests, exercise the complete registered production script chain in an isolated Zen loopback fixture, then record the remaining authenticated Instagram controls for initial global zero, account/session changes, genuine message activity, shared media, notification variants and actual signal-to-access timing.

## 0. Establish the baseline

- Record the tested Firefox/Zen version, Instagram locale, and active layout. Use two accounts for reproducible unread transitions.
- Choose a minimal extension source layout, such as `manifest.json`, `background.js`, `content/gate.js`, `content/detection.js`, `content/navigation.js`, `content/challenge.js`, `content/styles.css`, `options/*`, `shared/state.js`, `shared/settings.js`, and `tests/*`.
- Start with a Firefox Manifest V2 implementation if supported by the target Zen build. The tested passive GraphQL interception used MV2. Assess MV3 only after confirming that the needed Firefox response-stream permissions and lifecycle behavior work in the target browser.
- Load through `about:debugging#/runtime/this-firefox` using Load Temporary Add-on and select the manifest. Reload after edits. Use the browser console for background logs and page console for content logs.
- Use plain JavaScript and CSS, a small bundled common-word list, and native WebExtension APIs. A simple local test runner may exercise pure state and parsing functions without a browser.
- Keep development probes disabled by default and keep captured user data out of the repository. Create synthetic fixtures matching observed response shapes.

Acceptance: a temporary extension loads in Zen, with diagnostic output limited to anonymous state transitions and timings.

## 1. Implement a paint-safe gate

The highest-priority UI invariant is that the user never views an unapproved feed.

- Register Instagram-scoped CSS and content scripts at `document_start` on every relevant top-level Instagram document. Begin covered by CSS from the manifest; ensure the initial rule works before body or application hydration exists.
- Prefer hiding the application content while allowing a small independently mounted extension gate to render. An opaque fixed layer alone can fail if Instagram paints before the layer is inserted. Test the initial stylesheet under throttled loads. Keep native HTML and hydration running in the background so unread requests can complete.
- Mount an accessible gate once the document root is available. Use an isolated Shadow DOM if appropriate to keep Instagram styles away from the gate. Give the gate a stable identifier, ensure keyboard focus and screen reader announcements, and protect against application root replacement.
- Separate the authorization decision from route visibility. Only reveal content after both the authorization state and route policy allow it. On DM-only authorization at a home URL, keep the gate active while moving to `/direct/inbox/`, then reveal the actual inbox.
- Cover immediately on forbidden navigation or expiry. Disable interactions behind the gate and ensure keyboard navigation cannot enter covered content. Preserve the existing page and composer draft when expiry occurs inside a conversation.
- For navigation to Instagram in a fresh tab, no active authorization should imply initial checking. Existing valid authorization may be restored only after session and route checks.

Acceptance: cold load, warm reload, direct home URL, back/forward and slow-connection tests show no feed frame before authorization; Instagram still initializes its normal requests.

## 2. Build the unread detector

### 2.1 Data model

Return an explicit result such as `{ kind: "positive" | "zero" | "unknown", count, source, observedAt, documentId }`. Counts may be nullable when only a positive observation is established. Maintain in-memory per-document readiness separately from current count. Use a fresh document identity on each load; reset on logout or account changes. Include monotonic observation sequencing to stop late messages from overriding newer evidence.

- Positive numeric DM badge is immediately actionable, even during hydration.
- Initial empty badge and plain title are unknown. Once a trustworthy native initialization signal exists, subsequent badge transitions can track the initialized UI state.
- A complete authoritative zero can authorize the blocked state; a partial sample of zero remains unknown, as does malformed, incomplete or unsupported data.
- Never use a fixed delay to conclude zero. A bounded timeout can transition checking to temporary DM access if the native signal never arrives.
- Use title only as supporting evidence. Parenthesized titles can reflect notifications other than DMs, so do not grant DM access solely on that basis.

### 2.2 Native GraphQL observation (startup)

Passively inspect responses Instagram already makes. Avoid adding unsolicited network requests, private API calls or extra inbox fetches as the initial strategy.

1. In the Firefox background, use `browser.webRequest` to identify requests to Instagram's observed GraphQL endpoint `/api/graphql`. In the tested request body the operation name is carried in `fb_api_req_friendly_name`. Filter only the narrow allowed operations. Request body representations can differ, so implement guarded extraction for form data and raw bytes; never log or retain credentials, cookies, query variables or full bodies.
2. Correlate the request ID with its tab and document session, then call `browser.webRequest.filterResponseData(requestId)` at the supported event stage. Verify the target Zen permission requirements (the experiment used host permission, webRequest and webRequestBlocking under MV2). A filter must always pass the original bytes through, including on decoder failure, cancellation and unrecognized schema. Set a small response buffer cap; if exceeded, stop inspecting and still forward the response. Never rewrite responses or block Instagram waiting for processing.
3. Decode only after the full relevant response has arrived, with streaming TextDecoder or equivalent as needed. Inspect the observed JSON paths defensively. Handle partial/multipart formats, failed responses and unexpected structures by returning unknown. Do not assume today’s schema will persist.
4. For `IGDBadgeCountOffMsysQuery`, the observed thread data was at `data.get_slide_mailbox_for_iris_subscription.threads_by_folder.edges[].node.as_ig_direct_thread`. The result included 15 threads and `page_info.has_next_page=true` even in the zero control. Each thread included `marked_as_unread`, `last_activity_timestamp_ms`, `slide_read_receipts`, `is_muted`, and `id`. It did not supply a usable viewer identifier or an explicit aggregate unread count in the observed shape.
5. Inspect the companion `IGDChatTabsJewelOffMsysQuery` for the same per-thread data plus each thread's observed `viewer.interop_messaging_user_fbid`. Normalize identifiers as strings; use this identity to locate the matching `slide_read_receipts[].participant_fbid`. Other viewer IDs did not match in the live experiment.
6. A candidate unread predicate, validated on the one-message positive and zero controls, is `marked_as_unread === true || Number(last_activity_timestamp_ms) > Number(ownReceipt.watermark_timestamp_ms)`. Explicitly validate timestamp presence and numeric finiteness; do not coerce null or empty strings to zero. If viewer/receipt/required fields are missing, that row is unknown. The explicit marked flag was false for the real incoming unread message, so it cannot be the only check. Test muting, group chats, outgoing messages, message requests and other activity types before broadening this predicate into an authoritative count.
7. An observed validated positive can provide early DM access. An all-zero set of 15 sampled threads with `has_next_page=true` cannot establish global zero. Never replace an existing positive state with a partial zero response. Prefer an explicit native aggregate or a verified application badge-initialization event that guarantees the application's displayed count is committed. If no such event exists, keep zero inconclusive and enter the fallback.
8. Investigate the native app's inbox-only `useIGDSystemFolderUnreadThreadCountQuery` as a possible aggregate or readiness signal. Its existence was observed, but its response schema and reliability were not validated. Also investigate a native committed DM badge state with a stable observable interface. Avoid depending on generated React internals unless there is no maintainable alternative, and never claim readiness without testing zero and positive controls. There is no verified global initial-zero marker yet.
9. Publish sanitized detector results via extension messaging. Do not transmit entire threads or receipt values across extension contexts. Dispose of request buffers immediately after summarization. Ignore results for expired navigation epochs or different accounts. Test response ordering when badge and companion query arrive in either sequence.

### 2.3 Targeted DOM observation (live)

- Locate `a[href="/direct/inbox/"]`; in the tested layout the text was MessagesMessages or Messages1Messages, and a descendant span held the number. Prefer numeric-only badge text within this navigation link and support values such as 9+. Avoid relying on localized labels or concatenated text matching.
- Observe the badge subtree using MutationObserver for childList and characterData. Watch the title as corroboration. Use a narrowly scoped structural observer or reconciliation on route changes to reacquire a replaced anchor.
- Treat disappearing links, detached elements and route replacement as unknown until reacquired. Distinguish an initialized badge dropping its number from a new document displaying a placeholder.
- Cache the current element and only parse relevant mutations. Avoid scanning all of Instagram on each mutation. Deduplicate repeated results.
- Record `performance.now()` at the first reliable observation and at the local decision; target <=20 ms under normal load. Measure network readiness separately. Compare startup response event to DOM event without requiring either one to precede the other.

Acceptance: fixtures and live runs demonstrate one unread positive, zero in a complete or verified initialized scope, false initial zero, partial zero, missing receipt, response ordering and unsupported layouts. If no reliable global initial-zero marker emerges, ship the explicit unknown fallback and document that limitation.

## 3. Implement shared authorization and clocks

Make the background the authority for granted access and challenge completion coordination. Keep per-tab route and document detection in content scripts. Implement pure state transitions first and verify them with synthetic clock inputs.

| State | Transition |
| --- | --- |
| CHECKING | Reliable positive moves to DM_UNREAD; confirmed initial zero moves to BLOCKED; unresolved status moves to TEMP_DM |
| DM_UNREAD | Last unread read moves to DM_GRACE with an absolute deadline; new unread stays in DM_UNREAD |
| DM_GRACE | Send or receive while zero resets grace; positive moves to DM_UNREAD; expiry moves to BLOCKED |
| TEMP_DM | Positive moves to DM_UNREAD; confirmed initial zero moves to BLOCKED unless a legitimate grace session has begun; unresolved deadline expiry moves to BLOCKED |
| BLOCKED | Positive moves to DM_UNREAD; Continue anyway starts a pending override challenge |
| Override challenge | Both wait and typed sequence complete, followed by explicit start, moves to FULL |
| FULL | Expiry returns to gate; reconcile unread status and legitimate DM authorization without silently extending browsing |

- Model authorization and current unread observation as separate fields. Keep pending challenge state separate too. Define precedence when a legitimate DM arrives during FULL or an override challenge; preserve the explicitly granted browsing deadline until it expires and avoid silently granting another full period.
- Use absolute wall-clock deadlines for access windows and persist necessary metadata in local storage. Reconcile them at tab activation, content handshake, browser startup and resume. Use browser alarms and local foreground timeouts so a suspended background or throttled tab cannot extend authorization. Alarms alone are not precise enough for display countdowns.
- Do not start a new temporary period for each tab, refresh or repeated unknown observation. Tie the fallback to a single shared episode and give it a stable deadline; after expiration, repeated unknown results must not loop back into access.
- Store no message bodies or conversation contents. Scope grants to the active account/session where feasible; invalidate on detected account changes. Persist only minimal settings and deadline/episode state. Make clock and storage interactions explicit.
- Use validated message schemas, tab IDs, session IDs and event versions. Serialize state mutations to prevent two tabs from racing to create or overwrite a deadline. Broadcast snapshots to open Instagram tabs; content scripts should enforce a local deadline even if a message is delayed.
- Specify settings-change semantics during implementation. A reasonable default is to apply durations on the next new grant, while permitting immediate enforcement of expired deadlines. Document the choice.

Acceptance: unread-to-grace, zero-activity resets, new unread, grace expiry, fallback expiry, refresh, multiple tabs, background restart, sleep and simultaneous events work without renewing deadlines accidentally.

## 4. Restrict navigation and shared media

- Parse URLs using URL. Explicitly classify Instagram main feed, Explore, Reels, inbox, threads, and individual media URLs. Treat unrecognized routes conservatively during DM-only access. Do not assume every page under /direct/ is safe without verifying.
- Detect SPA URL changes with supported navigation signals such as Firefox webNavigation.onHistoryStateUpdated if needed, plus popstate and DOM reconciliation; avoid intrusive page code unless necessary. Cover forbidden navigation before revealing content.
- Permit inbox and active thread UI in DM mode. Disable or hide distracting navigation targets where practical, retaining essential messaging controls.
- When the user explicitly opens a shared post or reel from within an authorized DM, create a short-lived per-tab media authorization for that exact media ID and originating thread. Capture the click at a trusted conversation message/link, validating the origin and destination. Inline viewer and same-post carousel are allowed.
- Do not authorize a media link copied from the feed, a typed media URL, unrelated next/previous Reel, recommended content, Explore or another media ID. Detect identity changes inside overlays and prevent unrelated navigation by closing the viewer or returning to the originating DM.
- Test real Instagram patterns before finalizing selectors. Some shared-media presentations may use an overlay without a URL change; identify the current media using stable links or semantic ownership and observe only the relevant viewer subtree. Do not grant blanket /reel/ or /p/ access.
- Support browser back, opening in new tabs, redirects, reloads and native conversation links. If safely proving provenance across a new tab is impossible, keep it gated until explicit override. Keep authorization duration bounded by the parent DM session.

Acceptance: origin shared media works, same item carousel works, unrelated infinite reel scrolling fails, and every alternate entry path obeys current authorization.

## 5. Detect meaningful message activity

- Inspect actual sent and received message UI transitions in the active conversation. Identify stable message IDs or verified semantic markers where available. Observe the narrow conversation container and baseline existing rows on mount, so hydration or scrolling older messages cannot imitate a new message.
- Sending should reset zero-unread grace only on successfully sent message evidence, not every keypress or click on Send. Incoming messages in a currently open conversation may never increase the badge; detect genuinely new incoming activity separately.
- Consider native response/event timestamps and IDs if they are already available in the observed app data; do not add interception of sensitive message payloads just for convenience. Prefer anonymous activity flags and deduplicate across DOM retries and tabs.
- While unread is positive, activity leaves DM_UNREAD intact. Once all unread are read, begin grace. During zero-unread grace, legitimate new activity resets it; unrelated UI updates, typing indicators, read receipts, scrolling, tab focus and generic notification count do not.
- Do not use unknown fallback as an unlimited access renewal mechanism; only confirmed legitimate activity follows the grace rule. Establish fresh evidence when a fallback session qualifies for a normal DM session.

Acceptance: successful send and incoming message reset grace; deleted/failed sends, typing, repaint, older history, and unrelated notifications do not.

## 6. Design and implement the gate and deliberate override

- Gate offers Leave and Continue anyway with concise explanatory text and keyboard-accessible controls. Leave uses a safe, predictable action such as navigating back when possible or closing the current tab through the background (verify behavior for pinned/last tabs).
- Clicking Continue anyway creates a challenge and records a fixed wait deadline using the configured duration. Use a locally bundled common-word list; sample 10, 15, 25, 50 or 100 words (default 15) using local randomness. Avoid network and AI dependencies.
- Render a Monkeytype-inspired text line with per-character correctness/current position, accessible feedback and an input that supports normal correction and whitespace without treating partial text as success. Define exact normalization and completion rules; make validation deterministic.
- Prevent trivial paste/drop bypass in the challenge input. Account for composition events and accessible keyboard use. A personal friction tool need not be designed as a hostile anti-cheat system; the goal is genuine deliberate effort.
- Timer and typing may proceed concurrently. Finishing one does not authorize browsing. Enable a distinct explicit start action only when both requirements are complete. Validate the timed challenge instance and completion before issuing a full-access grant; reject stale, cancelled and duplicate submissions.
- Cancellation invalidates the challenge. Refreshing or changing tabs must not produce a full-access grant from stale completion data. Repeated Continue anyway should never shorten the elapsed wait.
- Start the five-minute default FULL deadline only at explicit successful start, not on Continue anyway. Expiry immediately covers the active Instagram route.

Acceptance: all five word counts, incorrect input, correction, paste/drop, cancellation, independent timer and typing completion, exact start, multiple tabs and expiry work with keyboard interaction.

## 7. Settings, privacy and diagnostics

- Implement an options page with DM grace default 180 seconds, override wait default 30 seconds, typing count default 15 and FULL duration default 300 seconds. Validate finite positive duration values, choose sensible documented limits, and enumerate only supported word counts.
- Centralize defaults and settings validation. Handle missing, invalid and migrated settings from local storage; avoid unbounded values or accidental unit conversion.
- Keep extension permissions scoped to Instagram and the API requirements actually used. Avoid broad all-sites access, remote code, telemetry, persistent message data and external servers.
- Add an optional local diagnostics switch that reports detector source, enum state, anonymous count/coverage, timing and state transitions. Ensure logs contain no users, messages, URLs with private identifiers, cookies, GraphQL payloads or receipts.
- Verify performance using a throttled connection and normal usage. Track first paint, reliable observation, decision and gate visibility as separate metrics.
- Document how to load locally and report a selector/schema regression without sharing private account data.

Acceptance: settings survive restart, invalid input is handled, diagnostics are off by default and no sensitive data is retained.

## 8. Test matrix and release checkpoints

Run pure unit tests for parser edge cases, access transition and deadline logic, challenge validation and route classification. Use synthetic GraphQL fixtures for positive, zero, partial pages, missing identity, missing receipt, muted thread, wrong ID, malformed and out-of-order responses.

Use Zen and the alternate account for live acceptance. Record enough anonymous timing data to compare behavior.

| Scenario | Expected |
| --- | --- |
| Cold home load, unread | Feed remains covered; immediate DM-only once reliable positive arrives |
| Cold home load, zero | Confirmed complete zero shows gate; inconclusive status follows temporary inbox-only fallback |
| Initial plain title/empty placeholder then positive | No false zero or feed flash |
| Read last unread | Three-minute default grace starts |
| Receive/send during zero-unread grace | Grace resets only on genuine activity |
| New unread in grace | DM-unread access resumes |
| Notification outside DMs | No DM grant through generic title |
| Unknown never resolves | One bounded temporary period, then gate |
| Partial zero followed by positive | Never prematurely block or discard the positive |
| Native response failure, missing schema, logged out | Safe gate/unknown behavior and no broken Instagram response stream |
| Direct /reels, /explore and direct media URL | Gated without valid full grant or exact DM provenance |
| Share opens from DM | Authorized exact media with carousel, unrelated next item blocked |
| Back/forward, reload, SPA, another tab | Grants and deadlines preserved; feed never exposed |
| Browser sleep/restart | Absolute deadline reconciled |
| Challenge under/over timer, typo/paste, all counts | Correct eligibility and explicit full-access start |
| Full access expires | Gate in current tab |
| Detector latency | <=20 ms from reliable observation to decision under normal load; report measured misses |

### Delivery order

1. Installable skeleton and paint-safe gate.
2. Startup detector and live positive/zero/unknown handling with recorded evidence.
3. Shared access-state and deadline enforcement.
4. DM-only route and media provenance enforcement.
5. Message activity detection.
6. Typing challenge, timed override and settings.
7. End-to-end acceptance, privacy/performance review and user-facing installation instructions.

Each checkpoint should leave a runnable extension, report tests and unresolved Instagram-specific assumptions, and update the roadmap if new measurements change the recommendation. The initial-global-zero uncertainty must remain visible until independently verified.

## References

- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/filterResponseData
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/alarms
- https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webNavigation/onHistoryStateUpdated
- https://docs.zen-browser.app/user-manual/extensions
