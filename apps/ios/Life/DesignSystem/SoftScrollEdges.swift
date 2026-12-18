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

    /// An opaque pinned header the top soft edge leaves sharp: the band's lead-in ends where the header begins, so only
    /// the bar itself softens what slides above it (Home's section headers and their "Show less"). Only for a header
    /// drawn on the page's own colour: content would show through a clear one at the band's cut edge.
    func keepsSharpUnderSoftEdge() -> some View {
        anchorPreference(key: SharpHeaders.self, value: .bounds) { [$0] }
    }
}

/// Where the headers that stay sharp sit (`keepsSharpUnderSoftEdge`).
private struct SharpHeaders: PreferenceKey {
    static let defaultValue: [Anchor<CGRect>] = []
    static func reduce(value: inout [Anchor<CGRect>], nextValue: () -> [Anchor<CGRect>]) { value += nextValue() }
}

private struct SoftScrollEdges: ViewModifier {
    /// The bars' heights, and how far content runs under each (0 at rest at the top, or at the end at the bottom).
    private struct Reach: Equatable {
        var insets = EdgeInsets()
        var above: CGFloat = 0
        var below: CGFloat = 0
        /// The height between the bars, where the page shows.
        var shown: CGFloat = 0
    }

    @State private var reach = Reach()

    func body(content: Content) -> some View {
        content
            .scrollEdgeEffectHidden(true, for: .vertical)
            .onScrollGeometryChange(for: Reach.self) { geometry in
                // The visible rect spans the bars too; what lies between them starts and ends one inset in. Each reach
                // is held to the range where the band changes, so a scroll past it no longer updates the view.
                let insets = geometry.contentInsets
                let visible = geometry.visibleRect
                return Reach(
                    insets: insets, above: SoftEdge.clamped(visible.minY + insets.top),
                    below: SoftEdge.clamped(geometry.contentSize.height - (visible.maxY - insets.bottom)),
                    shown: max(0, visible.height - insets.top - insets.bottom).rounded())
            } action: { _, new in
                reach = new
            }
            // Only where content runs under the bar: none over a page at rest at its top, nor past its end.
            .overlayPreferenceValue(SharpHeaders.self, alignment: .top) { headers in
                GeometryReader { proxy in
                    // A header in the band (pinned ones sit at the safe area's top, partly under the bar) ends the
                    // band at its own top: its page-coloured fill hides what passes behind it.
                    // The reader sits inside the safe area; the band is drawn from the screen's edge.
                    let offset = proxy.frame(in: .global).minY
                    let top = headers.map { proxy[$0].offsetBy(dx: 0, dy: offset) }.filter { $0.maxY > 0 }.map(\.minY)
                        .min()
                    // Never shorter than the bar, so a header pushed out by the next doesn't flicker the band.
                    SoftEdge(
                        edge: .top, bar: reach.insets.top, shown: reach.shown,
                        end: top.map { max(reach.insets.top, $0) }
                    )
                    .opacity(SoftEdge.shown(reach.above))
                }
            }
            .overlay(alignment: .bottom) {
                SoftEdge(edge: .bottom, bar: reach.insets.bottom, shown: reach.shown)
                    .opacity(SoftEdge.shown(reach.below))
            }
    }
}

/// One edge's band: the bar's height plus a lead-in, blurred and dimmed to the page, both rising smoothly from nothing
/// at the band's inner end to nearly full where the bar starts, and full at the screen's edge.
private struct SoftEdge: View {
    @Environment(\.accessibilityReduceTransparency) private var reducesTransparency
    let edge: VerticalEdge
    let bar: CGFloat
    /// The height between the bars: a short strip (the folded Duo with the keyboard up) keeps most of it clear.
    let shown: CGFloat
    /// Where the band must end at the latest, from the screen's edge: a header that stays sharp.
    var end: CGFloat? = nil

    fileprivate static let leadIn = Metrics.Spacing.xl * 3
    /// At most this share of the height between the bars softens at each edge.
    private static let leadInShare: CGFloat = 0.25

    /// How much of the band shows when `reach` points of content run under the bar: none for the content's own end
    /// margin, so a control resting at the end of a page stays clear, then fully once a lead-in's worth does.
    static func shown(_ reach: CGFloat) -> Double { Double(min(1, max(0, reach - endMargin) / leadIn)) }

    fileprivate static let endMargin = Metrics.Spacing.l

    /// A reach held to where `shown` changes: nothing below the end margin, all past the lead-in.
    static func clamped(_ reach: CGFloat) -> CGFloat { min(max(reach, endMargin), endMargin + leadIn) }

    var body: some View {
        let bar = max(0, bar)
        let leadIn = min(Self.leadIn, shown * Self.leadInShare)
        let height = max(1, min(bar + leadIn, end ?? .infinity))
        let atBar = max(0.01, (height - bar) / height)
        // Blur and dim rise together on one eased curve, so the blur's grey never shows ahead of the dim as a stripe
        // and no letter stays sharp under the dim.
        let blur = EdgeRamp.eased(until: atBar, to: 1)
        let dim =
            Array(EdgeRamp.eased(until: atBar, to: Metrics.Opacity.edgeAtBar).dropLast()) + [
                EdgeRamp(location: 1, strength: 1)
            ]
        ZStack {
            // With Reduce Transparency, no material: the dim alone, opaque at the edge, so no grey band on black.
            // Two passes of the system's blur: one leaves letterforms sharp under the dim (checked on screen, 18 Dec
            // 2026, in a chat at both edges).
            if !reducesTransparency {
                EdgeBlur(ramp: blur, edge: edge)
                EdgeBlur(ramp: blur, edge: edge)
            }
            Palette.bg.opacity(reducesTransparency ? 1 : Metrics.Opacity.edgeDim)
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

    /// A smoothstep from nothing at the band's inner end to `top` at `end`, held to the screen's edge.
    static func eased(until end: CGFloat, to top: CGFloat) -> [EdgeRamp] {
        let steps = 6
        return (0...steps).map { step in
            let t = CGFloat(step) / CGFloat(steps)
            return EdgeRamp(location: end * t, strength: top * t * t * (3 - 2 * t))
        } + [EdgeRamp(location: 1, strength: top)]
    }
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
