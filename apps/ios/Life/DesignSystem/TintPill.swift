import LifeUI
import SwiftUI

/// A quiet pill on the thread ("Show earlier", "Show 10 more · 81 left", "Show less"): muted words on the faint wash,
/// close to the page (his pick of 9 Dec 2026), 32 high.
struct TintPill: View {
    let title: String
    var detail: String? = nil

    var body: some View {
        HStack(spacing: Metrics.Spacing.s) {
            Text(title)
                .font(.line)
                .fontWeight(.medium)
                .foregroundStyle(Palette.fg.opacity(Metrics.Opacity.notSent))
            if let detail, !detail.isEmpty {
                Text(detail)
                    .font(.threadCaption)
                    .foregroundStyle(Palette.muted)
            }
        }
        .padding(.horizontal, Metrics.Spacing.m)
        .frame(minHeight: Metrics.chip)
        .pillFill(Palette.wash)
        .accessibilityElement(children: .combine)
    }
}
