import Darwin
import DeviceActivity
import FamilyControls
import Foundation
import ManagedSettings

struct StoredGrant: Codable {
    let grant: AccessGrant
    // Monitoring is registered before a pending grant becomes active.
    var monitoringRegistered: Bool
}

enum ScreenTimeStoreError: Error {
    case unavailableAppGroup
    case lockFailed
}

/// Screen Time's app and monitor extension are different processes. Use an
/// App Group file lock to serialize grant changes with shield changes.
struct ScreenTimeStore {
    static let groupIdentifier = "group.com.antiscroll.ios"
    static let activityPrefix = "antiscroll.grant."
    static let usageEvent = DeviceActivityEvent.Name("antiscroll.usage")

    let root: URL
    let shield = ManagedSettingsStore(named: .init("AntiScroll"))

    init() throws {
        guard let root = FileManager.default.containerURL(
            forSecurityApplicationGroupIdentifier: Self.groupIdentifier
        ) else {
            throw ScreenTimeStoreError.unavailableAppGroup
        }
        self.root = root
    }

    static func activity(for grant: AccessGrant) -> DeviceActivityName {
        DeviceActivityName(activityPrefix + grant.id.uuidString)
    }

    static func validSelection(_ selection: FamilyActivitySelection) -> Bool {
        selection.applicationTokens.count == 1 && selection.categoryTokens.isEmpty &&
            selection.webDomainTokens.isEmpty
    }

    func withLock<T>(_ operation: () throws -> T) throws -> T {
        let path = root.appendingPathComponent("screen-time.lock").path
        let descriptor = Darwin.open(path, O_CREAT | O_RDWR, mode_t(0o600))
        guard descriptor >= 0 else { throw ScreenTimeStoreError.lockFailed }
        defer { Darwin.close(descriptor) }

        while flock(descriptor, LOCK_EX) != 0 {
            guard errno == EINTR else { throw ScreenTimeStoreError.lockFailed }
        }
        defer { flock(descriptor, LOCK_UN) }
        return try operation()
    }

    // These operations must be used within withLock. Keep selection and grant
    // separate so a corrupt grant cannot prevent recovering the shield tokens.
    func readSelection() throws -> FamilyActivitySelection {
        let url = root.appendingPathComponent("selection.json")
        guard FileManager.default.fileExists(atPath: url.path) else {
            return FamilyActivitySelection()
        }
        return try JSONDecoder().decode(FamilyActivitySelection.self, from: Data(contentsOf: url))
    }

    func saveSelection(_ selection: FamilyActivitySelection) throws {
        try write(selection, to: "selection.json")
    }

    func readGrant() throws -> StoredGrant? {
        let url = root.appendingPathComponent("grant.json")
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        return try JSONDecoder().decode(StoredGrant?.self, from: Data(contentsOf: url))
    }

    func saveGrant(_ record: StoredGrant?) throws {
        try write(record, to: "grant.json")
    }

    func applyShield(_ selection: FamilyActivitySelection) {
        let applications = selection.applicationTokens
        // Missing selection data is not authorization to remove an existing
        // shield. Only activating a registered grant may clear the shield.
        if !applications.isEmpty { shield.shield.applications = applications }
    }

    func clearShield() {
        shield.shield.applications = nil
    }

    private func write<T: Encodable>(_ value: T, to name: String) throws {
        let data = try JSONEncoder().encode(value)
        try data.write(to: root.appendingPathComponent(name), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }
}
