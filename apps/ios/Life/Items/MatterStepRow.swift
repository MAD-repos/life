import LifeWire
import LifeUI
import SwiftUI

struct MatterStepRow: View {
    let step: MatterStep
    var now: Date = .now
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize
    @Environment(\.calendar) private var calendar

    private var isDone: Bool { step.ending != nil }

    /// Short editorial date label for the left timeline column (e.g. "Today", "Wed", "14 Dec").
    private var shortDate: String {
        if calendar.isDate(step.at, inSameDayAs: now) { return "Today" }
        if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
            calendar.isDate(step.at, inSameDayAs: yesterday)
        {
            return "Yest"
        }
        let daysApart = abs(calendar.dateComponents([.day], from: step.at, to: now).day ?? 99)
        if daysApart < 6 {
            return step.at.formatted(
                Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone).weekday(.abbreviated))
        }
        return step.at.formatted(
            Date.FormatStyle(calendar: calendar, timeZone: calendar.timeZone).day().month(.abbreviated))
    }

    private var quoteLine: String? {
        let q = step.quote.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !q.isEmpty, q != step.text.trimmingCharacters(in: .whitespacesAndNewlines) else { return nil }
        return q
    }

    private var detailText: some View {
        VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
            stepHeadline
            if let quoteLine {
                Text("“\(quoteLine)”")
                    .font(.line)
                    .foregroundStyle(Palette.muted)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder private var stepHeadline: some View {
        if isDone {
            HStack(alignment: .firstTextBaseline, spacing: Metrics.Spacing.xs) {
                Glyph(.tick, size: 12)
                    .foregroundStyle(Palette.ok)
                    .accessibilityLabel(GlanceCopy.done)
                Text(step.text)
                    .font(.body15)
                    .foregroundStyle(Palette.fg)
                    .fixedSize(horizontal: false, vertical: true)
            }
        } else {
            Text(step.text)
                .font(.body15)
                .foregroundStyle(Palette.fg)
                .fixedSize(horizontal: false, vertical: true)
        }
    }

    var body: some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: Metrics.Spacing.xs) {
                    Text(shortDate)
                        .font(.meta)
                        .foregroundStyle(Palette.muted)
                    detailText
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: Metrics.Spacing.m) {
                    Text(shortDate)
                        .font(.meta)
                        .foregroundStyle(Palette.muted)
                        .frame(width: Metrics.disc + Metrics.Spacing.l, alignment: .leading)
                    detailText
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
