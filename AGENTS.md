# AntiScroll development guide

## Goal and scope

Build an original, lightweight Firefox WebExtension for Zen Browser. Use the product behavior and adjustable defaults in [ABOUT.md](ABOUT.md) as the functional contract. Preserve Instagram's native DM experience. Prioritize responsiveness, privacy, and straightforward, maintainable code.

This repository starts with documentation only. Follow [ROADMAP.md](ROADMAP.md) for phased implementation, proposed architecture, acceptance checks and detailed technical hints. Select the simplest compatible implementation, preferably plain JavaScript, CSS and HTML with minimal dependencies. Avoid AI, external processing, unnecessary background work, or broad browser permissions. Keep all state and challenge validation local.

## Roadmap and session continuity

Treat [ROADMAP.md](ROADMAP.md) as the persistent implementation tracker and handoff record. Update it immediately after every significant implementation change, architectural decision, test result, discovery, or blocker, including during an incomplete session.

Record completed work and its verification status, current progress, decisions and rationale, outstanding problems or unverified assumptions, and the exact next actionable task. Keep the original product requirements, research findings and acceptance criteria intact; revise implementation guidance when new evidence warrants it. Never mark a milestone complete without verification.

At the start of each session, read README.md, ABOUT.md, AGENTS.md and ROADMAP.md, then inspect the actual repository state and resume from the recorded next task. Before ending a session, ensure the roadmap reflects the current repository and provides enough context for a fresh agent to continue without the previous conversation. Do not defer roadmap updates until the entire task is finished.

## Implementation approach

