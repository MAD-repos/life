/// The nonempty list of memory writes confirmed by one reply.
public struct MemoryReceipt: Codable, Equatable, Sendable {
    /// The saved lines in write order.
    public let words: [String]

    /// Unrelated acts and empty replies produce no receipt.
    public init?(acts: [MainSessionAct]) {
        words = acts.compactMap { act in
            guard case let .done(_, line?) = act, !line.isEmpty else { return nil }
            return line
        }
        if words.isEmpty { return nil }
    }
}
