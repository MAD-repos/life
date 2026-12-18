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
    /// Whether Later is offered: a draft always can be put off (its own put-off option or the wire's `later`).
    public let hasLater: Bool

    public init(options: [RequestForOwner.Option]) {
        // A put-off, by its role alone (`later` or `put-off`), whatever its id: the bar's own Later stands for it.
        let isPutOff: (RequestForOwner.Option) -> Bool = { $0.isPutOff }
        let send = options.first { $0.outgoing == true && $0.takes == nil }
        let takeOver = options.first { ($0.role == .takeOver || $0.takesOver == true) && $0.outgoing != true }
        // Life's "No reply needed", by its role alone: its id may be minted (`no-reply-2`) and its words are the asker's.
        let closes = options.first { $0.role == .noReply && $0.outgoing != true && $0.id != takeOver?.id }
        let picked = Set([send?.id, takeOver?.id, closes?.id].compactMap(\.self))
        (self.send, self.takeOver, self.closes) = (send, takeOver, closes)
        others = options.filter { !picked.contains($0.id) && !isPutOff($0) && $0.outgoing != true && $0.takes == nil }
        hasLater = true
    }

    /// The answer an option's tap gives, naming `cardVersion` on anything but a put-off.
    public static func answer(
        _ option: RequestForOwner.Option, ref: String, cardVersion: String
    ) -> AnswerRequest {
        AnswerRequest(ref: ref, options: [option.id], cardVersion: cardVersion)
    }
}
