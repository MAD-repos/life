/// Going through cards one after the other, guessed people ("Confirm N people") or voices ("One by one"): where he is,
/// by its place in the list he opened. The card shown may be a newer one that replaced it, so the place is never looked
/// up from the card shown.
public struct CardWalk: Equatable, Sendable {
    public private(set) var refs: [String]
    public private(set) var at: Int

    public init?(_ refs: [String], isOpen: (String) -> Bool) {
        guard let at = refs.firstIndex(where: isOpen) else { return nil }
        (self.refs, self.at) = (refs, at)
    }

    public var ref: String { refs[at] }
    public var counter: String { "\(at + 1) of \(refs.count)" }

    /// The walk with the cards that came since it began at its end, in their order, each once.
    public func adding(_ more: [String]) -> CardWalk {
        var walk = self
        walk.refs += more.filter { !refs.contains($0) }.reduce(into: [String]()) {
            if !$0.contains($1) { $0.append($1) }
        }
        return walk
    }

    public func next(isOpen: (String) -> Bool) -> CardWalk? {
        guard let at = refs[(at + 1)...].firstIndex(where: isOpen) else { return nil }
        var next = self
        next.at = at
        return next
    }
}
