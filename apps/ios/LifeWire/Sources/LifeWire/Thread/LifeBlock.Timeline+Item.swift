import Foundation

// Part of the mirror of `apps/server/src/wire/answer-blocks.ts` (`AnswerBlocks.swift`): a `timeline` block's rows.

extension LifeBlock.Timeline {
    /// One row: `day` (`YYYY-MM-DD`) and its optional `time` (`HH:MM`) are his own zone's wall time, as written
    /// (`Date(wallDay:in:time:)`); its `ref` bare, opened on his tap; an unknown state none.
    public struct Item: Equatable, Sendable {
        public let day: String, time: String?, title: String, detail: String?, state: State?, ref: String?

        public init(
            day: String, title: String, time: String? = nil, detail: String? = nil, state: State? = nil,
            ref: String? = nil
        ) {
            (self.day, self.time, self.title, self.detail, self.state, self.ref) = (
                day, time, title, detail, state, ref
            )
        }
    }

    /// A row's state, as the body names it.
    public enum State: CaseIterable, Sendable { case cancelled, done, waiting }
}