1. Create a Firefox-compatible extension manifest with Instagram-scoped permissions and an early `document_start` content script and CSS. Gate the site before any distracting content appears. Support Zen's normal extension installation workflow and document how to load and test the extension locally.
2. Use passive native GraphQL response observation for startup detection and the numeric DM badge in `a[href="/direct/inbox/"]` for ongoing detection, based on live testing below. Watch its subtree with a targeted `MutationObserver`; also observe the title as a corroborating signal and reacquire the link when Instagram replaces it during SPA navigation. Use the user's existing logged-in session without collecting credentials or persisting message content. Validate initial-zero readiness, notification-only events, and DOM variations before relying on them.
3. Model access as checking, blocked, DM-only, grace, temporary DM-only and full browsing states. Keep the access deadline in shared extension state and use absolute timestamps, browser alarms and reconciliation on tab activation, reload and startup to enforce it across tabs. New tabs and refreshes must not automatically restart access windows. At expiry, cover the current Instagram content and preserve any draft in the existing document where possible. If unread detection fails, grant a temporary DM-only window equal to the configured grace duration, keep checking in the background, and transition based on a reliable result. Confirmed empty, positive and unknown states should be handled distinctly.
4. Allow the native inbox and conversation routes in DM-only mode. Keep navigation to home, Explore, and general Reels gated, including SPA navigation and direct URLs. Permit a specific post or reel opened from the authorized DM, including its inline or native viewer and carousel. When advancing to unrelated media, return to the originating conversation. Validate how actual shared-media routes and overlays work. Public precedent: [Lighter Feed content script](https://github.com/yenuldasanayake/lighter-feed-1.0.1/blob/main/content.js#L101-L139). Use it as research for an original implementation.
5. Build a calm, accessible blocking screen with a leave action, Continue anyway button, countdown, and typing challenge. The override countdown and challenge begin on explicit Continue anyway. Generate a fresh challenge with the selected number of locally bundled common words. Show per-character or per-word feedback, allow keyboard correction, and verify the full sequence locally before unlocking. Prevent pasted text from trivially bypassing the typing challenge. Require both successful completion and elapsed wait, then an explicit action to start the browsing window. Use an original visual design inspired by intentional-access tools and typing trainers.
6. Provide settings for all three durations and the five allowed typing word counts. Store the settings locally; the proposed default typing length is 15 words. Validate settings and avoid introducing features outside the README scope.

## Engineering conventions

- Use Firefox Manifest V2, user-origin `document_start` CSS, and isolated content scripts for the current architecture. Introduce additional browser API permissions only when the implementing phase requires them.
- Keep the initial stylesheet fail-closed. The gate must hide native root children even if JavaScript has not mounted the UI yet. Preserve the underlying DOM and restore only inertness applied by AntiScroll.
- `globalThis.AntiScrollGate` is an isolated content-script visibility interface. The future controller must reconcile both authorization and route before calling `reveal()`. Call `cover(message)` immediately for expiry or disallowed routes. Revalidate on `pageshow` and after a replaced root. Never put an access decision solely in a DOM-visible attribute or use that attribute as proof of authorization.
- Use `textContent` when parsing native badge nodes hidden by the gate. Do not depend on effective visibility, generated class names, or layout geometry for unread detection.
- Prefer Node's built-in `node --test` for dependency-free checks. Any temporary probes for browser tests belong in an isolated test copy or profile; keep production permissions and scripts free of test bypasses and avoid recording account data.
- Keep startup observations tied to the originating native Firefox document ID. If the API does not provide that ID, skip GraphQL interception and continue with the DOM/unknown path. Only publish anonymous classifications, coverage and detector timing/routing metadata. Never log or retain bodies, receipt identifiers, account IDs or message/receipt timestamps. A document episode can reset on a route/root replacement or cached-page restore; initialized DOM evidence outranks delayed startup responses.
- Run `node tests/zen-smoke.mjs` for isolated Zen browser gate checks. It uses a throwaway profile and loopback fixture plus the actual production manifest install, and must leave the user's normal profile untouched. Distinguish synthetic first-frame evidence from timings measured against authenticated Instagram.

## Live unread signal test

Tested on December 27, 2026 in Zen Browser 1.28b with the user's authenticated Instagram desktop session and DMs sent from their alternate account. A temporary `document_start` diagnostic add-on and console `MutationObserver` recorded only unread counts, titles and timing, using `performance.now()`. Results below are individual observations, not a statistical latency guarantee.

### Observed signals

- Messages navigation link `a[href="/direct/inbox/"]`: its text was `MessagesMessages` with zero unread and `Messages1Messages` with one unread. The numeric badge is a descendant `span`. Query the link by its semantic destination and extract the numeric count without depending on generated CSS classes. Allow for count formats such as `9+` and localized labels. Reacquire the link if it is replaced.
- Tab title: `Instagram` or `Instagram · Messages` when zero, and `(1) Instagram` or `(1) Instagram · Messages` when one unread. Parse only a leading parenthesized count. This signal lagged the navigation badge in each observed transition.
- Inbox unread dot: matched the badge update times when the inbox was open. The tested dot had no `aria-label` or semantic unread role and used generated CSS classes. It is less suitable as the main detector and is limited to the rendered inbox.

### Measured timing

| Scenario | DM badge | Inbox dot | Tab title |
| --- | ---: | ---: | ---: |
| Live DM arrival, relative to first observed change | 0 ms | 0 ms | +9 ms |
| Live DM read, relative to first observed change | 0 ms | 0 ms | +3 ms |
| Inbox reload with unread, from navigation start | 1,717 ms | Not recorded | 1,722 ms |
| Home navigation with unread, from navigation start | 1,512 ms | Not available | 1,518 ms |
| Home reload with unread, from navigation start | 1,529 ms | Not available | 1,530 ms |

A local 5,000-iteration parsing microbenchmark reported 0 ms (below timer resolution) for the title, 1 ms for a cached navigation element, and 5 ms for a fresh DOM query each iteration. Individual observer samples rounded to 0 ms at the available timer resolution. The badge's earlier readiness matters more than this negligible parsing cost.

### Critical initial-load behavior

The initial plain title and empty badge are **not reliable evidence of zero unread**. On all three unread page loads, the Messages link appeared temporarily without a number before the correct count arrived. The false-zero intervals were 443 ms, 497 ms and 612 ms. During the unread inbox reload, `DOMContentLoaded` fired at 1,110 ms and `load` at 1,177 ms, both before the correct count. A real zero-unread control looked indistinguishable initially: the inbox badge appeared empty at 1,041 ms and the home badge at 1,018 ms, then stayed empty. A scan of home-page inline script key names found no explicit unread-DM count field.

Keep the page covered from the start. Accept a positive DM badge immediately. Once unread state is initialized, observe badge removal and message activity to update the grace window. For initial zero, require a complete authoritative count or a validated DM-specific readiness event that guarantees the native badge count has been committed. A zero read-receipt result covering only the first 15 threads is inconclusive. If no trustworthy readiness signal can be established, treat the status as unknown and use the configured temporary DM-only fallback with continued checking. Do not substitute a fixed short delay, ordinary `load` event, or a plain title for verified readiness. The specific reliable global initial-zero marker remains to be established during implementation.

### Native GraphQL startup test

A temporary Firefox MV2 diagnostic extension passively inspected responses on Instagram's own /api/graphql requests, forwarding original response bytes unchanged. It recorded sanitized field names, anonymous counts and relative timings only. No added request is needed for the observed queries.

| Scenario | Native badge-query response | Positive DOM badge | Response lead |
| --- | ---: | ---: | ---: |
| Unread startup A | 1,055 ms | 1,182 ms | 127 ms |
| Unread startup B | 998 ms | 1,116 ms | 118 ms |
| Unread startup C | 1,227 ms | 1,232 ms | 5 ms |

In four zero-unread runs the native badge query completed at approximately 1,456, 1,221, 949 and 1,459 ms. These are observed times from navigation, rather than fixed readiness thresholds.

- Operation name is supplied in the GraphQL request form field fb_api_req_friendly_name. IGDBadgeCountOffMsysQuery returned data.get_slide_mailbox_for_iris_subscription.threads_by_folder.edges[].node.as_ig_direct_thread with 15 threads, page_info.has_next_page=true, and thread fields marked_as_unread, last_activity_timestamp_ms, slide_read_receipts, is_muted and id. No usable explicit aggregate count or current viewer identity was found in that response.
- IGDChatTabsJewelOffMsysQuery returned the same thread slice plus viewer.interop_messaging_user_fbid, which matched each thread's own receipt participant_fbid. Other viewer IDs did not match the receipt identities.
- Candidate unread predicate: marked_as_unread === true OR last_activity_timestamp_ms > own slide_read_receipts[].watermark_timestamp_ms. Match the current viewer's interop messaging FBID, validate both timestamps and return unknown for incomplete evidence. The true incoming unread message had marked_as_unread=false, so the flag alone is insufficient.
- Positive control: companion response at 1,287 ms, all 15 own receipts matched, exactly one candidate unread, and DOM badge showed 1. Zero control after reading the test DM: companion response at 1,506 ms, all 15 matched, zero candidate unread, and DOM badge was empty. Muted threads, other folder semantics and group chats remain unverified.
- The companion query can arrive after the DOM badge. Use whichever validated positive signal arrives first. The 5–127 ms response lead above belongs to the badge query, which alone lacks the viewer identity required for the candidate predicate.
- A partial zero cannot establish global zero. Investigate the observed inbox-only useIGDSystemFolderUnreadThreadCountQuery operation or a native event that establishes the initialized badge count; neither was validated as a global zero signal. Do not invent coverage, rely on a load event, or sleep before declaring zero.
- The preferred architecture is a document-start gate, passive GraphQL readiness/positive detection, targeted DOM badge observation for subsequent live changes, and bounded temporary DM-only access for unknown results. The native response interceptor must always pass through original bytes, including parsing failures, keep buffers bounded, discard payloads, and never store message content or credentials. Verify Firefox permissions and compatibility in the target Zen version.

See [ROADMAP.md](ROADMAP.md#2-build-the-unread-detector) for implementation details and additional validation scenarios.

### Follow-up live controls (December 27, 2026)

The user supplied anonymous output from a temporary observer-only add-on, with test DMs sent from the alternate account. The observer used the production badge parser and passive stream adapter with a test-only additional operation allowlist. The normal production grant controller was not involved in these measurements.

- `useIGDSystemFolderUnreadThreadCountQuery` was observed ten times in five pairs. Within each pair one response exposed an empty `threads_by_folder.edges` array shape and one exposed thread rows with marked flags, timestamps, read receipts and mute flags. No recognized aggregate unread count or own-viewer identity was present in the sanitized summaries. Coverage was unresolved. Do not add this operation to the production classifier or treat its completion as authoritative zero on this evidence.
- Badge arrival led the title by 8 ms and 7 ms in two controls. On an unread reload, the anchor was empty at 587 ms and showed one unread at 1,659 ms, a 1,072 ms false-zero interval. A partial badge-query result had arrived at 1,003 ms.
- After reading the first DM, an empty badge was classified unknown, with the title clearing 4 ms later. The second control began on the direct inbox route and included a separate initialized thread document that observed positive-to-zero, again 4 ms before the title. This confirms the live same-initialization zero path while highlighting the ambiguity of new route/document placeholders.
- An authoritative initial global zero marker remains unverified. Keep the bounded unknown fallback. The separate integrated synthetic Zen regression measured 2 ms from badge mutation to reveal, while an actual production authenticated access-latency measurement remains pending.

## Verification

- In Zen, open Instagram with zero unread DMs. The first visible experience must be the gate, without a flash of the home feed, including on cold loads, reloads and slow connections.
- With unread DMs, enter the inbox automatically. Read the last message to start grace. Confirm that sending or receiving a message while the unread count is zero resets grace, and newly unread DMs suspend expiry until read. Verify expiry returns to the gate without closing the tab.
- Simulate unknown status and check temporary DM-only access, rechecking, and the configured deadline. Non-DM notifications must not grant message access once the detector can distinguish them.
- Open shared Reels, posts and carousels from DMs; block unrelated next-item scrolling, other navigation and direct URLs in DM-only mode. Test same-tab and new-tab navigation, refresh, browser back and SPA transitions.
- Check each typing option (10, 15, 25, 50, 100 words), errors, correction, cancellation, paste prevention, countdown and explicit start. Finishing one requirement early must not grant access. Full browsing expires at the configured deadline across tabs.
- Benchmark detection with `performance.now()` from the reliable unread signal to the access decision. Target 20 ms or less under normal load. Record end-to-end readiness separately, along with measured cold and warm loads and any missed targets. Prefer targeted `MutationObserver` callbacks and minimal synchronous work over broad polling.
- Verify switching between tabs, restart/resume, expiry of hidden tabs, and settings changes. Keep access enforcement consistent through partial failures.

## Useful technical references

- [Firefox response stream filtering](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/webRequest/filterResponseData)
- [WebExtension content scripts](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts)
- [Tab updates](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/tabs/onUpdated)
- [Browser alarms](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/alarms/create)
- [Navigation Timing](https://developer.mozilla.org/en-US/docs/Web/API/Performance_API/Navigation_timing)

The primary DOM selector and its relative signal timing were verified in the live session above. Repeat the checks against Instagram variants and browser conditions, particularly initial-zero readiness and notification-only behavior.

