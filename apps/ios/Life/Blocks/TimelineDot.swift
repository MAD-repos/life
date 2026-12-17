import LifeUI
import LifeWire
import SwiftUI

/// An event's dot, by what it came to, every one the same size: filled once settled (sage when it worked, `flag` when
/// it went wrong, faint when called off, else quiet), an open ring while it waits.
internal struct TimelineDot: View {
    /// Where each event's dot sits, by its place in the timeline: the line is drawn from these.
    internal enum Places: PreferenceKey {
        internal static var defaultValue: [Int: Anchor<CGRect>] { [:] }
        internal static func reduce(value: inout [Int: Anchor<CGRect>], nextValue: () -> [Int: Anchor<CGRect>]) {
            value.merge(nextValue()) { $1 }
        }
    }

    internal let state: LifeBlock.Timeline.State?
    internal let index: Int
    /// The step of the line of text it sits beside: it is centred on it at any text size.
    internal let line: TypeStep

    @ScaledMetric(relativeTo: .footnote) private var size: CGFloat = Metrics.Timeline.dot

    internal var body: some View {
        Text(verbatim: " ").font(line).hidden()
            .frame(width: size)
            .overlay {
                dot.frame(width: size, height: size).anchorPreference(key: Places.self, value: .bounds) { [index: $0] }
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder private var dot: some View {
        switch state {
        case .success: Circle().fill(Palette.ok)
        case .failure: Circle().fill(Palette.flag)
        case .waiting: Circle().strokeBorder(Palette.fg, lineWidth: Metrics.Timeline.line)
        case .cancelled: Circle().fill(Palette.faint)
        case nil: Circle().fill(Palette.muted)
        }
    }
}
