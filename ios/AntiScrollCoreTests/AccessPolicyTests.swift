import Foundation
import XCTest
@testable import AntiScrollCore

final class AccessPolicyTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1_800_000_000)

    func testOnlyPositiveUnreadCanGrantMessageAccess() throws {
        let settings = AccessSettings.defaults
        XCTAssertNil(AccessPolicy.messageGrant(unread: .zero, settings: settings, at: now))
        XCTAssertNil(AccessPolicy.messageGrant(unread: .unknown, settings: settings, at: now))

        let grant = try XCTUnwrap(AccessPolicy.messageGrant(unread: .positive, settings: settings, at: now))
        XCTAssertEqual(grant.kind, .messages)
        XCTAssertEqual(grant.usageBudgetSeconds, 180)
        XCTAssertEqual(grant.deadline, now.addingTimeInterval(180))
        XCTAssertTrue(grant.isValid(at: now))
        XCTAssertTrue(grant.isValid(at: now.addingTimeInterval(179.9)))
        XCTAssertEqual(grant.remainingSeconds(at: now.addingTimeInterval(179.9)), 1)
        XCTAssertFalse(grant.isValid(at: grant.deadline))
        XCTAssertEqual(grant.remainingSeconds(at: grant.deadline), 0)
        XCTAssertFalse(grant.isValid(at: now.addingTimeInterval(-1)))
    }

    func testRoundTrippedGrantPreservesDeadlineAndRejectsInvalidData() throws {
        let grant = AccessGrant(kind: .browsing, issuedAt: now, usageBudgetSeconds: 300)
        let data = try JSONEncoder().encode(grant)
        let decoded = try JSONDecoder().decode(AccessGrant.self, from: data)
        XCTAssertEqual(decoded, grant)
        XCTAssertTrue(decoded.isValid(at: now.addingTimeInterval(60)))
        XCTAssertEqual(decoded.remainingSeconds(at: now.addingTimeInterval(60)), 240)

        var fields = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        fields["deadline"] = now.addingTimeInterval(301).timeIntervalSinceReferenceDate
        let alteredData = try JSONSerialization.data(withJSONObject: fields)
        let altered = try JSONDecoder().decode(AccessGrant.self, from: alteredData)
        XCTAssertFalse(altered.isValid(at: now))
        XCTAssertEqual(altered.remainingSeconds(at: now), 0)

        let invalid = AccessGrant(kind: .messages, issuedAt: now, usageBudgetSeconds: 3601)
        XCTAssertFalse(invalid.isValid(at: now))
    }

    func testBrowsingRequiresCorrectTextAndWaitAndConsumesChallengeOnce() throws {
        let settings = AccessSettings(overrideWaitSeconds: 6, browsingBudgetSeconds: 45)
        let challenge = TypingChallenge(settings: settings, at: now)
        let readyAt = now.addingTimeInterval(6)
        XCTAssertNil(AccessPolicy.browsingGrant(challenge: challenge, input: challenge.prompt, settings: settings, at: now))
        XCTAssertNil(AccessPolicy.browsingGrant(challenge: challenge, input: "mistyped", settings: settings, at: readyAt))
        XCTAssertFalse(challenge.matches("\(challenge.prompt) "))
        XCTAssertTrue(challenge.isReady(input: challenge.prompt, at: readyAt))

        let start = readyAt.addingTimeInterval(10)
        let grant = try XCTUnwrap(AccessPolicy.browsingGrant(challenge: challenge, input: challenge.prompt, settings: settings, at: start))
        XCTAssertEqual(grant.kind, .browsing)
        XCTAssertEqual(grant.issuedAt, start)
        XCTAssertEqual(grant.deadline, start.addingTimeInterval(45))
        XCTAssertEqual(grant.usageBudgetSeconds, 45)
        XCTAssertNil(AccessPolicy.browsingGrant(challenge: challenge, input: challenge.prompt, settings: settings, at: start))
    }

    func testEverySupportedWordCountAndCancellation() {
        for count in AccessSettings.allowedWordCounts {
            let settings = AccessSettings(typingWordCount: count)
            let challenge = TypingChallenge(settings: settings, at: now)
            XCTAssertEqual(challenge.words.count, count)
            XCTAssertEqual(Set(challenge.words).count, count)
            XCTAssertEqual(challenge.prompt.split(separator: " ").count, count)
            XCTAssertFalse(challenge.isReady(input: challenge.prompt, at: now))
            XCTAssertTrue(challenge.isReady(input: challenge.prompt, at: challenge.waitDeadline))
            challenge.cancel()
            XCTAssertNil(AccessPolicy.browsingGrant(challenge: challenge, input: challenge.prompt, settings: settings, at: challenge.waitDeadline))
        }
    }

    func testSettingsNormalizeIndependentlyAndRoundTrip() throws {
        let settings = AccessSettings(messageBudgetSeconds: 0, overrideWaitSeconds: 5, typingWordCount: 11, browsingBudgetSeconds: 3601)
        XCTAssertEqual(settings.normalized(), AccessSettings(overrideWaitSeconds: 5))

        let partial = Data(#"{"messageBudgetSeconds":60,"overrideWaitSeconds":"invalid","typingWordCount":100}"#.utf8)
        let decoded = try JSONDecoder().decode(AccessSettings.self, from: partial)
        XCTAssertEqual(decoded, AccessSettings(messageBudgetSeconds: 60, typingWordCount: 100))
        XCTAssertEqual(try JSONDecoder().decode(AccessSettings.self, from: JSONEncoder().encode(decoded)), decoded)
    }
}
