import Foundation

// Part of the mirror of `apps/server/src/wire/answer-blocks.ts` (`AnswerBlocks.swift`): the `timeline` block.

extension LifeBlock {
    /// A chronology (a `timeline` block): its rows in time order, grouped by day.
    public struct Timeline: Equatable, Sendable {
        /// A body holds 2 rows at least.
        private static let minimumRows: Int = 2
        /// `YYYY-MM-DD`, a `when`'s day.
        private static let dayLength: Int = 10
        /// `HH:MM`, a `when`'s time.
        private static let timeLength: Int = 5
        /// A `when` is a day, or a day and a time.
        private static let maximumWhenParts: Int = 2

        /// The rows in time order: by `day`, then `time` (a row with no time first in its day), equal ones as written.
        public let items: [Item]

        /// The rows by day, oldest first.
        public var days: [Day] {
            items.reduce(into: [Day]()) { days, item in
                if let last = days.last, last.day == item.day {
                    days[days.count - 1] = Day(day: last.day, items: last.items + [item])
                } else {
                    days.append(Day(day: item.day, items: [item]))
                }
            }
        }

        public init(items: [Item]) {
            self.items = items.enumerated().sorted { first, second in
                let firstKey: (String, String) = (first.element.day, first.element.time ?? "")
                let secondKey: (String, String) = (second.element.day, second.element.time ?? "")
                return firstKey == secondKey ? first.offset < second.offset : firstKey < secondKey
            }.map(\.element)
        }

        /// A `timeline` body's rows; nil when any row does not read whole (its `when` a date, or a date and a minute,
        /// and a title), so a block that does not read whole is dropped. Refs are held bare.
        internal init?(rows value: Any?) {
            guard let rows = value as? [[String: Any]], rows.count >= Self.minimumRows else { return nil }
            let readItems: [Item] = rows.compactMap { row -> Item? in
                guard let when = row["when"] as? String, let title = row["title"] as? String, !title.isEmpty else {
                    return nil
                }
                let parts: [String] = when.split(separator: "T", omittingEmptySubsequences: false).map(String.init)
                guard parts.count <= Self.maximumWhenParts, parts[0].count == Self.dayLength,
                    parts.count == 1 || parts[1].count == Self.timeLength
                else { return nil }
                let detail: String? = (row["detail"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                let ref: String? = (row["ref"] as? String).flatMap { $0.isEmpty ? nil : $0 }
                let item: Item = .init(
                    day: parts[0], title: title, time: parts.count == Self.maximumWhenParts ? parts[1] : nil,
                    detail: detail, state: (row["state"] as? String).flatMap(Item.State.init(word:)),
                    ref: ref.map { $0.hasPrefix("life:") ? String($0.dropFirst("life:".count)) : $0 })
                return item.date(in: TimeZone.gmt) == nil ? nil : item
            }
            guard readItems.count == rows.count else { return nil }
            self.init(items: readItems)
        }
    }
}

extension LifeBlock.Timeline.Item {
    /// A row's state; a body's other words are none.
    public enum State: Sendable {
        case cancelled
        case done
        case waiting

        /// The state a body's `state` names.
        internal init?(word: String) {
            switch word {
            case "cancelled": self = .cancelled
            case "done": self = .done
            case "waiting": self = .waiting
            default: return nil
            }
        }
    }
}
