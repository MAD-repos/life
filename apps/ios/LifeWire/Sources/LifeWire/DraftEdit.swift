import Foundation

public struct DraftEditSubmission: Sendable, Equatable {
    public let session: UUID
    public let edit: DraftEdit
    public let words: [String]
    public init(session: UUID, edit: DraftEdit, words: [String]) {
        (self.session, self.edit, self.words) = (session, edit, words)
    }

    /// Whether every bubble has words: an emptied one is never sent (Send stays off).
    public var isComplete: Bool {
        words.allSatisfy { !$0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    }

    public var trimmedWords: [String] {
        words.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    public var hasHandEditChanges: Bool {
        guard case .byHand(let original) = edit.kind else { return true }
        return trimmedWords != original
    }
}

public struct DraftEdit: Equatable, Sendable {
    public let ref: String
    public let title: String
    public let matter: String?
    public let kind: Kind
    public let cardVersion: String?

    public enum Kind: Equatable, Sendable {
        /// He rewrites the draft himself, starting from its text.
        case byHand(original: [String])
        /// He says what to change; Life redrafts.
        case byWords
    }

    public init(
        ref: String, title: String, matter: String?, kind: Kind, cardVersion: String? = nil
    ) {
        (self.ref, self.title, self.matter, self.kind, self.cardVersion) = (
            ref, title, matter, kind, cardVersion
        )
    }

    public var isByHand: Bool { if case .byHand = kind { true } else { false } }
}
