import LifeWire

/// An exact-alert match resolved from `fetch(pushId)`: opens the matching message in Messaging, or as evidence.
public struct ExactAlertTarget: Decodable, Sendable, Equatable {
    public enum Destination: Sendable, Equatable { case chat(ChatPageTarget, around: MessageRef), message(String) }

    public let channel, eventId: String
    public let chatRef, messageRef: String?

    public func destination(allowsChat: Bool) -> Destination {
        if allowsChat, let chatRef, let target = ChatPageTarget(chatRef) {
            return .chat(target, around: MessageRef(source: channel, id: eventId))
        }
        return .message(messageRef ?? "msg:\(channel)|\(eventId)")
    }
}
