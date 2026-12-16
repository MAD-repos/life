import Foundation

// Part of the mirror of `apps/server/src/wire/answer-blocks.ts` (`AnswerBlocks.swift`): a `timeline` block's rows and days.

extension LifeBlock.Timeline {
    /// One row: `day` and its optional `time` are his own zone's wall time, as written, never converted.
    public struct Item: Equatable, Sendable {
        /// A day's fields: year, month, day.
        private static let dayFields: Int = 3
        /// A time's fields: hour, minute.
        private static let timeFields: Int = 2
        /// A day's third field, its day of the month.
        private static let dayOfMonthField: Int = 2

        /// `YYYY-MM-DD`.
        public let day: String
        /// `HH:MM`, when the row has a time.
        public let time: String?
        public let title: String
        public let detail: String?
        /// Unknown states draw as none.
        public let state: State?
        /// The row's ref, bare (`life:` dropped): it opens on his tap.
        public let ref: String?

        public init(
            day: String, title: String, time: String? = nil, detail: String? = nil, state: State? = nil,
            ref: String? = nil
        ) {
            (self.day, self.time, self.title, self.detail, self.state, self.ref) =
                (day, time, title, detail, state, ref)
        }

        /// The day, and its time when it has one, as wall time in `zone`: read in the Gregorian calendar whatever
        /// his phone's calendar (Buddhist, Japanese), and nil for a day or time no calendar has (no rollover).
        public func date(in zone: TimeZone) -> Date? {
            let dayParts: [Int] = day.split(separator: "-").compactMap { Int($0) }
            let timeParts: [Int] = time?.split(separator: ":").compactMap { Int($0) } ?? [0, 0]
            guard dayParts.count == Self.dayFields, timeParts.count == Self.timeFields else { return nil }
            let asWritten: DateComponents = .init(
                year: dayParts[0], month: dayParts[1], day: dayParts[Self.dayOfMonthField], hour: timeParts[0],
                minute: timeParts[1])
            // Checked in GMT, which skips no hour, so a wall time a clock change skips still draws.
            var gregorian: Calendar = .init(identifier: .gregorian)
            gregorian.timeZone = .gmt
            guard let check = gregorian.date(from: asWritten),
                gregorian.dateComponents([.year, .month, .day, .hour, .minute], from: check) == asWritten
            else { return nil }
            gregorian.timeZone = zone
            return gregorian.date(from: asWritten)
        }
    }

    /// One day's rows, in time order.
    public struct Day: Equatable, Sendable, Identifiable {
        public let day: String
        public let items: [Item]

        public var id: String { day }
    }
}
