/// What one reply confirmed: the words kept to memory and the writers' lines of every other change, in write order.
/// Durable on Life's side (`receiptOf`, `wire/main-session-wire.ts`); none when the reply confirmed nothing.
public struct MemoryReceipt: Codable, Equatable, Sendable {
    /// The saved lines in write order.
    public let words: [String]
    /// Every other confirmed change, as its writer said it (`Added project "…"`, `Dropped a matter`).
    public let changes: [String]
    public var isEmpty: Bool { words.isEmpty && changes.isEmpty }

    public init(words: [String], changes: [String] = []) {
        (self.words, self.changes) = (words, changes)
    }

    /// Unrelated acts and empty replies produce no receipt.
    public init?(acts: [MainSessionAct]) {
        var words: [String] = []
        var changes: [String] = []
        for case let .done(_, saved, what) in acts {
            if let saved, !saved.isEmpty {
                words.append(saved)
            } else if let what, !what.isEmpty {
                changes.append(what)
            }
        }
        if words.isEmpty && changes.isEmpty { return nil }
        (self.words, self.changes) = (words, changes)
    }

    private enum CodingKeys: String, CodingKey { case words, changes }

    /// A receipt cached before `changes` existed reads with none.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        words = try c.decodeIfPresent([String].self, forKey: .words) ?? []
        changes = try c.decodeIfPresent([String].self, forKey: .changes) ?? []
    }
}
