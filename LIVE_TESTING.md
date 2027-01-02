# Live testing in Zen

This checklist is for later, user-operated checks in a logged-in Zen session. Do a stage only when convenient; the stages can be split across days. Use one active Instagram test tab unless a step specifically calls for another account to send a message. Use the alternate account for controlled DMs and notifications. Do not include names, handles, message text, thread links, account IDs, screenshots of private content, or copied page markup in a report. The observer exports contain anonymous summaries; send those summaries and your short observations only.

## Temporary add-on workflow

1. In Zen, open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on...** and select the listed manifest in your AntiScroll checkout. The diagnostic observers collect local evidence; the root `manifest.json` is the actual AntiScroll add-on.
3. After loading or reloading an add-on, reload the Instagram test tab so its document-start observer runs. Keep the same single test tab through a stage where possible.
4. To open an observer's read-only log page, click its extension button in Zen's toolbar (or the Extensions menu). The button opens a new foreground diagnostic tab in the clicked window. If the toolbar is unavailable, open the observer's **Preferences** or **Options** in `about:addons`. Mark a control before doing it. Copy only the anonymous JSON or event lines shown there.
5. To stop an observer, return to `about:debugging`, choose **Remove** for that add-on, then reload Instagram. Removing an add-on stops future injections; reloading clears the observer already running in the current document. Temporary add-ons also disappear when Zen restarts.

If Zen hides an extension button, open the Extensions menu and use the observer's action there. Do not install these temporary manifests as permanent add-ons or package them into the beta.

## Stage 1: shared media behavior

**Enable:** `.live-media-diagnostic/manifest.json` only. Do not load AntiScroll, the Live Observer, or the Article Observer for this stage. This observes native Instagram behavior without gating it.

1. Load the manifest, reload the one Instagram tab, and open an already-read conversation.
2. Click a shared post preview. Wait for the viewer and route observations to settle.
3. Repeat with a carousel, then advance within that carousel and note whether the item stays in the same carousel. Perform the follow-up click within 90 seconds of opening the preview so it remains in the same observation session.
4. Repeat with a shared Reel. If the UI permits, advance to the next unrelated Reel within the same observation session and note what changed.
5. If available, repeat for an anchorless preview and for a viewer that opens without changing the URL. Do not infer identity from appearance alone; note whether the anonymous log reports an exact pre-click link or a matching opened route/resource.
6. After each media scenario, open the observer toolbar action and copy the displayed log with Ctrl+A, Ctrl+C. Label each copied excerpt with the media type. The media observer keeps its last 100 anonymous events and refreshes every second. In the excerpt, a `trusted-click` starts a numbered session. For a viewer that stays on the thread URL, a `follow-up-click` outside the original article can retain that session; report the actual visible result of that click.
7. The observer also checks fixed exact-media markers inside the preview, its enclosing conversation article and the clicked ancestry within that article. The `*CoverageComplete` flags indicate whether the bounded marker search completed. `matchesArticleMarkers` and `matchesClickedAncestryMarkers` report a match only for unambiguous evidence. A missing or truncated marker result is inconclusive. If you reload an updated observer for this control, reload Instagram again before clicking the preview.

Report which media types you tried, whether the route changed, whether the post/carousel/Reel viewer opened, and the anonymous log. Do not include the post, Reel, creator, or conversation identity. Remove the Media Observer and reload Instagram when finished.

### Stage 1 follow-up: native thread-query discovery

The live post, carousel and Reel controls found anchorless previews without an exact permalink or shortcode in the scanned conversation rows. The new observer collects anonymous native GraphQL operation categories so we can identify which requests may carry the thread's shared-media metadata. It observes requests passively, with no response inspection in this control.

1. Reload only `.live-media-diagnostic/manifest.json` in `about:debugging`, reload Instagram, and open the Media Observer toolbar action. Its page now has a separate **Native GraphQL operation summaries** section.
2. Reload a read conversation containing a shared preview, wait for the conversation to load, and copy the anonymous operation summaries before clicking the preview. Label this excerpt **Thread reload**.
3. Open that preview and wait, then copy the entire observer page. Close the viewer. Label the excerpt **Shared preview**.
4. Switch to a different read conversation containing shared media, let it load, and copy the operation summaries before opening the media. Repeat the click control. Label these excerpts **Thread switch** and **Second shared preview**.
5. Return to the native inbox and copy one final operation summary as a comparison. If a cached conversation or the browser provides no matching requests, report that observation.

Each native summary reports an application operation name in the known IGD namespace (or `other`/`unavailable`), route category, phase, count and times relative to the observer starting. The `first-seen-document` phase identifies the first eligible request seen for a document, and `same-document-route-kind-change` requires Firefox to report an inbox-to-thread or thread-to-inbox category change. Switching between two threads can remain `same-document`; use the before/after summaries from your marked controls. Neither phase alone proves exact pre-click media identity. A `dropped` count indicates that the bounded summary list was full. The observer reload resets both logs. Copy only the page's anonymous summaries; remove the observer and reload Instagram when finished.

