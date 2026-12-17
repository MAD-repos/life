import Foundation
import Wire

// Part of the mirror of `apps/server/src/wire/answer-blocks.ts` (`AnswerBlocks.swift`): the `timeline` block.
extension LifeBlock {
    /// A chronology: its rows by `day`, then `time` (a row with no time first in its day), equal ones as written.
    public struct Timeline: Equatable, Sendable {
        public let items: [Item]
        public init(items: [Item]) {
            self.items = items.enumerated().sorted { lhs, rhs in
                let (left, right) = (lhs.element, rhs.element)
                guard left.day == right.day else { return left.day < right.day }
                return (left.time ?? "", lhs.offset) < (right.time ?? "", rhs.offset)
            }.map(\.element)
        }

        /// A body's rows; nil unless 2 or more each read whole (a title; a `when` that is a day, or a day and a
        /// minute), so a block that does not read whole is dropped.
        internal init?(rows value: Any?) {
            let rows: [[String: Any]] = value as? [[String: Any]] ?? []
            let read: [Item] = rows.compactMap { row -> Item? in
                let text: (String) -> String? = { key in (row[key] as? String).flatMap { $0.isEmpty ? nil : $0 } }
                let when: [String] = (text("when") ?? "")
                    .split(separator: "T", maxSplits: 1, omittingEmptySubsequences: false).map(String.init)
                let time: String? = when.count > 1 ? when.last : nil
                guard let day = when.first, let title = text("title"), Date(wallDay: day, in: .gmt, time: time) != nil
                else { return nil }
                return Item(
                    day: day, title: title, time: time, detail: text("detail"),
                    state: text("state").flatMap(State.init(rawValue:)),
                    stretch: text("stretch").flatMap(Stretch.init(rawValue:)),
                    ref: text("ref").map { $0.hasPrefix("life:") ? String($0.dropFirst("life:".count)) : $0 })
            }
            guard rows.count > 1, read.count == rows.count else { return nil }
            self.init(items: read)
        }
    }
}
