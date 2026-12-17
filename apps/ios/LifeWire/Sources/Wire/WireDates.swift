import Foundation

extension FormatStyle where Self == Date.ISO8601FormatStyle {
    /// Dates on the wire: ISO 8601 with milliseconds, as the server writes them.
    public static var wire: Self { Date.ISO8601FormatStyle(includingFractionalSeconds: true) }
}

extension Date {
    /// A wire date: ISO 8601, with milliseconds or without, rounded to the millisecond.
    public init?(wire text: String) {
        guard let date = (try? Date.ISO8601FormatStyle.wire.parse(text)) ?? (try? Date.ISO8601FormatStyle().parse(text))
        else { return nil }
        self.init(timeIntervalSince1970: (date.timeIntervalSince1970 * 1000).rounded() / 1000)
    }
}

extension JSONDecoder {
    /// Every server answer's dates (`Date(wire:)`).
    public static let wire = {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let text = try decoder.singleValueContainer().decode(String.self)
            guard let date = Date(wire: text) else {
                throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: text))
            }
            return date
        }
        return decoder
    }()

    /// A fresh decoder with Foundation defaults, for persisted JSON and caller-specific strategies.
    public static func json(keyDecodingStrategy: KeyDecodingStrategy = .useDefaultKeys) -> JSONDecoder {
        let decoder = JSONDecoder()
        decoder.keyDecodingStrategy = keyDecodingStrategy
        return decoder
    }
}

extension Date {
    /// A day, `YYYY-MM-DD`, and its time when it has one, `HH:MM`, as wall time in `zone`: read in the Gregorian
    /// calendar whatever the phone's calendar (Buddhist, Japanese), and nil for a day or time no calendar has (no
    /// rollover).
    public init?(wallDay day: String, in zone: TimeZone, time: String? = nil) {
        guard let dayParts = day.wholeMatch(of: /([0-9]{4})-([0-9]{2})-([0-9]{2})/)?.output,
            let timeParts = (time ?? "00:00").wholeMatch(of: /([0-9]{2}):([0-9]{2})/)?.output
        else { return nil }
        let asWritten: DateComponents = .init(
            year: Int(dayParts.1), month: Int(dayParts.2), day: Int(dayParts.3), hour: Int(timeParts.1),
            minute: Int(timeParts.2))
        // Checked in GMT, which skips no hour, so a wall time a clock change skips still reads.
        var gregorian: Calendar = .init(identifier: .gregorian)
        gregorian.timeZone = .gmt
        guard let check = gregorian.date(from: asWritten),
            gregorian.dateComponents([.year, .month, .day, .hour, .minute], from: check) == asWritten
        else { return nil }
        gregorian.timeZone = zone
        guard let date = gregorian.date(from: asWritten) else { return nil }
        self = date
    }
}
