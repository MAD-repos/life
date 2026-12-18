import LifeUI
import SwiftUI
import UIKit

extension View {
    /// A scroll's content softens as it passes under its bars, top and bottom: it blurs and darkens into the page's own
    /// colour in one smooth band that starts a little before the bar and is deepest under it, never a hard-edged frosted
    /// strip, and no single row shows as a shape behind the composer (owner, 18 Dec 2026, from Claude's app: "soft edge
    /// blurs top and bottom"). Follows each bar's height (its content inset), so it grows with the field and rides the
    /// keyboard. Replaces the system's soft edge, which leaves the words under the field readable.
    func softScrollEdges() -> some View { modifier(SoftScrollEdges()) }
}

private struct SoftScrollEdges: ViewModifier {
    /// The bars' heights, and how far content runs under each (0 at rest at the top, or at the end at the bottom).
    private struct Reach: Equatable {
        var insets = EdgeInsets()
        var above: CGFloat = 0
        var below: CGFloat = 0
    }

    @State private var reach = Reach()

    func body(content: Content) -> some View {
        content
            .scrollEdgeEffectHidden(true, for: .vertical)
            .onScrollGeometryChange(for: Reach.self) { geometry in
                // The visible rect spans the bars too; what lies between them starts and ends one inset in.
                let insets = geometry.contentInsets
                let visible = geometry.visibleRect
                return Reach(
                    insets: insets, above: max(0, visible.minY + insets.top),
                    below: max(0, geometry.contentSize.height - (visible.maxY - insets.bottom)))
            } action: { _, new in
                reach = new
            }
            // Only where content runs under the bar: none over a page at rest at its top, nor past its end.
            .overlay(alignment: .top) {
                SoftEdge(edge: .top, bar: reach.insets.top).opacity(SoftEdge.shown(reach.above))
            }
            .overlay(alignment: .bottom) {
                SoftEdge(edge: .bottom, bar: reach.insets.bottom).opacity(SoftEdge.shown(reach.below))
            }
    }
}

/// One edge's band: the bar's height plus a lead-in, blurred and dimmed to the page, both rising smoothly from nothing
/// at the band's inner end to nearly full where the bar starts, and full at the screen's edge.
private struct SoftEdge: View {
    let edge: VerticalEdge
    let bar: CGFloat

    /// How far before the bar the softening starts.
    private static let leadIn = Metrics.Spacing.xl * 2

    /// How much of the band shows when `reach` points of content run under the bar: none for the content's own end
    /// margin, so a control resting at the end of a page stays clear, then fully once a lead-in's worth does.
    static func shown(_ reach: CGFloat) -> Double { Double(min(1, max(0, reach - endMargin) / leadIn)) }

    private static let endMargin = Metrics.Spacing.l

    var body: some View {
        let bar = max(0, bar)
        let height = bar + Self.leadIn
        let atBar = max(0.01, Self.leadIn / height)
        // The dim rises over the whole lead-in; the blur is full sooner, so no letter stays sharp under a dim.
        let dim: [EdgeRamp] = [
            EdgeRamp(location: 0, strength: 0), EdgeRamp(location: atBar, strength: Metrics.Opacity.edgeAtBar),
            EdgeRamp(location: 1, strength: 1),
        ]
        let blur: [EdgeRamp] = [
            EdgeRamp(location: 0, strength: 0), EdgeRamp(location: atBar / 2, strength: 0.8),
            EdgeRamp(location: atBar, strength: 1), EdgeRamp(location: 1, strength: 1),
        ]
        ZStack {
            // Two passes of the system's blur: one leaves large words legible.
            EdgeBlur(ramp: blur, edge: edge)
            EdgeBlur(ramp: blur, edge: edge)
            Palette.bg.opacity(Metrics.Opacity.edgeDim)
                .mask {
                    LinearGradient(
                        stops: dim.map { .init(color: .black.opacity($0.strength), location: $0.location) },
                        startPoint: edge == .bottom ? .top : .bottom, endPoint: edge == .bottom ? .bottom : .top)
                }
        }
        .frame(height: height)
        .ignoresSafeArea(edges: edge == .bottom ? .bottom : .top)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// How strong the softening is at one point of the band, from its inner end (0) to the screen's edge (1).
private struct EdgeRamp {
    let location: CGFloat
    let strength: CGFloat
}

/// The system's blur, faded in along the band by a gradient mask of its own (a mask from SwiftUI turns a blur off).
private struct EdgeBlur: UIViewRepresentable {
    let ramp: [EdgeRamp]
    let edge: VerticalEdge

    func makeUIView(context: Context) -> MaskedBlur { MaskedBlur(effect: UIBlurEffect(style: .systemThinMaterial)) }

    func updateUIView(_ view: MaskedBlur, context: Context) {
        let gradient = view.gradient.gradient
        gradient.colors = ramp.map { UIColor.black.withAlphaComponent($0.strength).cgColor }
        gradient.locations = ramp.map { NSNumber(value: Double($0.location)) }
        gradient.startPoint = CGPoint(x: 0.5, y: edge == .bottom ? 0 : 1)
        gradient.endPoint = CGPoint(x: 0.5, y: edge == .bottom ? 1 : 0)
    }

    final class MaskedBlur: UIVisualEffectView {
        let gradient = GradientView()

        override init(effect: UIVisualEffect?) {
            super.init(effect: effect)
            mask = gradient
        }

        required init?(coder: NSCoder) { nil }

        override func layoutSubviews() {
            super.layoutSubviews()
            gradient.frame = bounds
        }
    }

    final class GradientView: UIView {
        override class var layerClass: AnyClass { CAGradientLayer.self }
        var gradient: CAGradientLayer { layer as? CAGradientLayer ?? CAGradientLayer() }
    }
}
