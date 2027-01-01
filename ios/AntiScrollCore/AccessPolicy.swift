import Foundation

public enum UnreadStatus: String, Codable, Hashable, Sendable {
    case positive, zero, unknown
}

public struct AccessGrant: Codable, Equatable, Sendable {
    public enum Kind: String, Codable, Sendable {
        case messages, browsing
    }

    public let id: UUID
    public let kind: Kind
    public let issuedAt: Date
    public let deadline: Date
    public let usageBudgetSeconds: Int

    public init(kind: Kind, issuedAt: Date, usageBudgetSeconds: Int, id: UUID = UUID()) {
        self.id = id
        self.kind = kind
        self.issuedAt = issuedAt
        self.usageBudgetSeconds = usageBudgetSeconds
        self.deadline = issuedAt.addingTimeInterval(TimeInterval(usageBudgetSeconds))
    }

    public func isValid(at now: Date) -> Bool {
        AccessSettings.durationRange.contains(usageBudgetSeconds) &&
            issuedAt.timeIntervalSinceReferenceDate.isFinite &&
            deadline.timeIntervalSinceReferenceDate.isFinite &&
            now.timeIntervalSinceReferenceDate.isFinite &&
            deadline == issuedAt.addingTimeInterval(TimeInterval(usageBudgetSeconds)) &&
            now >= issuedAt && now < deadline
    }

    public func remainingSeconds(at now: Date) -> Int {
        guard isValid(at: now) else { return 0 }
        return Int(ceil(deadline.timeIntervalSince(now)))
    }
}

public enum AccessPolicy {
    public static func messageGrant(unread: UnreadStatus, settings: AccessSettings, at now: Date) -> AccessGrant? {
        guard unread == .positive else { return nil }
        let grant = AccessGrant(kind: .messages, issuedAt: now, usageBudgetSeconds: settings.normalized().messageBudgetSeconds)
        return grant.isValid(at: now) ? grant : nil
    }

    public static func browsingGrant(
        challenge: TypingChallenge,
        input: String,
        settings: AccessSettings,
        at now: Date
    ) -> AccessGrant? {
        let grant = AccessGrant(kind: .browsing, issuedAt: now, usageBudgetSeconds: settings.normalized().browsingBudgetSeconds)
        guard grant.isValid(at: now), challenge.consume(input: input, at: now) else { return nil }
        return grant
    }
}
