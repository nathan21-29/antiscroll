import Foundation

public struct AccessSettings: Codable, Equatable, Sendable {
    public static let durationRange = 1...3600
    public static let allowedWordCounts = [10, 15, 25, 50, 100]
    public static let defaults = AccessSettings()

    public var messageBudgetSeconds: Int
    public var overrideWaitSeconds: Int
    public var typingWordCount: Int
    public var browsingBudgetSeconds: Int

    public init(
        messageBudgetSeconds: Int = 180,
        overrideWaitSeconds: Int = 30,
        typingWordCount: Int = 15,
        browsingBudgetSeconds: Int = 300
    ) {
        self.messageBudgetSeconds = messageBudgetSeconds
        self.overrideWaitSeconds = overrideWaitSeconds
        self.typingWordCount = typingWordCount
        self.browsingBudgetSeconds = browsingBudgetSeconds
    }

    public func normalized() -> AccessSettings {
        AccessSettings(
            messageBudgetSeconds: Self.validDuration(messageBudgetSeconds, fallback: Self.defaults.messageBudgetSeconds),
            overrideWaitSeconds: Self.validDuration(overrideWaitSeconds, fallback: Self.defaults.overrideWaitSeconds),
            typingWordCount: Self.allowedWordCounts.contains(typingWordCount) ? typingWordCount : Self.defaults.typingWordCount,
            browsingBudgetSeconds: Self.validDuration(browsingBudgetSeconds, fallback: Self.defaults.browsingBudgetSeconds)
        )
    }

    private static func validDuration(_ value: Int, fallback: Int) -> Int {
        durationRange.contains(value) ? value : fallback
    }

    private enum CodingKeys: String, CodingKey {
        case messageBudgetSeconds, overrideWaitSeconds, typingWordCount, browsingBudgetSeconds
    }

    public init(from decoder: Decoder) throws {
        let values = try decoder.container(keyedBy: CodingKeys.self)
        self.init(
            messageBudgetSeconds: (try? values.decode(Int.self, forKey: .messageBudgetSeconds)) ?? Self.defaults.messageBudgetSeconds,
            overrideWaitSeconds: (try? values.decode(Int.self, forKey: .overrideWaitSeconds)) ?? Self.defaults.overrideWaitSeconds,
            typingWordCount: (try? values.decode(Int.self, forKey: .typingWordCount)) ?? Self.defaults.typingWordCount,
            browsingBudgetSeconds: (try? values.decode(Int.self, forKey: .browsingBudgetSeconds)) ?? Self.defaults.browsingBudgetSeconds
        )
        self = normalized()
    }
}
