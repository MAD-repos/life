import Foundation

/// A draft card's answers as its answer bar (`DraftAnswerBar`) draws them, picked by each option's role and marks,
/// never by its words: "Send to <name>" (the outgoing option), Later, "I'll handle it" (`role == take-over`, sending
/// nothing, `takesOver`) and, in •••, "No reply needed" (`closesReply`, else `closes`, sending nothing). A card from a Life that marks neither keeps
/// today's options: each other answer that sends nothing goes in •••.
public struct DraftAnswers: Sendable, Equatable {
    public let send: RequestForOwner.Option?
    public let takeOver: RequestForOwner.Option?
    public let closes: RequestForOwner.Option?
    /// The card's other one-tap answers that send nothing (today's "Don't send"), in its order.
    public let others: [RequestForOwner.Option]
    /// Whether Later is offered: a draft always can be put off (its own put-off option or the wire's `later`).
    public let hasLater: Bool

    public init(options: [RequestForOwner.Option]) {
        let isPutOff: (RequestForOwner.Option) -> Bool = {
            $0.isPutOff || $0.id == OwnerRequestNotification.later || $0.id == "not-now"
        }
        let send = options.first { $0.outgoing == true && $0.takes == nil }
        let takeOver = options.first { ($0.role == .takeOver || $0.takesOver == true) && $0.outgoing != true }
        // Life's "No reply needed": its own mark, else (a wire that keeps only what it closes) an answer that closes
        // the reply with no send.
        let closes =
            options.first { $0.closesReply == true && $0.outgoing != true && $0.id != takeOver?.id }
            ?? options.first { $0.closes != nil && $0.outgoing != true && $0.id != takeOver?.id }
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
