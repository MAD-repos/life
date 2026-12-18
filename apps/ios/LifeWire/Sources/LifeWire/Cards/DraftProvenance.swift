import Foundation

/// Whose words a draft is, said once wherever it shows (plan 2026-12-18-unified-draft, decision 8): Life's, his own once
/// he edited it by hand, or Life's being redone because someone wrote since. Never two of them stacked.
public enum DraftProvenance: Sendable, Equatable {
    case lifeDrafted, ownWords, redrafting

    public init(isHandEdited: Bool, isRedrafting: Bool) {
        self = isRedrafting ? .redrafting : isHandEdited ? .ownWords : .lifeDrafted
    }

    /// The quiet line heading a draft drawn with no chat head: the chat page's ("Life drafted this") and the matter
    /// page's, which says "not sent" only while it is not.
    public func headerLine(onMatter: Bool, delivery: DraftDelivery) -> String {
        let words: String =
            switch self {
            case .redrafting: "Life is redrafting…"
            case .ownWords: "Your own words"
            case .lifeDrafted: onMatter ? "Life’s draft" : "Life drafted this"
            }
        return onMatter && self != .redrafting && delivery == .notSent ? words + " · not sent" : words
    }

    /// The note over a draft headed by its chat (the card, the notification), which names no provenance of its own.
    public var note: String? { self == .ownWords ? "Your own words" : nil }
}

extension RequestForOwner {
    /// He wrote its draft's words himself (`draft-edited`, or a card this read says he just edited).
    public var isHandEdited: Bool { handEditedAt != nil || changed?.contains(.editHand) == true }
}

extension RequestForOwner.Draft {
    /// A draft of words alone, every bubble his sent bubble once it goes: no file, no reaction.
    public var isWordsOnly: Bool { !bubbleWords.isEmpty && (files ?? []).isEmpty && reaction == nil }
}
