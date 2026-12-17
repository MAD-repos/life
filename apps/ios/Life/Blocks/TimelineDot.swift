import LifeUI
import LifeWire
import SwiftUI

/// An event's dot, by what it came to: filled once settled (sage when it worked, `flag` when it went wrong, else
/// quiet), an open ring while it waits, a small faint one when called off. A check and a cross stand in for sage and
/// `flag` when he asked his phone not to rely on colour.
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

    @Environment(\.accessibilityDifferentiateWithoutColor) private var isColorNotEnough: Bool
    @ScaledMetric(relativeTo: .footnote) private var size: CGFloat = Metrics.Timeline.dot

    internal var body: some View {
        Text(verbatim: " ").font(line).hidden()
            .frame(width: size)
            .overlay {
                dot.anchorPreference(key: Places.self, value: .bounds) { [index: $0] }
            }
            .accessibilityHidden(true)
    }

    @ViewBuilder private var dot: some View {
        switch state {
        case .success: settled(Palette.ok, mark: "checkmark.circle.fill")
        case .failure: settled(Palette.flag, mark: "xmark.circle.fill")
        case .waiting:
            Circle().strokeBorder(Palette.fg, lineWidth: Metrics.Timeline.line).frame(width: size, height: size)
        case .cancelled:
            let small: CGFloat = size * Metrics.Timeline.cancelledScale
            Circle().fill(Palette.faint).frame(width: small, height: small)
        case nil: Circle().fill(Palette.muted).frame(width: size, height: size)
        }
    }

    @ViewBuilder private func settled(_ color: Color, mark: String) -> some View {
        if isColorNotEnough {
            let large: CGFloat = size * Metrics.Timeline.markScale
            Image(systemName: mark).resizable().frame(width: large, height: large).foregroundStyle(color)
                .accessibilityHidden(true)
        } else {
            Circle().fill(color).frame(width: size, height: size)
        }
    }
}
