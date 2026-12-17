import LifeUI
import LifeWire
import SwiftUI

/// The line between two dots, by what lies between them: whole when one event led to the next, dashed up to one that
/// has not happened yet, points where what happened in between is not known.
internal struct TimelineSegment: View {
    /// The two dots' frames, in the line's own space.
    internal let upper: CGRect
    internal let lower: CGRect
    internal let stretch: LifeBlock.Timeline.Stretch?

    internal var body: some View {
        // A broken line starts and ends a gap away from its dots, so its first dash or point never reads as part of one.
        let inset: CGFloat =
            switch stretch {
            case .expected: Metrics.Timeline.dashGap
            case .unclear: Metrics.Timeline.pointGap
            case nil: Metrics.Spacing.zero
            }
        let (top, bottom): (CGFloat, CGFloat) = (upper.maxY + inset, lower.minY - inset)
        // A point right at a path's end is not drawn: the path runs a hair past the last one.
        let end: CGFloat = stretch == .unclear ? bottom + Metrics.Spacing.hairlineGap : bottom
        if bottom > top {
            // One x for both ends: two dots of different sizes round their middles apart, and the line would lean.
            Path { path in
                path.move(to: CGPoint(x: upper.midX, y: top))
                path.addLine(to: CGPoint(x: upper.midX, y: end))
            }
            .stroke(Palette.faint.opacity(Metrics.Timeline.lineOpacity), style: style(length: bottom - top))
        }
    }

    private func style(length: CGFloat) -> StrokeStyle {
        let width: CGFloat = Metrics.Timeline.line
        return switch stretch {
        case .expected:
            StrokeStyle(
                lineWidth: width,
                dash: fitted(dash: Metrics.Timeline.dash, gap: Metrics.Timeline.dashGap, in: length))
        case .unclear:
            // A dash of no length with round ends is a point.
            StrokeStyle(
                lineWidth: Metrics.Timeline.point, lineCap: .round,
                dash: fitted(dash: Metrics.Spacing.zero, gap: Metrics.Timeline.pointGap, in: length))
        case nil: StrokeStyle(lineWidth: width)
        }
    }

    /// The dash and the gap nearest to `gap` that fit `length` whole, so a broken line ends as it starts.
    private func fitted(dash: CGFloat, gap: CGFloat, in length: CGFloat) -> [CGFloat] {
        let gaps: CGFloat = max(1, ((length - dash) / (dash + gap)).rounded())
        return [dash, max(1, (length - dash) / gaps - dash)]
    }
}
