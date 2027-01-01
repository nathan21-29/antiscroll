# AntiScroll for iOS — feasibility report

December 29, 2026. Documentation research and proposed design. No iPhone prototype has been tested.

## Conclusion

AntiScroll can plausibly use Instagram's web interface as a local unread-message detector, then lift an iOS Screen Time shield on the official Instagram app. This preserves the full native experience, including media shared through DMs. It also exposes the feed, Explore and Reels during an unlocked session. The Screen Time APIs control the entire app.

An on-demand, bounded native-app unlock is a worthwhile prototype. Fully automatic, reliable unread monitoring while AntiScroll is closed, and the desktop project's DM-only and last-message grace behavior, cannot be promised using the public iOS APIs. The other major obstacle to public distribution is authorization to access personal-account Instagram data.

## Proposed user flow

1. Install AntiScroll and the official Instagram app. Authorize Screen Time access and select Instagram in the system app picker.
2. Sign in once to Instagram's own site inside an embedded `WKWebView`. Let WebKit manage the persistent web session locally.
3. AntiScroll shields Instagram by default. Its shield offers Leave and Check for messages. Prefer Apple's `openParentalControlsApp` shield response on supporting iOS versions, with a manual transition on older versions.
4. AntiScroll performs a fresh foreground unread check. A confirmed positive result removes the shield for a bounded session. An inbox universal link can then hand off to native Instagram if supported by Instagram; otherwise the user opens Instagram normally.
5. Confirmed zero presents the existing deliberate override idea: a 30-second wait, 15-word typing challenge and explicit start action. Unknown status offers a retry or deliberate override. It cannot safely provide strictly DM-only fallback in the native app.
6. A Device Activity monitor extension re-applies the shield upon the session's usage threshold or scheduled expiry. Repeated checks and callbacks must reconcile a shared grant identifier and deadline, preventing stale events from lifting or extending restrictions.

## API feasibility

| Requirement | Assessment |
| --- | --- |
| Shield and unshield installed Instagram | Supported through Family Controls individual authorization and Managed Settings (iOS 16+). |
| Persistent local Instagram web session | Supported by WebKit; Instagram login, 2FA, persistence and mobile site behavior require testing. |
| Foreground web unread detection | Plausible with JavaScript observation of Instagram's own UI. No validated mobile initial-zero marker exists yet. |
| Instant background unlock on DM arrival | No reliable public mechanism for personal accounts. iOS background refresh is discretionary and cannot receive another app's notification payloads. |
| Launch native inbox | Potentially possible through a supported Instagram universal link. Exact destination and installed-app behavior require testing. |
| Block Reels inside native app | Unsupported by Screen Time's app-level shield. |
| Relaunch shield after three minutes of actual app use | Supported through `DeviceActivityEvent` thresholds; timing and repeated grants need on-device validation. |
| Exact three-minute elapsed-time grace from reading last DM | Unverified and fundamentally limited by inability to observe native read/sent events or guarantee background timing. |
| Local typing challenge and settings | Straightforward SwiftUI implementation. |

## Detector and privacy

Use the web session only to derive positive, confirmed zero or unknown. Never capture login form entries or retain DM bodies. Let WebKit manage its own cookies, keep classification local and validate that the web and native accounts correspond. Reauthentication or account mismatch invalidates the grant.

Desktop AntiScroll already observed transiently empty badges for 443–1,072 ms on unread startup. Its GraphQL receipt classifier also encountered partial thread pages. The mobile prototype must independently verify selectors and authoritative readiness. An empty badge, failed login or timeout is unknown. The desktop Firefox response-stream interception API does not carry over to a `WKWebView`; start with passive UI observation and assess any additional integration separately.

Apple provides `WKWebsiteDataStore` for persistent sessions and `WKUserScript` for page observation. Instagram's official messaging integration is intended for Professional accounts, including business and creator accounts. It is not a general consumer inbox API. For personal accounts, observing the web UI is technically plausible but depends on Meta's permission and changing website behavior.

## Background operation and re-locking

iOS may suspend AntiScroll as soon as the user switches to Instagram. A hidden web view cannot be relied on to track read receipts continuously. `BGAppRefreshTask` can provide opportunistic updates but the OS chooses the launch time, potentially hours later. Notification service extensions process notifications addressed to their own app, so Instagram's existing DM notifications cannot be used as a third-party wake signal.

