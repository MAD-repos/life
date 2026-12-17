import LifeUI
import LifeWire
import SwiftUI
import Wire

/// A chronology (a `timeline` block): its rows by day, oldest first, each day under its name (the system's relative
/// date: Today, Yesterday, else the date), then each row's time, its mark on a quiet rail, its title and detail. A row
/// with a ref reads as what opens (`ai`, `↗` glued to its last word) and opens through the answer's link router. No
/// rules and no card: spacing only.
internal struct TimelineBlock: View {
    /// One formatter for every day header, made once: its calendar and zone are set from the environment on each use.
    @MainActor private static let dayFormatter: DateFormatter = {
        let formatter: DateFormatter = .init()
        formatter.dateStyle = .medium
        formatter.timeStyle = .none
        formatter.doesRelativeDateFormatting = true
        return formatter
    }()
    /// The ↗'s size against its crop, and its lift off the baseline, as `ChatLinkRow` draws it.
    private static let openScale: CGFloat = 2.2
    /// Two thirds of a point down.
    private static let openLift: CGFloat = -0.666_666_666_666_666_6

    internal let timeline: LifeBlock.Timeline

    @Environment(\.openURL) private var openURL: OpenURLAction
    @Environment(\.calendar) private var calendar: Calendar
    @Environment(\.locale) private var locale: Locale
    /// The time column, wide enough for "23:59" or "11:59 PM" at his text size.
    @ScaledMetric(relativeTo: .footnote) private var timeWidth: CGFloat = 64
    /// The ↗ drawn tight, as `ChatLinkRow` draws it.
    @ScaledMetric(relativeTo: .body) private var openCrop: CGFloat = 10

    private var hasTimes: Bool { timeline.items.contains { $0.time != nil } }

    /// Each day with rows, oldest first: the rows are in time order.
    private var days: [String] {
        timeline.items.map(\.day).reduce(into: [String]()) { if $0.last != $1 { $0.append($1) } }
    }

    internal var body: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.l) {
            ForEach(days, id: \.self) { day in
                let items: [LifeBlock.Timeline.Item] = timeline.items.filter { $0.day == day }
                VStack(alignment: .leading, spacing: Metrics.Spacing.s) {
                    Text(dayName(day))
                        .font(.heading)
                        .foregroundStyle(Palette.muted)
                        .accessibilityAddTraits(.isHeader)
                    VStack(alignment: .leading, spacing: Metrics.Spacing.zero) {
                        ForEach(Array(items.enumerated()), id: \.offset) { index, item in
                            row(item, isLast: index == items.count - 1)
                        }
                    }
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(Palette.fg)
    }

    @ViewBuilder private func row(_ item: LifeBlock.Timeline.Item, isLast: Bool) -> some View {
        let line: some View = HStack(alignment: .top, spacing: Metrics.Spacing.m) {
            if hasTimes {
                Text(
                    item.time == nil
                        ? "" : Date(wallDay: item.day, in: calendar.timeZone, time: item.time).map(clock) ?? ""
                )
                .font(.monoTime)
                .foregroundStyle(Palette.muted)
                .frame(width: timeWidth, alignment: .leading)
                .padding(.top, Metrics.Spacing.optical)
            }
            VStack(spacing: Metrics.Spacing.xs) {
                mark(item.state)
                if !isLast {
                    Palette.tint.frame(width: Metrics.Spacing.optical).frame(maxHeight: .infinity)
                }
            }
            .padding(.top, Metrics.Spacing.optical)
            VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                title(item)
                if let detail = item.detail {
                    Text(detail).font(.line).foregroundStyle(Palette.muted)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, isLast ? Metrics.Spacing.zero : Metrics.Spacing.m)
        }
        .fixedSize(horizontal: false, vertical: true)
        if let ref = item.ref, let url = URL.lifeOpen(ref, name: item.title) {
            Button {
                openURL(url)
            } label: {
                line.contentShape(.rect)
            }
            .buttonStyle(.plain)
            .frame(minHeight: Metrics.tapTarget)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken(item))
            .accessibilityAddTraits(.isButton)
        } else {
            line.accessibilityElement(children: .ignore).accessibilityLabel(spoken(item))
        }
    }

    /// The title: what opens in `ai` with its `↗`, a cancelled one struck through and muted.
    private func title(_ item: LifeBlock.Timeline.Item) -> some View {
        let isCancelled: Bool = item.state == .cancelled
        let words: Text = .init(item.title).strikethrough(isCancelled, color: Palette.muted)
        let arrow: Text = .init(Glyph.image(.open, size: openCrop * Self.openScale, crop: openCrop))
        let opens: Text = .init("\u{00A0}\u{202F}\(arrow.baselineOffset(Self.openLift))")
        let color: Color = isCancelled ? Palette.muted : item.ref == nil ? Palette.fg : Palette.ai
        return (item.ref == nil ? words : Text("\(words)\(opens)")).font(.rowTitle).foregroundStyle(color)
    }

    /// The row's mark on the rail: a sage check when done, a clock while waiting, a muted dash when cancelled, else a dot.
    @ViewBuilder private func mark(_ state: LifeBlock.Timeline.State?) -> some View {
        switch state {
        case .done: StateGlyph.ok
        case .waiting: quiet(.clock)
        case .cancelled: quiet(.minus)
        case nil: StateGlyph.off
        }
    }

    private func quiet(_ glyph: Glyph.Mark) -> some View {
        Glyph(glyph, size: Metrics.Spacing.l).foregroundStyle(Palette.muted)
            .frame(width: Metrics.Spacing.l, height: Metrics.Spacing.l)
            .accessibilityHidden(true)
    }

    /// What VoiceOver says: the time, the title, its state, its detail.
    private func spoken(_ item: LifeBlock.Timeline.Item) -> String {
        let time: String? =
            item.time == nil ? nil : Date(wallDay: item.day, in: calendar.timeZone, time: item.time).map(clock)
        let state: String? =
            switch item.state {
            case .done: "done"
            case .waiting: "waiting"
            case .cancelled: "cancelled"
            case nil: nil
            }
        return [time, [item.title, state].compactMap(\.self).joined(separator: ", "), item.detail]
            .compactMap(\.self).joined(separator: ", ")
    }

    private func clock(_ date: Date) -> String {
        date.formatted(Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone).hour().minute())
    }

    /// The day by the system's relative name (Today, Yesterday, Tomorrow), else its date.
    private func dayName(_ day: String) -> String {
        guard let date = Date(wallDay: day, in: calendar.timeZone) else { return day }
        let formatter: DateFormatter = Self.dayFormatter
        formatter.calendar = calendar
        formatter.locale = locale
        formatter.timeZone = calendar.timeZone
        return formatter.string(from: date)
    }
}