## Stage 2: production gate and unread timing

**Enable:** the production add-on from root `manifest.json` and `.live-diagnostic/manifest.json` together. Do not load either media or article observer. The production extension enforces the gate; the Live Observer records anonymous unread/readiness observations.

1. Load both manifests from `about:debugging` and reload the Instagram tab. Use AntiScroll's **Preferences** from `about:addons` (or its Options entry) and turn on the local diagnostics checkbox only if you want the optional decision-timing lines. Diagnostics are off by default. They remain local in the extension console.
2. Open the Live Observer toolbar action. For each action below, select its label and click **Mark next control** before acting. Let the page settle before copying logs:
   - **Cold home load:** reload/open home while the account has no unread DM and any existing access window has expired. Note whether Instagram content stays covered and whether the result is blocked or uses the temporary DM-only fallback. Record whether an earlier temporary deadline was already exhausted before reloading. An empty initial badge is known to be inconclusive, so do not treat fallback as a failed zero test.
   - **Reload with unread DM:** with one unread DM established using the alternate account, mark then reload the Instagram page. Note when inbox access appears and whether any feed content flashed.
   - **Unread DM arrives:** navigate to the inbox or a conversation and wait for any existing temporary or grace window to expire, leaving the gate covering that document. Mark then have the alternate account send one controlled DM without reloading the tab. Note the native badge and whether the inbox or conversation became visible.
   - **Shared Reel with unread DMs:** while one or more unread DMs remain, open a shared Reel in a different, already-read conversation. Verify that its viewer opens and that the unread badge remains present. Close the viewer and repeat with a shared post. If the viewer permits advancing to a different item, verify that AntiScroll returns to the originating conversation. A direct media URL opened without the conversation click must stay gated. Report the visible behavior and whether the viewer changed the URL category, without sharing its identity.
   - **Read last unread DM:** mark then read the last unread DM. Note the badge transition and when the production state moves to grace or remains in a bounded fallback.
   - **Non-DM notification:** wait until the tab is gated with no unread DMs and no active grace, temporary or full-browsing window. Mark then cause a like/follow notification from the alternate account if available. Check that the gate stays up if the title shows a count while the DM badge remains empty.
3. To capture production decision timing, open `about:debugging#/runtime/this-firefox`, find **AntiScroll**, and click **Inspect**. In the extension's Console, filter for `AntiScroll unread`. Copy only those lines; they contain an observation kind/source, access mode, and `decisionMs`. Keep this separate from Live Observer timing and from first-frame observations. If the console is unavailable or you prefer not to enable diagnostics, skip it and report that timing was not collected.
4. Copy the Live Observer's JSON after each control using its **Copy JSON** button, or select the export box and Ctrl+C. This observer reports anonymous signal categories/counts, coverage, control labels, and relative timing. If `first-frame` reports `bodyPresent: false`, also check the first later `visibility` sample with a body and describe what you saw. A `timing-pair` with status `revealed-after-signal` reports the first matched same-document reveal for that positive badge interval in `signalToVisibleMs`. Keep `already-visible-before-signal`, `waiting-for-reveal`, `unknown-signal`, and `other-document` entries with their reported statuses. Send only the JSON export and a brief note of visible behavior.

Remove the Live Observer and reload the tab. Turn diagnostics back off in AntiScroll Preferences when timing is done, then remove the production add-on if you want to stop using the beta. Reload Instagram after removal.

## Stage 3: same-cookie-store account continuity

**Enable:** `.live-diagnostic/manifest.json` only. Remove the production add-on first and reload Instagram. This observer contains a research-only continuity classifier; it does not affect access decisions. Use one regular Zen cookie store and one active Instagram tab. Do this only if accounts A and B are already available to switch between in that session.

1. Load/reload the Live Observer and Instagram. Open its toolbar action and clear the log. Mark the appropriate cold home or unread reload control, establish account A with a reload, and wait for the observer's companion response to settle. This is the anonymous baseline.
2. Select `Switch account A to B`, click **Mark next control**, switch accounts in Instagram, and wait for the companion response.
3. Select `Switch account B to A`, mark, switch back, and wait again.
4. Select `Reload same account A`, click **Mark next control**, reload the same account A as a negative control and let the response settle.
5. Copy the JSON export. It should contain only categories such as baseline/same/different/missing/stale and relative timing, not account names or identifiers. Report if switching was not possible or a response did not arrive; do not include login details.

Remove the Live Observer and reload Instagram when finished.

## Stage 4: message activity evidence

**Enable:** the production add-on from the root `manifest.json` only, with any observers removed. Reload the Instagram tab before testing the send and grace behavior below.

For the explicit message session, wait for the pause screen and click **I want to send a message**. Verify that the native inbox opens with a five-minute timer, the feed remains covered, and refreshing or switching tabs preserves the deadline. In a conversation, send a controlled text message using Enter and again using the Send button. Verify the timer resets to approximately 05:00 on each successful send. Compare failed/cancelled sends, typing without sending, viewing another thread, and scrolling older history. Also check locally supported attachment, reaction and newly initiated conversation layouts. Report only whether the timer changed and the anonymous timing, without message details.