Use fresh user-triggered checks as the primary flow. A three-minute **Instagram usage budget** is a practical substitute for the desktop grace period. `DeviceActivityEvent` measures time the app is frontmost and can invoke an extension at the threshold. Exclude prior usage when supported. A wall-clock expiry can be explored using an absolute shared deadline and `DeviceActivitySchedule` callbacks. Apple documents a minimum 15-minute monitoring interval and callbacks tied to device use, so an exact arbitrary short countdown must be tested before advertising it. Ordinary SwiftUI timers are insufficient once the app is suspended. Schedule/threshold registration failure should leave the shield in place.

With no fresh confirmed unread evidence, the next session requires a new check or the normal override. Because the shield cannot distinguish Instagram screens, granting unlimited access while one unread message remains is easily exploitable. A bounded grant is the proposed iOS product change.

## Distribution and platform risks

- Apple requires the Family Controls distribution entitlement for the main app and relevant extensions. Approval is separate from building a development prototype.
- Individual authorization is voluntary; users can revoke it or uninstall the controller.
- Instagram's terms restrict automated access without express permission, including logged-in access. A local passive detector minimizes data collection, but it does not itself establish permission. Apple's review guideline 5.2.2 also requires authorized access to third-party services. Resolve this before public distribution.
- The embedded web login and account/session synchronization must be tested. Avoid collecting credentials, using private Instagram endpoints or uploading session cookies to a server.

## Prototype acceptance plan

Use a physical iPhone and SwiftUI/Xcode. Before investing in the website detector, verify the official Screen Time APIs with a simulated unread state.

1. Select Instagram, shield it, open AntiScroll from the shield, grant short access, then apply the shield while the native app is active. Test tapping a normal DM notification while shielded.
2. Test three- and five-minute usage thresholds, repeated grants, stale callbacks, device sleep, backgrounding, app termination and reboot. Record observed re-lock timing.
3. With authorized Instagram access, verify embedded login and persistence, account matching, positive unread controls, zero, notification-only controls, groups, muted conversations and transient startup placeholders. Record detection latency without account identifiers or message content.
4. Verify inbox link handoff and native shared-media, calls and chat features. Confirm the actual feed exposure during an unlocked session.
5. Combine the local challenge and bounded access controller. Treat any unavailable detector or unsuccessful timer registration conservatively.

Proceed with an exploratory prototype if the user accepts checking at launch and a bounded full-native-app session. Full desktop parity and always-on DM detection remain unsupported product requirements for the proposed consumer-account design.

## Primary sources

- [Apple — individual authorization and shared Managed Settings stores](https://developer.apple.com/videos/play/wwdc2022/110336/)
- [Apple — Family Controls distribution entitlement](https://developer.apple.com/documentation/familycontrols/requesting-the-family-controls-entitlement)
- [Apple — shield action responses](https://developer.apple.com/documentation/managedsettings/shieldactionresponse)
- [Apple — WebKit persistent website data](https://developer.apple.com/documentation/webkit/wkwebsitedatastore)
- [Apple — WebKit user script injection](https://developer.apple.com/documentation/webkit/wkusercontentcontroller/adduserscript(_:))
- [Apple — app background strategies](https://developer.apple.com/documentation/backgroundtasks/choosing-background-strategies-for-your-app)
- [Apple — remote notification service extensions](https://developer.apple.com/documentation/usernotifications/unnotificationserviceextension)
- [Apple — Device Activity events](https://developer.apple.com/documentation/deviceactivity/deviceactivityevent)
- [Apple — minimum Device Activity schedule length](https://developer.apple.com/documentation/deviceactivity/deviceactivitycenter/monitoringerror/intervaltooshort)
- [Apple — Device Activity interval expiry](https://developer.apple.com/documentation/deviceactivity/deviceactivitymonitor/intervaldidend(for:))
- [Apple — universal links](https://developer.apple.com/documentation/xcode/allowing-apps-and-websites-to-link-to-your-content)
- [Meta — Instagram Messaging platform and Professional accounts](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog)
- [Instagram — Terms of Use](https://help.instagram.com/581066165581870)
- [Apple — App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/)
