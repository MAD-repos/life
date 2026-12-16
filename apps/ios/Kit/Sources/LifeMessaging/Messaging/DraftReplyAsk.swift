import Foundation
import LifeWire

/// A chat page's "Draft a reply" ask: shown when no open agent draft card exists and the newest message is not the
/// owner's, sending an ordinary Ask Life turn naming the chat on the Messaging tab.
public enum DraftReplyAsk {
    public static let words = "Draft a reply"
    public static let tab = "messaging"

    /// The chat ref to draft a reply for, when the page holds the newest message, it is not the owner's, no agent
    /// draft is open, and nothing of the owner's is on its way; nil otherwise.
    public static func chatRef(
        target: ChatPageTarget, newest: ChatMessage?, hasLater: Bool, hasDraft: Bool, hasOutgoing: Bool
    ) -> ChatRef? {
        guard !hasDraft, !hasLater, !hasOutgoing, let newest, !newest.fromMe else { return nil }
        return target.chatRef ?? newest.chat
    }

    /// The screen context carried by `ask_life` for `chat`.
    public static func screen(for chat: ChatRef) -> MainSessionScreen {
        MainSessionScreen(open: chat.description, tab: tab)
    }
}
