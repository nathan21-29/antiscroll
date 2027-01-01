import Foundation

public final class TypingChallenge {
    public let words: [String]
    public let createdAt: Date
    public let waitDeadline: Date
    public private(set) var isFinished = false

    public var prompt: String { words.joined(separator: " ") }

    public init(settings: AccessSettings, at now: Date) {
        let settings = settings.normalized()
        words = Array(Self.wordPool.shuffled().prefix(settings.typingWordCount))
        createdAt = now
        waitDeadline = now.addingTimeInterval(TimeInterval(settings.overrideWaitSeconds))
    }

    public func matches(_ input: String) -> Bool {
        input == prompt
    }

    public func isReady(input: String, at now: Date) -> Bool {
        !isFinished &&
            createdAt.timeIntervalSinceReferenceDate.isFinite &&
            waitDeadline.timeIntervalSinceReferenceDate.isFinite &&
            now.timeIntervalSinceReferenceDate.isFinite &&
            now >= waitDeadline && matches(input)
    }

    public func cancel() {
        isFinished = true
    }

    func consume(input: String, at now: Date) -> Bool {
        guard isReady(input: input, at: now) else { return false }
        isFinished = true
        return true
    }

    // The same short common-word pool as the desktop challenge. Sampling
    // without replacement keeps all supported challenge lengths readable.
    private static let wordPool = """
        about above across again after against along always among animal
        answer around arrive away back base beach bear become before begin below
        best bird black blue body both bread bring brown build busy call calm came
        carry case catch cause change chair child city clear close cloud cold colour
        come common could count country cover cross day deep different direct door
        down draw dream drive early earth easy edge end enough equal even every
        example face fact fair fall family fast feel few field find fine fire first
        floor follow food form free fresh friend from front full game garden give
        glass good grand grass great green ground group grow half hand happy hard
        have head heard heart help here high hill hold home hope horse house human
        idea inside island keep kind know land large last late learn leave left
        less life light line list little live long look low main make many mark
        matter mean meet mind minute moon more morning move music near need never
        next night north note nothing number often once only open other our outside
        over own page paper part pass path peace place plain plant point power press
        pretty quick quiet rain read ready real rest rich right river road rock room
        round rule run safe same school sea second seed serve shape short show side
        simple since sing sleep slow small soft some song sound south space speak
        spring stand star start stay step still stone stop story strong study summer
        sun table take talk team tell than that their them then there these thing
        think those through time today together town tree true turn under until upon
        use very voice wait walk wall warm water way well west what when where which
        white whole wind window winter wish with word work world would write year
        young
        """.split(whereSeparator: \.isWhitespace).map(String.init)
}
