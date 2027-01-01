import Combine
import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings

@MainActor
final class ScreenTimeController: ObservableObject {
    @Published var selection = FamilyActivitySelection()
    @Published private(set) var isAuthorized = false
    @Published private(set) var activeGrant: AccessGrant?
    @Published private(set) var statusMessage: String?

    private let center = DeviceActivityCenter()
    private var committedSelection = FamilyActivitySelection()

    init() {
        reconcile()
    }

    func requestAuthorization() async {
        do {
            try await AuthorizationCenter.shared.requestAuthorization(for: .individual)
            statusMessage = nil
        } catch {
            statusMessage = "Screen Time authorization was unavailable. Please try again."
        }
        reconcile()
    }

    func selectionDidChange() {
        guard selection != committedSelection else { return }
        guard isAuthorized, ScreenTimeStore.validSelection(selection) else {
            selection = committedSelection
            statusMessage = "Select only Instagram, with no categories or websites."
            return
        }

        do {
            let store = try ScreenTimeStore()
            try store.withLock {
                let previous = try store.readSelection()
                // Keep both selections shielded until the new one is durable.
                let tokens = previous.applicationTokens.union(selection.applicationTokens)
                store.shield.shield.applications = tokens
                try store.saveGrant(nil)
                try store.saveSelection(selection)
                store.applyShield(selection)
            }
            committedSelection = selection
            activeGrant = nil
            statusMessage = nil
            stopObsoleteActivities()
        } catch {
            selection = committedSelection
            failClosed("Couldn't save the app selection. Please try again.")
        }
    }

    func reconcile() {
        isAuthorized = AuthorizationCenter.shared.authorizationStatus == .approved
        do {
            let store = try ScreenTimeStore()
            let registered = center.activities
            try store.withLock {
                let savedSelection = try store.readSelection()
                // A system activity picker may still be presenting a local
                // draft when foreground reconciliation runs.
                if selection == committedSelection || committedSelection != savedSelection {
                    if selection != savedSelection { selection = savedSelection }
                }
                committedSelection = savedSelection

                guard isAuthorized else {
                    // Revoked authorizations invalidate the opaque selection tokens.
                    store.applyShield(savedSelection)
                    try store.saveGrant(nil)
                    if !savedSelection.applicationTokens.isEmpty {
                        let empty = FamilyActivitySelection()
                        try store.saveSelection(empty)
                        committedSelection = empty
                        selection = empty
                    }
                    activeGrant = nil
                    return
                }

                // Reconciliation never unshields an application. In case of an
                // interrupted transaction, a saved grant cannot lift a shield.
                if let record = try? store.readGrant(),
                   record.monitoringRegistered,
                   record.grant.isValid(at: Date()),
                   ScreenTimeStore.validSelection(savedSelection),
                   registered.contains(ScreenTimeStore.activity(for: record.grant)),
                   store.shield.shield.applications == nil {
                    activeGrant = record.grant
                } else {
                    store.applyShield(savedSelection)
                    try store.saveGrant(nil)
                    activeGrant = nil
                }
            }
            stopObsoleteActivities(keeping: activeGrant)
        } catch {
            failClosed("Couldn't restore Screen Time access. Please verify the app selection.")
        }
    }

    func lock() {
        do {
            let store = try ScreenTimeStore()
            try store.withLock {
                let savedSelection = try store.readSelection()
                store.applyShield(savedSelection)
                try store.saveGrant(nil)
            }
            activeGrant = nil
            statusMessage = nil
            stopObsoleteActivities()
        } catch {
            failClosed("Couldn't save the locked state. Please try again.")
        }
    }

    func grant(_ grant: AccessGrant) {
        reconcile()
        guard isAuthorized, ScreenTimeStore.validSelection(selection), grant.isValid(at: Date()) else {
            statusMessage = "Authorize Screen Time and select Instagram before starting a session."
            return
        }
        guard activeGrant == nil else {
            statusMessage = "A session is already running."
            return
        }

        let activity = ScreenTimeStore.activity(for: grant)
        do {
            let store = try ScreenTimeStore()
            let apps = try store.withLock {
                let savedSelection = try store.readSelection()
                guard ScreenTimeStore.validSelection(savedSelection) else {
                    throw GrantError.invalidSelection
                }
                store.applyShield(savedSelection)
                try store.saveGrant(StoredGrant(grant: grant, monitoringRegistered: false))
                return savedSelection.applicationTokens
            }

            let schedule = try makeSchedule(for: grant)
            let budget = grant.usageBudgetSeconds
            let threshold = DateComponents(hour: budget / 3600, minute: (budget % 3600) / 60, second: budget % 60)
            let event: DeviceActivityEvent
            if #available(iOS 17.4, *) {
                event = DeviceActivityEvent(applications: apps, threshold: threshold, includesPastActivity: false)
            } else {
                throw GrantError.unsupportedVersion
            }
            // Never call DeviceActivityCenter while holding the cross-process
            // lock. A monitoring callback can arrive during registration.
            try center.startMonitoring(activity, during: schedule, events: [ScreenTimeStore.usageEvent: event])
            guard center.activities.contains(activity) else { throw GrantError.monitorUnavailable }

            try store.withLock {
                guard var pending = try store.readGrant(), pending.grant.id == grant.id,
                      grant.isValid(at: Date()), AuthorizationCenter.shared.authorizationStatus == .approved else {
                    throw GrantError.expired
                }
                pending.monitoringRegistered = true
                try store.saveGrant(pending)
                store.clearShield()
                activeGrant = grant
            }
            statusMessage = nil
        } catch {
            // If registration, persistence, or activation failed, keep the
            // previous shield applied before stopping the failed activity.
            lock()
            statusMessage = "Couldn't register a timed Screen Time session. Confirm Instagram is shielded before retrying."
        }
    }

    private func makeSchedule(for grant: AccessGrant) throws -> DeviceActivitySchedule {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
        let components: Set<Calendar.Component> = [.year, .month, .day, .hour, .minute, .second, .calendar, .timeZone]
        // Apple requires a minimum 15-minute interval. Backdate the start of
        // short sessions and count only usage after registration; end at the
        // absolute deadline. Actual short-interval delivery needs a device test.
        let start = min(grant.issuedAt.addingTimeInterval(-1), grant.deadline.addingTimeInterval(-16 * 60))
        let schedule = DeviceActivitySchedule(
            intervalStart: calendar.dateComponents(components, from: start),
            intervalEnd: calendar.dateComponents(components, from: grant.deadline),
            repeats: false
        )
        guard let interval = schedule.nextInterval, interval.contains(Date()),
              abs(interval.end.timeIntervalSince(grant.deadline)) < 1.1 else {
            throw GrantError.monitorUnavailable
        }
        return schedule
    }

    private func stopObsoleteActivities(keeping grant: AccessGrant? = nil) {
        let keep = grant.map(ScreenTimeStore.activity(for:))
        let obsolete = center.activities.filter {
            $0.rawValue.hasPrefix(ScreenTimeStore.activityPrefix) && $0 != keep
        }
        if !obsolete.isEmpty { center.stopMonitoring(obsolete) }
    }

    private func failClosed(_ message: String) {
        // A saved selection may still be available in memory if the App Group
        // is temporarily inaccessible. Never clear the shield on errors.
        if !committedSelection.applicationTokens.isEmpty {
            let shield = ManagedSettingsStore(named: .init("AntiScroll"))
            shield.shield.applications = committedSelection.applicationTokens
        }
        activeGrant = nil
        statusMessage = message
    }

    private enum GrantError: Error {
        case invalidSelection, unsupportedVersion, monitorUnavailable, expired
    }
}
