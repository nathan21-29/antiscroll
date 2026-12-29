# Install AntiScroll in Zen Browser

AntiScroll is a local development beta for Zen Browser. The steps below load it as a temporary Firefox add-on. You do not need Node.js or a packaging tool for this installation.

## Load the folder directly

1. Open Zen Browser and enter `about:debugging#/runtime/this-firefox` in the address bar.
2. Select **This Firefox** if the page asks you to choose a section.
3. Click **Load Temporary Add-on...**.
4. In the file picker, open your AntiScroll checkout and select `manifest.json`.
5. Open Instagram in Zen, or reload an Instagram tab that is already open. AntiScroll starts at page load, so an already-open tab must be reloaded.

The add-on should now appear in the temporary extensions list. Instagram's first view is covered while AntiScroll checks DM status. A supported DM inbox or conversation can be used during DM access. Home, Explore, and general Reels browsing require the deliberate override.

## Optional: load the beta ZIP

If you have built the beta ZIP using `node scripts/package.mjs` from the repository root, extract the archive from `dist/` to a folder. Follow the same steps above and select the extracted folder's `manifest.json`.

The ZIP is an unsigned local beta archive. AntiScroll does not currently have a permanent signed release for installation from an add-on store.

## Change the settings

1. Click **AntiScroll settings** in Zen's extensions menu. You can pin AntiScroll to the toolbar for direct access.
2. Alternatively, open `about:addons`, find AntiScroll and choose **Options** or **Preferences**.
3. Set the DM grace period, override wait, browsing window, or typing challenge length, then save.

Defaults are a **3-minute DM grace period**, a **30-second override wait**, a **5-minute browsing window**, and **15 words** in the typing challenge. The allowed challenge lengths are **10, 15, 25, 50, or 100 words**. Duration settings accept whole seconds from 1 through 3,600.

## Try the gate and override

When the gate is shown, **Leave Instagram** navigates away to a blank page. To request browsing access, choose **Continue anyway**. The wait and typing challenge begin together. After both finish, choose **Start browsing** to begin the limited browsing window.

Refreshing or opening another tab does not restart an existing access window. When an access deadline ends, AntiScroll covers the current Instagram page again.

## Update or remove the temporary add-on

After changing files in the repository, return to `about:debugging#/runtime/this-firefox`, click **Reload** for AntiScroll, then reload each Instagram tab so its document-start scripts run again.

To stop using it now, click **Remove** for AntiScroll on the debugging page, then reload Instagram. Removing the add-on restores normal browsing. Temporary add-ons are also removed when Zen restarts, so load AntiScroll again from `manifest.json` after a restart if you want to keep using it.

## Current beta limitations

- Instagram does not expose a verified global initial-zero DM marker in the tested cases. If unread status stays unknown, AntiScroll provides one bounded DM-only fallback for the configured grace duration, then gates the page. This can mean an initially empty account is not blocked immediately.
- Media shared in DMs is currently allowed only when an exact media link can be verified inside a conversation message. Anchorless previews and viewers that keep the same URL remain gated pending live validation.
- Grace reset from message activity without a DM badge transition is not verified. Typing, failed sends, or incoming messages while unread count is zero must be checked against live Instagram behavior.
- Switching Instagram accounts within the same Zen cookie store has no verified detection marker. Separate Firefox cookie stores have separate AntiScroll access state.
- Authenticated Instagram acceptance is still pending for initial page visibility, notification-only behavior, shared-media variants, and live access timing. The local synthetic checks do not establish those production behaviors.
