import LifeWire
import LifeUI
import SwiftUI

struct MatterBreadcrumbLink: View {

    let title: String
    let open: () -> Void

    var body: some View {
        Button {
            open()
        } label: {
            HStack(spacing: Metrics.Spacing.xs) {
                Text(title)
                    .font(.lineStrong)
                    .foregroundStyle(Palette.fg.opacity(Metrics.Opacity.notSent))
                    .accessibleLineLimit()
                Glyph(.fold, size: 12)
                    .rotationEffect(.degrees(90))
                    .foregroundStyle(Palette.fg.opacity(Metrics.Opacity.notSent))
            }
            .padding(.horizontal, Metrics.Spacing.m)
            .padding(.vertical, Metrics.Spacing.xs)
            .pillFill(Palette.tint)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Open matter \(title)")
    }
}
