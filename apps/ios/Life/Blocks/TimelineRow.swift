import LifeUI
import LifeWire
import SwiftUI

/// One event of a timeline: its dot, centred on its first line (its date, or its title when the day was already named),
/// then its title and detail. One with a ref reads as what opens (`ai`, `↗` glued to its last word) and opens through
/// the answer's link router.
internal struct TimelineRow: View {
    /// The ↗'s size against its crop, and its lift off the baseline, as `ChatLinkRow` draws it.
    private static let openScale: CGFloat = 2.2
    /// Two thirds of a point down.
    private static let openLift: CGFloat = -0.666_666_666_666_666_6

    internal let item: LifeBlock.Timeline.Item
    /// Its date as shown, none when the row above already says it.
    internal let when: String?
    /// Its date as VoiceOver says it, always whole.
    internal let spokenWhen: String?
    /// Its place in the timeline, its dot's key in `TimelineDot.Places`.
    internal let index: Int

    @Environment(\.openURL) private var openURL: OpenURLAction
    /// The ↗ drawn tight, as `ChatLinkRow` draws it.
    @ScaledMetric(relativeTo: .body) private var openCrop: CGFloat = 10

    internal var body: some View {
        if let ref = item.ref, let url = URL.lifeOpen(ref, name: item.title) {
            Button {
                openURL(url)
            } label: {
                line
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(spoken)
            .accessibilityAddTraits(.isButton)
        } else {
            line.accessibilityElement(children: .ignore).accessibilityLabel(spoken)
        }
    }

    private var line: some View {
        HStack(alignment: .firstTextBaseline, spacing: Metrics.Spacing.m) {
            TimelineDot(state: item.state, index: index, line: when == nil ? .rowTitle : .heading)
            VStack(alignment: .leading, spacing: Metrics.Spacing.optical) {
                if let when {
                    Text(when).font(.heading).monospacedDigit().foregroundStyle(Palette.muted)
                }
                title
                if let detail = item.detail {
                    Text(detail).font(.line).foregroundStyle(Palette.muted)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(.vertical, Metrics.Spacing.s)
        // One that opens is a full tap target, even a short title whose day the row above already names.
        .frame(minHeight: item.ref == nil ? nil : Metrics.tapTarget)
        .contentShape(.rect)
    }

    /// The title: what opens in `ai` with its `↗`, a cancelled one struck through and muted.
    private var title: some View {
        let isCancelled: Bool = item.state == .cancelled
        let words: Text = .init(item.title).strikethrough(isCancelled, color: Palette.muted)
        let arrow: Text = .init(Glyph.image(.open, size: openCrop * Self.openScale, crop: openCrop))
        let opens: Text = .init("\u{00A0}\u{202F}\(arrow.baselineOffset(Self.openLift))")
        let color: Color = isCancelled ? Palette.muted : item.ref == nil ? Palette.fg : Palette.ai
        return (item.ref == nil ? words : Text("\(words)\(opens)")).font(.rowTitle).foregroundStyle(color)
    }

    /// What VoiceOver says: the date, the title and what it came to, its detail, then what lies before it.
    private var spoken: String {
        let state: String? =
            switch item.state {
            case .success: "succeeded"
            case .failure: "failed"
            case .waiting: "waiting"
            case .cancelled: "cancelled"
            case nil: nil
            }
        let stretch: String? =
            switch item.stretch {
            case .expected: "not happened yet"
            case .unclear: "what happened before it is unclear"
            case nil: nil
            }
        // The first event has nothing before it.
        return [spokenWhen, item.title, state, item.detail, index == 0 ? nil : stretch]
            .compactMap(\.self).joined(separator: ", ")
    }
}