With the production add-on still enabled, separately enter DM grace by reading a controlled final unread message. Wait a few seconds so a renewal is visible, then send a controlled text message in the same conversation while the badge remains empty. Verify that the grace timer returns to the configured duration in both same-cookie-store tabs, and that typing, failed sends and older-history scrolling do not renew it. Repeat with an incoming message in an open conversation when the badge stays at zero and record whether renewal occurs. The outgoing confirmation path is implemented and has synthetic coverage. Badge-less incoming activity still needs a reliable native signal.

**Enable:** `.live-article-diagnostic/manifest.json` only. Remove all other observers and the production add-on first, then reload Instagram. This observer is exploratory and does not grant access or change production behavior. Use one active Instagram test tab; its control marker applies observer-wide, so another open Instagram tab could receive the same label.

1. Load/reload the Article Observer, open a read conversation, then open the observer toolbar action.
2. Select **Baseline**, click **Mark control start**, and wait for the rows baseline.
3. Before each action, select its matching label and click **Mark control start**. Do one action, let events settle, then mark the next action. After an outgoing send or failed-send control, wait at least ten seconds so any later status candidate remains associated with that control.
   - **Successful outgoing message:** send one controlled test DM.
   - **Failed or cancelled outgoing message:** if safely reproducible, start then cancel/fail a send; do not manufacture a failure if it could send an unintended message.
   - **Incoming message while conversation is open** and **Incoming while badge stays zero:** have the alternate account send a controlled message; report whether the badge changed before reading it. Mark each separately if repeating.
   - **Typing without sending**; **Read receipt**; **Reaction or unsend**; **Scroll older history**; **Switch conversations**; **Reload**; and **Media** as available.
4. Copy displayed anonymous events after each control or small group of controls with Ctrl+A, Ctrl+C. The log has at most 150 recent events and attaches the control in effect when an event occurred, including its anonymous `controlSequence`. `documentTag` and `episode` distinguish anonymous document episodes. Group submit candidates by their document-local `intentId`. An initial fresh-row candidate may represent an optimistic message, and later acknowledgement or failure candidates can appear under the same intent ID within ten seconds. All such events are exploratory. Do not send or copy private message text.

The current evidence already shows that unseen tail rows/keys can appear during older-history loading, so row additions alone are not a valid activity signal. A positive badge followed by zero is useful detector evidence but does not establish an independent committed message marker. Report the event log and which controls were actually completed; production grace reset behavior remains unverified until the negative controls are distinguishable.

Remove the Article Observer and reload Instagram when finished.

## What to send back

For each completed stage, send:

- The stage and controls performed, in order.
- Whether the expected viewer, route, badge, gate, or notification behavior occurred.
- The observer's anonymous JSON/events, plus only the `AntiScroll unread` lines if you opted into production timing.
- Any skipped or ambiguous control (for example, an initial zero stayed unknown, a notification was unavailable, or the conversation changed documents).

Do not send account names, handles, message or post text, URLs, screenshots of private content, raw page/console dumps, or extension storage. If an export unexpectedly contains anything beyond the described anonymous fields, stop and send only a description of that issue.

## Focus expansion acceptance

Use a disposable Zen profile for synthetic controls and a separate authenticated test session for native checks. Keep messaging and intentional single-video access available throughout. Record only anonymous outcomes and elapsed times.

1. On Instagram and YouTube, choose a shorter browsing duration, complete the challenge, and confirm the explicit start action grants the chosen time. Compare two tabs in the same profile, reload, and check that the original deadline persists. Finish early from either tab and confirm both return to the gate. Repeat with natural expiry and with a YouTube allowance shorter than the usual choices.
2. With cooldown enabled, complete a recreational session and finish early. Check the next available time on both sites and in another container. Confirm a new recreational start is denied until the deadline, while DMs and intentionally selected videos work. Repeat through all tiers, then wait the configured idle interval after cooldown ends and check the first tier returns. Check cancellations, private windows, restarts and clock changes separately.
3. Check typing, quiet wait, guided breathing and planning with keyboard-only navigation and reduced motion. Verify cancellation remains available, requirements cannot be bypassed by clicking start early, and the selected mode and duration remain stable through settings changes during a challenge. Confirm explicit start is still required after completion.
4. For future finite scrolling, first establish native item identity and advancement evidence without collecting content. On Instagram compare distinct feed posts, a carousel within one post, Reels and unrelated next items. On YouTube compare ordinary selected videos with Shorts and subsequent Shorts. Check whether a stable item identifier survives lazy loading, virtualization, back/forward, reload and opening a new tab. Record only whether identity matched, changed or was inconclusive, plus route category and advancement type. Do not retain or share identifiers, URLs, titles, screenshots or page text.
5. Treat ambiguous identity as inconclusive. Once native signals are verified, test the configured batch boundary, explicit next-batch and finish actions, the original time deadline, and the absence of restrictions on DMs, shared media and intentionally selected videos. Finite scrolling requires separate implementation and native verification.
