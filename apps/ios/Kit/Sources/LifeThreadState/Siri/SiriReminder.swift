import Foundation
import LifeWire

/// A to-do he asks for through Siri, frozen before he confirms it: what `change_todo_item` gets is what he was shown.
public struct SiriReminder: Equatable, Sendable {
    /// Why the words Siri gave make no reminder, as Siri says it.
    public enum Refusal: Error, Equatable {
        case title, day

        public var line: String {
            switch self {
            case .title: "Give the reminder a title of 3 to 200 characters."
            case .day: "Give the reminder a full day, or no day at all."
            }
        }
    }

    public let title: String
    /// `2026-12-18`, or `2026-12-18 09:00`: the day and the clock where he is.
    public let due: String?
    /// The title, then the day: what he confirms, and what Life keeps as his words.
    public let line: String

    /// `due` must name a day that exists; an hour is optional.
    public init(
        title: String, due: DateComponents?, calendar: Calendar = .current, locale: Locale = .current
    ) throws(Refusal) {
        let title = title.trimmingCharacters(in: .whitespacesAndNewlines)
        // Life counts as JavaScript does.
        guard (3...200).contains(title.utf16.count) else { throw .title }
        self.title = title
        guard let due else {
            (self.due, line) = (nil, title)
            return
        }
        var gregorian = Calendar(identifier: .gregorian)
        gregorian.timeZone = calendar.timeZone
        var parts = DateComponents()
        (parts.year, parts.month, parts.day) = (due.year, due.month, due.day)
        (parts.hour, parts.minute) = (due.hour ?? 12, due.hour == nil ? 0 : due.minute ?? 0)
        guard let year = due.year, let month = due.month, let day = due.day, parts.isValidDate(in: gregorian),
            let date = gregorian.date(from: parts)
        else { throw .day }
        let written = String(format: "%04d-%02d-%02d", year, month, day)
        let zone = calendar.timeZone
        guard let hour = due.hour else {
            (self.due, line) = (written, "\(title), \(SaidWords.day(date, locale: locale, timeZone: zone))")
            return
        }
        self.due = written + String(format: " %02d:%02d", hour, due.minute ?? 0)
        line = "\(title), \(SaidWords.moment(date, locale: locale, timeZone: zone))"
    }
}
