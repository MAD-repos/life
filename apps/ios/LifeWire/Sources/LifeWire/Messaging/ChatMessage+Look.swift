extension ChatMessage {
    /// What stands for the message's content.
    public enum LookBody: Sendable, Equatable {
        /// Its kind's bubble.
        case bubble
        /// Its sender deleted it for everyone (D12): its text kept, muted and small, under "deleted".
        case deletedByOthers
        /// His hide in Life, drawn only while "Show hidden messages" is on: dimmed, under "Hidden in Life".
        case hidden
    }

    /// How the page draws a message.
    public struct Look: Sendable, Equatable {
        /// What stands for the content.
        public let body: LookBody
        /// Whether "Edited" is said.
        public let isEdited: Bool
    }

    /// Return nil when the page should hide the message.
    public func look(showsHidden: Bool) -> Look? {
        if hidden { return showsHidden ? Look(body: .hidden, isEdited: false) : nil }
        if deleted != nil { return Look(body: .deletedByOthers, isEdited: false) }
        return Look(body: .bubble, isEdited: edited != nil)
    }
}
