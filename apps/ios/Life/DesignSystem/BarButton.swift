import LifeUI
import SwiftUI

/// A round button of a bar or a sheet's head (Back, Close) in the bars' clear glass (`Glass.bar`): the system draws its
/// own frosted, with no way to change it (owner, 17 Dec 2026).
internal struct BarButton: View {
    private static let mark: CGFloat = 24

    internal let glyph: Glyph.Mark
    internal let label: String
    internal let action: () -> Void

    internal var body: some View {
        Button(action: action) {
            Glyph(glyph, size: Self.mark)
                .foregroundStyle(Palette.fg)
                .frame(width: Metrics.tapTarget, height: Metrics.tapTarget)
                .glassEffect(.bar.interactive(), in: .circle)
                .contentShape(.circle)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .accessibilityShowsLargeContentViewer {
            Label {
                Text(label)
            } icon: {
                Glyph(glyph)
            }
        }
    }
}
