import DeviceActivity
import Foundation

final class AntiScrollMonitor: DeviceActivityMonitor {
    override func intervalDidStart(for activity: DeviceActivityName) {
        super.intervalDidStart(for: activity)
        reconcile(activity, ended: false)
    }

    override func intervalDidEnd(for activity: DeviceActivityName) {
        super.intervalDidEnd(for: activity)
        reconcile(activity, ended: true)
    }

    override func eventDidReachThreshold(_ event: DeviceActivityEvent.Name, activity: DeviceActivityName) {
        super.eventDidReachThreshold(event, activity: activity)
        guard event == ScreenTimeStore.usageEvent else { return }
        reconcile(activity, ended: true)
    }

    private func reconcile(_ activity: DeviceActivityName, ended: Bool) {
        guard activity.rawValue.hasPrefix(ScreenTimeStore.activityPrefix), let store = try? ScreenTimeStore() else {
            return
        }

        do {
            try store.withLock {
                let selection = try store.readSelection()
                // Corrupt grant data must restore the shield using the
                // separately persisted opaque application selection.
                let record: StoredGrant?
                do {
                    record = try store.readGrant()
                } catch {
                    store.applyShield(selection)
                    try store.saveGrant(nil)
                    return
                }
                guard let record else {
                    store.applyShield(selection)
                    return
                }
                let expired = !record.grant.isValid(at: Date())
                let matching = ScreenTimeStore.activity(for: record.grant) == activity
                guard expired || matching else {
                    return
                }
                guard expired || ended else { return }
                store.applyShield(selection)
                try store.saveGrant(nil)
            }
        } catch {
            // There is no safe way to reconstruct an opaque selection if App
            // Group data is unavailable. Foreground reconciliation will retry.
        }
    }
}
