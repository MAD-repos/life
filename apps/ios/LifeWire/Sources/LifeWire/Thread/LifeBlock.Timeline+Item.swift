import Foundation

// Part of the mirror of `apps/server/src/wire/answer-blocks.ts` (`AnswerBlocks.swift`): a `timeline` block's rows.
extension LifeBlock.Timeline {
    /// One row: `day` (`YYYY-MM-DD`) and its optional `time` (`HH:MM`) are his own zone's wall time, as written
    /// (`Date(wallDay:in:time:)`); `stretch` is what lies between the row before it and this one; its `ref` bare, opened
    /// on his tap; an unknown state or stretch none.
    public struct Item: Equatable, Sendable {
        public let day: String, time: String?, title: String, detail: String?, state: State?, stretch: Stretch?
        public let ref: String?
        public init(
            day: String, title: String, time: String? = nil, detail: String? = nil, state: State? = nil,
            stretch: Stretch? = nil, ref: String? = nil
        ) {
            (self.day, self.time, self.title) = (day, time, title)
            (self.detail, self.state, self.stretch, self.ref) = (detail, state, stretch, ref)
        }
    }

    /// What an event came to, as the body names it; none when there is no outcome to tell.
    public enum State: String, CaseIterable, Sendable { case cancelled, failure, success, waiting }

    /// What lies between an event and the one before it: it has not happened yet, or what happened in between is not
    /// known. None when one led to the next.
    public enum Stretch: String, CaseIterable, Sendable { case expected, unclear }
}
