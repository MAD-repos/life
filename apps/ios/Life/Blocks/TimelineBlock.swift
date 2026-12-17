import LifeUI
import LifeWire
import SwiftUI
import Wire

/// A chronology (a `timeline` block): one line down the leading edge with a dot per event, oldest first, each event's
/// date on its dot's line and its words under it (`TimelineRow`). The dot says what the event came to (`TimelineDot`),
/// the line between two dots what lies between them (`TimelineSegment`). No card and no column for the dates.
internal struct TimelineBlock: View {
    /// One formatter for the days with a name of their own (Today, Yesterday, Tomorrow), made once: its calendar,
    /// locale and zone are set from the environment on each use.
    @MainActor private static let namedDays: DateFormatter = {
        let formatter: DateFormatter = .init()
        formatter.dateStyle = .medium
        formatter.doesRelativeDateFormatting = true
        return formatter
    }()

    internal let timeline: LifeBlock.Timeline

    @Environment(\.calendar) private var calendar: Calendar
    @Environment(\.locale) private var locale: Locale

    internal var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            ForEach(Array(timeline.items.enumerated()), id: \.offset) { index, item in
                TimelineRow(
                    item: item, when: shownWhen(index), spokenWhen: when(item, hasDay: true), index: index)
            }
        }
        // The rows' own tap padding, taken back at the block's two ends.
        .padding(.vertical, -Metrics.Spacing.s)
        .backgroundPreferenceValue(TimelineDot.Places.self) { dots in
            GeometryReader { proxy in
                ForEach(Array(timeline.items.enumerated()), id: \.offset) { index, item in
                    if let above = dots[index - 1], let dot = dots[index] {
                        TimelineSegment(upper: proxy[above], lower: proxy[dot], stretch: item.stretch)
                    }
                }
            }
            .accessibilityHidden(true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(Palette.fg)
    }

    /// A day is named once: a later event of the same day shows its time alone, or nothing when it has none.
    private func shownWhen(_ index: Int) -> String? {
        let item: LifeBlock.Timeline.Item = timeline.items[index]
        let isSameDay: Bool = index > 0 && timeline.items[index - 1].day == item.day
        return when(item, hasDay: !isSameDay)
    }

    /// The event's day (by its name when it has one, its year only when it is not this one) and its time, in his
    /// language's own order.
    private func when(_ item: LifeBlock.Timeline.Item, hasDay: Bool) -> String? {
        guard let date = Date(wallDay: item.day, in: calendar.timeZone, time: item.time) else { return item.day }
        let hasTime: Bool = item.time != nil
        var style: Date.FormatStyle = .init(locale: locale, calendar: calendar, timeZone: calendar.timeZone)
        guard hasDay else { return hasTime ? date.formatted(style.hour().minute()) : nil }
        if calendar.isDateInToday(date) || calendar.isDateInYesterday(date) || calendar.isDateInTomorrow(date) {
            let formatter: DateFormatter = Self.namedDays
            formatter.calendar = calendar
            formatter.locale = locale
            formatter.timeZone = calendar.timeZone
            formatter.timeStyle = hasTime ? .short : .none
            return formatter.string(from: date)
        }
        style = style.month(.abbreviated).day()
        if !calendar.isDate(date, equalTo: .now, toGranularity: .year) { style = style.year() }
        return date.formatted(hasTime ? style.hour().minute() : style)
    }
}
