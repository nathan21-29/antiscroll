# AntiScroll iOS proof of concept

This separate SwiftUI prototype tests whether iOS Screen Time can keep the official Instagram app shielded, temporarily unlock it for a message check or browsing override, and reapply the shield while Instagram is active. It uses simulated unread evidence and a default system shield. See [the feasibility report](FEASIBILITY.md) and [implementation roadmap](ROADMAP.md) for the proposed next phases.

## Build on a Mac

Requirements are a Mac with Xcode, XcodeGen, a development signing team with the Family Controls capability and a physical iPhone running iOS 17.4 or later. This target permits usage events to exclude prior activity. The app and its Device Activity monitor need the same App Group.

```sh
cd ios
swift test
xcodegen generate
open AntiScroll.xcodeproj
```

Install XcodeGen with `brew install xcodegen` if needed. The generated project is derived from `project.yml` and intentionally excluded from version control.

In Xcode, select your signing team under Signing & Capabilities for both `AntiScroll` and `AntiScrollMonitor`. Register the two bundle identifiers and shared App Group on that team if necessary. If the sample identifiers are unavailable, update both bundle identifiers and both app group entitlements in `project.yml`, plus the shared group constant in the Swift source, then regenerate. Select the attached iPhone and run the `AntiScroll` scheme.

## Physical-device test

1. Authorize individual Screen Time access when prompted, select only Instagram in the system picker, then enable the shield. Open Instagram and confirm iOS blocks it.
2. Return to AntiScroll manually. Exercise the simulated unknown and zero results and confirm the shield persists.
3. Simulate a positive unread result. Verify Instagram opens and the normal native inbox, conversations, feed and Reels are accessible. Return to the app to check the active grant when needed.
4. Keep Instagram active until the three-minute usage budget is exhausted. Record how long after the threshold the system shield appears. Repeat with the phone locked, AntiScroll backgrounded or terminated, and Instagram reopened after the wall-clock deadline. Record any delayed or missing re-lock.
5. Exercise deliberate browsing: complete the 30-second wait and 15-word challenge, explicitly start the five-minute grant, then verify re-locking. Repeat with a new grant after the previous one ends to check stale callbacks.
6. Use the manual re-shield control whenever needed to end a test. For cleanup, revoke Screen Time authorization in system Settings.

The principal technical question is whether the monitor can enforce short sessions reliably while the controller is suspended. The prototype backdates the start of its nonrepeating Device Activity schedule to meet Apple's 15-minute minimum interval, excludes earlier activity from the usage threshold, and uses the actual grant deadline as the interval end. Compare the OS threshold and interval callbacks with the persisted absolute deadline. The OS can delay callbacks until device use resumes. If monitoring fails or callbacks are delayed, record that result before proceeding to the web detector. Also test around midnight and with time-zone changes. Loss of access to the shared selection file can prevent the extension from recovering opaque app tokens until the controller can reconcile again.

The two usage budgets can be adjusted from the prototype screen for repeat tests. These controls are session-local. The wait and typing length use their default values, and production-grade typing friction and settings persistence can follow after Screen Time verification.

## Windows USB development experiment

This computer has Apple Devices, Ubuntu 24.04 in WSL 2, Swift 6.4.4, usbipd-win, usbmuxd, libimobiledevice-utils and xtool. WSL lets us run the Foundation-only Swift package tests and connect an iPhone for development tooling. An actual iOS build still needs Apple's SDK and a valid signing profile for AntiScroll and its extension.

From this checkout in Windows PowerShell:

```powershell
wsl -d Ubuntu-24.04 -- /home/nathan/.local/opt/swift-6.4.4/usr/bin/swift test --package-path /mnt/c/Users/Nathan/git/antiscroll/ios --scratch-path /tmp/antiscroll-ios-swift-tests
```

When the iPhone is available, unlock it, connect it by USB, open an Ubuntu terminal and follow [Microsoft's USB passthrough instructions](https://learn.microsoft.com/en-us/windows/wsl/connect-usb). Bind only the iPhone bus ID in an elevated PowerShell terminal, then attach it to WSL. Accept the device trust prompt if it appears and enable Developer Mode for development builds. `idevice_id -l` in Ubuntu checks whether the phone is reachable. Detach the USB device when finished so Apple Devices can access it again.

xtool can create an iOS SDK from an official Xcode archive and supports older-style app extensions. Its setup requires an authenticated Xcode download from Apple. The current xtool entitlement registry does not include Family Controls, so automatic provisioning for AntiScroll's core feature is not established. Use Apple's official signing process for the app and monitor, retaining both Family Controls and App Group entitlements. A correctly development-signed IPA built on a Mac can be installed on the connected iPhone with xtool; neither that installation nor the experimental Windows cross-build has been tested here. See [xtool prerequisites](https://xtool.sh/documentation/xtool/installation-linux/) and [its entitlement mapping](https://github.com/xtool-org/xtool/blob/main/Sources/XKit/Model/Entitlements/EntitlementTypes.swift).

## Verification status

The Foundation-only Swift package compiled in WSL, and all five XCTest methods passed. The Swift compiler also syntax-parsed the app and Screen Time source files. The Apple SDK is not installed yet, so iOS framework type checking, signing, the installation workflow, Screen Time authorization, shield behavior and exact callback timing require further verification. The web detector, Instagram login and native inbox handoff are later milestones.

References: [Family Controls capability](https://developer.apple.com/documentation/xcode/configuring-family-controls), [Family Controls distribution entitlement](https://developer.apple.com/documentation/familycontrols/requesting-the-family-controls-entitlement), [Device Activity](https://developer.apple.com/documentation/deviceactivity), [XcodeGen project specification](https://github.com/yonaskolb/XcodeGen/blob/master/Docs/ProjectSpec.md).
