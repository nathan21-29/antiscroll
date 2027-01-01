# Install AntiScroll in Zen Browser

AntiScroll is a local development beta for Zen Browser. The steps below load it as a temporary Firefox add-on. You do not need Node.js or a packaging tool for this installation.

## Load the folder directly

1. Open Zen Browser and enter `about:debugging#/runtime/this-firefox` in the address bar.
2. Select **This Firefox** if the page asks you to choose a section.
3. Click **Load Temporary Add-on...**.
4. In the file picker, open your AntiScroll checkout and select `manifest.json`.
5. Open Instagram or YouTube in Zen, or reload an already-open tab on either site. AntiScroll starts at page load.

The add-on should now appear in the temporary extensions list. Instagram's first view is covered while AntiScroll checks DM status. A supported DM inbox or conversation can be used during DM access. Home, Explore, and general Reels browsing require the deliberate override.

## Optional: load the beta ZIP

If you have built the beta ZIP using `node scripts/package.mjs` from the repository root, extract the archive from `dist/` to a folder. Follow the same steps above and select the extracted folder's `manifest.json`.

The ZIP is an unsigned local beta archive. AntiScroll does not currently have a permanent signed release for installation from an add-on store. The archive includes the Apache 2.0 license and the bundled Montserrat font's SIL Open Font License.

## Change the settings

1. Click **AntiScroll settings** in Zen's extensions menu. You can pin AntiScroll to the toolbar for direct access.
2. Alternatively, open `about:addons`, find AntiScroll and choose **Options** or **Preferences**.
3. Configure the access durations, typing length, YouTube allowance, adaptive friction or optional usage statistics, then save. Theme presets and custom themes have their own immediate apply controls.

Defaults are a **3-minute DM grace period**, a **30-second override wait**, a **5-minute browsing window**, and **15 words** in the typing challenge. The allowed challenge lengths are **10, 15, 25, 50, or 100 words**. Duration settings accept whole seconds from 1 through 3,600.

YouTube uses a five-minute unrestricted browsing window and a separate 30-minute daily recreational allowance by default. Regular containers share that allowance while requiring independent access grants. Adaptive friction uses 15 words/30 seconds, 25/60, 50/120 and 100/180 as the floors for successive recreational overrides. Each schedule entry is configurable. Open the usage dashboard from **Usage and privacy** in settings to review local daily totals and clear optional statistics. Choose 7, 30 or 90 days of retention.

## Try the gate and override

When the gate is shown, **Leave Instagram** navigates away to a blank page. To request browsing access, choose **Continue anyway**. The wait and typing challenge begin together. After both finish, choose **Start browsing** to begin the limited browsing window.

Refreshing or opening another tab does not restart an existing access window. When an access deadline ends, AntiScroll covers the current Instagram page again.

On YouTube, use the pause screen's search box or **Watch this video** for a direct video link. Unrestricted browsing requires the timed typing challenge. The daily allowance is charged by elapsed unrestricted grant time. Intentional search and video selection are excluded from the allowance.

## Update or remove the temporary add-on

After changing files in the repository, return to `about:debugging#/runtime/this-firefox`, click **Reload** for AntiScroll, then reload each Instagram and YouTube tab so its document-start scripts run again.

To stop using it now, click **Remove** for AntiScroll on the debugging page, then reload Instagram. Removing the add-on restores normal browsing. Temporary add-ons are also removed when Zen restarts, so load AntiScroll again from `manifest.json` after a restart if you want to keep using it.

## Current beta limitations

- Instagram does not expose a verified global initial-zero DM marker in the tested cases. If unread status stays unknown, AntiScroll provides one bounded DM-only fallback for the configured grace duration, then gates the page. This can mean an initially empty account is not blocked immediately.
- Shared media can be opened from an exact conversation link or a native preview that opens an identifiable individual media route and viewer. Other viewers remain gated. Native variants still need live validation.
- Outgoing text sends can renew explicit message access or active known-zero grace after a unique matching new message appears. Live confirmation of successful/failed sends and attachments is pending. Incoming activity without a badge transition still needs a verified native signal.
- Switching Instagram accounts within the same Zen cookie store has no verified detection marker. Separate Firefox cookie stores have separate AntiScroll access state.
- Authenticated Instagram acceptance is still pending for initial page visibility, notification-only behavior, shared-media variants, and live access timing. The local synthetic checks do not establish those production behaviors.
- YouTube's current native player layouts, recommendation suppression, exact-video transitions and fullscreen behavior require live acceptance in Zen. Consult the roadmap for the expanded beta's verification status.

## Review and privacy notes

For a local review, load `manifest.json` as described above, then open Instagram in an existing logged-in session. AntiScroll does not supply an Instagram account. An initially empty inbox may receive one bounded DM-only window while unread status remains unknown. Use **Continue anyway** to verify that the wait, correctly typed words and **Start browsing** are all required. Use **I want to send a message** to open the inbox with a five-minute window. Test expiry in another Instagram tab and use **AntiScroll settings** to inspect the duration controls.

Host permissions cover Instagram and YouTube. The web request permissions allow passive observation of native Instagram GraphQL responses; original bytes are forwarded unchanged. The extension uses local storage for settings, authorization metadata, daily policy counters and optional aggregate usage history. Alarms and navigation events support deadline and route checks. Native receipt and viewer identifiers are processed transiently for unread classification. Message text used to confirm a send is compared locally and is not stored. AntiScroll does not send collected data to an external service. Optional anonymous timing diagnostics are off by default. Private-window authorization is held in memory and private usage is excluded from durable statistics.

The repository checks can be run without an Instagram account using `node --test tests/*.test.mjs` and `node scripts/package.mjs --check`. Firefox compatibility beyond the tested Zen environment and authenticated acceptance remain to be verified before a public release.
