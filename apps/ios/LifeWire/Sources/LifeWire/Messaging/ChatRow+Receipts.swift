extension ChatRow {
    /// Its chats, newest first, each through its own newest: a merged row's members, else its own.
    public var chats: [ChatMarksChange.Chat] {
        if let merged {
            return merged.sorted { $0.last.at > $1.last.at }.map { member in
                ChatMarksChange.Chat(member.ref, readInLifeThrough: member.last.id)
            }
        }
        return ref.map { [ChatMarksChange.Chat($0, readInLifeThrough: last.id)] } ?? []
    }

    /// Each chat in a merged row uses its own receipt setting.
    public var readReceiptSources: [String] { receipts.map(\.chat.source) }

    /// The read receipts its chats may send: one per chat that allows one.
    public var receipts: [ChatAct] {
        if let merged { return merged.compactMap(\.receipt) }
        let own: ChatAct? = ref.flatMap { chat in
            ChatAct.read(lastIncoming?.id, in: chat, isOn: signals?.readReceipts, isTaken: takes?.readReceipts)
        }
        return own.map { [$0] } ?? []
    }
}

extension ChatRow.Member {
    /// Its read receipt on its newest message from someone else, where he and the chat allow one.
    public var receipt: ChatAct? {
        ChatAct.read(lastIncoming?.id, in: ref, isOn: signals?.readReceipts, isTaken: takes?.readReceipts)
    }
}
