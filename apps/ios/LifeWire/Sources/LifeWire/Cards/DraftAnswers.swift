import Foundation

/// A draft card's answers as its answer bar (`DraftAnswerBar`) draws them, picked by each option's role and marks,
/// never by its words: "Send to <name>" (the outgoing option), Later, "I'll handle it" (`role == take-over`, sending
/// nothing, `takesOver`) and, in •••, "No reply needed" (`role == no-reply`, sending nothing, whatever its minted id). A card
/// from a Life that marks neither keeps today's options: each other answer that sends nothing goes in •••.
public struct DraftAnswers: Sendable, Equatable {
    public let send: RequestForOwner.Option?
    public let takeOver: RequestForOwner.Option?
    public let closes: RequestForOwner.Option?
    /// The card's other one-tap answers that send nothing (today's "Don't send"), in its order.
    public let others: [RequestForOwner.Option]
    /// When a one-tap Later brings it back (its put-off option's `askAgainAt`, else the card's); nil: no Later, since
    /// Life names the return time and the phone never picks one (SHARED-RULES §11).
    public let laterAt: Date?
    /// Whether Later is offered: only with Life's return time.
    public var hasLater: Bool { laterAt != nil }
    /// The card carries a debt or a payment ("The debt stays owed." under its Drop).
    public let isDebt: Bool
    private let askAgainAt: Date?

    public init(options: [RequestForOwner.Option], askAgainAt: Date? = nil, isDebt: Bool = false) {
        // A put-off, by its role alone (`later` or `put-off`), whatever its id: the bar's own Later stands for it.
        let isPutOff: (RequestForOwner.Option) -> Bool = { $0.isPutOff }
        let send = options.first { $0.outgoing == true && $0.takes == nil }
        let takeOver = options.first { ($0.role == .takeOver || $0.takesOver == true) && $0.outgoing != true }
        // Life's "No reply needed", by its role alone: its id may be minted (`no-reply-2`) and its words are the asker's.
        let closes = options.first { $0.role == .noReply && $0.outgoing != true && $0.id != takeOver?.id }
        let picked = Set([send?.id, takeOver?.id, closes?.id].compactMap(\.self))
        (self.send, self.takeOver, self.closes) = (send, takeOver, closes)
        // "Not yet" waits for Life's return time like Later does: hidden until the wire names one.
        let isUnbackedNotYet: (RequestForOwner.Option) -> Bool = {
            $0.role == .notYet && ($0.askAgainAt ?? askAgainAt) == nil
        }
        others = options.filter {
            !picked.contains($0.id) && !isPutOff($0) && !isUnbackedNotYet($0) && $0.outgoing != true && $0.takes == nil
        }
        laterAt = options.first(where: \.isPutOff)?.askAgainAt ?? askAgainAt
        (self.askAgainAt, self.isDebt) = (askAgainAt, isDebt)
    }

    /// What an answer does, in one plain line from the wire alone (`option.closes`, its role, `askAgainAt`), the same
    /// line the card shows (`RequestForOwner.effect`); nil when the wire says nothing, never guessed from its words.
    public func effect(of option: RequestForOwner.Option, now: Date) -> String? {
        RequestForOwner.effect(
            of: option, isNoReply: option.id == closes?.id, isTakeOver: option.id == takeOver?.id,
            isDrop: option.id != closes?.id && (option.icon == .drop || option.closes?.action == .drop), isDebt: isDebt,
            askAgainAt: askAgainAt, now: now)
    }

    /// "Back <when>" under Later: Life's return time; nil with no Later.
    public func laterEffect(now: Date) -> String? {
        laterAt.map { "Back \($0.relativeDay(now: now, withTime: true))" }
    }

    /// The answer an option's tap gives, naming `cardVersion` on anything but a put-off.
    public static func answer(
        _ option: RequestForOwner.Option, ref: String, cardVersion: String
    ) -> AnswerRequest {
        AnswerRequest(ref: ref, options: [option.id], cardVersion: cardVersion)
    }
}
